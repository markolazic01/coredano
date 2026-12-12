// The backend's REST API as the demo and the e2e specs read it (INTERFACES.md section 4).
// Only the fields the demo uses are checked; a response without them is a clear error,
// not an undefined deep inside a test (tests: api.test.ts, ids DM-API-*).

export type Phase =
  | "waiting"
  | "expired"
  | "running"
  | "before-window"
  | "repay-window"
  | "grace"
  | "claimable"
  | "ended"
  | "closed";
export type PositionState = "offer" | "active" | "ended" | "closed";
export type Holds = "nothing" | "proceeds" | "collateral";
export type Outcome = "repaid" | "defaulted" | "cancelled";
export type EndKind = "payBack" | "keepLending" | "renewable";
export type ActionId =
  | "take"
  | "repay"
  | "claim"
  | "giveNotice"
  | "setPayouts"
  | "close"
  | "withdraw"
  | "changePool"
  | "changeVote"
  | "transfer";

export interface TermsView {
  principalAmount: string;
  ratioBps: number;
  termMs: number;
  termDays: number | null;
  end: { kind: "payBack" } | { kind: "keepLending"; until: number } | { kind: "renewable" };
  rewardsTo: string | null;
  proceedsTo: string | null;
}

export interface StakeSummary {
  scriptHash: string;
  rewardAddress: string;
  registered: boolean;
  pool: string | null;
  drep: string | null;
  withdrawableLovelace: string;
  earnedLovelace: string;
  withdrawnLovelace: string;
}

export interface PositionView {
  id: string;
  state: PositionState;
  phase: Phase;
  outcome: Outcome | null;
  utxo: { txHash: string; outputIndex: number } | null;
  terms: TermsView;
  cycle: number;
  expiresAt: number | null;
  collateralLovelace: string | null;
  openedAt: number | null;
  due: number | null;
  repayFrom: number | null;
  claimFrom: number | null;
  renewal: { nextPeriodEnd: number; noticeBy: number } | null;
  holds: Holds | null;
  value: { lovelace: string; principal: string };
  reserveLovelace: string;
  units: { state: string; lender: string; borrower: string | null };
  holders: { lender: string | null; borrower: string | null };
  stake: StakeSummary;
  risk: { label: "safe" | "balanced" | "aggressive"; fallCoveredPct: number } | null;
  actions: { lender: ActionId[]; borrower: ActionId[]; anyone: ActionId[] };
}

export interface EventView {
  type: string;
  txHash: string;
  time: number;
  cycle: number;
}

export interface PriceView {
  num: string;
  den: string;
  asOf: number;
  adaPrice: number;
  ageMs: number;
  fresh: boolean;
  maxAgeMs: number;
}

export interface StakeDetail extends StakeSummary {
  withdrawals: { txHash: string; time: number; lovelace: string; treasuryLovelace: string }[];
}

export interface PortfolioItem {
  side: "lender" | "borrower";
  unit: string;
  heldBy: string;
  positionId: string;
  cycle: number | null;
  current: boolean;
  position: PositionView;
}

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: string | null,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const PHASES: readonly Phase[] = [
  "waiting",
  "expired",
  "running",
  "before-window",
  "repay-window",
  "grace",
  "claimable",
  "ended",
  "closed",
];
const STATES: readonly PositionState[] = ["offer", "active", "ended", "closed"];

function need(cond: boolean, what: string): asserts cond {
  if (!cond) throw new ApiError(`unexpected API answer: ${what}`, null, "shape");
}

/** Checks the fields of a PositionView the demo relies on (DM-API-01). */
export function asPositionView(v: unknown): PositionView {
  need(isObj(v), "a position is not an object");
  need(
    typeof v.id === "string" && /^[0-9a-f]{56}$/.test(v.id),
    "position id is not 28 bytes of hex",
  );
  need(STATES.includes(v.state as PositionState), `unknown state ${String(v.state)}`);
  need(PHASES.includes(v.phase as Phase), `unknown phase ${String(v.phase)}`);
  need(Number.isInteger(v.cycle) && (v.cycle as number) >= 0, "cycle is not a natural number");
  need(isObj(v.terms), "terms missing");
  const terms = v.terms;
  need(
    typeof terms.principalAmount === "string" && /^\d+$/.test(terms.principalAmount),
    "principalAmount is not a decimal string",
  );
  need(
    isObj(terms.end) && ["payBack", "keepLending", "renewable"].includes(terms.end.kind as string),
    "terms.end.kind unknown",
  );
  need(isObj(v.holders), "holders missing");
  need(isObj(v.units), "units missing");
  need(isObj(v.stake), "stake missing");
  need(isObj(v.actions), "actions missing");
  for (const key of ["due", "repayFrom", "claimFrom", "openedAt", "expiresAt"] as const) {
    need(v[key] === null || typeof v[key] === "number", `${key} is not a time or null`);
  }
  return v as unknown as PositionView;
}

