// Position NFT names and position decoding. spec/yieldloan.md, Assets.
import { mConStr0, resolveDataHash, type UTxO } from "@meshsdk/core";

import { addressCredentials, DataError, parseDatum } from "./data.js";
import { decodePositionDatum, decodeSettingsDatum, type ProtocolSettings } from "./datum.js";
import type { Credential, Deployment, Position } from "./types.js";

/**
 * blake2b_256 of the CBOR-serialised seed output reference, which is the data
 * hash of `OutputReference { transaction_id, output_index }`.
 */
export function positionName(seed: { txHash: string; outputIndex: number }): string {
  return resolveDataHash(mConStr0([seed.txHash, BigInt(seed.outputIndex)]));
}

export function quantityOf(utxo: UTxO, unit: string): bigint {
  const asset = utxo.output.amount.find((a) => a.unit === unit);
  return asset === undefined ? 0n : BigInt(asset.quantity);
}

/** The asset name of the one position NFT the UTxO holds, or null. */
function positionNft(utxo: UTxO, policyId: string): string | null {
  const nfts = utxo.output.amount.filter((a) => a.unit.startsWith(policyId));
  const nft = nfts.length === 1 ? nfts[0] : undefined;
  return nft?.quantity === "1" ? nft.unit.slice(policyId.length) : null;
}

const sameCredential = (a: Credential | null, b: Credential): boolean =>
  a !== null && a.type === b.type && a.hash === b.hash;

/**
 * The position a UTxO at the script holds, or null for anything that is not a
 * valid one: wrong address, no NFT or several, a malformed datum, or a value
 * that does not back the datum. Defensive: such a UTxO is never trusted.
 */
export function decodePosition(utxo: UTxO, deployment: Deployment): Position | null {
  const scriptHash = deployment.yieldloan.scriptHash;
  const name = positionNft(utxo, scriptHash);
  const cbor = utxo.output.plutusData;
  if (name === null || cbor === undefined) return null;
  try {
    const { payment, stake } = addressCredentials(utxo.output.address);
    if (!sameCredential(payment, { type: "script", hash: scriptHash })) return null;
    const datum = decodePositionDatum(parseDatum(cbor));
    const ref = { txHash: utxo.input.txHash, outputIndex: utxo.input.outputIndex };
    const { terms } = datum;
    if (datum.kind === "offer") {
      const unit = terms.principal.policyId + terms.principal.assetName;
      if (quantityOf(utxo, unit) < terms.principalAmount) return null;
      return { kind: "offer", name, utxo: ref, terms, expiresAt: datum.expiresAt };
    }
    const backed = quantityOf(utxo, "lovelace") >= terms.collateralLovelace + datum.reserveLovelace;
    if (!backed || !sameCredential(stake, terms.lenderStake)) return null;
    return {
      kind: "active",
      name,
      utxo: ref,
      terms,
      borrowerAddress: datum.borrowerAddress,
      reserveLovelace: datum.reserveLovelace,
      repayFrom: datum.repayFrom,
      defaultFrom: datum.defaultFrom,
    };
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
}

/**
 * The protocol Settings a UTxO holds, or null when it is not the Settings UTxO:
 * not at the Settings script, no Settings NFT, or a datum that does not decode.
 * The backend reads `paused` from it for `GET /api/config` (LC-15).
 */
export function decodeSettings(utxo: UTxO, deployment: Deployment): ProtocolSettings | null {
  const { policyId, tokenName } = deployment.settings;
  const cbor = utxo.output.plutusData;
  if (quantityOf(utxo, policyId + tokenName) !== 1n || cbor === undefined) return null;
  try {
    const { payment } = addressCredentials(utxo.output.address);
    if (!sameCredential(payment, { type: "script", hash: policyId })) return null;
    return decodeSettingsDatum(parseDatum(cbor));
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
}
