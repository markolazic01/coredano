// The transaction flow as one reducer (machines.json, Transaction flow; UX_SPEC.md
// section 7). The sheet runs one flow at a time; every submitted transaction is
// tracked on its own until the indexer shows it, the chain drops it, or its
// validity runs out. Events carry their flow id, so a flow the user abandoned
// can never move the sheet of the next one (TX-1, TX-3).
import { TX_KINDS, type SummaryRow, type TxAction } from "./summary";

export type FlowStep = "building" | "signing" | "submitting";

export type Sheet =
  | { kind: "closed" }
  | { kind: "review"; flow: number; action: TxAction }
  | { kind: "working"; flow: number; action: TxAction; step: FlowStep }
  /** the user said no in the wallet: nothing was sent */
  | { kind: "declined"; flow: number; action: TxAction }
  /** the offer or loan was taken or closed by someone else first */
  | { kind: "taken"; flow: number; action: TxAction }
  | { kind: "error"; flow: number; action: TxAction; error: unknown }
  /** submitted: the sheet shows the tracked transaction's status */
  | { kind: "tracking"; flow: number; action: TxAction; txHash: string };

export type TrackStatus =
  /** sent, waiting for the indexer */
  | "confirming"
  /** still not indexed after `SLOW_MS`: safe to close, we keep checking */
  | "slow"
  /** the relay could not tell whether it reached the chain; re-signing is locked */
  | "unknown"
  /** indexed: the only success state */
  | "done"
  /** not on chain after its validity ended: nothing happened, safe to retry */
  | "dropped";

/** A submitted transaction; plain data, so it survives a reload in sessionStorage (TX-5). */
export interface Tracked {
  txHash: string;
  kind: TxAction["kind"];
  /** the position it touches (null for a new offer) */
  name: string | null;
  /** "Borrow 500 tUSDC" */
  title: string;
  /** the success line, e.g. "Loan open." */
  doneText: string;
  /** the facts under it, with the chain's dates (QA-2); absent in older stored entries */
  doneRows?: SummaryRow[];
  submittedAt: number;
  /** after this the transaction can no longer land (its validity upper bound, plus margin) */
  deadline: number;
  status: TrackStatus;
  dismissed: boolean;
}

export interface TxState {
  sheet: Sheet;
  tracked: Tracked[];
  /** the last flow id handed out */
  lastFlow: number;
}

export type TxEvent =
  | { type: "open"; action: TxAction }
  | { type: "sign"; flow: number }
  | { type: "step"; flow: number; step: FlowStep }
  | { type: "submitted"; flow: number; tracked: Tracked }
  | {
      type: "failed";
      flow: number;
      error: unknown;
      kind: "declined" | "taken" | "error";
    }
  /** submit_failed: the transaction may have reached the node; track it by its local hash */
  | { type: "outcome-unknown"; flow: number; tracked: Tracked }
  | { type: "close" }
  | { type: "status"; txHash: string; status: TrackStatus }
  | { type: "dismiss"; txHash: string }
  | { type: "resume"; tracked: Tracked[] };

export const SLOW_MS = 90_000;

export const initialTxState: TxState = {
  sheet: { kind: "closed" },
  tracked: [],
  lastFlow: 0,
};

const flowOf = (s: Sheet): number | null =>
  s.kind === "closed" ? null : s.flow;

/** Statuses that still lock their position's actions (TX-2). */
export const isLive = (s: TrackStatus): boolean =>
  s === "confirming" || s === "slow" || s === "unknown";

/** The sheet may (re)start signing only from these. */
export const canSign = (s: Sheet): boolean =>
  s.kind === "review" || s.kind === "error" || s.kind === "declined";

function upsert(list: Tracked[], t: Tracked): Tracked[] {
  return [...list.filter((x) => x.txHash !== t.txHash), t];
}

export function txReducer(state: TxState, e: TxEvent): TxState {
  switch (e.type) {
    case "open": {
      const flow = state.lastFlow + 1;
      return {
        ...state,
        lastFlow: flow,
        sheet: { kind: "review", flow, action: e.action },
      };
    }
    case "close":
      return { ...state, sheet: { kind: "closed" } };
    case "dismiss":
      return {
        ...state,
        tracked: state.tracked.map((t) =>
          t.txHash === e.txHash ? { ...t, dismissed: true } : t,
        ),
      };
    case "status":
      return {
        ...state,
        tracked: state.tracked.map((t) =>
          // done and dropped are final
          t.txHash === e.txHash && isLive(t.status)
            ? { ...t, status: e.status }
            : t,
        ),
      };
    case "resume":
      return {
        ...state,
        tracked: e.tracked.reduce(upsert, state.tracked),
      };
    case "sign":
    case "step":
    case "submitted":
    case "failed":
    case "outcome-unknown":
      return flowEvent(state, e);
  }
}

