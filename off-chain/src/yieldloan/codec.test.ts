// sdk/codec (STATE_MACHINES.md section 2): round trips of every datum and
// redeemer, byte vectors computed by `aiken check` against
// on-chain/lib/yieldloan/types.ak (SM-G06), malformed data (SM-G04) and the
// Settings admissibility the SDK checks before deploy (SM-ST02).
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  decodeEndOfTerm,
  decodeHolding,
  decodeLoanTerms,
  decodePositionDatum,
  decodePriceRecord,
  decodeProtocolSettings,
  decodeSettingsDatum,
  decodeSpendRedeemer,
  decodeStakeTemplate,
  encodeLoanTerms,
  encodePositionDatum,
  encodePriceRecord,
  encodeProtocolSettings,
  encodeSettingsDatum,
  encodeStakeTemplate,
  mintRedeemer,
  payoutTag,
  SPEND_ACTIONS,
  spendRedeemer,
  stakeRedeemer,
  treasuryTag,
} from "./codec.js";
import { bech32Address, cborOf, con, i, parseDatum, type PlutusJson } from "./data.js";
import { DataError } from "./errors.js";
import {
  blake2b224,
  borrowerTokenName,
  lenderTokenName,
  positionIdOf,
  stateTokenName,
} from "./ids.js";
import { settingsProblem } from "./rules.js";
import { addresses, hash28, principal, settings, terms } from "./test/fixtures.js";
import type { EndOfTerm, LoanTerms, PositionDatum, ProtocolSettings } from "./types.js";

/** Vectors printed by `aiken check` on on-chain/lib/yieldloan/types.ak (stdlib v4). */
const AIKEN = {
  seed: { txHash: "aa".repeat(32), outputIndex: 3 },
  id: "933525ce28ac65222e7454eef844ac5705acdfad4c3774c9bb9146c6",
  seed2: {
    txHash: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
    outputIndex: 300,
  },
  id2: "28e708d3c6bcefded3aadf7f44b42d8920317273059fde66d677da66",
  borrower: {
    0: "e46b2bee5d9d8ff012badde266861d2f9d16efef795ae55b07277c91",
    1: "7feaff6e1793632d58d7e2eb7c4864f3b67c59c56cb5624ca125e749",
    1000: "cb5e862c619793ce43799b392571a399dfc67eca11dc8f722b009ed5",
  },
  offer:
    "d8799fd8799fd8799f581cd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0457455534443ff1a05f5e1001975301a009896801a000493e0d87a9f1b000001a3185c5000ffd8799fd8799fd8799f581ca1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1ffd8799fd8799fd87a9f581cc1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1ffffffffffd87a80ff001b000001a2658bf200ff",
  active:
    "d87a9fd8799fd8799f581cd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0457455534443ff1a05f5e1001975301a009896801a000493e0d87b80d8799fd8799fd8799f581ca1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1ffd8799fd8799fd87a9f581cc1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1ffffffffffd87a80ff021a23c346001b000001a2658cdc60d87a80d8799f19ea6019ea601a0001d4c0ffff",
  ended:
    "d87b9fd8799fd8799f581cd0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0457455534443ff1a05f5e1001975301a009896801a000493e0d87980d8799fd8799fd8799f581ca1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1ffd8799fd8799fd87a9f581cc1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1ffffffffffd87a80ff05d87a80ff",
  price: "d8799f1a0007a120011b000001a2658bf200ff",
};

const vectorTerms: LoanTerms = {
  principal,
  principalAmount: 100_000_000n,
  ratioBps: 30_000,
  minCollateralLovelace: 10_000_000n,
  termMs: 300_000,
  end: { kind: "keepLending", until: 1_800_000_000_000 },
  rewardsTo: bech32Address(
    { type: "key", hash: hash28("a1") },
    { type: "script", hash: hash28("c1") },
  ),
  proceedsTo: null,
};

