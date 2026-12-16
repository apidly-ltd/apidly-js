import { describe, expect, it, vi } from "vitest";
import { Apidly, FunctionError } from "../src/index.js";

/**
 * A fetch stub that records each call and answers from a list (the last answer repeats).
 * @param {Array<{ status?: number, body?: unknown }>} answers
 */
function make(answers = [{ body: {} }]) {
  const calls = /** @type {any[]} */ ([]);
  const list = [...answers];
  const fetch = vi.fn(
    async (/** @type {any} */ url, /** @type {any} */ init) => {
      calls.push({
        method: init.method,
        url: new URL(String(url)),
        body: init.body ? JSON.parse(init.body) : undefined,
        headers: init.headers,
      });
      const r = list.length > 1 ? list.shift() : list[0];
      return new Response(JSON.stringify(r?.body ?? {}), {
        status: r?.status ?? 200,
      });
    }
  );
  const c = new Apidly({
    apiKey: "apc_live_x",
    baseUrl: "https://t.test/api/v1/",
    fetch: /** @type {typeof globalThis.fetch} */ (
      /** @type {unknown} */ (fetch)
    ),
    sleep: async () => undefined,
  });
  return { c, calls };
}

const call = (/** @type {string} */ status, /** @type {any} */ extra = {}) => ({
  body: { call: { id: "job_1", function: "double", status, ...extra } },
});

describe("functions", () => {
  it("deploys with a random idempotency key", async () => {
    const { c, calls } = make([{ status: 201, body: { function: {} } }]);
    await c.functions.deploy({
      name: "f",
      entry: "app",
      attr: "f",
      files: { "app.py": "" },
    });
    await c.functions.deploy({
      name: "f",
      entry: "app",
      attr: "f",
      files: { "app.py": "" },
    });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url.pathname).toBe("/api/v1/functions");
    expect(calls[0].headers["idempotency-key"]).not.toBe(
      calls[1].headers["idempotency-key"]
    );
  });

  it("createCall sends args and kwargs", async () => {
    const { c, calls } = make([call("queued")]);
    await c.functions.createCall("double", { args: [2], kwargs: { k: 1 } });
    expect(calls[0].url.pathname).toBe("/api/v1/functions/double/calls");
    expect(calls[0].body).toEqual({ args: [2], kwargs: { k: 1 } });
  });

  it("getCall with waitSeconds asks the server to hold the read", async () => {
    const { c, calls } = make([call("running")]);
    await c.functions.getCall("double", "job_1", { waitSeconds: 30 });
    expect(calls[0].url.searchParams.get("waitSeconds")).toBe("30");
  });

  it("call resolves with the value", async () => {
    const { c } = make([call("queued"), call("succeeded", { value: [1, 2] })]);
    await expect(c.functions.call("double", [3])).resolves.toEqual([1, 2]);
  });

  it("call rejects with the workers exception", async () => {
    const error = { type: "ValueError", message: "nope", traceback: "Tb" };
    const { c } = make([call("queued"), call("failed", { error })]);
    const err = await c.functions.call("double", [3]).catch((e) => e);
    expect(err).toBeInstanceOf(FunctionError);
    expect(err.type).toBe("ValueError");
    expect(err.traceback).toBe("Tb");
    expect(err.callId).toBe("job_1");
  });

  it("call rejects with a code when the platform ended the call", async () => {
    const { c } = make([
      call("queued"),
      call("expired", { errorCode: "no_worker" }),
    ]);
    const err = await c.functions.call("double").catch((e) => e);
    expect(err).toBeInstanceOf(FunctionError);
    expect(err.code).toBe("no_worker");
  });

  it("lists versions and rolls back with a random idempotency key", async () => {
    const { c, calls } = make([
      { body: { versions: [{ version: 2, active: true }] } },
      { body: { function: { version: 3 } } },
      { body: { function: { version: 4 } } },
    ]);
    const v = await c.functions.versions("double");
    expect(v.versions[0].version).toBe(2);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url.pathname).toBe("/api/v1/functions/double/versions");
    await c.functions.rollback("double", 1);
    await c.functions.rollback("double", 1);
    expect(calls[1].method).toBe("POST");
    expect(calls[1].url.pathname).toBe("/api/v1/functions/double/rollback");
    expect(calls[1].body).toEqual({ version: 1 });
    expect(calls[1].headers["idempotency-key"]).not.toBe(
      calls[2].headers["idempotency-key"]
    );
    await expect(c.functions.rollback("../servers", 1)).rejects.toThrow();
  });

  it("refuses a name that would leave the path", async () => {
    const { c, calls } = make();
    await expect(c.functions.get("../servers")).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
