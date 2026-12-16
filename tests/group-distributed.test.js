import { describe, expect, it } from "vitest";
import { Apidly } from "../src/index.js";

const distributed = {
  common: {
    MASTER_ADDR: "h0",
    MASTER_PORT: "29500",
    WORLD_SIZE: "2",
    NNODES: "2",
  },
  ready: true,
  note: null,
  nodes: [0, 1].map((rank) => ({
    id: `srv_${rank}`,
    label: `n${rank}`,
    status: "running",
    host: `h${rank}`,
    rank,
    env: { MASTER_ADDR: "h0", NODE_RANK: String(rank) },
  })),
};

function client() {
  const f = async () =>
    new Response(JSON.stringify({ group: { id: "grp_1" }, distributed }), {
      status: 200,
    });
  return new Apidly({
    apiKey: "apc_live_x",
    baseUrl: "https://t.test/api/v1/",
    fetch: /** @type {any} */ (f),
    sleep: async () => undefined,
  });
}

describe("groups.distributedEnv", () => {
  it("returns the block, or one rank", async () => {
    const c = client();
    expect((await c.groups.distributedEnv("grp_1")).nodes).toHaveLength(2);
    expect(
      (await c.groups.distributedEnv("grp_1", { node: 1 })).nodes[0].rank
    ).toBe(1);
  });
  it("renders export lines", async () => {
    const c = client();
    expect(
      await c.groups.distributedEnv("grp_1", { node: 1, format: "exports" })
    ).toBe("export MASTER_ADDR=h0\nexport NODE_RANK=1");
    expect(
      await c.groups.distributedEnv("grp_1", { format: "exports" })
    ).toContain("# rank 0\n");
  });
  it("refuses an unknown rank", async () => {
    await expect(
      client().groups.distributedEnv("grp_1", { node: 5 })
    ).rejects.toThrow(RangeError);
  });
});
