import { describe, expect, it, vi } from "vitest";
import {
  Apidly,
  ConnectionError,
  NotFoundError,
  ServerError,
} from "../src/index.js";

const frame = (
  /** @type {string} */ event,
  /** @type {unknown} */ data,
  /** @type {string} */ /*optional*/ id = ""
) =>
  `${id ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** @param {(string | Response)[]} answers one per connection; the last repeats */
function make(answers) {
  let n = 0;
  const calls = /** @type {any[]} */ ([]);
  const fetch = vi.fn(
    async (/** @type {any} */ url, /** @type {any} */ init) => {
      calls.push({ url: new URL(String(url)), headers: init.headers });
      const a = answers[Math.min(n++, answers.length - 1)];
      return typeof a === "string"
        ? new Response(a, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          })
        : /** @type {Response} */ (a);
    }
  );
  const sleeps = /** @type {number[]} */ ([]);
  const c = new Apidly({
    apiKey: "k",
    baseUrl: "https://t.test",
    fetch: /** @type {typeof globalThis.fetch} */ (
      /** @type {unknown} */ (fetch)
    ),
    sleep: async (/** @type {number} */ ms) => {
      sleeps.push(ms);
    },
  });
  return { c, calls, sleeps };
}

const w = (/** @type {Record<string, unknown>} */ over = {}) => ({
  id: "ins_1",
  status: "running",
  ready: true,
  ...over,
});

describe("endpoints.watchWorkers", () => {
  it("yields the snapshot, then one item per worker change, skipping heartbeats", async () => {
    const { c, calls } = make([
      `retry: 3000\n\n${frame("snapshot", { workers: [w()] }, "a-1")}: heartbeat\n\n${frame(
        "worker",
        { change: "updated", worker: w({ ready: false }) },
        "a-2"
      )}`,
    ]);
    const got = [];
    for await (const ev of c.endpoints.watchWorkers("ep_1")) {
      got.push(ev);
      if (got.length === 2) {
        break;
      }
    }
    expect(got).toEqual([
      { type: "snapshot", workers: [w()] },
      { type: "worker", change: "updated", worker: w({ ready: false }) },
    ]);
    expect(calls[0].url.pathname).toBe("/api/v1/endpoints/ep_1/workers/stream");
    expect(calls[0].headers).toMatchObject({
      accept: "text/event-stream",
      authorization: "Bearer k",
    });
  });

  it("opens the stream again after the server ends it, sending Last-Event-ID", async () => {
    const { c, calls, sleeps } = make([
      frame("snapshot", { workers: [w()] }, "a-1") +
        frame("end", { reason: "max_duration" }),
      frame("snapshot", { workers: [w({ id: "ins_2" })] }, "b-1"),
    ]);
    const got = [];
    for await (const ev of c.endpoints.watchWorkers("ep_1")) {
      got.push(ev);
      if (got.length === 2) {
        break;
      }
    }
    expect(calls).toHaveLength(2);
    expect(calls[1].headers["last-event-id"]).toBe("a-1");
    expect(sleeps).toEqual([3000]);
    expect(got[1]).toMatchObject({ type: "snapshot" });
  });

  it("throws the API's error for an unknown endpoint and does not retry it", async () => {
    const { c, calls } = make([
      new Response(
        JSON.stringify({
          error: { code: "not_found", message: "Endpoint not found." },
        }),
        { status: 404 }
      ),
    ]);
    await expect(
      (async () => {
        for await (const _ of c.endpoints.watchWorkers("nope")) {
          // nothing
        }
      })()
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(calls).toHaveLength(1);
  });

  it("retries a busy server and stops when the signal aborts", async () => {
    const ctl = new AbortController();
    const { c, calls } = make([
      new Response(
        JSON.stringify({ error: { code: "unavailable", message: "later" } }),
        { status: 503 }
      ),
      frame("snapshot", { workers: [] }, "a-1"),
    ]);
    const got = [];
    for await (const ev of c.endpoints.watchWorkers("ep_1", {
      signal: ctl.signal,
    })) {
      got.push(ev);
      ctl.abort();
    }
    expect(got).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it("backs off, then gives up, when every connection ends in an error before a snapshot", async () => {
    const { c, calls, sleeps } = make([
      frame("error", { code: "internal", message: "The stream stopped." }),
    ]);
    const run = (async () => {
      for await (const _ of c.endpoints.watchWorkers("ep_1")) {
        // nothing arrives
      }
    })();
    await expect(run).rejects.toBeInstanceOf(ServerError);
    expect(calls).toHaveLength(5);
    expect(sleeps).toEqual([6000, 12_000, 24_000, 30_000]);
  });

  it("starts the backoff over once a connection delivers a snapshot", async () => {
    const ctl = new AbortController();
    const err = frame("error", { code: "internal", message: "x" });
    const { c, sleeps } = make([
      err,
      err,
      frame("snapshot", { workers: [] }, "a-1"),
      err,
      frame("snapshot", { workers: [] }, "a-2"),
    ]);
    let snaps = 0;
    for await (const _ of c.endpoints.watchWorkers("ep_1", {
      signal: ctl.signal,
    })) {
      snaps += 1;
      if (snaps === 2) {
        ctl.abort();
      }
    }
    expect(sleeps).toEqual([6000, 12_000, 3000, 6000]);
  });

  it("gives up on a connection attempt that gets no answer within the timeout", async () => {
    /** @type {any[]} */
    const signals = [];
    const c = new Apidly({
      apiKey: "k",
      baseUrl: "https://t.test",
      timeoutMs: 20,
      fetch: /** @type {typeof globalThis.fetch} */ (
        /** @type {unknown} */ (
          (/** @type {any} */ _url, /** @type {any} */ init) => {
            signals.push(init.signal);
            return new Promise((_resolve, reject) => {
              init.signal?.addEventListener("abort", () =>
                reject(new Error("aborted"))
              );
            });
          }
        )
      ),
      sleep: async () => undefined,
    });
    const run = (async () => {
      for await (const _ of c.endpoints.watchWorkers("ep_1")) {
        // nothing arrives
      }
    })();
    await expect(run).rejects.toBeInstanceOf(ConnectionError);
    expect(signals).toHaveLength(5);
  }, 5000);
});
