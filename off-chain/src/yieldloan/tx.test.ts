import {
  serializeData,
  timeAt,
  type BuiltOutput,
  type BuiltTx,
  type Data,
  type UTxO,
} from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { addressCredentials, bech32Address, parseDatum, YieldLoanError } from "./data.js";
import {
  decodePositionDatum,
  encodeActiveDatum,
  encodeOfferDatum,
  mintAction,
  payoutTag,
  spendAction,
} from "./datum.js";
import { decodePosition, positionName } from "./position.js";
import {
  context,
  network,
  settings,
  settingsUtxo,
  SYSTEM_START,
  testDeployment,
} from "./test/chain.js";
import {
  borrowerAddress,
  borrowerKey,
  hash32,
  lenderAddress,
  lenderKey,
  principalUnit,
  routerScript,
  terms,
  utxo,
} from "./test/fixtures.js";
import {
  buildAcceptOffer,
  buildAcceptOfferTx,
  buildCancelOffer,
  buildCancelOfferTx,
  buildClaimDefault,
  buildClaimDefaultTx,
  buildCreateOffer,
  buildCreateOfferTx,
  buildRepay,
  buildRepayTx,
} from "./tx.js";
import type { Position } from "./types.js";
import { SUBMIT_MARGIN_MS } from "./validity.js";

const { scriptHash } = testDeployment.yieldloan;
const NOW = SYSTEM_START + 3_600_000;
const name = hash32("4e");
const nft = scriptHash + name;
const reserve = 2_000_000n;
const expiresAt = NOW + 86_400_000;

const wallet = (address: string) => {
  const funds = utxo({ txHash: hash32("01"), outputIndex: 0 }, address, {
    lovelace: 1_000_000_000n,
    [principalUnit]: 500_000_000n,
  });
  const collateralUtxo = utxo({ txHash: hash32("02"), outputIndex: 0 }, address, {
    lovelace: 10_000_000n,
  });
  return { walletAddress: address, walletUtxos: [funds, collateralUtxo], collateralUtxo };
};

const offerUtxo = utxo(
  { txHash: hash32("0f"), outputIndex: 0 },
  testDeployment.yieldloan.address,
  { lovelace: reserve, [nft]: 1n, [principalUnit]: terms.principalAmount },
  encodeOfferDatum(terms, expiresAt),
);
const offer = mustDecode(offerUtxo);

const activeUtxo = utxo(
  { txHash: hash32("0a"), outputIndex: 0 },
  bech32Address({ type: "script", hash: scriptHash }, terms.lenderStake),
  { lovelace: terms.collateralLovelace + reserve, [nft]: 1n },
  encodeActiveDatum({
    terms,
    borrowerAddress,
    reserveLovelace: reserve,
    repayFrom: NOW,
    defaultFrom: NOW + 600_000,
  }),
);
const active = mustDecode(activeUtxo);

function mustDecode(u: UTxO): Position {
  const position = decodePosition(u, testDeployment);
  if (position === null) throw new Error("fixture is not a position");
  return position;
}

/** The YieldLoanError a builder refused with. */
async function refusal(built: Promise<unknown>): Promise<YieldLoanError> {
  const error = await built.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof YieldLoanError)) throw new Error("expected a YieldLoanError");
  return error;
}

const byLabel = (built: BuiltTx, label: string): BuiltOutput => {
  const found = built.outputs.find((o) => o.label === label);
  if (found === undefined) throw new Error(`no output labelled ${label}`);
  return found;
};
const inlineDatum = (out: BuiltOutput) => {
  if (out.datum?.type !== "inline") throw new Error("expected an inline datum");
  return parseDatum(out.datum.data.content);
};
const cbor = (data: Data) => serializeData(data);
const redeemer = (built: BuiltTx, tag: string) => built.redeemers.find((r) => r.tag === tag)?.data;

