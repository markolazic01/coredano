// The vote-split trial, one step per command: `node trial.ts <step> [...]`.
// Every outcome is appended to results.jsonl.
import type { DRep, MeshTxBuilder } from "@meshsdk/core";

import {
  api,
  BUDGET,
  builder,
  ensureFunds,
  fund,
  mixedAddress,
  party,
  provider,
  record,
  run,
  signatureScript,
  sleep,
  topup,
  UNIT,
  type Party,
  type Script,
} from "./lib.ts";

const lender = await party("lender");
const borrower = await party("borrower");
const treasury = await party("treasury");
const drepOwner = await party("drep");
// A second instance (another borrower key) that never gets a vote delegation.
const nobody = await party("borrower-never-votes");

const main = signatureScript(lender.pkh, borrower.pkh, treasury.pkh);
const unvoted = signatureScript(lender.pkh, nobody.pkh, treasury.pkh);

const pool = async () =>
  (await api<{ pool_id_bech32: string }[]>("pools/registrations"))[0]!.pool_id_bech32;

const cert = (tx: MeshTxBuilder, s: Script, evaluate: boolean) =>
  tx.certificateScript(s.cbor, "V3").certificateRedeemerValue(UNIT, "JSON", evaluate ? undefined : BUDGET);

const signedBy = (tx: MeshTxBuilder, who: Party[]) => {
  for (const p of who) tx.requiredSignerHash(p.pkh);
  return tx;
};

type Opts = { evaluate?: boolean; payer?: Party };

async function start(o: Opts, fallbackPayer: Party) {
  const evaluate = o.evaluate ?? true;
  const payer = o.payer ?? fallbackPayer;
  return { evaluate, payer, tx: await fund(await builder(evaluate), payer) };
}

async function register(step: string, s: Script, signers: Party[], o: Opts = {}) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  cert(tx.registerStakeCertificate(s.reward), s, evaluate);
  return run(step, signedBy(tx, signers), [...new Set([payer, ...signers])]);
}

async function deregister(step: string, s: Script, signers: Party[], o: Opts = {}) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  cert(tx.deregisterStakeCertificate(s.reward), s, evaluate);
  return run(step, signedBy(tx, signers), [...new Set([payer, ...signers])]);
}

async function delegatePool(step: string, s: Script, signers: Party[], o: Opts = {}) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  cert(tx.delegateStakeCertificate(s.reward, await pool()), s, evaluate);
  return run(step, signedBy(tx, signers), [...new Set([payer, ...signers])]);
}

async function delegateVote(step: string, s: Script, drep: DRep, signers: Party[], o: Opts = {}) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  cert(tx.voteDelegationCertificate(drep, s.reward), s, evaluate);
  return run(step, signedBy(tx, signers), [...new Set([payer, ...signers])]);
}

/** Certificate 10 (pool + vote in one). MeshTxBuilder has no method for it: pushed by hand. */
async function delegateBoth(step: string, s: Script, drep: DRep, signers: Party[], o: Opts = {}) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  const { deserializePoolId } = await import("@meshsdk/core");
  const poolKeyHash = deserializePoolId(await pool());
  tx.meshTxBuilderBody.certificates.push({
    type: "ScriptCertificate",
    certType: { type: "StakeAndVoteDelegation", stakeKeyAddress: s.reward, poolKeyHash, drep },
    redeemer: { data: { type: "JSON", content: JSON.stringify(UNIT) }, exUnits: BUDGET },
    scriptSource: { type: "Provided", script: { code: s.cbor, version: "V3" } },
  } as never);
  return run(step, signedBy(tx, signers), [...new Set([payer, ...signers])]);
}

const rewardsOf = async (s: Script): Promise<bigint> => {
  const a = await api<{ withdrawable_amount: number | string }>(`accounts/${s.reward}`);
  return BigInt(a.withdrawable_amount);
};

