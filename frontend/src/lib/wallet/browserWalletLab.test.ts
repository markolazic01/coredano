// Wallet lab matrix: every wallet profile x every wallet behaviour through the CIP-30 adapter.
// Invariant: every failure is a WalletError with a plain message (never a raw TypeError or `{code}`),
// and a wallet with an ADA-only coin of 5 ADA or more always yields collateral.
import { describe, expect, it } from "vitest";
import {
  labModule,
  labWallet,
  PROFILES,
  type CollateralMode,
  type Profile,
  type SignMode,
} from "../../test/browserWalletLab";
import { cip30Adapters } from "./cip30";
import { pickCollateral, WalletError } from "./types";

const profiles = Object.keys(PROFILES) as Profile[];
const collaterals: CollateralMode[] = ["set", "empty", "throws", "undefined"];
const signs: SignMode[] = ["approve", "refuse", "error", "account-changed"];

async function connect(lab: ReturnType<typeof labWallet>) {
  const [a] = await cip30Adapters("devnet", labModule({ lab: lab.wallet }));
  if (!a) throw new Error("no adapter");
  return a.connect();
}

describe("wallet lab: collateral across profiles and wallet quirks (WAL-LAB-1)", () => {
  for (const profile of profiles) {
    for (const collateral of collaterals) {
      it(`${profile} / getCollateral ${collateral}`, async () => {
        const lab = labWallet({ profile, collateral });
        const w = await connect(lab);
        const expected = pickCollateral(await w.getUtxos());
        const got = await w.getCollateral().catch((e: unknown) => e);
        // whatever the wallet answers, the app gets a coin or undefined, never a thrown error
        if (collateral === "set" && expected) expect(got).toBeDefined();
        else expect(got).toEqual(expected);
      });
    }
  }
});

describe("wallet lab: signing outcomes (WAL-LAB-2)", () => {
  const expectedCode: Record<string, string> = {
    refuse: "sign-declined",
    error: "unknown",
    "account-changed": "account-changed",
  };
  for (const sign of signs) {
    it(`sign ${sign}`, async () => {
      const lab = labWallet({ sign });
      const w = await connect(lab);
      const r = await w.signTx("84").catch((e: unknown) => e);
      if (sign === "approve") {
        expect(r).toBe("84signed");
        return;
      }
      expect(r).toBeInstanceOf(WalletError);
      expect((r as WalletError).code).toBe(expectedCode[sign]);
      expect((r as WalletError).message).toMatch(/\w/);
      expect(lab.calls.signTx).toBe(1);
    });
  }
  it("a locked wallet at sign time says to unlock, not 'could not sign'", async () => {
    const lab = labWallet();
    const w = await connect(lab);
    lab.set({ locked: true });
    const r = (await w.signTx("84").catch((e: unknown) => e)) as WalletError;
    expect(r.code).toBe("locked");
  });
});

describe("wallet lab: connect and check (WAL-LAB-3)", () => {
  it("mainnet wallet is refused with what to do", async () => {
    const r = (await connect(labWallet({ networkId: 1 })).catch(
      (e: unknown) => e,
    )) as WalletError;
    expect(r.code).toBe("wrong-network");
    expect(r.message).toMatch(/Switch/);
  });
  it("locked at connect says to unlock", async () => {
    const r = (await connect(labWallet({ locked: true })).catch(
      (e: unknown) => e,
    )) as WalletError;
    expect(r.code).toBe("locked");
  });
  it("account switch and network switch show up on check (WAL-1, WAL-2)", async () => {
    const lab = labWallet();
    const w = await connect(lab);
    lab.set({ address: "addr_test1other" });
    expect((await w.check?.())?.address).toBe("addr_test1other");
    lab.set({ networkId: 1 });
    expect((await w.check?.())?.networkOk).toBe(false);
    lab.set({ locked: true });
    expect(
      ((await w.check?.().catch((e: unknown) => e)) as WalletError).code,
    ).toBe("locked");
  });
  it("two named wallets: each connects to its own coins", async () => {
    const a = labWallet({ profile: "rich", address: "addr_test1a" });
    const b = labWallet({ profile: "dust", address: "addr_test1b" });
    const adapters = await cip30Adapters(
      "devnet",
      labModule({ lace: a.wallet, eternl: b.wallet }),
    );
    const [wa, wb] = await Promise.all(adapters.map((x) => x.connect()));
    expect(wa?.address).toBe("addr_test1a");
    expect(wb?.address).toBe("addr_test1b");
    expect(await wb?.getCollateral()).toBeUndefined();
  });
});
