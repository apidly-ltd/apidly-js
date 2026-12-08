// getSpendStatus(): the budget check in one call, same shape as the MCP tool get_spend_status (numbers plus micros).
import { describe, expect, it, vi } from "vitest";
import { Apidly } from "../src/index.js";

/** @param {Record<string, [number, unknown] | unknown>} routes */
function make(routes) {
  /** @type {string[]} */
  const calls = [];
  const fetch = vi.fn(
    async (/** @type {string} */ url, /** @type {any} */ init) => {
      const u = new URL(String(url));
      const method = init?.method ?? "GET";
      calls.push(`${method} ${u.pathname}`);
      const hit = /** @type {any} */ (routes)[`${method} ${u.pathname}`];
      const [status, body] =
        hit === undefined
          ? [404, { error: { code: "not_found", message: "no" } }]
          : Array.isArray(hit)
            ? hit
            : [200, hit];
      return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
  );
  const c = new Apidly({
    apiKey: "apidly_test_key",
    baseUrl: "https://api.test",
    fetch: /** @type {any} */ (fetch),
    maxRetries: 0,
  });
  return { c, calls };
}

const me = (/** @type {any} */ key, /** @type {any} */ extra = {}) => ({
  org: { id: "org_1", name: "Acme" },
  key: {
    id: "key_1",
    name: "agent",
    prefix: "apidly_ab",
    scope: "full",
    permissions: ["servers.create"],
    expiresAt: null,
    ...key,
  },
  balance: {
    balanceMicros: "42000000",
    monthToDateMicros: "7500000",
    runwayHours: 30,
  },
  ...extra,
});
const budget = {
  status: {
    month: "2026-12",
    level: "ok",
    percent: 25,
    hardStop: true,
    spentMicros: "25000000",
    budgetMicros: "100000000",
  },
};

describe("getSpendStatus", () => {
  it("returns key, member, budget and balance as numbers plus micros, reading only", async () => {
    const { c, calls } = make({
      "GET /api/v1/me": me(
        { monthlyLimitMicros: "20000000", monthToDateMicros: "5250000" },
        { member: { monthlyLimitMicros: null, monthToDateMicros: "9000000" } }
      ),
      "GET /api/v1/budget/status": budget,
    });
    const s = await c.getSpendStatus();
    expect(s.key.monthlyLimit).toEqual({
      known: true,
      limitUsd: 20,
      limitMicros: "20000000",
      usedUsd: 5.25,
      usedMicros: "5250000",
      leftUsd: 14.75,
      leftMicros: "14750000",
      reached: false,
    });
    expect(s.member.monthlyLimit).toMatchObject({
      known: true,
      limitUsd: null,
      usedUsd: 9,
      leftUsd: null,
      reached: null,
    });
    expect(s.organization.monthlyBudget).toMatchObject({
      known: true,
      limitUsd: 100,
      leftUsd: 75,
      stopsServersAtBudget: true,
      level: "ok",
      month: "2026-12",
    });
    expect(s.organization).toMatchObject({
      balanceUsd: 42,
      balanceMicros: "42000000",
      monthToDateUsd: 7.5,
    });
    expect(s.key.scope).toBe("full");
    expect(s.note).toContain(
      "once a limit is reached, new launches are refused"
    );
    expect(calls.every((x) => x.startsWith("GET "))).toBe(true);
  });

  it("clamps left to zero and marks a reached limit", async () => {
    const { c } = make({
      "GET /api/v1/me": me({
        monthlyLimitMicros: "1000000",
        monthToDateMicros: "1200000",
      }),
      "GET /api/v1/budget/status": budget,
    });
    const s = await c.getSpendStatus();
    expect(s.key.monthlyLimit).toMatchObject({
      leftUsd: 0,
      leftMicros: "0",
      reached: true,
    });
  });

  it("says unknown, not unlimited, when the key may not read a part", async () => {
    const { c } = make({
      "GET /api/v1/me": me({}),
      "GET /api/v1/budget/status": [
        403,
        { error: { code: "forbidden", message: "needs billing.view" } },
      ],
    });
    const s = await c.getSpendStatus();
    expect(s.key.monthlyLimit.known).toBe(false);
    expect(s.member.monthlyLimit.known).toBe(false);
    expect(s.organization.monthlyBudget).toEqual({
      known: false,
      reason: "this key may not read it",
    });
  });

  it("reads a missing budget field as unknown and an explicit null as no budget (r49)", async () => {
    const missing = make({
      "GET /api/v1/me": me({}),
      "GET /api/v1/budget/status": { status: { month: "2026-12" } },
    });
    expect(
      (await missing.c.getSpendStatus()).organization.monthlyBudget
    ).toEqual({ known: false, reason: "the API did not report the budget" });
    const none = make({
      "GET /api/v1/me": me({}),
      "GET /api/v1/budget/status": {
        status: { month: "2026-12", budgetMicros: null, spentMicros: "5" },
      },
    });
    expect(
      (await none.c.getSpendStatus()).organization.monthlyBudget
    ).toMatchObject({ known: true, limitUsd: null, leftUsd: null });
  });

  it("passes other errors through", async () => {
    const { c } = make({
      "GET /api/v1/me": me({}),
      "GET /api/v1/budget/status": [
        500,
        { error: { code: "internal", message: "x" } },
      ],
    });
    await expect(c.getSpendStatus()).rejects.toMatchObject({ status: 500 });
  });
});