describe("buildCreateOffer", () => {
  const input = { ...wallet(lenderAddress), terms, expiresAt, now: NOW };

  it("mints one NFT named after the spent seed and locks the principal with an Offer datum", async () => {
    const built = await buildCreateOfferTx(context([]), input);
    const seed = { txHash: hash32("01"), outputIndex: 0 };
    const nftUnit = scriptHash + positionName(seed);
    const out = byLabel(built, "offer");
    expect(built.inputs.map((i) => i.txHash)).toContain(seed.txHash);
    expect(built.prototype.body.mint).toEqual({ [scriptHash]: { [positionName(seed)]: "1" } });
    expect(redeemer(built, "MINT")).toBe(cbor(mintAction.mintPosition(seed)));
    expect(out.address).toBe(testDeployment.yieldloan.address);
    expect(out.value[nftUnit]).toBe(1n);
    expect(out.value[principalUnit]).toBe(terms.principalAmount);
    expect(Object.keys(out.value).sort()).toEqual(["lovelace", nftUnit, principalUnit].sort());
    expect(decodePositionDatum(inlineDatum(out))).toEqual({ kind: "offer", terms, expiresAt });
    expect(built.referenceInputs.map((r) => r.txHash)).toContain(
      testDeployment.settings.utxo.txHash,
    );
    expect(built.collateral?.inputs.map((i) => i.txHash)).toEqual([hash32("02")]);
  });

  it("returns the unsigned transaction as CBOR hex", async () => {
    expect(await buildCreateOffer(context([]), input)).toMatch(/^84[0-9a-f]+$/);
  });

  it.each([
    ["paused", { ...settings, paused: true }, terms, "paused"],
    [
      "another principal",
      settings,
      { ...terms, principal: { policyId: hash32("01").slice(0, 56), assetName: "" } },
      "principal asset",
    ],
    ["a small principal", settings, { ...terms, principalAmount: 1n, repayAmount: 1n }, "minimum"],
    ["repay below principal", settings, { ...terms, repayAmount: 1n }, "repay amount"],
    ["no collateral", settings, { ...terms, collateralLovelace: 0n }, "collateral"],
    ["a short duration", settings, { ...terms, durationMs: 1_000 }, "duration"],
    ["a long duration", { ...settings, maxDurationMs: 60_000 }, terms, "duration"],
  ])("refuses an offer when %s", async (_case, current, offerTerms, reason) => {
    const ctx = context([settingsUtxo(current)]);
    await expect(buildCreateOfferTx(ctx, { ...input, terms: offerTerms })).rejects.toThrow(reason);
  });

  it("refuses a Settings UTxO without the Settings NFT", async () => {
    await expect(buildCreateOfferTx(context([settingsUtxo(settings, 0n)]), input)).rejects.toThrow(
      "Settings NFT",
    );
  });

  it("refuses an empty wallet", async () => {
    const empty = { ...input, walletUtxos: [] };
    await expect(buildCreateOfferTx(context([]), empty)).rejects.toThrow(YieldLoanError);
  });

  // An offer born expired could only be cancelled (LC-14).
  it("accepts an offer that expires exactly SUBMIT_MARGIN_MS from now", async () => {
    const built = await buildCreateOfferTx(context([]), {
      ...input,
      expiresAt: NOW + SUBMIT_MARGIN_MS,
    });
    expect(byLabel(built, "offer").address).toBe(testDeployment.yieldloan.address);
  });

  it.each([
    ["already expired", NOW - 1],
    ["expiring now", NOW],
    ["expiring a millisecond inside the margin", NOW + SUBMIT_MARGIN_MS - 1],
    ["not a time", Number.NaN],
    ["a fractional time", NOW + 86_400_000.5],
  ])("refuses an offer %s", async (_case, at) => {
    await expect(buildCreateOfferTx(context([]), { ...input, expiresAt: at })).rejects.toThrow(
      "expires_at must be",
    );
  });

  it("reads Settings from wherever its NFT is now, not from the deployment's pinned UTxO", async () => {
    const moved = { txHash: hash32("e3"), outputIndex: 1 };
    const ctx = context([settingsUtxo({ ...settings, version: 2 }, 1n, moved)], [settingsUtxo()]);
    const built = await buildCreateOfferTx(ctx, input);
    expect(built.referenceInputs).toContainEqual(expect.objectContaining(moved));
    expect(built.referenceInputs.map((r) => r.txHash)).not.toContain(
      testDeployment.settings.utxo.txHash,
    );
  });

  it("applies the moved Settings' values", async () => {
    const moved = { txHash: hash32("e3"), outputIndex: 0 };
    const ctx = context([settingsUtxo({ ...settings, paused: true }, 1n, moved)], [settingsUtxo()]);
    await expect(buildCreateOfferTx(ctx, input)).rejects.toThrow("paused");
  });

  it("refuses when two UTxOs claim the Settings NFT", async () => {
    const twin = settingsUtxo(settings, 1n, { txHash: hash32("e4"), outputIndex: 0 });
    await expect(buildCreateOfferTx(context([settingsUtxo(), twin]), input)).rejects.toThrow(
      "several UTxOs",
    );
  });

  it("refuses a Settings UTxO with no datum", async () => {
    const { input: ref, output } = settingsUtxo();
    const bare = { input: ref, output: { address: output.address, amount: output.amount } };
    await expect(buildCreateOfferTx(context([bare]), input)).rejects.toThrow("no inline datum");
  });
});

