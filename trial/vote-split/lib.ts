// Shared helpers for the vote-split trial. Runs against the already running devnet only.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyParamsToScript,
  customNetwork,
  deserializeAddress,
  MeshTxBuilder,
  MeshWallet,
  resolveScriptHash,
  serializeAddressObj,
  serializeRewardAddress,
  YaciProvider,
  type UTxO,
} from "@meshsdk/core";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const API = "http://localhost:8080/api/v1";
export const ADMIN = "http://localhost:10000";
const STATE = join(HERE, ".state.json");
export const LOG = join(HERE, "results.jsonl");

export const provider = new YaciProvider(`${API}/`, ADMIN);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function api<T = unknown>(path: string): Promise<T> {
  const res = await fetch(`${API}/${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

type State = Record<string, string[]>;
function state(): State {
  return existsSync(STATE) ? (JSON.parse(readFileSync(STATE, "utf8")) as State) : {};
}

export type Party = { name: string; wallet: MeshWallet; address: string; pkh: string };

/** A wallet by name, created on first use; mnemonics stay in the gitignored .state.json. */
export async function party(name: string): Promise<Party> {
  const s = state();
  if (s[name] === undefined) {
    s[name] = MeshWallet.brew(false, 256) as string[];
    writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });
  }
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: s[name] },
  });
  await wallet.init();
  const address = wallet.getAddresses().enterpriseAddressBech32!;
  return { name, wallet, address, pkh: deserializeAddress(address).pubKeyHash };
}

export async function topup(address: string, ada: number): Promise<void> {
  const res = await fetch(`${ADMIN}/local-cluster/api/addresses/topup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address, adaAmount: ada }),
  });
  if (!res.ok) throw new Error(`topup ${res.status}: ${await res.text()}`);
}

export async function ensureFunds(p: Party, ada: number): Promise<void> {
  const utxos = await provider.fetchAddressUTxOs(p.address);
  if (utxos.length >= 2) return;
  await topup(p.address, ada);
  await topup(p.address, 20); // a small pure-ADA UTxO for collateral
  for (let i = 0; i < 60; i++) {
    if ((await provider.fetchAddressUTxOs(p.address)).length >= 2) return;
    await sleep(1000);
  }
  throw new Error(`topup of ${p.name} never showed up`);
}

const blueprint = JSON.parse(readFileSync(join(HERE, "plutus.json"), "utf8")) as {
  validators: { title: string; compiledCode: string }[];
};
const code = (title: string) => {
  const v = blueprint.validators.find((x) => x.title === title);
  if (v === undefined) throw new Error(`no validator ${title}`);
  return v.compiledCode;
};

const keyAddressData = (pkh: string) => ({
  constructor: 0,
  fields: [{ constructor: 0, fields: [{ bytes: pkh }] }, { constructor: 1, fields: [] }],
});

export type Script = { cbor: string; hash: string; reward: string };
const scriptOf = (cbor: string): Script => {
  const hash = resolveScriptHash(cbor, "V3");
  return { cbor, hash, reward: serializeRewardAddress(hash, true, 0) as string };
};

export function signatureScript(lender: string, borrower: string, treasuryPkh: string): Script {
  return scriptOf(
    applyParamsToScript(
      code("vote_split.vote_split.publish"),
      [{ bytes: lender }, { bytes: borrower }, keyAddressData(treasuryPkh)],
      "JSON",
    ),
  );
}

export function tokenScript(
  pool: { policy: string; name: string },
  vote: { policy: string; name: string },
  treasuryPkh: string,
): Script {
  return scriptOf(
    applyParamsToScript(
      code("vote_split.vote_split_token.publish"),
      [
        { bytes: pool.policy },
        { bytes: pool.name },
        { bytes: vote.policy },
        { bytes: vote.name },
        keyAddressData(treasuryPkh),
      ],
      "JSON",
    ),
  );
}

