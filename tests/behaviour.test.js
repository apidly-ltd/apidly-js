// Transport behaviour against a real local HTTP server: retries, retry-after, idempotency keys, timeouts, cut answers,
// pagination, errors and secrets. Nothing leaves 127.0.0.1.
import { createServer } from "node:http";
import { inspect } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  isLimitError,
  LIMIT_DOCS_URL,
  retryAfterSeconds,
} from "../src/errors.js";
import {
  Apidly,
  ApidlyError,
  AuthenticationError,
  ConflictError,
  ConnectionError,
  NotFoundError,
  RateLimitError,
  ServerError,
  ValidationError,
} from "../src/index.js";

/** @typedef {{ method: string, url: string, headers: import("node:http").IncomingHttpHeaders, body: string }} Seen */
/** @typedef {(req: Seen, res: import("node:http").ServerResponse) => void} Handler */

/** @type {Handler[]} */
let answers = [];
/** @type {Seen[]} */
let seen = [];
/** @type {import("node:http").Server} */
let server;
let base = "";

/** Answers in order; the last one repeats. @param {...Handler} hs */
function answer(...hs) {
  answers = hs;
  seen = [];
}
/** @param {number} status @param {unknown} body @param {Record<string, string>} [headers] @returns {Handler} */
const json =
  (status, body, headers = {}) =>
  (_req, res) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      const r = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body,
      };
      seen.push(r);
      const h = answers.length > 1 ? answers.shift() : answers[0];
      h?.(r, res);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(undefined)));
  const addr = /** @type {import("node:net").AddressInfo} */ (server.address());
  base = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(() => r(undefined)));
});

/** @param {Partial<import("../src/types.js").ClientOptions>} [o] */
function client(o = {}) {
  const sleep = vi.fn(async (/** @type {number} */ _ms) => undefined);
  return {
    apidly: new Apidly({
      apiKey: "ak_live_SECRET123",
      baseUrl: base,
      sleep,
      ...o,
    }),
    sleep,
  };
}

