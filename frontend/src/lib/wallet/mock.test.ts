import { describe, expect, it, vi } from "vitest";
import { fundsOf } from "./funds";
import { mockAdapters, mockWallet } from "./mock";

const UNIT = "ab".repeat(28) + "7455534443";

describe("the dev-mock wallet", () => {
  it("holds the spec's example balance, with a collateral coin", async () => {
    const w = mockWallet(UNIT);
    const funds = fundsOf(await w.getUtxos(), UNIT);
    expect(funds.spendableLovelace).toBe(4_120_000_000n);
    expect(funds.principal).toBe(2_000_000_000n);
    expect(funds.hasCollateral).toBe(true);
    expect(await w.getCollateral()).toBeDefined();
  });

  it("signs after a pause, like a wallet prompt", async () => {
    vi.useFakeTimers();
    const signed = mockWallet(UNIT, 10, 0, 1_000).signTx("84a0");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await signed).toBe("84a000");
    vi.useRealTimers();
  });

  it("is one pre-authorised adapter", async () => {
    const [a] = mockAdapters(UNIT);
    expect(a?.name).toBe("Mock wallet");
    expect(await a?.isEnabled?.()).toBe(true);
    expect((await a?.connect())?.address).toMatch(/^addr_test1/);
  });
});