describe("buildCancelOffer", () => {
  const input = { ...wallet(lenderAddress), position: offer };

  it("spends the offer, burns the NFT and asks the lender's key to sign", async () => {
    const built = await buildCancelOfferTx(context([offerUtxo]), input);
    expect(redeemer(built, "SPEND")).toBe(cbor(spendAction.cancelOffer()));
    expect(redeemer(built, "MINT")).toBe(cbor(mintAction.burnPosition()));
    expect(built.prototype.body.mint).toEqual({ [scriptHash]: { [name]: "-1" } });
    expect(built.prototype.body.required_signers).toEqual([lenderKey.hash]);
    expect(built.outputs.some((o) => o.address === testDeployment.yieldloan.address)).toBe(false);
  });

  it("refuses a script lender", async () => {
    const scriptLender = { ...terms, lenderAddress: bech32Address(routerScript, null) };
    const lockedByScript = utxo(
      offerUtxo.input,
      testDeployment.yieldloan.address,
      {
        lovelace: reserve,
        [nft]: 1n,
        [principalUnit]: terms.principalAmount,
      },
      encodeOfferDatum(scriptLender, expiresAt),
    );
    const position = mustDecode(lockedByScript);
    await expect(
      buildCancelOfferTx(context([lockedByScript]), { ...input, position }),
    ).rejects.toThrow("script lender");
  });

  it("refuses a position that is no longer an offer", async () => {
    const moved = { ...activeUtxo, input: offerUtxo.input };
    await expect(buildCancelOfferTx(context([moved]), input)).rejects.toThrow("not an offer");
  });

  it("refuses an offer the chain never recorded", async () => {
    await expect(buildCancelOfferTx(context([]), input)).rejects.toThrow("is unknown");
  });

  // The indexer also returns spent outputs by transaction (LC-02).
  it("refuses an offer already accepted or cancelled, as gone", async () => {
    const refused = await refusal(buildCancelOfferTx(context([], [offerUtxo]), input));
    expect(refused.reason).toBe("gone");
    expect(refused.message).toContain("accepted");
  });
});

