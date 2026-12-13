// Wallet lab through build -> sign -> submit: every profile x sign behaviour x submit outcome.
// Invariants: a failure is typed and says what happened; nothing is signed without collateral;
// nothing is submitted after a refusal or an abandoned sheet; a submit is never retried by the flow.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  labModule,
  labWallet,
  PROFILES,
  type Profile,
  type SignMode,
} from "../../test/browserWalletLab";
import { ApiError, type ApiClient } from "../api/client";
import { classifyFailure, SubmitOutcomeUnknown } from "../errors";
import { cip30Adapters } from "../wallet/cip30";
import { pickCollateral, WalletError } from "../wallet/types";
import type { TxBuilders } from "./builders";
import { FlowAbandoned, runTx, SIGN_TIMEOUT_MS } from "./flow";
import type { TxAction } from "./summary";

type SubmitMode = "ok" | "submit_failed" | "timeout" | "network" | "rejected";
const submits: SubmitMode[] = [
  "ok",
  "submit_failed",
  "timeout",
  "network",
  "rejected",
];
const signs: SignMode[] = ["approve", "refuse", "error", "account-changed"];
const profiles = Object.keys(PROFILES) as Profile[];
const action = { kind: "repay", position: { id: "p1" } } as unknown as TxAction;

const builders = (built: { n: number }) =>
  new Proxy({} as TxBuilders, {
    get: () => () => {
      built.n++;
      return Promise.resolve({
        cbor: "84a0",
        positionId: "p1",
        validFrom: null,
        validTo: 99,
      });
    },
  });

function api(mode: SubmitMode, sent: { n: number }) {
  return {
    submit: () => {
      sent.n++;
      if (mode === "ok") return Promise.resolve({ txHash: "ab".repeat(32) });
      if (mode === "rejected")
        return Promise.reject(
          new ApiError(400, "rejected", "BadInputsUTxO: already spent"),
        );
      return Promise.reject(new ApiError(502, mode, "relay"));
    },
  } as unknown as ApiClient;
}

async function setup(profile: Profile, sign: SignMode, mode: SubmitMode) {
  const lab = labWallet({ profile, sign, collateral: "empty" });
  const [a] = await cip30Adapters("devnet", labModule({ lab: lab.wallet }));
  if (!a) throw new Error("no adapter");
  const wallet = await a.connect();
  const built = { n: 0 };
  const sent = { n: 0 };
  return {
    lab,
    wallet,
    built,
    sent,
    deps: { builders: builders(built), api: api(mode, sent), wallet },
  };
}

const hooks = { onStep: () => undefined, alive: () => true };

describe("wallet lab: build, sign, submit matrix (WAL-LAB-3)", () => {
  for (const profile of profiles)
    for (const sign of signs)
      for (const mode of submits) {
        it(`${profile} / sign ${sign} / submit ${mode}`, async () => {
          const s = await setup(profile, sign, mode);
          const r = await runTx(action, s.deps, hooks).catch((e: unknown) => e);
          const hasCollateral =
            pickCollateral(await s.wallet.getUtxos()) !== undefined;
          expect(s.sent.n).toBeLessThanOrEqual(1);
          if (!hasCollateral) {
            expect((r as WalletError).code).toBe("no-collateral");
            expect(s.lab.calls.signTx).toBe(0);
            expect(s.built.n).toBe(0);
            return;
          }
          if (sign !== "approve") {
            expect(r).toBeInstanceOf(WalletError);
            expect(s.sent.n).toBe(0);
            if (sign === "refuse") expect(classifyFailure(r)).toBe("declined");
            return;
          }
          expect(s.sent.n).toBe(1);
          if (mode === "ok")
            expect(r).toMatchObject({ positionId: "p1", validTo: 99 });
          else if (mode === "rejected")
            expect(classifyFailure(r)).toBe("taken");
          else {
            expect(r).toBeInstanceOf(SubmitOutcomeUnknown);
            expect(classifyFailure(r)).toBe("unknown");
          }
        });
      }
});

describe("wallet lab: interrupted flows (WAL-LAB-4)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("a sheet closed while the wallet asks to sign never submits", async () => {
    const s = await setup("rich", "approve", "ok");
    let alive = true;
    const p = runTx(action, s.deps, {
      onStep: (step) => {
        if (step === "signing") alive = false;
      },
      alive: () => alive,
    }).catch((e: unknown) => e);
    expect(await p).toBeInstanceOf(FlowAbandoned);
    expect(s.sent.n).toBe(0);
  });
  it("a wallet that never answers the sign prompt times out, nothing sent (TX-3)", async () => {
    vi.useFakeTimers();
    const s = await setup("rich", "hang", "ok");
    const p = runTx(action, s.deps, hooks).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(SIGN_TIMEOUT_MS + 1);
    const r = (await p) as WalletError;
    expect(r.code).toBe("timeout");
    expect(r.message).toMatch(/Nothing was sent/);
    expect(s.sent.n).toBe(0);
  });
  it("an account switched after connect stops before building (WAL-1)", async () => {
    const s = await setup("rich", "approve", "ok");
    s.lab.set({ address: "addr_test1other" });
    const r = (await runTx(action, s.deps, hooks).catch(
      (e: unknown) => e,
    )) as WalletError;
    expect(r.code).toBe("account-changed");
    expect(s.built.n).toBe(0);
  });
  it("a wallet locked after connect says to unlock, nothing built", async () => {
    const s = await setup("rich", "approve", "ok");
    s.lab.set({ locked: true });
    const r = (await runTx(action, s.deps, hooks).catch(
      (e: unknown) => e,
    )) as WalletError;
    expect(r.code).toBe("locked");
    expect(s.built.n).toBe(0);
  });
  it("a wallet moved to mainnet after connect stops (WAL-2)", async () => {
    const s = await setup("rich", "approve", "ok");
    s.lab.set({ networkId: 1 });
    const r = (await runTx(action, s.deps, hooks).catch(
      (e: unknown) => e,
    )) as WalletError;
    expect(r.code).toBe("wrong-network");
  });
});