describe("retries", () => {
  it("retries a GET on 503 and 429, waiting as long as retry-after says", async () => {
    answer(
      json(503, { error: { code: "no_capacity", message: "busy" } }),
      json(
        429,
        { error: { code: "rate_limited", message: "slow" } },
        { "retry-after": "2" }
      ),
      json(200, { plans: [], nextCursor: null })
    );
    const { apidly, sleep } = client();
    expect(await apidly.plans.list()).toEqual({ plans: [], nextCursor: null });
    expect(seen).toHaveLength(3);
    const [backoff, honoured] = sleep.mock.calls.map((c) => c[0]);
    // Backoff 500 ms with jitter in [0.5, 1); a server's retry-after (2 s) is the floor and jitter only adds to it.
    expect(backoff).toBeGreaterThanOrEqual(250);
    expect(backoff).toBeLessThanOrEqual(500);
    expect(honoured).toBeGreaterThanOrEqual(2000);
    expect(honoured).toBeLessThanOrEqual(2600);
  });

  it("takes maxRetries per call, replacing the client's for that call only", async () => {
    answer(json(503, { error: { code: "no_capacity", message: "busy" } }));
    const { apidly } = client({ maxRetries: 3 });
    await expect(apidly.gpus.list({}, { maxRetries: 0 })).rejects.toThrow(
      ServerError
    );
    expect(seen).toHaveLength(1);
    answer(json(503, {}));
    await expect(
      apidly.request("GET", "/gpus", { maxRetries: 1 })
    ).rejects.toThrow(ServerError);
    expect(seen).toHaveLength(2);
    answer(json(503, {}));
    await expect(apidly.gpus.list()).rejects.toThrow(ServerError);
    expect(seen).toHaveLength(4);
  });

  it("reuses one Idempotency-Key on every attempt of a create", async () => {
    answer(
      json(502, {}),
      json(504, {}),
      json(200, { deployment: { id: "dep_1" }, server: null })
    );
    const { apidly } = client();
    await apidly.servers.create({
      planId: "p",
      templateId: "t",
      label: "l",
      diskGb: 20,
    });
    const keys = seen.map((s) => s.headers["idempotency-key"]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    [403, "key_limit_reached", "key"],
    [403, "member_limit_reached", "member"],
    [403, "budget_reached", "budget"],
    [403, "hard_limit_reached", "spending"],
    [403, "child_limit_reached", "child"],
    [402, "insufficient_balance", "balance"],
  ])(
    "never retries %i %s and explains the limit",
    async (status, code, kind) => {
      answer(json(status, { error: { code, message: "Refused" } }));
      const { apidly, sleep } = client();
      // A GET-style idempotent read path and a launch both must stop after one attempt.
      const err = await apidly.servers
        .create(
          { planId: "p", templateId: "t", label: "l", diskGb: 10 },
          { idempotencyKey: "k1" }
        )
        .catch((/** @type {any} */ e) => e);
      expect(seen).toHaveLength(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(isLimitError(err)).toBe(true);
      expect(err.isLimit).toBe(true);
      expect(err.limitKind).toBe(kind);
      expect(err.code).toBe(code);
      expect(err.message).toContain("set outside the agent and the key");
      expect(err.message).toContain("Do not retry");
      expect(err.docsUrl).toBe(LIMIT_DOCS_URL);
      expect(LIMIT_DOCS_URL).toContain("/docs/agent-errors-and-retries#");
    }
  );

  it("does not flag other errors as limits and keeps a docsUrl the API sent", async () => {
    answer(
      json(403, {
        error: { code: "forbidden", message: "No", docsUrl: "https://x/y" },
      })
    );
    const { apidly } = client();
    const err = await apidly.servers.list().catch((/** @type {any} */ e) => e);
    expect(isLimitError(err)).toBe(false);
    expect(err.limitKind).toBeNull();
    expect(err.message).toBe("No");
    expect(isLimitError(new Error("x"))).toBe(false);
    answer(
      json(403, {
        error: {
          code: "key_limit_reached",
          message: "Over.",
          docsUrl: "https://x/y",
        },
      })
    );
    const e2 = await apidly.servers.list().catch((/** @type {any} */ e) => e);
    expect(e2.docsUrl).toBe("https://x/y");
  });

  it("does not retry a bare POST action", async () => {
    answer(json(503, { error: { code: "no_capacity", message: "busy" } }));
    const { apidly } = client();
    await expect(apidly.servers.start("srv_1")).rejects.toBeInstanceOf(
      ServerError
    );
    expect(seen).toHaveLength(1);
  });

  it("never retries a 429 on a write without an Idempotency-Key", async () => {
    answer(
      json(
        429,
        { error: { code: "rate_limited", message: "slow" } },
        { "retry-after": "1" }
      )
    );
    const { apidly, sleep } = client();
    const err = await apidly.servers.start("srv_1").catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.headers["idempotency-key"]).toBeUndefined();
    expect(sleep).not.toHaveBeenCalled();
  });

  it("returns a retry-after longer than 30 s to the caller instead of retrying early", async () => {
    answer(
      json(
        429,
        { error: { code: "rate_limited", message: "slow" } },
        { "retry-after": "60" }
      )
    );
    const { apidly, sleep } = client();
    const err = await apidly.plans.list().catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.retryAfter).toBe(60);
    expect(seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("waits out 409 idempotency_in_progress with the same key, then gets the first attempt's answer", async () => {
    answer(
      json(
        409,
        {
          error: {
            code: "idempotency_in_progress",
            message:
              "A request with this Idempotency-Key is still being processed.",
          },
        },
        { "retry-after": "2" }
      ),
      json(200, { deployment: { id: "dep_1" }, server: null })
    );
    const { apidly, sleep } = client();
    await apidly.servers.create({
      planId: "pl_1",
      templateId: "t",
      label: "l",
      diskGb: 20,
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]?.headers["idempotency-key"]).toBe(
      seen[0]?.headers["idempotency-key"]
    );
    const waited = sleep.mock.calls[0]?.[0] ?? 0;
    expect(waited).toBeGreaterThanOrEqual(2000);
    expect(waited).toBeLessThanOrEqual(2600);
  });

  it("never retries 409 already_done (a secret-returning create that went through) and keeps the request id", async () => {
    answer(
      json(
        409,
        {
          error: {
            code: "already_done",
            message:
              "This request already went through and made a key whose secret is shown only once.",
            requestId: "req_ad",
          },
        },
        { "x-request-id": "req_ad" }
      )
    );
    const { apidly, sleep } = client();
    const err = await apidly.apiKeys
      .create({ name: "ci" })
      .catch((/** @type {any} */ e) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect(err.code).toBe("already_done");
    expect(err.requestId).toBe("req_ad");
    expect(String(err)).toContain("request req_ad");
    expect(seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("reads retry-after as an HTTP date", () => {
    const now = Date.parse("2026-11-23T10:00:00Z");
    expect(retryAfterSeconds("Mon, 23 Nov 2026 10:00:05 GMT", now)).toBe(5);
    expect(retryAfterSeconds("Mon, 23 Nov 2026 09:00:00 GMT", now)).toBeNull();
    expect(retryAfterSeconds("3", now)).toBe(3);
    expect(retryAfterSeconds("0", now)).toBeNull();
    expect(retryAfterSeconds("soon", now)).toBeNull();
    expect(retryAfterSeconds(null, now)).toBeNull();
  });
});

describe("error details", () => {
  it("exposes code, message, request id, details (unmet) and retry-after", async () => {
    answer(
      json(
        409,
        {
          error: {
            code: "constraint_unavailable",
            message: "No host has 64 GB of RAM.",
            requestId: "req_9",
            unmet: ["minRamGb", "staticIp"],
          },
        },
        { "x-request-id": "req_9" }
      )
    );
    const { apidly } = client();
    const err = await apidly.plans.list().catch((e) => e);
    expect(err.code).toBe("constraint_unavailable");
    expect(err.message).toBe("No host has 64 GB of RAM.");
    expect(err.requestId).toBe("req_9");
    expect(err.details).toEqual({ unmet: ["minRamGb", "staticIp"] });
  });

  it("has details null when the answer carries no extra members", async () => {
    answer(json(404, { error: { code: "not_found", message: "x" } }));
    const err = await client()
      .apidly.plans.list()
      .catch((e) => e);
    expect(err.details).toBeNull();
  });

  it("retries a GET on a 500 and never a POST without a key", async () => {
    answer(
      json(500, { error: { code: "internal", message: "x" } }),
      json(200, { plans: [], nextCursor: null })
    );
    const { apidly } = client();
    await apidly.plans.list();
    expect(seen).toHaveLength(2);
    answer(json(500, { error: { code: "internal", message: "x" } }));
    await expect(apidly.servers.start("srv_1")).rejects.toBeInstanceOf(
      ServerError
    );
    expect(seen).toHaveLength(1);
  });

  it("says how long it waited when the API never answers", async () => {
    answer(() => undefined);
    const err = await client({ timeoutMs: 50, maxRetries: 0 })
      .apidly.gpus.list()
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.message).toMatch(/No answer from .* within 0\.05 seconds/);
  });

  it("names the address when it cannot be reached", async () => {
    const err = await new Apidly({
      apiKey: "k",
      baseUrl: "http://127.0.0.1:1",
      maxRetries: 0,
    }).gpus
      .list()
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.message).toContain("Could not reach http://127.0.0.1:1");
  });
});

describe("timeouts and cut answers", () => {
  it("times out each attempt, retries a GET, then throws ConnectionError", async () => {
    answer(() => undefined); // never answers
    const { apidly, sleep } = client({ timeoutMs: 50, maxRetries: 1 });
    const err = await apidly.gpus.list().catch((e) => e);
    expect(err).toBeInstanceOf(ConnectionError);
    expect(seen).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("treats an answer cut in the middle of the body as a connection error and retries", async () => {
    answer(
      (_req, res) => {
        res.writeHead(200, {
          "content-type": "application/json",
          "content-length": "100",
        });
        res.write('{"gpus": [');
        setTimeout(() => res.socket?.destroy(), 5);
      },
      json(200, { gpus: [], nextCursor: null })
    );
    const { apidly } = client();
    expect(await apidly.gpus.list()).toEqual({ gpus: [], nextCursor: null });
    expect(seen).toHaveLength(2);
  });

  it("a caller's abort signal stops the call without retrying", async () => {
    const ctl = new AbortController();
    // Aborted once the server holds the request (never answered), not after a wall-clock delay: under load a 20 ms
    // timer could fire before the request was sent, and the "exactly one request" check then saw none.
    answer(() => ctl.abort());
    const { apidly } = client();
    await expect(
      apidly.gpus.list({}, { signal: ctl.signal })
    ).rejects.toThrow();
    expect(seen).toHaveLength(1);
  });

  it("works on a runtime without AbortSignal.any, AbortSignal.timeout or crypto.randomUUID", async () => {
    const S = /** @type {any} */ (AbortSignal);
    const any = S.any;
    const timeout = S.timeout;
    S.any = undefined;
    S.timeout = undefined;
    vi.stubGlobal("crypto", undefined);
    try {
      answer(
        () => undefined,
        json(200, { deployment: { id: "dep_1" }, server: null })
      );
      const { apidly } = client({ timeoutMs: 50 });
      await apidly.servers.create({
        planId: "p",
        templateId: "t",
        label: "l",
        diskGb: 20,
      });
      expect(seen).toHaveLength(2);
      const key = String(seen[0]?.headers["idempotency-key"]);
      expect(key).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
      expect(seen[1]?.headers["idempotency-key"]).toBe(key);
    } finally {
      S.any = any;
      S.timeout = timeout;
      vi.unstubAllGlobals();
    }
  });

  it("calls fetch unbound, as a browser's or a worker's fetch requires", async () => {
    answer(json(200, { gpus: [], nextCursor: null }));
    /** @type {unknown[]} */
    const thisValues = [];
    const strictFetch = /** @type {typeof fetch} */ (
      /** @this {unknown} */
      function (/** @type {any} */ url, /** @type {any} */ init) {
        thisValues.push(this);
        return fetch(url, init);
      }
    );
    const { apidly } = client({ fetch: strictFetch });
    await apidly.gpus.list();
    expect(thisValues).toEqual([undefined]);
  });
});

describe("pagination", () => {
  it("iter walks every page and stops on a repeated cursor", async () => {
    answer(
      json(200, { gpus: [{ gpuModel: "A" }], nextCursor: "c1" }),
      json(200, { gpus: [{ gpuModel: "B" }], nextCursor: null })
    );
    const { apidly } = client();
    const out = [];
    for await (const g of apidly.gpus.iter({ limit: 1 })) {
      out.push(g.gpuModel);
    }
    expect(out).toEqual(["A", "B"]);
    expect(new URL(seen[1]?.url ?? "", base).searchParams.get("cursor")).toBe(
      "c1"
    );

    answer(json(200, { gpus: [{ gpuModel: "A" }], nextCursor: "same" }));
    const loop = async () => {
      for await (const _ of apidly.gpus.iter()) {
        // drain
      }
    };
    await expect(loop()).rejects.toBeInstanceOf(ApidlyError);
    expect(seen).toHaveLength(2);
  });
});

describe("errors and secrets", () => {
  it("errors carry status, code and request id, and never the key", async () => {
    answer(
      json(
        404,
        { error: { code: "not_found", message: "No such server." } },
        { "x-request-id": "req_9" }
      )
    );
    const { apidly } = client();
    const err = await apidly.servers.get("srv_x").catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundError);
    expect([err.status, err.code, err.requestId]).toEqual([
      404,
      "not_found",
      "req_9",
    ]);
    expect(seen[0]?.headers.authorization).toBe("Bearer ak_live_SECRET123");
    for (const text of [
      String(err),
      err.stack,
      inspect(err),
      JSON.stringify(err),
    ]) {
      expect(text).not.toContain("SECRET123");
    }
  });

  it("a revoked or refused key (401) is not retried, and a printed error names code, status and request id", async () => {
    answer(
      json(
        401,
        {
          error: {
            code: "unauthenticated",
            message: "This API key is not valid.",
          },
        },
        {
          "x-request-id": "req_401",
          "www-authenticate": 'Bearer realm="apidly"',
        }
      )
    );
    const { apidly, sleep } = client();
    const err = await apidly.servers.list().catch((e) => e);
    expect(err).toBeInstanceOf(AuthenticationError);
    expect(seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    // `message` stays the API's sentence; the printed forms add what support asks for.
    expect(err.message).toBe("This API key is not valid.");
    const printed =
      "AuthenticationError: This API key is not valid. (unauthenticated, HTTP 401, request req_401)";
    expect(String(err)).toBe(printed);
    expect(err.stack.split("\n")[0]).toBe(printed);
    expect(inspect(err)).toContain("request req_401");
  });

  it("a 400 invalid_json is a ValidationError and is not retried", async () => {
    answer(
      json(400, {
        error: {
          code: "invalid_json",
          message: "The request body is not valid JSON.",
          requestId: "req_400",
        },
      })
    );
    const { apidly, sleep } = client();
    const err = await apidly.servers.list().catch((e) => e);
    expect(err).toBeInstanceOf(ValidationError);
    expect([err.code, err.requestId]).toEqual(["invalid_json", "req_400"]);
    expect(String(err)).toContain("(invalid_json, HTTP 400, request req_400)");
    expect(seen).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("a logged or serialised client does not show the key, which stays readable", () => {
    const { apidly } = client();
    expect(apidly.apiKey).toBe("ak_live_SECRET123");
    expect(inspect(apidly, { depth: 1 })).not.toContain("SECRET123");
    expect(JSON.stringify(apidly)).not.toContain("SECRET123");
    expect(Object.keys(apidly)).not.toContain("apiKey");
  });

  it("an answer without our envelope says what to do for its kind of status", async () => {
    const { apidly } = client({ maxRetries: 0 });
    for (const [status, needle, absent] of /** @type {const} */ ([
      [401, "API key", "Retry in a moment"],
      [403, "scope", "Retry in a moment"],
      [400, "Check the request", "Retry in a moment"],
      [503, "Retry in a moment", ""],
    ])) {
      answer(json(status, {}));
      const err = await apidly.me().catch((e) => e);
      expect(err.message, String(status)).toContain(needle);
      if (absent) {
        expect(err.message).not.toContain(absent);
      }
    }
  });

  it("a success that is not JSON is refused with the address, not returned as null", async () => {
    const { apidly } = client({ maxRetries: 0 });
    answer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<html>Sign in to the Wi-Fi</html>");
    });
    const err = await apidly.me().catch((e) => e);
    expect(err).toBeInstanceOf(ApidlyError);
    expect(err.message).toContain("not JSON");
    expect(err.message).toContain(base);
    expect(err.message).not.toContain("Wi-Fi");
  });

  it("a connection error names the address, not the key", async () => {
    const { apidly } = client({ baseUrl: "http://127.0.0.1:9", maxRetries: 0 });
    const err = await apidly.me().catch((e) => e);
    expect(err).toBeInstanceOf(ConnectionError);
    expect(err.message).toContain("127.0.0.1:9");
    expect(inspect(err)).not.toContain("SECRET123");
  });
});
