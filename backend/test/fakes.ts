// Test doubles for the v1 backend: a deployment, Position builders in the INTERFACES.md 3.1
// shape (what the SDK's decodePosition returns), and FakeChain, a small ledger the tests drive
// transaction by transaction.
import { bech32 } from "@scure/base";
import { parseAddress, scriptAddress, type Credential } from "../src/cardano/address.js";
import type {
  Block,
  ChainReader,
  ChainUtxo,
  DelegationChange,
  EpochReward,
  EpochStake,
  PoolInfo,
  StakeAccount,
  TxPoint,
  TxUtxos,
  UtxoRef,
  Withdrawal,
} from "../src/chain/types.js";
import type { Deployment } from "../src/deployment.js";
import type {
  EndOfTerm,
  Holding,
  LoanClock,
  LoanTerms,
  Position,
  PositionDatum,
  ProtocolSettings,
} from "../src/domain.js";

export const h = (byte: string, bytes: number) => byte.repeat(bytes);

/** A CIP-19 test-network base address (key payment, key stake) from two one-byte seeds. */
export function baseAddress(pay: string, stake: string): string {
  const bytes = Buffer.from(`00${h(pay, 28)}${h(stake, 28)}`, "hex");
  return bech32.encode("addr_test", bech32.toWords(bytes), 200);
}

/** An enterprise (key payment only) test-network address. */
export function enterpriseAddress(pay: string): string {
  const bytes = Buffer.from(`60${h(pay, 28)}`, "hex");
  return bech32.encode("addr_test", bech32.toWords(bytes), 200);
}

export function rewardAddressOf(scriptHash: string): string {
  const bytes = Uint8Array.from([0xf0, ...Buffer.from(scriptHash, "hex")]);
  return bech32.encode("stake_test", bech32.toWords(bytes), 200);
}

export const LOAN = h("5c", 28);
export const TREASURY = enterpriseAddress("7e");
export const LENDER = baseAddress("11", "12");
export const LENDER2 = baseAddress("13", "14");
export const BORROWER = baseAddress("21", "22");
export const BORROWER2 = baseAddress("23", "24");
export const PAYEE = enterpriseAddress("31");
export const DAY = 60_000;

export const deployment: Deployment = {
  version: 1,
  network: "devnet",
  deployedAt: "2026-12-13T10:00:00Z",
  dayMs: DAY,
  loan: {
    scriptHash: LOAN,
    policyId: LOAN,
    address: scriptAddress(LOAN, null),
    referenceScript: { txHash: h("01", 32), outputIndex: 0 },
  },
  stake: { template: { prefix: "03aa", middle: "bb", suffix: "cc" } },
  settings: {
    scriptHash: h("02", 28),
    address: scriptAddress(h("02", 28), null),
    policyId: h("02", 28),
    tokenName: "",
  },
  price: {
    scriptHash: h("04", 28),
    address: scriptAddress(h("04", 28), null),
    policyId: h("04", 28),
    tokenName: "707269636565",
    applyDelayMs: 0,
  },
  admin: {
    scriptHash: h("05", 28),
    rewardAddress: rewardAddressOf(h("05", 28)),
    members: [h("06", 28)],
    threshold: 1,
    referenceScript: { txHash: h("07", 32), outputIndex: 0 },
  },
  principal: { policyId: h("aa", 28), assetName: "74555344", ticker: "tUSDC", decimals: 6 },
  treasury: TREASURY,
  params: {
    minPrincipal: "1000000",
    minDurationMs: 120_000,
    maxDurationMs: 21_900_000,
    feeFixedPpm: 0,
    feePerYearPpm: 0,
    repayWindowMs: 60_000,
    graceMs: 60_000,
    maxValidityMs: 600_000,
    minRatioBps: 25_000,
    maxRatioBps: 50_000,
    maxPriceAgeMs: 900_000,
    minPrice: { num: "10000", den: "1" },
    maxPrice: { num: "100000000", den: "1" },
    noticeMs: 120_000,
    treasuryShareBps: 1000,
  },
};

