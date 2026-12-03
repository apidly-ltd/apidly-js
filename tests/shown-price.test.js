import { describe, expect, it } from "vitest";
import { Apidly, shownPrice } from "../src/index.js";

const quote = /** @type {any} */ ({
  totalHourlyMicros: "980000",
  consentHourlyMicros: "1200000",
  storageHourlyMicros: "40000",
  transferPriceMicrosPerGb: "20000",
});

/** @param {{ status: number, body: unknown }} answer */
function client(answer) {
  /** @type {{ url: URL, body: any, key: string | null }[]} */
  const calls = [];
  const c = new Apidly({
    apiKey: "apc_live_test",
    fetch: /** @type {any} */ (
      async (/** @type {any} */ url, /** @type {any} */ init) => {
        calls.push({
          url: new URL(String(url)),
          body: JSON.parse(init.body),
          key: new Headers(init.headers).get("idempotency-key"),
        });
        return new Response(JSON.stringify(answer.body), {
          status: answer.status,
        });
      }
    ),
  });
  return { c, calls };
}

describe("the price a launch was shown at", () => {
  it("turns an estimate into the request's fields", () => {
    expect(shownPrice(quote)).toEqual({
      shownHourlyMicros: "980000",
      shownMaxHourlyMicros: "1200000",
      shownStorageHourlyMicros: "40000",
      shownTransferMicrosPerGb: "20000",
    });
    expect(
      shownPrice({ ...quote, consentHourlyMicros: null }).shownMaxHourlyMicros
    ).toBe("980000");
  });

  it("prices a copy and a repeated request without creating them", async () => {
    const { c, calls } = client({ status: 200, body: { dryRun: true, quote } });
    expect((await c.servers.estimateClone("ins_1")).quote).toEqual(quote);
    await c.deployments.estimateLaunchAgain("dep_1", { label: "b" });
    expect(calls.map((x) => x.url.pathname)).toEqual([
      "/api/v1/servers/ins_1/clone",
      "/api/v1/deployments/dep_1/launch-again",
    ]);
    expect(calls.map((x) => x.url.searchParams.get("dryRun"))).toEqual([
      "1",
      "1",
    ]);
    expect(calls.map((x) => x.key)).toEqual([null, null]);
    // An older API ignores the query and would launch for real; it refuses a field it does not know.
    expect(calls.map((x) => x.body)).toEqual([
      { shownHourlyMicros: "999999999999999" },
      { shownHourlyMicros: "999999999999999", label: "b" },
    ]);
  });

  it("a higher price rejects with both prices", async () => {
    const { c, calls } = client({
      status: 409,
      body: {
        error: {
          code: "price_changed",
          message: "The price changed.",
          shownPrice: { hourlyMicros: "980000" },
          currentPrice: { hourlyMicros: "990000" },
        },
      },
    });
    await expect(
      c.servers.clone("ins_1", shownPrice(quote))
    ).rejects.toMatchObject({
      name: "ConflictError",
      code: "price_changed",
      details: { currentPrice: { hourlyMicros: "990000" } },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body.shownHourlyMicros).toBe("980000");
  });
});
