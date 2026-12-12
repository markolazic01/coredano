// The v1 chain reads over the Blockfrost API, in both dialects the project meets: Blockfrost
// itself and Yaci Store (the devnet's `/api/v1/`, recorded shapes from the running devnet).
import { describe, expect, it } from "vitest";
import { createBlockfrostChain, drepOf, type Fetch } from "../src/chain/blockfrost.js";
import { h } from "./fakes.js";

const BASE = "http://localhost:8080/api/v1";
const STAKE = "stake_test17qexample";
const UNIT = h("5c", 28) + "01" + h("a1", 28);

function reader(responses: Record<string, unknown>) {
  const seen: string[] = [];
  const fetch: Fetch = (url) => {
    const path = url.slice(BASE.length);
    seen.push(path);
    if (!(path in responses)) return Promise.resolve(new Response("not found", { status: 404 }));
    return Promise.resolve(Response.json(responses[path]));
  };
  return { chain: createBlockfrostChain({ baseUrl: BASE, fetch }), seen };
}

const io = (address: string, index: number, extra: Record<string, unknown> = {}) => ({
  address,
  output_index: index,
  amount: [{ unit: "lovelace", quantity: "5000000" }],
  ...extra,
});

describe("txUtxos", () => {
  it("reads spent inputs (not collateral or reference) and outputs with their datums", async () => {
    const { chain } = reader({
      [`/txs/${h("01", 32)}/utxos`]: {
        inputs: [
          io("addr_a", 0, { tx_hash: h("0a", 32), inline_datum: "d87980" }),
          io("addr_c", 1, { tx_hash: h("0c", 32), collateral: true }),
          io("addr_r", 2, { tx_hash: h("0e", 32), reference: true }),
        ],
        outputs: [io("addr_o", 0, { data_hash: h("dd", 32), reference_script_hash: h("ab", 28) })],
      },
    });
    expect(await chain.txUtxos(h("01", 32))).toEqual({
      inputs: [
        {
          input: { txHash: h("0a", 32), outputIndex: 0 },
          output: {
            address: "addr_a",
            amount: [{ unit: "lovelace", quantity: "5000000" }],
            plutusData: "d87980",
          },
        },
      ],
      outputs: [
        {
          input: { txHash: h("01", 32), outputIndex: 0 },
          output: {
            address: "addr_o",
            amount: [{ unit: "lovelace", quantity: "5000000" }],
            dataHash: h("dd", 32),
            scriptHash: h("ab", 28),
          },
        },
      ],
    });
  });

  it("skips Yaci's address-less rows, and fails on an unknown transaction", async () => {
    const { chain } = reader({
      [`/txs/${h("02", 32)}/utxos`]: {
        inputs: [{ tx_hash: h("0a", 32), output_index: 0 }],
        outputs: [],
      },
    });
    expect(await chain.txUtxos(h("02", 32))).toEqual({ inputs: [], outputs: [] });
    await expect(chain.txUtxos(h("03", 32))).rejects.toThrow(/not found/);
  });
});

describe("utxosWith and holdersOf", () => {
  it("lists an address's UTxOs holding a unit, paged", async () => {
    const { chain, seen } = reader({
      [`/addresses/addr_x/utxos/${UNIT}?count=100&page=1`]: [
        {
          tx_hash: h("05", 32),
          output_index: 1,
          address: "addr_x",
          amount: [{ unit: UNIT, quantity: "1" }],
        },
      ],
    });
    expect(await chain.utxosWith("addr_x", UNIT)).toEqual([
      {
        input: { txHash: h("05", 32), outputIndex: 1 },
        output: { address: "addr_x", amount: [{ unit: UNIT, quantity: "1" }] },
      },
    ]);
    expect(seen).toEqual([`/addresses/addr_x/utxos/${UNIT}?count=100&page=1`]);
  });

  it("reads a unit's holders without a page parameter (Yaci counts from 0, Blockfrost from 1)", async () => {
    const { chain, seen } = reader({
      [`/assets/${UNIT}/addresses?count=100`]: [
        { address: "addr_x", quantity: "1" },
        { address: "addr_y", quantity: 2 },
      ],
    });
    expect(await chain.holdersOf(UNIT)).toEqual([
      { address: "addr_x", quantity: 1n },
      { address: "addr_y", quantity: 2n },
    ]);
    expect(seen).toEqual([`/assets/${UNIT}/addresses?count=100`]);
    expect(await reader({}).chain.holdersOf(UNIT)).toEqual([]);
  });
});