/** payment = a plain key, stake = the script credential */
export const mixedAddress = (pkh: string, scriptHash: string): string =>
  serializeAddressObj(
    {
      constructor: 0,
      fields: [
        { constructor: 0, fields: [{ bytes: pkh }] },
        {
          constructor: 0,
          fields: [{ constructor: 0, fields: [{ constructor: 1, fields: [{ bytes: scriptHash }] }] }],
        },
      ],
    } as never,
    0,
  );

let network: ReturnType<typeof customNetwork> | undefined;
async function devnet() {
  if (network === undefined) {
    const g = await api<{ system_start: number; slot_length: number; epoch_length: number }>("genesis");
    network = customNetwork({
      name: "devnet",
      systemStart: g.system_start * 1000,
      slotLengthMs: g.slot_length * 1000,
      epochLength: g.epoch_length,
    });
  }
  return network;
}

/** `evaluate: false` keeps the declared units, so the node itself is the judge. */
export async function builder(evaluate = true): Promise<MeshTxBuilder> {
  return new MeshTxBuilder({
    fetcher: provider,
    submitter: provider,
    network: await devnet(),
    ...(evaluate ? {} : { evaluator: null }),
  });
}

const lovelace = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const pure = (u: UTxO) => u.output.amount.length === 1;

/** Payer's inputs, change and collateral. */
export async function fund(tx: MeshTxBuilder, payer: Party): Promise<MeshTxBuilder> {
  const utxos = await provider.fetchAddressUTxOs(payer.address);
  const collateral = utxos
    .filter((u) => pure(u) && lovelace(u) >= 5_000_000n)
    .sort((a, b) => Number(lovelace(a) - lovelace(b)))[0];
  if (collateral === undefined) throw new Error(`${payer.name} has no collateral UTxO`);
  return tx
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .selectUtxosFrom(utxos.filter((u) => u !== collateral))
    .changeAddress(payer.address);
}

export async function confirmed(txHash: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await provider.fetchUTxOs(txHash).catch(() => [])).length > 0) return;
    await sleep(1000);
  }
  throw new Error(`${txHash} was not confirmed`);
}

export type Outcome = {
  step: string;
  ok: boolean;
  txHash?: string;
  fee?: string;
  units?: unknown;
  size?: number;
  error?: string;
  stage?: string;
  note?: string;
};

export function record(o: Outcome): Outcome {
  writeFileSync(LOG, `${JSON.stringify({ at: new Date().toISOString(), ...o })}\n`, { flag: "a" });
  console.log(JSON.stringify(o));
  return o;
}

const text = (e: unknown): string => {
  const any = e as { message?: string; response?: { data?: unknown } };
  const data = any?.response?.data;
  const raw = data === undefined ? (any?.message ?? String(e)) : typeof data === "string" ? data : JSON.stringify(data);
  // the node echoes the whole script in base64: drop it
  const s = raw.replace(/[A-Za-z0-9+/=]{200,}/g, "<bytes>").replace(/\\+/g, "");
  return s.length > 1500 ? `${s.slice(0, 1500)}...` : s;
};

/**
 * Build, sign with every signer, submit, wait. Never throws: the outcome says at which stage
 * (build = local evaluation, submit = the node) it stopped.
 */
export async function run(
  step: string,
  tx: MeshTxBuilder,
  signers: Party[],
  note?: string,
): Promise<Outcome> {
  let hex: string;
  try {
    hex = await tx.complete();
  } catch (e) {
    return record({ step, ok: false, stage: "build", error: text(e), note });
  }
  try {
    for (const s of signers) hex = await s.wallet.signTx(hex, true);
    const txHash = await provider.submitTx(hex);
    await confirmed(txHash);
    const info = await api<{ fees: string; size: number }>(`txs/${txHash}`).catch(() => undefined);
    const redeemers = await api<unknown[]>(`txs/${txHash}/redeemers`).catch(() => undefined);
    return record({
      step,
      ok: true,
      txHash,
      fee: info?.fees,
      size: info?.size ?? hex.length / 2,
      units: redeemers,
      note,
    });
  } catch (e) {
    return record({ step, ok: false, stage: "submit", error: text(e), note });
  }
}

export const UNIT = { constructor: 0, fields: [] };
export const BUDGET = { mem: 400_000, steps: 200_000_000 };