describe("buildAcceptOffer", () => {
  const input = { ...wallet(borrowerAddress), position: offer, maxFee: 0n, now: NOW };

  it("locks collateral plus reserve at the script, staked to the lender, with an Active datum", async () => {
    const built = await buildAcceptOfferTx(context([offerUtxo]), input);
    const loan = byLabel(built, "loan");
    const { payment, stake } = addressCredentials(loan.address);
    expect(payment).toEqual({ type: "script", hash: scriptHash });
    expect(stake).toEqual(terms.lenderStake);
    expect(loan.value).toEqual({ lovelace: terms.collateralLovelace + reserve, [nft]: 1n });
    expect(loan.script).toBeUndefined();
    const openedAt = timeAt(network, built.validity?.invalidHereafter ?? 0);
    const maturity = openedAt + terms.durationMs;
    expect(decodePositionDatum(inlineDatum(loan))).toEqual({
      kind: "active",
      terms,
      borrowerAddress,
      reserveLovelace: reserve,
      repayFrom: maturity - settings.repayWindowMs,
      defaultFrom: maturity + settings.graceMs,
    });
    expect(redeemer(built, "SPEND")).toBe(cbor(spendAction.acceptOffer(0n)));
    expect(built.referenceInputs.map((r) => r.txHash)).toContain(
      testDeployment.settings.utxo.txHash,
    );
  });

  it("uses a finite range no wider than max_validity_ms that ends by expires_at", async () => {
    const soon = NOW + 90_000;
    const offerSoon = { ...offer, expiresAt: soon } as Position;
    const ctx = context([
      utxo(
        offerUtxo.input,
        offerUtxo.output.address,
        { lovelace: reserve, [nft]: 1n, [principalUnit]: terms.principalAmount },
        encodeOfferDatum(terms, soon),
      ),
    ]);
    const built = await buildAcceptOfferTx(ctx, { ...input, position: offerSoon });
    const from = timeAt(network, built.validity?.invalidBefore ?? 0);
    const until = timeAt(network, built.validity?.invalidHereafter ?? 0);
    expect(until).toBeLessThanOrEqual(soon);
    expect(until - from).toBeLessThanOrEqual(settings.maxValidityMs);
    expect(until).toBeGreaterThan(NOW);
  });

  it("keeps the collateral UTxO out of coin selection", async () => {
    const built = await buildAcceptOfferTx(context([offerUtxo]), input);
    expect(built.inputs.map((i) => i.txHash)).not.toContain(hash32("02"));
    expect(built.collateral?.inputs.map((i) => i.txHash)).toEqual([hash32("02")]);
  });

  it("gives the principal to the borrower", async () => {
    const built = await buildAcceptOfferTx(context([offerUtxo]), input);
    const toBorrower = built.outputs
      .filter((o) => o.address === borrowerAddress)
      .reduce((sum, o) => sum + (o.value[principalUnit] ?? 0n), 0n);
    expect(toBorrower).toBe(500_000_000n + terms.principalAmount);
  });

  it("stakes the collateral to a script credential", async () => {
    const routed = { ...terms, lenderStake: routerScript };
    const routedUtxo = utxo(
      offerUtxo.input,
      offerUtxo.output.address,
      { lovelace: reserve, [nft]: 1n, [principalUnit]: terms.principalAmount },
      encodeOfferDatum(routed, expiresAt),
    );
    const position = mustDecode(routedUtxo);
    const built = await buildAcceptOfferTx(context([routedUtxo]), { ...input, position });
    expect(addressCredentials(byLabel(built, "loan").address).stake).toEqual(routerScript);
  });

  it("pays the fee to the treasury in the principal asset", async () => {
    const charged = { ...settings, feeFixedPpm: 10_000 };
    const ctx = context([offerUtxo, settingsUtxo(charged)]);
    const built = await buildAcceptOfferTx(ctx, { ...input, maxFee: 1_000_000n });
    const fee = byLabel(built, "fee");
    expect(fee.address).toBe(settings.treasuryAddress);
    expect(fee.value[principalUnit]).toBe(1_000_000n);
  });

  it("refuses a fee above max_fee", async () => {
    const ctx = context([offerUtxo, settingsUtxo({ ...settings, feeFixedPpm: 10_000 })]);
    await expect(buildAcceptOfferTx(ctx, input)).rejects.toThrow("max_fee");
  });

  it("refuses when paused", async () => {
    const ctx = context([offerUtxo, settingsUtxo({ ...settings, paused: true })]);
    await expect(buildAcceptOfferTx(ctx, input)).rejects.toThrow("paused");
  });

  it("refuses an expired offer", async () => {
    const refused = await refusal(
      buildAcceptOffer(context([offerUtxo]), { ...input, now: expiresAt + 1 }),
    );
    expect(refused.reason).toBe("too-late");
    expect(refused.message).toContain("expired");
  });

  // A transaction with a second of validity left cannot be signed and land (LC-11).
  it("refuses an offer that expires inside the submit margin", async () => {
    const now = expiresAt - SUBMIT_MARGIN_MS + 1;
    const refused = await refusal(buildAcceptOfferTx(context([offerUtxo]), { ...input, now }));
    expect(refused.reason).toBe("too-late");
    expect(refused.message).toContain("too soon");
  });

  it("accepts an offer exactly SUBMIT_MARGIN_MS before it expires", async () => {
    const now = expiresAt - SUBMIT_MARGIN_MS;
    const built = await buildAcceptOfferTx(context([offerUtxo]), { ...input, now });
    expect(timeAt(network, built.validity?.invalidHereafter ?? 0)).toBeLessThanOrEqual(expiresAt);
  });

  it("refuses an offer someone else already accepted, as gone", async () => {
    const refused = await refusal(buildAcceptOfferTx(context([activeUtxo], [offerUtxo]), input));
    expect(refused.reason).toBe("gone");
  });

  // Settings can change between offer and accept (LC-06).
  it.each([
    ["opens the loan inside its repay window", { repayWindowMs: terms.durationMs }],
    ["leaves no repay window", { repayWindowMs: 0, graceMs: 0 }],
    ["makes the loan claimable at once", { graceMs: -terms.durationMs }],
  ])("refuses when Settings %s", async (_case, change) => {
    const ctx = context([offerUtxo, settingsUtxo({ ...settings, ...change })]);
    await expect(buildAcceptOfferTx(ctx, input)).rejects.toThrow("repay window");
  });
});