function flowEvent(
  state: TxState,
  e: Extract<TxEvent, { flow: number }>,
): TxState {
  const s = state.sheet;
  // A sent transaction is tracked even if its sheet was closed meanwhile.
  const sent =
    e.type === "submitted" || e.type === "outcome-unknown"
      ? { ...state, tracked: upsert(state.tracked, e.tracked) }
      : state;
  // Stale: the flow was closed or replaced (TX-1).
  if (flowOf(s) !== e.flow || s.kind === "closed") return sent;
  const { flow, action } = s;
  switch (e.type) {
    case "sign":
      return canSign(s)
        ? {
            ...state,
            sheet: { kind: "working", flow, action, step: "building" },
          }
        : state;
    case "step":
      return s.kind === "working"
        ? { ...state, sheet: { kind: "working", flow, action, step: e.step } }
        : state;
    case "submitted":
    case "outcome-unknown":
      if (s.kind !== "working") return sent;
      return {
        ...sent,
        sheet: { kind: "tracking", flow, action, txHash: e.tracked.txHash },
      };
    case "failed":
      if (s.kind !== "working") return state;
      return {
        ...state,
        sheet:
          e.kind === "error"
            ? { kind: "error", flow, action, error: e.error }
            : { kind: e.kind, flow, action },
      };
  }
}

/** Names of positions with a transaction in flight; their actions stay locked. */
export function pendingNames(state: TxState): Set<string> {
  return new Set(
    state.tracked.flatMap((t) =>
      isLive(t.status) && t.name !== null ? [t.name] : [],
    ),
  );
}

/** Tracked transactions to show as toasts: not dismissed, not on the open sheet; max 2, newest first. */
export function toasts(state: TxState): Tracked[] {
  const onSheet = state.sheet.kind === "tracking" ? state.sheet.txHash : null;
  return state.tracked
    .filter((t) => !t.dismissed && t.txHash !== onSheet)
    .sort((a, b) => b.submittedAt - a.submittedAt)
    .slice(0, 2);
}

/** The next status of a live transaction from what the backend and chain say (TX-4, LC-10). */
export function nextStatus(
  t: Tracked,
  seen: { indexed: boolean; onChain: boolean },
  now: number,
): TrackStatus {
  if (seen.indexed) return "done";
  if (seen.onChain)
    return now - t.submittedAt > SLOW_MS ? "slow" : "confirming";
  if (now > t.deadline) return "dropped";
  if (t.status === "unknown") return "unknown";
  return now - t.submittedAt > SLOW_MS ? "slow" : "confirming";
}

/** The position a transaction acts on (a Create's is known only once built). */
export function positionNameOf(action: TxAction): string | null {
  if (action.kind === "create") return null;
  if (action.kind === "take") return action.offer.id;
  return action.position.id;
}

const STORAGE_KEY = "yieldloan.tracked";

/** Live transactions, for sessionStorage (TX-5). */
export function serializeTracked(list: Tracked[]): string {
  return JSON.stringify(list.filter((t) => isLive(t.status)));
}

const KINDS = new Set<string>(TX_KINDS);
const STATUSES = new Set(["confirming", "slow", "unknown", "done", "dropped"]);

const isRows = (v: unknown): v is SummaryRow[] =>
  Array.isArray(v) &&
  v.every(
    (x: unknown) =>
      typeof x === "object" &&
      x !== null &&
      typeof (x as SummaryRow).label === "string" &&
      typeof (x as SummaryRow).value === "string" &&
      ((x as SummaryRow).tip === undefined ||
        typeof (x as SummaryRow).tip === "string"),
  );

/** Reads what `serializeTracked` wrote; anything malformed is skipped. */
export function parseTracked(raw: string | null): Tracked[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((v: unknown): Tracked[] => {
    if (typeof v !== "object" || v === null) return [];
    const r = v as Record<string, unknown>;
    const ok =
      typeof r.txHash === "string" &&
      typeof r.kind === "string" &&
      KINDS.has(r.kind) &&
      (r.name === null || typeof r.name === "string") &&
      typeof r.title === "string" &&
      typeof r.doneText === "string" &&
      typeof r.submittedAt === "number" &&
      typeof r.deadline === "number" &&
      typeof r.status === "string" &&
      STATUSES.has(r.status);
    if (!ok) return [];
    const t = { ...(r as unknown as Tracked), dismissed: false };
    // Rows are display only: a malformed list is dropped, the entry kept.
    if (t.doneRows !== undefined && !isRows(t.doneRows)) delete t.doneRows;
    return [t];
  });
}

export const trackedStore = {
  load: (storage: Pick<Storage, "getItem">): Tracked[] =>
    parseTracked(storage.getItem(STORAGE_KEY)),
  save: (storage: Pick<Storage, "setItem">, list: Tracked[]): void => {
    storage.setItem(STORAGE_KEY, serializeTracked(list));
  },
};