describe("SM-G06 identifiers and datums match the validators byte for byte", () => {
  it("SM-G06 position ids: blake2b_224(cbor.serialise(seed))", () => {
    expect(positionIdOf(AIKEN.seed)).toBe(AIKEN.id);
    expect(positionIdOf(AIKEN.seed2)).toBe(AIKEN.id2);
  });

  it("SM-G06 token names: 00 ++ id, 01 ++ id, 02 ++ blake2b_224(id ++ cbor(cycle))", () => {
    expect(stateTokenName(AIKEN.id)).toBe(`00${AIKEN.id}`);
    expect(lenderTokenName(AIKEN.id)).toBe(`01${AIKEN.id}`);
    for (const [cycle, name] of Object.entries(AIKEN.borrower)) {
      expect(borrowerTokenName(AIKEN.id, Number(cycle))).toBe(`02${name}`);
    }
  });

  it("SM-G06 a different seed or cycle gives a different name (fails)", () => {
    expect(positionIdOf({ ...AIKEN.seed, outputIndex: 4 })).not.toBe(AIKEN.id);
    expect(borrowerTokenName(AIKEN.id, 2)).not.toBe(`02${AIKEN.borrower[1]}`);
    expect(() => borrowerTokenName(AIKEN.id, -1)).toThrow(DataError);
    expect(() => stateTokenName("abc")).toThrow(DataError);
  });

  it("SM-G06 datums serialise as the validators serialise them", () => {
    const offer: PositionDatum = {
      state: "offer",
      terms: vectorTerms,
      cycle: 0,
      expiresAt: 1_797_000_000_000,
    };
    const active: PositionDatum = {
      state: "active",
      terms: { ...vectorTerms, end: { kind: "renewable" } },
      cycle: 2,
      collateralLovelace: 600_000_000n,
      openedAt: 1_797_000_060_000,
      due: null,
      clock: { repayWindowMs: 60_000, graceMs: 60_000, noticeMs: 120_000 },
    };
    const ended: PositionDatum = {
      state: "ended",
      terms: { ...vectorTerms, end: { kind: "payBack" } },
      cycle: 5,
      holds: "proceeds",
    };
    expect(cborOf(encodePositionDatum(offer, "devnet"))).toBe(AIKEN.offer);
    expect(cborOf(encodePositionDatum(active, "devnet"))).toBe(AIKEN.active);
    expect(cborOf(encodePositionDatum(ended, "devnet"))).toBe(AIKEN.ended);
    expect(cborOf(encodePriceRecord({ num: 500_000n, den: 1n, asOf: 1_797_000_000_000 }))).toBe(
      AIKEN.price,
    );
    expect(decodePositionDatum(parseDatum(AIKEN.active), "preprod")).toEqual(active);
  });

  it("SM-G06 blake2b-224 of the empty string (RFC 7693 reference)", () => {
    expect(blake2b224("")).toBe("836cc68931c2e4e3e838602eca1902591d216837bafddfe6f0c8cb07");
  });
});

// ---- arbitraries -------------------------------------------------------------------------

const hex = (bytes: number) =>
  fc
    .uint8Array({ minLength: bytes, maxLength: bytes })
    .map((a) => Array.from(a, (x) => x.toString(16).padStart(2, "0")).join(""));
const time = fc.integer({ min: 0, max: 2 ** 48 });
const amount = fc.bigInt({ min: 0n, max: 2n ** 70n });
const address = fc
  .tuple(hex(28), fc.boolean(), fc.option(fc.tuple(hex(28), fc.boolean()), { nil: null }))
  .map(([payment, script, stake]) =>
    bech32Address(
      { type: script ? "script" : "key", hash: payment },
      stake === null ? null : { type: stake[1] ? "script" : "key", hash: stake[0] },
    ),
  );