/** `treasuryShare`: lovelace to the treasury, or null for no treasury output at all. */
async function withdraw(
  step: string,
  s: Script,
  amount: bigint,
  treasuryShare: bigint | null,
  signers: Party[],
  o: Opts = {},
) {
  const { tx, evaluate, payer } = await start(o, signers[0]!);
  tx.withdrawalPlutusScriptV3()
    .withdrawal(s.reward, amount.toString())
    .withdrawalScript(s.cbor)
    .withdrawalRedeemerValue(UNIT, "JSON", evaluate ? undefined : BUDGET);
  if (treasuryShare !== null) {
    tx.txOut(treasury.address, [{ unit: "lovelace", quantity: treasuryShare.toString() }]);
  }
  return run(
    step,
    signedBy(tx, signers),
    [...new Set([payer, ...signers])],
    `withdrawn ${amount}, to treasury ${treasuryShare ?? "none"}`,
  );
}

const MIN_OUTPUT = 1_000_000n; // above the ~0.86 ADA minimum of a pure-ADA output
/** 10% rounded up; when that is below the minimum-ADA, pay the minimum instead. */
const share = (amount: bigint) => {
  const due = (amount + 9n) / 10n;
  return due < MIN_OUTPUT ? MIN_OUTPUT : due;
};

const epoch = async () => (await api<{ epoch: number }>("epochs/latest")).epoch;

async function drepId(): Promise<string> {
  const d = await drepOwner.wallet.getDRep();
  return (d as { dRepIDCip105: string }).dRepIDCip105;
}