export function asPriceView(v: unknown): PriceView {
  need(isObj(v), "price is not an object");
  need(typeof v.num === "string" && typeof v.den === "string", "price num/den are not strings");
  need(typeof v.asOf === "number" && typeof v.fresh === "boolean", "price asOf/fresh missing");
  need(typeof v.adaPrice === "number", "price adaPrice missing");
  return v as unknown as PriceView;
}

export interface Api {
  health(): Promise<{ ok: boolean; network: string }>;
  price(): Promise<PriceView | null>;
  positions(state?: PositionState): Promise<PositionView[]>;
  position(id: string): Promise<PositionView | null>;
  stake(id: string): Promise<StakeDetail>;
  portfolio(addresses: string[]): Promise<PortfolioItem[]>;
}

export type Fetch = (url: string) => Promise<{ status: number; json(): Promise<unknown> }>;

/** A REST client over any `fetch`; tests inject one. */
export function api(baseUrl: string, fetchFn: Fetch = (u) => fetch(u)): Api {
  const base = baseUrl.replace(/\/+$/, "");
  async function get(path: string, allow404 = false): Promise<unknown> {
    let res: Awaited<ReturnType<Fetch>>;
    try {
      res = await fetchFn(`${base}/api${path}`);
    } catch (err) {
      throw new ApiError(`the backend at ${base} did not answer (${String(err)})`, null, null);
    }
    const body = await res.json().catch(() => null);
    if (res.status === 404 && allow404) return null;
    if (
      res.status === 503 &&
      isObj(body) &&
      isObj(body.error) &&
      body.error.code === "price_unavailable"
    ) {
      return null;
    }
    if (res.status < 200 || res.status >= 300) {
      const code =
        isObj(body) && isObj(body.error) && typeof body.error.code === "string"
          ? body.error.code
          : null;
      throw new ApiError(
        `GET ${path} answered ${String(res.status)} ${code ?? ""}`.trim(),
        res.status,
        code,
      );
    }
    return body;
  }

  /** The backend's largest page (backend/src/routes/positions.ts); a bigger one is a 400. */
  const PAGE = "100";

  /** Pages through `GET /api/positions` until `next` is null. */
  async function positions(state?: PositionState): Promise<PositionView[]> {
    const out: PositionView[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 100; page++) {
      const q = new URLSearchParams({ limit: PAGE });
      if (state !== undefined) q.set("state", state);
      if (cursor !== null) q.set("cursor", cursor);
      const body = await get(`/positions?${q.toString()}`);
      need(isObj(body) && Array.isArray(body.positions), "positions list missing");
      out.push(...body.positions.map(asPositionView));
      cursor = typeof body.next === "string" ? body.next : null;
      if (cursor === null) return out;
    }
    throw new ApiError("more than 100 pages of positions", null, "shape");
  }

  return {
    async health() {
      const body = await get("/health");
      need(isObj(body) && typeof body.ok === "boolean", "health.ok missing");
      return { ok: body.ok, network: String(body.network) };
    },
    async price() {
      const body = await get("/price");
      return body === null ? null : asPriceView(body);
    },
    positions,
    async position(id) {
      const body = await get(`/positions/${id}`, true);
      return body === null ? null : asPositionView(body);
    },
    async stake(id) {
      const body = await get(`/positions/${id}/stake`);
      need(isObj(body) && Array.isArray(body.withdrawals), "stake withdrawals missing");
      return body as unknown as StakeDetail;
    },
    async portfolio(addresses) {
      const q = new URLSearchParams();
      for (const a of addresses) q.append("address", a);
      const body = await get(`/portfolio?${q.toString()}`);
      need(isObj(body) && Array.isArray(body.items), "portfolio items missing");
      return body.items.map((raw: unknown) => {
        need(
          isObj(raw) && (raw.side === "lender" || raw.side === "borrower"),
          "portfolio side unknown",
        );
        return { ...(raw as unknown as PortfolioItem), position: asPositionView(raw.position) };
      });
    },
  };
}