const endOfTerm: fc.Arbitrary<EndOfTerm> = fc.oneof(
  fc.constant({ kind: "payBack" as const }),
  time.map((until) => ({ kind: "keepLending" as const, until })),
  fc.constant({ kind: "renewable" as const }),
);
const loanTerms: fc.Arbitrary<LoanTerms> = fc.record({
  principal: fc.record({ policyId: hex(28), assetName: hex(5) }),
  principalAmount: amount,
  ratioBps: fc.integer({ min: 0, max: 1_000_000 }),
  minCollateralLovelace: amount,
  termMs: time,
  end: endOfTerm,
  rewardsTo: fc.option(address, { nil: null }),
  proceedsTo: fc.option(address, { nil: null }),
});
const positionDatum: fc.Arbitrary<PositionDatum> = fc.oneof(
  fc.record({
    state: fc.constant("offer" as const),
    terms: loanTerms,
    cycle: fc.nat(),
    expiresAt: time,
  }),
  fc.record({
    state: fc.constant("active" as const),
    terms: loanTerms,
    cycle: fc.nat(),
    collateralLovelace: amount,
    openedAt: time,
    due: fc.option(time, { nil: null }),
    clock: fc.record({ repayWindowMs: time, graceMs: time, noticeMs: time }),
  }),
  fc.record({
    state: fc.constant("ended" as const),
    terms: loanTerms,
    cycle: fc.nat(),
    holds: fc.constantFrom("nothing" as const, "proceeds" as const, "collateral" as const),
  }),
);

describe("round trips", () => {
  it("every PositionDatum survives encode, CBOR and decode", () => {
    fc.assert(
      fc.property(positionDatum, (d) => {
        const back = decodePositionDatum(parseDatum(cborOf(encodePositionDatum(d))));
        expect(back).toEqual(d);
      }),
    );
  });

  it("ProtocolSettings, PriceRecord, SettingsDatum and StakeTemplate round-trip", () => {
    const s: ProtocolSettings = { ...settings, paused: true, treasuryShareBps: 0 };
    expect(decodeProtocolSettings(parseDatum(cborOf(encodeProtocolSettings(s))))).toEqual(s);
    const p = { num: 123n, den: 7n, asOf: 42 };
    expect(decodePriceRecord(encodePriceRecord(p))).toEqual(p);
    const wrapped = encodeSettingsDatum(encodePriceRecord(p), encodePriceRecord(p), 99);
    const back = decodeSettingsDatum(parseDatum(cborOf(wrapped)));
    expect(decodePriceRecord(back.current)).toEqual(p);
    expect(back.next === null ? null : decodePriceRecord(back.next)).toEqual(p);
    expect(back.nextApply).toBe(99);
    expect(decodeSettingsDatum(encodeSettingsDatum(i(1)))).toEqual({
      current: i(1),
      next: null,
      nextApply: null,
    });
    const t = { prefix: "03aa", middle: "bb", suffix: "" };
    expect(decodeStakeTemplate(encodeStakeTemplate(t))).toEqual(t);
  });

  it("redeemers: SpendAction 0..5, MintAction, StakeAction, tags", () => {
    SPEND_ACTIONS.forEach((a, index) => {
      expect(spendRedeemer(a)).toEqual(con(index));
      expect(decodeSpendRedeemer(spendRedeemer(a))).toBe(a);
    });
    expect(mintRedeemer("byPosition")).toEqual(con(1));
    expect(cborOf(mintRedeemer({ create: AIKEN.seed }))).toBe(
      cborOf(con(0, [con(0, [{ bytes: AIKEN.seed.txHash }, i(3)])])),
    );
    expect(stakeRedeemer("certify")).toEqual(con(0));
    expect(stakeRedeemer("withdraw")).toEqual(con(1));
    expect(payoutTag(AIKEN.id)).toEqual({ bytes: AIKEN.id });
    expect(treasuryTag(AIKEN.id2)).toEqual({ bytes: AIKEN.id2 });
  });
});