describe("buildRepay", () => {
  const input = { ...wallet(borrowerAddress), position: active, now: NOW + 1_000 };

  it("pays the lender the repay amount and the reserve, tagged, and returns the collateral", async () => {
    const built = await buildRepayTx(context([activeUtxo]), input);
    const lender = byLabel(built, "lender");
    expect(lender.address).toBe(lenderAddress);
    expect(lender.value).toEqual({ lovelace: reserve, [principalUnit]: terms.repayAmount });
    expect(inlineDatum(lender)).toEqual(parseDatum(cbor(payoutTag(name))));
    const borrower = byLabel(built, "borrower");
    expect(borrower.address).toBe(borrowerAddress);
    expect(borrower.value).toEqual({ lovelace: terms.collateralLovelace });
    expect(built.prototype.body.mint).toEqual({ [scriptHash]: { [name]: "-1" } });
    expect(redeemer(built, "SPEND")).toBe(cbor(spendAction.repay()));
  });

  it("stays inside the repay window", async () => {
    const built = await buildRepayTx(context([activeUtxo]), input);
    expect(timeAt(network, built.validity?.invalidBefore ?? 0)).toBeGreaterThanOrEqual(NOW);
    expect(timeAt(network, built.validity?.invalidHereafter ?? 0)).toBeLessThanOrEqual(
      NOW + 600_000,
    );
  });

  it("refuses before repay_from, saying when to retry", async () => {
    await expect(
      buildRepayTx(context([activeUtxo]), { ...input, now: NOW - 1_000 }),
    ).rejects.toMatchObject({ reason: "too-early", retryAt: NOW });
  });

  it("refuses from default_from on", async () => {
    const refused = await refusal(
      buildRepayTx(context([activeUtxo]), { ...input, now: NOW + 600_000 }),
    );
    expect(refused.reason).toBe("too-late");
    expect(refused.message).toContain("in default");
  });

  it("refuses inside the submit margin before default_from", async () => {
    const refused = await refusal(
      buildRepayTx(context([activeUtxo]), {
        ...input,
        now: NOW + 600_000 - SUBMIT_MARGIN_MS + 1,
      }),
    );
    expect(refused.reason).toBe("too-late");
    expect(refused.message).toContain("too soon");
  });

  // The exclusive upper bound may equal default_from (LC-12).
  it("ends exactly at default_from when that is the binding bound", async () => {
    const built = await buildRepayTx(context([activeUtxo]), {
      ...input,
      now: NOW + 600_000 - SUBMIT_MARGIN_MS,
    });
    expect(timeAt(network, built.validity?.invalidHereafter ?? 0)).toBe(NOW + 600_000);
  });

  it("refuses a loan already repaid or claimed, as gone", async () => {
    const refused = await refusal(buildRepayTx(context([], [activeUtxo]), input));
    expect(refused.reason).toBe("gone");
    expect(refused.message).toContain("already closed");
  });

  it("refuses an offer", async () => {
    await expect(buildRepayTx(context([offerUtxo]), { ...input, position: offer })).rejects.toThrow(
      "not an active",
    );
  });
});

