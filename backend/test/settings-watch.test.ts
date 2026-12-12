import { describe, expect, it } from "vitest";
import type { ChainUtxo } from "../src/chain/types.js";
import { SettingsWatch, type DecodeSettings } from "../src/settings-watch.js";
import { deployment } from "./fakes.js";

const utxo = (txHash: string): ChainUtxo => ({
  input: { txHash, outputIndex: 0 },
  output: { address: "addr_test1settings", amount: [{ unit: "lovelace", quantity: "2000000" }] },
});

/** Decodes "p…" as paused, "r…" as running and anything else as not Settings. */
const decode: DecodeSettings = (u) =>
  u.input.txHash.startsWith("p")
    ? { paused: true }
    : u.input.txHash.startsWith("r")
      ? { paused: false }
      : null;

const watch = (utxos: () => Promise<ChainUtxo[]>, dep: typeof deployment | null = deployment) =>
  new SettingsWatch({ scriptUtxos: utxos }, () => dep, decode);

describe("SettingsWatch (LC-15)", () => {
  it("is unknown before the first read", () => {
    expect(watch(() => Promise.resolve([])).paused()).toBeNull();
  });

  it("reads paused and running from the one Settings UTxO, ignoring other outputs", async () => {
    let utxos = [utxo("x1"), utxo("p1")];
    const w = watch(() => Promise.resolve(utxos));
    expect(await w.refresh()).toBe("ok");
    expect(w.paused()).toBe(true);
    utxos = [utxo("r2")];
    expect(await w.refresh()).toBe("ok");
    expect(w.paused()).toBe(false);
  });

  it.each([
    ["no Settings UTxO", [utxo("x1")]],
    ["two Settings UTxOs", [utxo("p1"), utxo("r1")]],
  ])("is unknown with %s", async (_label, utxos) => {
    const w = watch(() => Promise.resolve(utxos));
    expect(await w.refresh()).toBe("empty");
    expect(w.paused()).toBeNull();
  });

  it("is unknown without a deployment, and asks nothing", async () => {
    let asked = false;
    const w = watch(() => {
      asked = true;
      return Promise.resolve([]);
    }, null);
    expect(await w.refresh()).toBe("empty");
    expect(w.paused()).toBeNull();
    expect(asked).toBe(false);
  });

  it("keeps the last known flag when the chain fails", async () => {
    let fail = false;
    const w = watch(() =>
      fail ? Promise.reject(new Error("down")) : Promise.resolve([utxo("p1")]),
    );
    await w.refresh();
    fail = true;
    await expect(w.refresh()).rejects.toThrow("down");
    expect(w.paused()).toBe(true);
  });
});
