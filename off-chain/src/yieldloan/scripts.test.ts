// Script plumbing: the stake template (INTERFACES.md section 1.4), CBOR
// unwrapping, the loan script from a blueprint, and the wallet-side checks
// every builder shares (collateral, funds, transfers).
import { describe, expect, it } from "vitest";

import { DataError, YieldLoanError } from "./errors.js";
import { lenderTokenName, stateTokenName } from "./ids.js";
import {
  applyParams,
  compiledCode,
  loanScript,
  stakeTemplateOf,
  templateHash,
  templateScript,
  TITLES,
  unwrapCbor,
} from "./scripts.js";
import { addresses, blueprint, deployment, keys, settingsNft } from "./test/fixtures.js";
import { Scenario } from "./test/scenario.js";
import { viewOf } from "./test/view.js";
import { checkCollateral, pickCollateral } from "./tx/common.js";
import { buildCreate } from "./tx/position.js";
import { buildProposePrice } from "./tx/price.js";
import { buildTransfer } from "./tx/transfer.js";
import { terms, POOL, utxo, hash32 } from "./test/fixtures.js";

async function refused(promise: Promise<unknown>): Promise<YieldLoanError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof YieldLoanError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("stake template", () => {
  it("SM-G06 the template reproduces MeshJS's hash for random (policy, id) pairs", () => {
    const template = stakeTemplateOf(blueprint, settingsNft, 4);
    const id = "12".repeat(28);
    const policy = "34".repeat(28);
    const code = compiledCode(blueprint, TITLES.stake);
    const direct = applyParams(code, [
      { bytes: settingsNft.policyId },
      { bytes: settingsNft.assetName },
      { bytes: policy },
      { bytes: id },
    ]);
    expect(templateHash(template, policy, id)).toBe(direct.hash);
    expect(templateScript(template, policy, id)).toBe(unwrapCbor(direct.cbor));
  });

  it("a template that does not start with the V3 tag is refused", () => {
    expect(() => templateScript({ prefix: "02", middle: "", suffix: "" }, "", "")).toThrow(
      DataError,
    );
  });

  it("a blueprint without a validator is refused", () => {
    expect(() => compiledCode({ validators: [] }, TITLES.stake)).toThrow();
  });
});

describe("unwrapCbor", () => {
  it("strips short and long byte-string headers", () => {
    expect(unwrapCbor("43010203")).toBe("010203");
    expect(unwrapCbor(`5818${"ab".repeat(24)}`)).toBe("ab".repeat(24));
    expect(unwrapCbor(`590100${"cd".repeat(256)}`)).toBe("cd".repeat(256));
  });

  it("refuses anything that is not exactly one byte string", () => {
    expect(() => unwrapCbor("8001")).toThrow(DataError);
    expect(() => unwrapCbor("4301")).toThrow(DataError);
  });
});

describe("loanScript", () => {
  it("without a blueprint: the hash and address only; with one: the CBOR, checked", () => {
    expect(loanScript(deployment).cbor).toBeNull();
    expect(loanScript(deployment, blueprint).hash).toBe(deployment.loan.scriptHash);
    const other = { ...deployment, settings: { ...deployment.settings, tokenName: "00" } };
    expect(() => loanScript(other, blueprint)).toThrow(DataError);
  });
});

describe("wallet checks", () => {
  it("collateral: a 5 ADA ADA-only UTxO, smallest first; anything else is no-collateral-utxo", () => {
    const ada = (n: bigint, i: number) =>
      utxo({ txHash: hash32("aa"), outputIndex: i }, addresses.lender, { lovelace: n });
    const token = utxo({ txHash: hash32("bb"), outputIndex: 0 }, addresses.lender, {
      lovelace: 9_000_000n,
      [`${"cc".repeat(28)}01`]: 1n,
    });
    expect(pickCollateral([ada(50_000_000n, 0), ada(6_000_000n, 1), token]).input.outputIndex).toBe(
      1,
    );
    expect(() => pickCollateral([ada(4_999_999n, 0), token])).toThrow(YieldLoanError);
    const w = { walletAddress: addresses.lender, walletUtxos: [], collateralUtxo: token };
    expect(() => {
      checkCollateral(w);
    }).toThrow(/5 ADA/);
  });

  it("a wallet whose only UTxO is the collateral still builds, spending it too (regression)", async () => {
    const s = new Scenario();
    const [only] = s.chain.utxosAt(addresses.other);
    if (only === undefined) throw new Error("no UTxO");
    const tx = await buildProposePrice(s.ctx, {
      walletAddress: addresses.other,
      walletUtxos: [only],
      collateralUtxo: only,
      record: { num: 450_000n, den: 1n, asOf: s.now - 1_000 },
      signers: [keys.admin],
    });
    expect(viewOf(tx).inputs.some((u) => u.input.txHash === only.input.txHash)).toBe(true);
  });

  it("insufficient-funds when the wallet lacks the principal", async () => {
    const s = new Scenario();
    const error = await refused(
      buildCreate(s.ctx, {
        ...s.wallet("keeper"),
        terms,
        expiresAt: s.now + 600_000,
        pool: POOL,
      }),
    );
    expect(error.code).toBe("insufficient-funds");
  });

  it("an offer must stay open at least a minute (bad-terms)", async () => {
    const s = new Scenario();
    const error = await refused(
      buildCreate(s.ctx, { ...s.wallet("lender"), terms, expiresAt: s.now + 30_000, pool: POOL }),
    );
    expect(error.code).toBe("bad-terms");
  });
});

describe("UC9 transfer", () => {
  it("UC9 a lender token moves by plain payment, its id read from the name", async () => {
    const s = new Scenario();
    const id = await s.create();
    const unit = deployment.loan.policyId + lenderTokenName(id);
    const tx = await buildTransfer(s.ctx, { ...s.wallet("lender"), unit, to: addresses.other });
    expect(tx.positionId).toBe(id);
    s.chain.apply(tx);
    expect(s.chain.holder(unit)?.output.address).toBe(addresses.other);
  });

  it("UC9 the state token, a foreign token, or a token the wallet lacks is refused", async () => {
    const s = new Scenario();
    const id = await s.create();
    const policy = deployment.loan.policyId;
    const w = s.wallet("lender");
    for (const unit of [policy + stateTokenName(id), `${"ab".repeat(28)}01${id}`, policy + "01"]) {
      expect((await refused(buildTransfer(s.ctx, { ...w, unit, to: addresses.other }))).code).toBe(
        "bad-terms",
      );
    }
    const other = s.wallet("other");
    expect(
      (
        await refused(
          buildTransfer(s.ctx, {
            ...other,
            unit: policy + lenderTokenName(id),
            to: addresses.lender,
          }),
        )
      ).code,
    ).toBe("not-holder");
  });
});