describe("buildClaimDefault", () => {
  const input = { ...wallet(lenderAddress), position: active, now: NOW + 600_000 };

  it("sends the collateral and the reserve to the lender, tagged, and burns the NFT", async () => {
    const built = await buildClaimDefaultTx(context([activeUtxo]), input);
    const lender = byLabel(built, "lender");
    expect(lender.address).toBe(lenderAddress);
    expect(lender.value).toEqual({ lovelace: terms.collateralLovelace + reserve });
    expect(inlineDatum(lender)).toEqual(parseDatum(cbor(payoutTag(name))));
    expect(built.prototype.body.mint).toEqual({ [scriptHash]: { [name]: "-1" } });
    expect(redeemer(built, "SPEND")).toBe(cbor(spendAction.claimDefault()));
    expect(timeAt(network, built.validity?.invalidBefore ?? 0)).toBeGreaterThanOrEqual(
      NOW + 600_000,
    );
    expect(built.validity?.invalidHereafter).toBeUndefined();
  });

  it("refuses before default_from, saying when to retry", async () => {
    await expect(
      buildClaimDefaultTx(context([activeUtxo]), { ...input, now: NOW + 599_999 }),
    ).rejects.toMatchObject({ reason: "too-early", retryAt: NOW + 600_000 });
  });

  it("refuses a loan whose stake credential was changed", async () => {
    const hijacked: UTxO = {
      ...activeUtxo,
      output: {
        ...activeUtxo.output,
        address: bech32Address({ type: "script", hash: scriptHash }, borrowerKey),
      },
    };
    await expect(buildClaimDefaultTx(context([hijacked]), input)).rejects.toThrow("not an active");
  });
});

describe("the CBOR wrappers", () => {
  it("return the same transaction as the detailed builders", async () => {
    const cancel = { ...wallet(lenderAddress), position: offer };
    const repay = { ...wallet(borrowerAddress), position: active, now: NOW + 1_000 };
    const claim = { ...wallet(lenderAddress), position: active, now: NOW + 600_000 };
    expect(await buildCancelOffer(context([offerUtxo]), cancel)).toBe(
      (await buildCancelOfferTx(context([offerUtxo]), cancel)).tx,
    );
    expect(await buildRepay(context([activeUtxo]), repay)).toBe(
      (await buildRepayTx(context([activeUtxo]), repay)).tx,
    );
    expect(await buildClaimDefault(context([activeUtxo]), claim)).toBe(
      (await buildClaimDefaultTx(context([activeUtxo]), claim)).tx,
    );
  });
});
