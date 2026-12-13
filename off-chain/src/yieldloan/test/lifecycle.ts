// Helpers shared by the lifecycle model tests (lifecycle*.model.test.ts): token units,
// the position output of a transaction view, refusals and a default Create.
import type { UTxO } from "@meshsdk/core";

import { quantityOf } from "../chain.js";
import { decodePositionDatum, encodePositionDatum } from "../codec.js";
import { addressCredentials, cborOf, parseDatum } from "../data.js";
import { borrowerTokenName, lenderTokenName, stateTokenName } from "../ids.js";
import { deployment, terms } from "./fixtures.js";
import { Scenario } from "./scenario.js";
import { mapOutputs, withDatum, type TxView } from "./view.js";
import type { ActiveDatum, LoanTerms, PositionDatum } from "../types.js";
export { refused } from "./refused.js";

export const policy = deployment.loan.policyId;
export const S = (id: string) => policy + stateTokenName(id);
export const L = (id: string) => policy + lenderTokenName(id);
export const B = (id: string, cycle: number) => policy + borrowerTokenName(id, cycle);

export const atLoan = (u: UTxO): boolean => {
  try {
    return addressCredentials(u.output.address).payment.hash === deployment.loan.scriptHash;
  } catch {
    return false;
  }
};

export const loanOut = (view: TxView): UTxO => {
  const found = view.outputs.find(atLoan);
  if (found === undefined) throw new Error("no position output");
  return found;
};

export const datumOut = (view: TxView): PositionDatum =>
  decodePositionDatum(parseDatum(loanOut(view).output.plutusData ?? ""));

/** The view with the position output's datum replaced. */
export const reDatum = (view: TxView, change: (d: PositionDatum) => PositionDatum): TxView => {
  const d = change(datumOut(view));
  return mapOutputs(view, atLoan, (u) => withDatum(u, cborOf(encodePositionDatum(d))));
};

export const withoutInputsHolding = (view: TxView, unit: string): TxView => ({
  ...view,
  inputs: view.inputs.filter((u) => quantityOf(u, unit) === 0n),
});

export const activeOf = (d: PositionDatum): ActiveDatum => {
  if (d.state !== "active") throw new Error(`not active: ${d.state}`);
  return d;
};

export const dueOf = async (s: Scenario, id: string): Promise<{ d: ActiveDatum; due: number }> => {
  const d = activeOf((await s.position(id)).datum);
  if (d.due === null) throw new Error("no due date");
  return { d, due: d.due };
};

export const createW = (s: Scenario, change: Partial<LoanTerms> = {}) => ({
  ...s.wallet("lender"),
  terms: { ...terms, ...change },
  expiresAt: s.now + 600_000,
  pool: "pool1pu5jlj4q9w9jlxeu370a3c9myx47md5j5m2str0naunn2q3lkdy",
});
