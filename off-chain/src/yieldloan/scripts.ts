// Scripts and addresses: the stake template (INTERFACES.md section 1.4), the
// per-position stake script, the loan script and the position addresses. The
// blueprint is passed in (browser-safe); builders never read it, they spend
// through the deployment's reference script.
import { resolveScriptHash, serializeRewardAddress } from "@meshsdk/core";

import { encodeOutputReference, encodeStakeTemplate } from "./codec.js";
import { b, bech32Address, cborOf, con, encodeCredential, i, type PlutusJson } from "./data.js";
import { DataError } from "./errors.js";
import { applyDataParams } from "./flat.js";
import { blake2b224 } from "./ids.js";
import type { AssetId, Blueprint, Deployment, Hex, StakeTemplate, UtxoRef } from "./types.js";

export const TITLES = {
  loan: "yieldloan.yieldloan.spend",
  stake: "stake.stake.publish",
  price: "price.price.spend",
  settings: "settings.settings.spend",
  admin: "admin.admin.withdraw",
} as const;

/** Plutus V3 scripts hash with this language tag in front of their CBOR. */
const V3_TAG = "03";
const SENTINEL_LOAN = "ab".repeat(28);
const SENTINEL_ID = "cd".repeat(28);

export function compiledCode(blueprint: Blueprint, title: string): Hex {
  const validator = blueprint.validators.find((v) => v.title === title);
  if (validator === undefined) throw new DataError(`the blueprint has no validator ${title}`);
  return validator.compiledCode;
}

/**
 * A script applied to Plutus JSON parameters, in MeshJS's (double CBOR) form, and its hash. Not
 * MeshJS's `applyParamsToScript`: it cuts byte strings over 64 bytes (flat.ts), and the loan
 * validator's stake template is about 2.9 KB.
 */
export function applyParams(code: Hex, params: PlutusJson[]): { cbor: Hex; hash: Hex } {
  const cbor = applyDataParams(
    code,
    params.map((p) => cborOf(p)),
  );
  return { cbor, hash: resolveScriptHash(cbor, "V3") };
}

/** Strip one CBOR byte-string header; throws when `hex` is not exactly one byte string. */
export function unwrapCbor(hex: Hex): Hex {
  const head = parseInt(hex.slice(0, 2), 16);
  if (head < 0x40 || head > 0x5b) throw new DataError("not a CBOR byte string");
  const extra = head < 0x58 ? 0 : 2 ** (head - 0x58);
  const length = extra === 0 ? head - 0x40 : parseInt(hex.slice(2, 2 + extra * 2), 16);
  const body = hex.slice(2 + extra * 2);
  if (body.length !== length * 2) throw new DataError("CBOR byte string of the wrong length");
  return body;
}

const indexesOf = (hex: Hex, needle: Hex): number[] => {
  const found: number[] = [];
  for (let at = hex.indexOf(needle); at !== -1; at = hex.indexOf(needle, at + 2)) {
    if (at % 2 === 0) found.push(at);
  }
  return found;
};

/** The stake script's hash from the template, as the loan validator computes it. */
export function templateHash(template: StakeTemplate, loanPolicy: Hex, id: Hex): Hex {
  return blake2b224(template.prefix + loanPolicy + template.middle + id + template.suffix);
}

/** The stake script's singly wrapped CBOR from the template (the prefix minus its V3 tag). */
export function templateScript(template: StakeTemplate, loanPolicy: Hex, id: Hex): Hex {
  if (!template.prefix.startsWith(V3_TAG)) throw new DataError("a template prefix starts with 03");
  return template.prefix.slice(2) + loanPolicy + template.middle + id + template.suffix;
}

/**
 * The stake template (INTERFACES.md section 1.4): the stake validator applied to the Settings NFT
 * and two sentinels, cut around them. Self-checking: the template's hash must equal MeshJS's hash
 * of the script applied to real values, for `checks` random pairs.
 */
