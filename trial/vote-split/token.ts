// Variant: authority from HOLDING A TOKEN (it must sit in one of the transaction's inputs).
// `node token.ts <step> [...]`
import { ForgeScript, resolveNativeScriptHash, deserializePoolId, type DRep, type MeshTxBuilder, type NativeScript } from "@meshsdk/core";

import { api, BUDGET, builder, ensureFunds, fund, mixedAddress, party, provider, record, run, tokenScript, topup, UNIT, type Party } from "./lib.ts";

const minter = await party("token-minter");
const poolHolder = await party("pool-token-holder");
const voteHolder = await party("vote-token-holder");
const treasury = await party("treasury");

const native: NativeScript = { type: "sig", keyHash: minter.pkh };
const policy = resolveNativeScriptHash(native);
const forge = ForgeScript.fromNativeScript(native);
const POOL = { policy, name: Buffer.from("POOL").toString("hex") };
const VOTE = { policy, name: Buffer.from("VOTE").toString("hex") };
const script = tokenScript(POOL, VOTE, treasury.pkh);
const MIN_OUTPUT = 1_000_000n;
const share = (amount: bigint) => ((amount + 9n) / 10n < MIN_OUTPUT ? MIN_OUTPUT : (amount + 9n) / 10n);

const pool = async () => (await api<{ pool_id_bech32: string }[]>("pools/registrations"))[0]!.pool_id_bech32;

/** A transaction paid by `holder` that spends the UTxO holding `token` back to the holder. */
async function withToken(holder: Party, token: { policy: string; name: string } | null, evaluate: boolean) {
  const tx = await fund(await builder(evaluate), holder);
  if (token !== null) {
    const unit = token.policy + token.name;
    const [utxo] = await provider.fetchAddressUTxOs(holder.address, unit);
    if (utxo === undefined) throw new Error(`${holder.name} holds no ${unit}`);
    tx.txIn(utxo.input.txHash, utxo.input.outputIndex, utxo.output.amount, utxo.output.address);
    tx.txOut(holder.address, [{ unit: "lovelace", quantity: "2000000" }, { unit, quantity: "1" }]);
  }
  return tx;
}
const cert = (tx: MeshTxBuilder, evaluate: boolean) =>
  tx.certificateScript(script.cbor, "V3").certificateRedeemerValue(UNIT, "JSON", evaluate ? undefined : BUDGET);

const rewards = async () => BigInt((await api<{ withdrawable_amount: number }>(`accounts/${script.reward}`)).withdrawable_amount);

async function withdraw(step: string, holder: Party, token: typeof POOL, treasuryShare: bigint | null, evaluate = true) {
  const r = await rewards();
  const tx = await withToken(holder, token, evaluate);
  tx.withdrawalPlutusScriptV3().withdrawal(script.reward, r.toString()).withdrawalScript(script.cbor)
    .withdrawalRedeemerValue(UNIT, "JSON", evaluate ? undefined : BUDGET);
  if (treasuryShare !== null) tx.txOut(treasury.address, [{ unit: "lovelace", quantity: treasuryShare.toString() }]);
  return run(step, tx, [holder], `withdrawn ${r}, to treasury ${treasuryShare ?? "none"}`);
}

const abstain: DRep = { alwaysAbstain: null };
const steps: Record<string, () => Promise<unknown>> = {
  async info() { console.log({ policy, script: { hash: script.hash, reward: script.reward }, account: await api(`accounts/${script.reward}`) }); },
  async setup() {
    for (const p of [minter, poolHolder, voteHolder]) await ensureFunds(p, 300);
    const tx = await fund(await builder(), minter);
    tx.mint("1", policy, POOL.name).mintingScript(forge)
      .mint("1", policy, VOTE.name).mintingScript(forge)
      .txOut(poolHolder.address, [{ unit: "lovelace", quantity: "2000000" }, { unit: policy + POOL.name, quantity: "1" }])
      .txOut(voteHolder.address, [{ unit: "lovelace", quantity: "2000000" }, { unit: policy + VOTE.name, quantity: "1" }]);
    await run("7 mint POOL and VOTE tokens (native policy)", tx, [minter]);
  },
  async register() {
    const tx = await withToken(poolHolder, POOL, true);
    cert(tx.registerStakeCertificate(script.reward), true);
    await run("7 register, POOL token in inputs", tx, [poolHolder]);
  },
  async "delegate-pool"() {
    const tx = await withToken(poolHolder, POOL, true);
    cert(tx.delegateStakeCertificate(script.reward, await pool()), true);
    await run("7 pool delegation, POOL token in inputs", tx, [poolHolder]);
  },
  async "neg-pool"() {
    const tx = await withToken(voteHolder, VOTE, false);
    cert(tx.delegateStakeCertificate(script.reward, await pool()), false);
    await run("7n pool delegation with only the VOTE token (node)", tx, [voteHolder]);
  },
  async "neg-vote"() {
    const tx = await withToken(poolHolder, POOL, false);
    cert(tx.voteDelegationCertificate(abstain, script.reward), false);
    await run("7n vote delegation with only the POOL token (node)", tx, [poolHolder]);
    const none = await withToken(poolHolder, null, false);
    cert(none.voteDelegationCertificate(abstain, script.reward), false);
    await run("7n vote delegation with no token (node)", none, [poolHolder]);
  },
  async vote() {
    const tx = await withToken(voteHolder, VOTE, true);
    cert(tx.voteDelegationCertificate(abstain, script.reward), true);
    await run("7 vote -> AlwaysAbstain, VOTE token in inputs", tx, [voteHolder]);
  },
  async fund() {
    const a = mixedAddress(poolHolder.pkh, script.hash);
    await topup(a, 100_000);
    record({ step: "7 fund token-variant address 100,000 ADA", ok: true, note: a });
  },
  "neg-withdraw": async () => {
    await withdraw("7n withdraw with only the VOTE token (node)", voteHolder, VOTE, share(await rewards()), false);
    await withdraw("7n withdraw with POOL token, no treasury output (node)", poolHolder, POOL, null, false);
  },
  withdraw: async () => withdraw("7 withdraw, POOL token in inputs, 10% to treasury", poolHolder, POOL, share(await rewards())),
};
void deserializePoolId;
for (const name of process.argv.slice(2)) {
  const step = steps[name];
  if (step === undefined) throw new Error(`no step ${name}; have: ${Object.keys(steps).join(", ")}`);
  await step();
}
