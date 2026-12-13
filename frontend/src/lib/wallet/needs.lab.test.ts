// FUNDS-1 x wallet lab: for every action and every wallet profile, the funds check never says yes
// to a wallet the flow then refuses (walletInputs: account, network, coins, collateral).
import { describe, expect, it } from "vitest";
import { PRINCIPAL_UNIT } from "../api/mocks/fixtures";
import { offerRow, view } from "../../test/views";
import {
  labModule,
  labWallet,
  PROFILES,
  type Profile,
} from "../../test/browserWalletLab";
import { walletInputs } from "../tx/flow";
import { TX_KINDS, type TxAction } from "../tx/summary";
import { cip30Adapters } from "./cip30";
import { fundsOf } from "./funds";
import { checkFunds } from "./needs";

const position = view("borrower-window");
const ACTIONS: Record<TxAction["kind"], TxAction> = {
  create: {
    kind: "create",
    terms: { ...position.terms, principalAmount: 1_000_000n },
    expiresAt: 0,
    pool: "pool1",
  },
  take: { kind: "take", offer: offerRow("book-safe") },
  repay: {
    kind: "repay",
    position: {
      ...position,
      terms: { ...position.terms, principalAmount: 1_000_000n },
    },
  },
  claim: { kind: "claim", position },
  giveNotice: { kind: "giveNotice", position, as: "lender" },
  setPayouts: {
    kind: "setPayouts",
    position,
    rewardsTo: null,
    proceedsTo: null,
  },
  close: { kind: "close", position },
  withdraw: { kind: "withdraw", position },
  transfer: {
    kind: "transfer",
    position,
    side: "lender",
    unit: "u",
    to: "addr_test1x",
  },
};

describe("FUNDS-1 x wallet lab: an ok from the funds check is a wallet the flow accepts", () => {
  it("covers every action kind", () => {
    expect(Object.keys(ACTIONS).sort()).toEqual([...TX_KINDS].sort());
  });
  for (const profile of Object.keys(PROFILES) as Profile[])
    for (const action of Object.values(ACTIONS))
      it(`${profile} / ${action.kind}`, async () => {
        const lab = labWallet({
          profile,
          usdcUnit: PRINCIPAL_UNIT,
          collateral: "empty",
        });
        const [a] = await cip30Adapters(
          "preprod",
          labModule({ lab: lab.wallet }),
        );
        if (!a) throw new Error("no lab adapter");
        const wallet = await a.connect();
        const funds = fundsOf(await wallet.getUtxos(), PRINCIPAL_UNIT);
        const check = checkFunds(action, { state: "ready", data: funds });
        if (check.kind !== "ok") return;
        await expect(walletInputs(wallet)).resolves.toBeDefined();
      });
});