describe("SM-G04 a datum that is not a PositionDatum does not decode", () => {
  const good = encodePositionDatum({ state: "offer", terms, cycle: 0, expiresAt: 1 });
  const malformed: [string, PlutusJson][] = [
    ["an unknown constructor", con(3, [])],
    ["a missing field", con(0, [encodeLoanTerms(terms), i(0)])],
    ["a bytes field where an int belongs", con(0, [encodeLoanTerms(terms), { bytes: "00" }, i(1)])],
    ["terms with 7 fields", con(0, [con(0, []), i(0), i(1)])],
    ["a list", { list: [] }],
    ["a bare integer", i(5)],
  ];
  it("SM-G04 a well-formed Offer decodes (passes)", () => {
    expect(decodePositionDatum(good).state).toBe("offer");
  });
  it.each(malformed)("SM-G04 %s is refused (fails)", (_name, data) => {
    expect(() => decodePositionDatum(data)).toThrow(DataError);
  });
  it("SM-G04 bad pieces: EndOfTerm 3, Holding 3, Option 2, pointer address, bad CBOR", () => {
    expect(() => decodeEndOfTerm(con(3))).toThrow(DataError);
    expect(() => decodeHolding(con(3))).toThrow(DataError);
    const t = encodeLoanTerms(terms) as { fields: PlutusJson[] };
    const badOption = con(0, [...t.fields.slice(0, 6), con(2, []), t.fields[7] ?? i(0)]);
    expect(() => decodeLoanTerms(badOption)).toThrow(DataError);
    expect(() => parseDatum("zz")).toThrow(DataError);
    expect(() => payoutTag("00")).toThrow(DataError);
    expect(() => treasuryTag("00")).toThrow(DataError);
    expect(() => decodeSpendRedeemer(con(6))).toThrow(DataError);
    expect(() => encodeLoanTerms({ ...terms, rewardsTo: "addr1qx" })).toThrow(DataError);
    expect(() => decodePositionDatum(good, "mainnet" as never)).toThrow(DataError);
  });
  it("SM-G04 the codec keeps decoded addresses on the test network", () => {
    const back = decodeLoanTerms(encodeLoanTerms({ ...terms, proceedsTo: addresses.borrower }));
    expect(back.proceedsTo).toBe(addresses.borrower);
  });
});

describe("SM-ST02 the v1 Settings ranges (checked before deploy)", () => {
  it("SM-ST02 the devnet Settings are admissible (passes)", () => {
    expect(settingsProblem(settings)).toBeNull();
  });
  const broken: [string, Partial<ProtocolSettings>][] = [
    ["min_ratio_bps 9999", { minRatioBps: 9_999 }],
    ["min_ratio_bps above max_ratio_bps", { minRatioBps: 50_001 }],
    ["price_nft policy of 27 bytes", { priceNft: { policyId: "9e".repeat(27), assetName: "" } }],
    [
      "price_nft name of 33 bytes",
      { priceNft: { policyId: hash28("9e"), assetName: "00".repeat(33) } },
    ],
    ["max_price_age_ms 0", { maxPriceAgeMs: 0 }],
    ["min_price num 0", { minPrice: { num: 0n, den: 1n } }],
    ["max_price den 0", { maxPrice: { num: 1n, den: 0n } }],
    ["min_price above max_price", { minPrice: { num: 100_000_001n, den: 1n } }],
    ["notice_ms -1", { noticeMs: -1 }],
    ["notice_ms 59 999 (review 2)", { noticeMs: 59_999 }],
    ["notice_ms 0 with grace 0 (review 2)", { noticeMs: 0, graceMs: 0 }],
    ["treasury_share_bps -1", { treasuryShareBps: -1 }],
    ["treasury_share_bps 2001 (review 2)", { treasuryShareBps: 2_001 }],
    ["treasury_share_bps 10000 (review 2)", { treasuryShareBps: 10_000 }],
    ["min_principal 0 (SM-ST01)", { minPrincipal: 0n }],
    ["repay window of 59 999 ms (SM-ST01)", { repayWindowMs: 59_999 }],
    ["max_validity_ms above 3 h (SM-ST01)", { maxValidityMs: 10_800_001 }],
    ["min duration not above the window (SM-ST01)", { minDurationMs: 60_000 }],
  ];
  it.each(broken)("SM-ST02 %s is refused (fails)", (_name, change) => {
    expect(settingsProblem({ ...settings, ...change })).not.toBeNull();
  });
  it("SM-ST02 the edges themselves are admissible", () => {
    const edges: Partial<ProtocolSettings>[] = [
      { minRatioBps: 10_000, maxRatioBps: 10_000 },
      { treasuryShareBps: 0 },
      { treasuryShareBps: 2_000 },
      { noticeMs: 60_000 },
      { graceMs: 0 },
      { minPrice: { num: 1n, den: 3n }, maxPrice: { num: 2n, den: 6n } },
    ];
    for (const change of edges) expect(settingsProblem({ ...settings, ...change })).toBeNull();
  });
});