export function stakeTemplateOf(
  blueprint: Blueprint,
  settingsNft: AssetId,
  checks = 8,
  random: () => Hex = randomHash,
): StakeTemplate {
  const code = compiledCode(blueprint, TITLES.stake);
  const params = (loan: Hex, id: Hex): PlutusJson[] => [
    b(settingsNft.policyId),
    b(settingsNft.assetName),
    b(loan),
    b(id),
  ];
  const single = unwrapCbor(applyParams(code, params(SENTINEL_LOAN, SENTINEL_ID)).cbor);
  const [loanAt, ...moreLoan] = indexesOf(single, SENTINEL_LOAN);
  const [idAt, ...moreId] = indexesOf(single, SENTINEL_ID);
  if (loanAt === undefined || idAt === undefined || moreLoan.length > 0 || moreId.length > 0) {
    throw new DataError("each sentinel must occur exactly once in the applied stake script");
  }
  if (loanAt > idAt) throw new DataError("the stake script's parameters are out of order");
  const template: StakeTemplate = {
    prefix: V3_TAG + single.slice(0, loanAt),
    middle: single.slice(loanAt + SENTINEL_LOAN.length, idAt),
    suffix: single.slice(idAt + SENTINEL_ID.length),
  };
  for (let n = 0; n < checks; n++) {
    const [loan, id] = [random(), random()];
    if (templateHash(template, loan, id) !== applyParams(code, params(loan, id)).hash) {
      throw new DataError("the stake template does not reproduce MeshJS's script hash");
    }
  }
  return template;
}

function randomHash(): Hex {
  const bytes = new Uint8Array(28);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The reward (stake) address of a script hash, on the test networks. */
export const rewardAddressOf = (scriptHash: Hex): string =>
  String(serializeRewardAddress(scriptHash, true, 0));

/** This position's stake script: its CBOR (carried inline), hash and reward address. */
export function stakeScript(
  deployment: Pick<Deployment, "loan" | "stake">,
  id: Hex,
): { cbor: Hex; hash: Hex; rewardAddress: string } {
  const { template } = deployment.stake;
  const hash = templateHash(template, deployment.loan.policyId, id);
  return {
    cbor: templateScript(template, deployment.loan.policyId, id),
    hash,
    rewardAddress: rewardAddressOf(hash),
  };
}

/** Offer: the loan script's enterprise address; Active and Ended: staked to the position's script. */
export function positionAddress(
  deployment: Pick<Deployment, "loan" | "stake">,
  id: Hex,
  state: "offer" | "active" | "ended",
): string {
  const payment = { type: "script" as const, hash: deployment.loan.scriptHash };
  if (state === "offer") return bech32Address(payment, null);
  return bech32Address(payment, { type: "script", hash: stakeScript(deployment, id).hash });
}

/** The loan validator's parameters: the Settings NFT and the stake template. */
export function loanParams(settingsNft: AssetId, template: StakeTemplate): PlutusJson[] {
  return [b(settingsNft.policyId), b(settingsNft.assetName), encodeStakeTemplate(template)];
}

/**
 * The loan script. `cbor` needs the blueprint (deploy, tests); builders use the reference script,
 * so without one it is null.
 */
export function loanScript(
  deployment: Pick<Deployment, "loan" | "settings" | "stake">,
  blueprint?: Blueprint,
): { cbor: Hex | null; hash: Hex; address: string } {
  const address = bech32Address({ type: "script", hash: deployment.loan.scriptHash }, null);
  if (blueprint === undefined) return { cbor: null, hash: deployment.loan.scriptHash, address };
  const applied = applyParams(
    compiledCode(blueprint, TITLES.loan),
    loanParams(
      { policyId: deployment.settings.policyId, assetName: deployment.settings.tokenName },
      deployment.stake.template,
    ),
  );
  // A public script hash, not a secret: compared as data.
  if (applied.hash !== deployment.loan.scriptHash) {
    throw new DataError("the blueprint's loan script is not the deployed one");
  }
  return { cbor: applied.cbor, hash: applied.hash, address };
}

/** A ContractsLibrary Settings instance (Settings or the price record): `(seed, admin, name, delay)`. */
export function settingsLikeParams(
  seed: UtxoRef,
  adminScriptHash: Hex,
  tokenName: Hex,
  applyDelayMs: number,
): PlutusJson[] {
  return [
    encodeOutputReference(seed),
    encodeCredential({ type: "script", hash: adminScriptHash }),
    b(tokenName),
    i(applyDelayMs),
  ];
}

/** The admin script's parameters: `(members, threshold)`. */
export function adminParams(members: Hex[], threshold: number): PlutusJson[] {
  return [{ list: members.map(b) }, i(threshold)];
}

/** The unit redeemer `Constr 0 []` (the admin script's withdraw-zero). */
export const UNIT_REDEEMER: PlutusJson = con(0);