describe("stake accounts", () => {
  it("Blockfrost: registration, pool, DRep and balance from the account", async () => {
    const { chain, seen } = reader({
      [`/accounts/${STAKE}`]: {
        stake_address: STAKE,
        active: true,
        pool_id: "pool1abc",
        drep_id: "drep_always_abstain",
        withdrawable_amount: "1500000",
      },
    });
    expect(await chain.stakeAccount(STAKE)).toEqual({
      registered: true,
      pool: "pool1abc",
      drep: "abstain",
      withdrawable: 1_500_000n,
    });
    expect(seen).toEqual([`/accounts/${STAKE}`]);
  });

  it("Yaci Store: no registration flag; the DRep comes from the latest vote delegation", async () => {
    const { chain } = reader({
      [`/accounts/${STAKE}`]: {
        stake_address: STAKE,
        controlled_amount: "0",
        withdrawable_amount: 700,
        pool_id: null,
      },
      [`/governance/delegation-votes/address/${STAKE}?order=asc&count=100&page=1`]: [
        { tx_hash: h("0a", 32), drep_type: "ABSTAIN", drep_id: null, drep_hash: null },
        {
          tx_hash: h("0b", 32),
          drep_type: "ADDR_KEYHASH",
          drep_id: "drep1xyz",
          drep_hash: h("dd", 28),
        },
      ],
    });
    expect(await chain.stakeAccount(STAKE)).toEqual({
      registered: null,
      pool: null,
      drep: "drep1xyz",
      withdrawable: 700n,
    });
    expect(await chain.accountVoteChanges(STAKE)).toEqual([
      { txHash: h("0a", 32), target: "abstain" },
      { txHash: h("0b", 32), target: "drep1xyz" },
    ]);
  });

  it("an account the provider has never seen is null", async () => {
    expect(await reader({}).chain.stakeAccount(STAKE)).toBeNull();
  });

  it("reads withdrawals and pool delegations, Yaci's missing delegations route as none", async () => {
    const { chain } = reader({
      [`/accounts/${STAKE}/withdrawals?count=100&page=1`]: [{ tx_hash: h("0c", 32), amount: "20" }],
      [`/accounts/${STAKE}/delegations?count=100&page=1`]: [
        { tx_hash: h("0d", 32), pool_id: "pool1abc" },
      ],
    });
    expect(await chain.accountWithdrawals(STAKE)).toEqual([{ txHash: h("0c", 32), lovelace: 20n }]);
    expect(await chain.accountPoolChanges(STAKE)).toEqual([
      { txHash: h("0d", 32), target: "pool1abc" },
    ]);
    expect(await reader({}).chain.accountPoolChanges(STAKE)).toEqual([]);
  });

  it("drops a vote delegation without a target", async () => {
    const { chain } = reader({
      [`/governance/delegation-votes/address/${STAKE}?order=asc&count=100&page=1`]: [
        { tx_hash: h("0a", 32), drep_type: "ADDR_KEYHASH", drep_id: null, drep_hash: null },
      ],
    });
    expect(await chain.accountVoteChanges(STAKE)).toEqual([]);
  });
});

describe("drepOf", () => {
  it.each([
    [null, null],
    [undefined, null],
    ["", null],
    ["drep_always_abstain", "abstain"],
    ["ABSTAIN", "abstain"],
    ["drep_always_no_confidence", "no-confidence"],
    ["NO_CONFIDENCE", "no-confidence"],
    ["drep1abc", "drep1abc"],
  ])("%s is %s", (raw, expected) => {
    expect(drepOf(raw)).toBe(expected);
  });
});

describe("pools", () => {
  it("Blockfrost: the extended list with tickers", async () => {
    const { chain } = reader({
      "/pools/extended?count=100": [
        { pool_id: "pool1a", hex: h("aa", 28), metadata: { ticker: "AAA" } },
        { pool_id: "pool1b", hex: h("bb", 28), metadata: null },
      ],
    });
    expect(await chain.pools()).toEqual([
      { id: "pool1a", hex: h("aa", 28), ticker: "AAA" },
      { id: "pool1b", hex: h("bb", 28), ticker: null },
    ]);
  });

  it("Yaci Store: registrations, once per pool, skipping rows without a bech32 id", async () => {
    const { chain } = reader({
      "/pools/registrations?count=100&page=1": [
        { pool_id: h("aa", 28), pool_id_bech32: "pool1a" },
        { pool_id: h("aa", 28), pool_id_bech32: "pool1a" },
        { pool_id: h("cc", 28), pool_id_bech32: null },
      ],
    });
    expect(await chain.pools()).toEqual([{ id: "pool1a", hex: h("aa", 28), ticker: null }]);
  });
});