export const PRINCIPAL_UNIT = deployment.principal.policyId + deployment.principal.assetName;
export const CLOCK: LoanClock = { repayWindowMs: 60_000, graceMs: 60_000, noticeMs: 120_000 };

export const settings: ProtocolSettings = {
  version: 1,
  principal: { policyId: deployment.principal.policyId, assetName: deployment.principal.assetName },
  minPrincipal: 1_000_000n,
  minDurationMs: 120_000,
  maxDurationMs: 21_900_000,
  feeFixedPpm: 0,
  feePerYearPpm: 0,
  repayWindowMs: 60_000,
  graceMs: 60_000,
  maxValidityMs: 600_000,
  treasuryAddress: TREASURY,
  paused: false,
  minRatioBps: 25_000,
  maxRatioBps: 50_000,
  priceNft: { policyId: deployment.price.policyId, assetName: deployment.price.tokenName },
  maxPriceAgeMs: 900_000,
  minPrice: { num: 10_000n, den: 1n },
  maxPrice: { num: 100_000_000n, den: 1n },
  noticeMs: 120_000,
  treasuryShareBps: 1000,
};

export const id = (byte: string) => h(byte, 28);
export const stateUnitOf = (pid: string) => `${LOAN}00${pid}`;
export const lenderUnitOf = (pid: string) => `${LOAN}01${pid}`;
/** A stand-in for `02 ++ blake2b_224(id ++ cbor(cycle))`: distinct per (id, cycle). */
export const borrowerUnitOf = (pid: string, cycle: number) =>
  `${LOAN}02${(pid.slice(0, 54) + cycle.toString(16).padStart(2, "0")).slice(0, 56)}`;
export const stakeHashOf = (pid: string) => `d${pid.slice(1)}`;

export function terms(overrides: Partial<LoanTerms> = {}): LoanTerms {
  return {
    principal: {
      policyId: deployment.principal.policyId,
      assetName: deployment.principal.assetName,
    },
    principalAmount: 100_000_000n,
    ratioBps: 30_000,
    minCollateralLovelace: 50_000_000n,
    termMs: 30 * DAY,
    end: { kind: "payBack" },
    rewardsTo: null,
    proceedsTo: null,
    ...overrides,
  };
}

export const RESERVE = 2_000_000n;

/** A Position as the SDK decodes it from its UTxO (INTERFACES.md 1.5 for the value). */
export function position(pid: string, datum: PositionDatum, utxo: UtxoRef): Position {
  const stakeHash = stakeHashOf(pid);
  const base = scriptAddress(LOAN, { type: "script", hash: stakeHash });
  let lovelace = RESERVE;
  let principalHeld = 0n;
  if (datum.state === "offer") principalHeld = datum.terms.principalAmount;
  if (datum.state === "active") lovelace += datum.collateralLovelace;
  if (datum.state === "ended" && datum.holds === "proceeds") {
    principalHeld = datum.terms.principalAmount;
  }
  if (datum.state === "ended" && datum.holds === "collateral") lovelace += 150_000_000n;
  return {
    id: pid,
    utxo,
    address: datum.state === "offer" ? deployment.loan.address : base,
    datum,
    lovelace,
    principalHeld,
    reserveLovelace: RESERVE,
    units: {
      state: stateUnitOf(pid),
      lender: lenderUnitOf(pid),
      borrower: datum.state === "active" ? borrowerUnitOf(pid, datum.cycle) : null,
    },
    stake: { scriptHash: stakeHash, rewardAddress: rewardAddressOf(stakeHash) },
  };
}

export const offerDatum = (
  t: Partial<LoanTerms> = {},
  cycle = 0,
  expiresAt = 2_000_000_000_000,
): PositionDatum => ({ state: "offer", terms: terms(t), cycle, expiresAt });

