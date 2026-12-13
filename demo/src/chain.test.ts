// DM-CHN-*: pure helpers of the devnet plumbing.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { UTxO } from "@meshsdk/core";

import {
  ensureCollateral,
  parseDotenv,
  pickCollateral,
  signerWords,
  topup,
  whenDue,
} from "./chain.js";

const utxo = (
  lovelace: bigint,
  extra: { unit: string; quantity: string }[] = [],
  ix = 0,
): UTxO => ({
  input: { txHash: "aa".repeat(32), outputIndex: ix },
  output: {
    address: "addr_test1x",
    amount: [{ unit: "lovelace", quantity: lovelace.toString() }, ...extra],
  },
});

const words12 = "abandon ".repeat(11) + "about";

void describe("devnet plumbing", () => {
  void it("DM-CHN-01 passes: the smallest pure-ADA UTxO of 5 to 100 ADA is the collateral", () => {
    const pick = pickCollateral([
      utxo(50_000_000n, [], 0),
      utxo(20_000_000n, [], 1),
      utxo(500_000_000n, [], 2),
    ]);
    assert.equal(pick?.input.outputIndex, 1);
  });

  void it("DM-CHN-01 fails: tokens, under 5 ADA or over 100 ADA never serve as collateral", () => {
    const token = [{ unit: "ff".repeat(28), quantity: "1" }];
    assert.equal(
      pickCollateral([utxo(20_000_000n, token), utxo(4_999_999n), utxo(100_000_001n)]),
      null,
    );
  });

  void it("DM-CHN-02 passes: dotenv lines with quotes and spaces", () => {
    assert.deepEqual(parseDotenv("A=1\n# c\n B = 'x y' \nC=\"z\"\n\nbad line"), {
      A: "1",
      B: "x y",
      C: "z",
    });
  });

  void it("DM-CHN-02 fails: no signer words is a clear error; given words win", () => {
    assert.deepEqual(signerWords({ PRICE_SIGNER_MNEMONIC: words12 }).length, 12);
    assert.throws(() => signerWords({ PRICE_SIGNER_MNEMONIC: "too short" }), /no admin signer/);
  });

  void it("DM-CHN-03 SM-PR05 fails: the deployer key never signs prices (review 2: the price record has its own admin)", () => {
    assert.throws(
      () => signerWords({ DEPLOYER_MNEMONIC: words12 }, "/nonexistent/off-chain/.env"),
      /no admin signer/,
    );
  });
});

void describe("collateral for the price signer", () => {
  const fake = (rounds: UTxO[][]) => {
    let i = 0;
    const topups: string[] = [];
    return {
      topups,
      provider: {
        fetchAddressUTxOs: () => Promise.resolve(rounds[Math.min(i++, rounds.length - 1)] ?? []),
        addressTopup: (address: string, ada: string) => {
          topups.push(`${address}:${ada}`);
          return Promise.resolve();
        },
      },
    };
  };

  void it("DM-CHN-05 passes: a wallet with collateral is left alone; one without gets 20 ADA and waits", async () => {
    const has = fake([[utxo(20_000_000n)]]);
    await ensureCollateral(has.provider, "addr_test1a", 50, 1);
    assert.deepEqual(has.topups, []);
    const big = fake([
      [utxo(19_000_000_000n)],
      [utxo(19_000_000_000n)],
      [utxo(20_000_000n, [], 1)],
    ]);
    await ensureCollateral(big.provider, "addr_test1b", 1_000, 1);
    assert.deepEqual(big.topups, ["addr_test1b:20"]);
  });

  void it("DM-CHN-05 fails: no collateral after the top-up is an error naming the address", async () => {
    const never = fake([[utxo(19_000_000_000n)]]);
    await assert.rejects(
      ensureCollateral(never.provider, "addr_test1c", 20, 1),
      /addr_test1c has no collateral/,
    );
  });
});

void describe("apply when due", () => {
  const early = (retryAt: number) =>
    Object.assign(new Error("not yet"), { code: "too-early", retryAt });

  void it("DM-CHN-06 passes: a too-early refusal waits until retryAt and tries again", async () => {
    const waits: number[] = [];
    let calls = 0;
    const got = await whenDue(
      () => (++calls === 1 ? Promise.reject(early(5_000)) : Promise.resolve("applied")),
      { now: () => 1_000, wait: (ms) => (waits.push(ms), Promise.resolve()) },
    );
    assert.equal(got, "applied");
    assert.deepEqual(waits, [5_000]);
  });

  void it("DM-CHN-06 fails: other errors, a missing retryAt and the last try are thrown", async () => {
    const wait = () => Promise.resolve();
    await assert.rejects(
      whenDue(() => Promise.reject(new Error("boom")), { wait }),
      /boom/,
    );
    const noRetry = Object.assign(new Error("no time"), { code: "too-early" });
    await assert.rejects(
      whenDue(() => Promise.reject(noRetry), { wait }),
      /no time/,
    );
    let calls = 0;
    await assert.rejects(
      whenDue(() => (calls++, Promise.reject(early(0))), { tries: 2, wait }),
      /not yet/,
    );
    assert.equal(calls, 2);
  });

  const answers = (...codes: number[]) => {
    let calls = 0;
    const post = (() => {
      const status = codes[Math.min(calls, codes.length - 1)] ?? 200;
      calls++;
      return Promise.resolve(new Response(null, { status }));
    }) as typeof fetch;
    return { post, calls: () => calls };
  };
  const noWait = () => Promise.resolve();

  void it("DM-CHN-10 passes: a top-up the faucet answers 500 to is retried until it lands", async () => {
    const a = answers(500, 500, 200);
    await topup("http://admin", "addr_test1x", 10n, { post: a.post, wait: noWait });
    assert.equal(a.calls(), 3);
  });

  void it("DM-CHN-10 fails: a top-up still refused after every try, or refused with a 4xx, throws", async () => {
    const a = answers(500);
    await assert.rejects(
      topup("http://admin", "addr_test1x", 10n, { post: a.post, wait: noWait, tries: 3 }),
      /answered 500/,
    );
    assert.equal(a.calls(), 3);
    const b = answers(400);
    await assert.rejects(
      topup("http://admin", "addr_test1x", 10n, { post: b.post, wait: noWait }),
      /answered 400/,
    );
    assert.equal(b.calls(), 1);
  });
});
