// Responses in the Blockfrost v0 shape, as served by Blockfrost and Yaci DevKit's `/api/v1/`.
import { scriptCredential, stakeAddress } from "../../src/cardano/address.js";
import { LOAN as SCRIPT_HASH, h } from "../fakes.js";

const SCRIPT = scriptCredential(SCRIPT_HASH);
export const STAKE = stakeAddress({ type: "key", hash: h("12", 28) });

const utxo = (tx: string, index: number, extra: Record<string, unknown> = {}) => ({
  address: "addr_test1zpscript",
  tx_hash: h(tx, 32),
  tx_index: index,
  output_index: index,
  amount: [
    { unit: "lovelace", quantity: "2000000" },
    { unit: SCRIPT_HASH + h(tx, 32), quantity: "1" },
  ],
  block: h("bb", 32),
  data_hash: h("dd", 32),
  inline_datum: "d8799f00ff",
  reference_script_hash: null,
  ...extra,
});

const tx = (hash: string, slot: number, blockTime: number) => ({
  hash: h(hash, 32),
  block: h("bb", 32),
  block_height: 7,
  block_time: blockTime,
  slot,
  index: 0,
  fees: "170000",
});

export const responses: Record<string, unknown> = {
  "/blocks/latest": { time: 1765411200, height: 7, hash: h("b7", 32), slot: 700, epoch: 3 },
  "/blocks/7": { time: 1765411200, height: 7, hash: h("b7", 32), slot: 700, epoch: 3 },
  [`/addresses/${SCRIPT}/utxos?count=2&page=1`]: [
    utxo("c1", 0),
    utxo("c2", 1, { data_hash: null }),
  ],
  [`/addresses/${SCRIPT}/utxos?count=2&page=2`]: [
    utxo("c3", 0, { inline_datum: null, reference_script_hash: h("ab", 28) }),
  ],
  [`/txs/${h("c1", 32)}`]: tx("c1", 600, 1765411100),
  [`/txs/${h("f1", 32)}`]: tx("f1", 650, 1765411150),
  [`/txs/${h("f2", 32)}`]: tx("f2", 660, 1765411160),
  // Yaci Store leaves out block_time; the block has it.
  [`/txs/${h("f4", 32)}`]: { hash: h("f4", 32), block_height: 7, slot: 700 },
  [`/txs/${h("c1", 32)}/utxos`]: {
    hash: h("c1", 32),
    inputs: [],
    outputs: [
      { output_index: 0, consumed_by_tx: h("f1", 32) },
      { output_index: 1, consumed_by_tx: null },
    ],
  },
  [`/txs/${h("c2", 32)}/utxos`]: {
    hash: h("c2", 32),
    inputs: [],
    outputs: [{ output_index: 0, address: "addr_test1wloan" }],
  },
  "/addresses/addr_test1wloan/transactions?order=desc&count=50&page=1": [
    { tx_hash: h("f2", 32), block_height: 8, block_time: 1765411160 },
    { tx_hash: h("c2", 32), block_height: 7, block_time: 1765411100 },
  ],
  [`/addresses/${SCRIPT}/transactions?order=desc&count=50&page=1`]: [
    { tx_hash: h("f3", 32), block_height: 9, block_time: 1765411170 },
    { tx_hash: h("f2", 32), block_height: 8, block_time: 1765411160 },
    { tx_hash: h("c2", 32), block_height: 7, block_time: 1765411100 },
  ],
  [`/txs/${h("f3", 32)}/utxos`]: {
    hash: h("f3", 32),
    inputs: [{ tx_hash: h("99", 32), output_index: 0 }],
    outputs: [],
  },
  [`/txs/${h("f2", 32)}/utxos`]: {
    hash: h("f2", 32),
    inputs: [{ tx_hash: h("c2", 32), output_index: 0 }],
    outputs: [],
  },
  "/pools?count=2&page=1": ["pool1a", "pool1b"],
  "/pools?count=2&page=2": [],
  "/pools/pool1a/history?order=desc&count=3": [
    {
      epoch: 9,
      blocks: 10,
      active_stake: "1000000000000",
      active_size: 0.5,
      delegators_count: 3,
      rewards: "500000000",
      fees: "1",
    },
    {
      epoch: 8,
      blocks: 10,
      active_stake: "1000000000000",
      active_size: 0.5,
      delegators_count: 3,
      rewards: "400000000",
      fees: "1",
    },
  ],
  "/pools/pool1b/history?order=desc&count=3": [
    {
      epoch: 9,
      blocks: 10,
      active_stake: "3000000000000",
      active_size: 0.5,
      delegators_count: 3,
      rewards: "1100000000",
      fees: "1",
    },
  ],
  [`/accounts/${STAKE}/rewards?order=desc&count=2&page=1`]: [
    { epoch: 9, amount: "1500000", pool_id: "pool1a", type: "member" },
    { epoch: 9, amount: "500000", pool_id: "pool1a", type: "refund" },
  ],
  [`/accounts/${STAKE}/rewards?order=desc&count=2&page=2`]: [
    // Yaci Store sends the amount as a JSON number.
    { epoch: 8, amount: 1200000, pool_id: "pool1a", type: "member" },
  ],
};