export const activeDatum = (
  t: Partial<LoanTerms> = {},
  o: { cycle?: number; openedAt?: number; due?: number | null; collateral?: bigint } = {},
): PositionDatum => {
  const tt = terms(t);
  const openedAt = o.openedAt ?? 1_000_000;
  return {
    state: "active",
    terms: tt,
    cycle: o.cycle ?? 0,
    collateralLovelace: o.collateral ?? 150_000_000n,
    openedAt,
    due: o.due === undefined ? (tt.end.kind === "renewable" ? null : openedAt + tt.termMs) : o.due,
    clock: CLOCK,
  };
};

export const endedDatum = (
  holds: Holding,
  t: Partial<LoanTerms> = {},
  cycle = 0,
): PositionDatum => ({
  state: "ended",
  terms: terms(t),
  cycle,
  holds,
});

export const keepLending = (until: number): EndOfTerm => ({ kind: "keepLending", until });

export const refKey = (ref: UtxoRef) => `${ref.txHash}#${String(ref.outputIndex)}`;

/** The UTxO of a position, as the chain serves it. */
export function utxoOfPosition(p: Position): ChainUtxo {
  const amount = [
    { unit: "lovelace", quantity: p.lovelace.toString() },
    { unit: p.units.state, quantity: "1" },
  ];
  if (p.principalHeld > 0n)
    amount.push({ unit: PRINCIPAL_UNIT, quantity: p.principalHeld.toString() });
  return { input: p.utxo, output: { address: p.address, amount, plutusData: "d87980" } };
}

/** A plain output: an address holding lovelace and tokens. */
export function plainOutput(
  address: string,
  tokens: { unit: string; quantity: string }[] = [],
  extra: Partial<ChainUtxo["output"]> = {},
): Omit<ChainUtxo, "input"> {
  return {
    output: { address, amount: [{ unit: "lovelace", quantity: "2000000" }, ...tokens], ...extra },
  };
}

type Output = Position | Omit<ChainUtxo, "input">;
const isPosition = (o: Output): o is Position => "datum" in o;

/**
 * A ledger the tests drive: blocks, transactions with inputs and outputs, positions decoded
 * through `decoder`, stake accounts, holders. It answers ChainReader from that state.
 */
export class FakeChain implements ChainReader {
  readonly blocks: Block[] = [];
  readonly live = new Map<string, ChainUtxo>();
  readonly all = new Map<string, ChainUtxo>();
  readonly decoded = new Map<string, Position>();
  readonly txs = new Map<string, { point: TxPoint; tx: TxUtxos }>();
  readonly spent = new Map<string, TxPoint>();
  accounts = new Map<string, StakeAccount>();
  rewards = new Map<string, EpochReward[]>();
  withdrawals = new Map<string, Withdrawal[]>();
  poolChanges = new Map<string, DelegationChange[]>();
  voteChanges = new Map<string, DelegationChange[]>();
  poolList: PoolInfo[] = [];
  epochs: EpochStake[] = [];
  submitted: string[] = [];
  calls: string[] = [];
  /** Like Yaci Store: Active and Ended positions are only found at base addresses asked for. */
  byAddress = false;
  /** Transactions with an output at the loan script, oldest first (the scan's history). */
  readonly history: { txHash: string; stakes: Credential[] }[] = [];
  readonly tipQueue: Block[] = [];
  readonly missingHeights = new Set<number>();
  /** Positions the decoder must refuse (a datum that does not decode). */
  readonly undecodable = new Set<string>();
  /** Refs whose spender the provider does not know yet (indexer lag). */
  readonly lagging = new Set<string>();

  constructor() {
    this.addBlock(h("b0", 32), 1_000_000);
  }

  addBlock(hash: string, time: number): Block {
    const height = this.blocks.length;
    const block = { height, hash, slot: height * 10, time };
    this.blocks.push(block);
    return block;
  }

  /** Adds a block whose hash is derived from its height. */
  next(time?: number): Block {
    const last = this.blocks.at(-1);
    const height = this.blocks.length;
    return this.addBlock(
      h((0x10 + (height % 0xe0)).toString(16), 32),
      time ?? (last?.time ?? 0) + 1000,
    );
  }

  fork(height: number, hashes: string[], time: number): void {
    this.blocks.length = height;
    for (const hash of hashes) this.addBlock(hash, time);
  }