const steps: Record<string, () => Promise<unknown>> = {
  async info() {
    console.log({
      lender: lender.address,
      borrower: borrower.address,
      treasury: treasury.address,
      script: main,
      unvoted: { hash: unvoted.hash, reward: unvoted.reward },
      pool: await pool(),
      epoch: await epoch(),
      drep: await drepOwner.wallet.getDRep(),
    });
  },
  async setup() {
    await ensureFunds(lender, 2000);
    await ensureFunds(borrower, 500);
    await ensureFunds(drepOwner, 1000);
    await ensureFunds(nobody, 100);
  },
  // 1
  register: () => register("1 register (lender signs)", main, [lender]),
  "neg-register-borrower": () =>
    register("1n register by borrower alone (node)", main, [borrower], { evaluate: false }),
  // 2
  "neg-pool-borrower": async () => {
    await delegatePool("4n pool delegation by borrower alone (local eval)", main, [borrower]);
    await delegatePool("4n pool delegation by borrower alone (node)", main, [borrower], {
      evaluate: false,
    });
  },
  "delegate-pool": () => delegatePool("2 pool delegation (lender signs)", main, [lender]),
  // Conway rule probe: withdraw 0 before any vote delegation
  "withdraw-zero-unvoted": () =>
    withdraw("6c withdraw 0 before any vote delegation", main, 0n, null, [lender]),
  // 3 / 4
  "neg-vote-lender": async () => {
    const abstain: DRep = { alwaysAbstain: null };
    await delegateVote("4n vote delegation by lender alone (local eval)", main, abstain, [lender]);
    await delegateVote("4n vote delegation by lender alone (node)", main, abstain, [lender], {
      evaluate: false,
    });
  },
  "vote-abstain": () =>
    delegateVote("3a vote -> AlwaysAbstain (borrower signs)", main, { alwaysAbstain: null }, [borrower]),
  "drep-register": async () => {
    const tx = await fund(await builder(), drepOwner);
    const d = await drepOwner.wallet.getDRep();
    tx.drepRegistrationCertificate(await drepId(), undefined, "500000000");
    tx.requiredSignerHash((d as { publicKeyHash: string }).publicKeyHash);
    let hex: string;
    try {
      hex = await tx.complete();
      // the wallet must sign with its payment key and its DRep key
      const w = await drepOwner.wallet.signTxWitnesses(hex, [
        drepOwner.pkh,
        (d as { publicKeyHash: string }).publicKeyHash,
      ]);
      const { addVKeyWitnessSetToTransaction } = (await import("@meshsdk/core")).cst as never as {
        addVKeyWitnessSetToTransaction: (tx: string, w: string) => string;
      };
      hex = addVKeyWitnessSetToTransaction(hex, w);
      const txHash = await provider.submitTx(hex);
      record({ step: "3b register a DRep (key)", ok: true, txHash, note: await drepId() });
    } catch (e) {
      const any = e as { message?: string; response?: { data?: unknown } };
      record({
        step: "3b register a DRep (key)",
        ok: false,
        error: JSON.stringify(any.response?.data ?? any.message ?? String(e)).slice(0, 1500),
      });
    }
  },
  "vote-drep": async () =>
    delegateVote("3b vote -> registered DRep (borrower signs)", main, { dRepId: await drepId() }, [
      borrower,
    ]),
  "vote-noconf": () =>
    delegateVote(
      "3c vote -> AlwaysNoConfidence (borrower signs)",
      main,
      { alwaysNoConfidence: null },
      [borrower],
    ),
  // combined certificate
  "both-lender-only": () =>
    delegateBoth("combined cert 10 by lender alone (node)", main, { alwaysAbstain: null }, [lender], {
      evaluate: false,
    }),
  "both-borrower-only": () =>
    delegateBoth("combined cert 10 by borrower alone (node)", main, { alwaysAbstain: null }, [borrower], {
      evaluate: false,
    }),
  "both-both": () =>
    delegateBoth("combined cert 10, lender + borrower sign", main, { alwaysAbstain: null }, [
      lender,
      borrower,
    ]),
  // 5
  "fund-stake": async () => {
    const a = mixedAddress(lender.pkh, main.hash);
    await topup(a, 100_000);
    record({ step: "5 fund mixed address 100,000 ADA", ok: true, note: `${a} at epoch ${await epoch()}` });
  },
  "unvoted-setup": async () => {
    await register("6c register second instance (no vote ever)", unvoted, [lender]);
    await delegatePool("6c pool delegation, second instance", unvoted, [lender]);
    const a = mixedAddress(lender.pkh, unvoted.hash);
    await topup(a, 100_000);
    record({ step: "6c fund second instance 100,000 ADA", ok: true, note: `${a} at epoch ${await epoch()}` });
  },
  async rewards() {
    console.log({
      epoch: await epoch(),
      main: await api(`accounts/${main.reward}`),
      unvoted: await api(`accounts/${unvoted.reward}`),
    });
  },
  async "wait-rewards"() {
    for (;;) {
      const [m, u, e] = [await rewardsOf(main), await rewardsOf(unvoted), await epoch()];
      console.log(new Date().toISOString(), { epoch: e, main: m, unvoted: u });
      if (m > 0n) {
        record({ step: "5 rewards appeared", ok: true, note: `epoch ${e}: main ${m}, unvoted ${u}` });
        return;
      }
      await sleep(15_000);
    }
  },
  // 6
  "neg-withdraw-borrower": async () => {
    const r = await rewardsOf(main);
    await withdraw("4n withdraw by borrower alone, treasury paid (node)", main, r, share(r), [borrower], {
      evaluate: false,
    });
  },
  "neg-withdraw-no-treasury": async () => {
    const r = await rewardsOf(main);
    await withdraw("6b withdraw without treasury output (local eval)", main, r, null, [lender]);
    await withdraw("6b withdraw without treasury output (node)", main, r, null, [lender], {
      evaluate: false,
    });
  },
  "neg-withdraw-short": async () => {
    const r = await rewardsOf(main);
    const due = (r + 9n) / 10n;
    if (due - 1n < MIN_OUTPUT) return record({ step: "6b short treasury", ok: false, note: "10% below min-ADA, skipped" });
    await withdraw("6b withdraw with treasury 1 lovelace short (node)", main, r, due - 1n, [lender], {
      evaluate: false,
    });
  },
  withdraw: async () => {
    const r = await rewardsOf(main);
    await withdraw("6a withdraw, 10% to treasury (lender signs)", main, r, share(r), [lender]);
  },
  "withdraw-unvoted": async () => {
    const r = await rewardsOf(unvoted);
    await withdraw("6c withdraw from an account that never delegated its vote", unvoted, r, share(r), [
      lender,
    ]);
  },
  deregister: () => deregister("1 deregister second instance (lender signs)", unvoted, [lender]),
  "neg-deregister-borrower": () =>
    deregister("1n deregister by borrower alone (node)", main, [borrower], { evaluate: false }),
};

for (const name of process.argv.slice(2)) {
  const step = steps[name];
  if (step === undefined) throw new Error(`no step ${name}; have: ${Object.keys(steps).join(", ")}`);
  await step();
}