  private point(txHash: string): TxPoint {
    const tip = this.blocks.at(-1);
    return { txHash, slot: tip?.slot ?? 0, time: tip?.time ?? 0 };
  }

  /**
   * A transaction at the current tip: spends `spend`, creates `outputs` (positions get their
   * utxo ref rewritten to this transaction). Returns the created positions in order.
   */
  submit(txHash: string, spend: UtxoRef[], outputs: Output[]): Position[] {
    const point = this.point(txHash);
    const inputs: ChainUtxo[] = [];
    for (const ref of spend) {
      const u = this.live.get(refKey(ref));
      if (u === undefined) throw new Error(`spending an unknown utxo ${refKey(ref)}`);
      inputs.push(u);
      this.live.delete(refKey(ref));
      this.spent.set(refKey(ref), point);
    }
    const created: Position[] = [];
    const outs: ChainUtxo[] = outputs.map((o, outputIndex) => {
      const input = { txHash, outputIndex };
      if (isPosition(o)) {
        const p = { ...o, utxo: input };
        created.push(p);
        this.decoded.set(refKey(input), p);
        return utxoOfPosition(p);
      }
      return { input, output: o.output };
    });
    for (const u of outs) {
      this.live.set(refKey(u.input), u);
      this.all.set(refKey(u.input), u);
    }
    this.txs.set(txHash, { point, tx: { inputs, outputs: outs } });
    const stakes = created
      .filter((p) => p.datum.state !== "offer")
      .map((p): Credential => ({ type: "script", hash: p.stake.scriptHash }));
    const touchesEnterprise =
      created.some((p) => p.datum.state === "offer") ||
      inputs.some((u) => u.output.address === deployment.loan.address);
    if (touchesEnterprise) this.history.push({ txHash, stakes });
    return created;
  }

  /** Create: an Offer plus the lender token sent to `lender`. */
  create(pid: string, datum: PositionDatum, txHash: string, lender = LENDER): Position {
    const [p] = this.submit(
      txHash,
      [],
      [
        position(pid, datum, { txHash, outputIndex: 0 }),
        plainOutput(lender, [{ unit: lenderUnitOf(pid), quantity: "1" }]),
      ],
    );
    if (p === undefined) throw new Error("no position");
    return p;
  }

  /** A position transaction: spends `prev` (and the token UTxOs in `alsoSpend`). */
  move(
    prev: Position,
    datum: PositionDatum | null,
    txHash: string,
    extra: Output[] = [],
    alsoSpend: UtxoRef[] = [],
  ): Position | null {
    const outputs: Output[] =
      datum === null ? extra : [position(prev.id, datum, prev.utxo), ...extra];
    const [p] = this.submit(txHash, [prev.utxo, ...alsoSpend], outputs);
    return datum === null ? null : (p ?? null);
  }

  /** A position transaction that keeps the position live (not a Close). */
  step(
    prev: Position,
    datum: PositionDatum,
    txHash: string,
    extra: Output[] = [],
    alsoSpend: UtxoRef[] = [],
  ): Position {
    const next = this.move(prev, datum, txHash, extra, alsoSpend);
    if (next === null) throw new Error("the position closed");
    return next;
  }

  /** The live UTxO holding `unit`. */
  holding(unit: string): ChainUtxo {
    for (const u of this.live.values()) {
      if (u.output.amount.some((a) => a.unit === unit)) return u;
    }
    throw new Error(`nobody holds ${unit}`);
  }

  decoder = (utxo: ChainUtxo): Position | null => {
    const p = this.decoded.get(refKey(utxo.input));
    if (p === undefined || this.undecodable.has(refKey(utxo.input))) return null;
    return p;
  };

  // --- ChainReader ---

  tip(): Promise<Block> {
    this.calls.push("tip");
    const queued = this.tipQueue.shift();
    if (queued) return Promise.resolve(queued);
    const tip = this.blocks.at(-1);
    return tip ? Promise.resolve(tip) : Promise.reject(new Error("no blocks"));
  }
  blockAt(height: number): Promise<Block | null> {
    this.calls.push("blockAt");
    if (this.missingHeights.has(height)) return Promise.resolve(null);
    return Promise.resolve(this.blocks[height] ?? null);
  }
  scriptUtxos(scriptHash: string, stakes: Credential[]): Promise<ChainUtxo[]> {
    this.calls.push("scriptUtxos");
    const atScript = [...this.live.values()].filter((u) => {
      const parsed = parseAddress(u.output.address);
      if (parsed?.payment?.hash !== scriptHash) return false;
      if (parsed.stake === null || !this.byAddress) return true;
      return stakes.some((s) => s.hash === parsed.stake?.hash);
    });
    return Promise.resolve(atScript);
  }
  utxosWith(address: string, unit: string): Promise<ChainUtxo[]> {
    return Promise.resolve(
      [...this.live.values()].filter(
        (u) => u.output.address === address && u.output.amount.some((a) => a.unit === unit),
      ),
    );
  }
  txUtxos(txHash: string): Promise<TxUtxos> {
    const tx = this.txs.get(txHash);
    return tx ? Promise.resolve(tx.tx) : Promise.reject(new Error(`unknown tx ${txHash}`));
  }
  scriptStakes(
    _scriptHash: string,
    after: string | null,
  ): Promise<{ stakes: Credential[]; cursor: string | null }> {
    this.calls.push("scriptStakes");
    if (!this.byAddress) return Promise.resolve({ stakes: [], cursor: after });
    const start = after === null ? 0 : this.history.findIndex((t) => t.txHash === after) + 1;
    const fresh = this.history.slice(start);
    return Promise.resolve({
      stakes: fresh.flatMap((t) => t.stakes),
      cursor: fresh.at(-1)?.txHash ?? after,
    });
  }
  txPoint(txHash: string): Promise<TxPoint> {
    const tx = this.txs.get(txHash);
    return tx ? Promise.resolve(tx.point) : Promise.reject(new Error(`unknown tx ${txHash}`));
  }
  spentBy(ref: UtxoRef): Promise<TxPoint | null> {
    if (this.lagging.has(refKey(ref))) return Promise.resolve(null);
    return Promise.resolve(this.spent.get(refKey(ref)) ?? null);
  }
  holdersOf(unit: string): Promise<{ address: string; quantity: bigint }[]> {
    const holders = new Map<string, bigint>();
    for (const u of this.live.values()) {
      for (const a of u.output.amount) {
        if (a.unit === unit) {
          holders.set(u.output.address, (holders.get(u.output.address) ?? 0n) + BigInt(a.quantity));
        }
      }
    }
    return Promise.resolve([...holders].map(([address, quantity]) => ({ address, quantity })));
  }
  stakeAccount(rewardAddress: string): Promise<StakeAccount | null> {
    return Promise.resolve(this.accounts.get(rewardAddress) ?? null);
  }
  accountRewards(rewardAddress: string): Promise<EpochReward[]> {
    return Promise.resolve(this.rewards.get(rewardAddress) ?? []);
  }
  accountWithdrawals(rewardAddress: string): Promise<Withdrawal[]> {
    return Promise.resolve(this.withdrawals.get(rewardAddress) ?? []);
  }
  accountPoolChanges(rewardAddress: string): Promise<DelegationChange[]> {
    return Promise.resolve(this.poolChanges.get(rewardAddress) ?? []);
  }
  accountVoteChanges(rewardAddress: string): Promise<DelegationChange[]> {
    return Promise.resolve(this.voteChanges.get(rewardAddress) ?? []);
  }
  pools(): Promise<PoolInfo[]> {
    return Promise.resolve(this.poolList);
  }
  epochStakes(epochs: number): Promise<EpochStake[]> {
    return Promise.resolve(this.epochs.slice(-epochs));
  }
  submitTx(cborHex: string): Promise<string> {
    this.submitted.push(cborHex);
    return Promise.resolve(h("ee", 32));
  }
}
