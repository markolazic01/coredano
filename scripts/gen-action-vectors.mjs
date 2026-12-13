// Writes docs/v1/vectors/actions.json: phase and "who may do what" for every position shape ×
// instant on each side of a phase boundary × payout options × token holdings, from spec/v1.md
// 4.1 (Transitions, SM-P04) and 4.2. Each layer (SDK availableActions, backend actionsOf) runs it.
// Run: node scripts/gen-action-vectors.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const clock = { repayWindowMs: 2000, graceMs: 500, noticeMs: 1000 };
const termMs = 10_000;

/** Shapes and the instants where their phase changes, each on both sides. */
const shapes = [
  { name: "offer", datum: { state: "offer", end: { kind: "payBack" }, expiresAt: 5000 }, at: [0, 4999, 5000] },
  ...[{ kind: "payBack" }, { kind: "keepLending", until: 20_000 }].map((end) => ({
    name: `active ${end.kind}`,
    datum: { state: "active", end, openedAt: 0, due: 10_000 },
    at: [0, 7999, 8000, 9999, 10_000, 10_499, 10_500],
  })),
  {
    name: "renewable, no notice",
    datum: { state: "active", end: { kind: "renewable" }, openedAt: 0, due: null },
    at: [0, 10_000, 1e9],
  },
  {
    name: "renewable, notice given",
    datum: { state: "active", end: { kind: "renewable" }, openedAt: 0, due: 20_000 },
    at: [0, 17_999, 18_000, 20_499, 20_500],
  },
  ...["proceeds", "collateral", "nothing"].map((holds) => ({
    name: `ended ${holds}`,
    datum: { state: "ended", end: { kind: "payBack" }, holds },
    at: [0],
  })),
];

function phaseOf(d, now) {
  if (d.state === "offer") return now < d.expiresAt ? "waiting" : "expired";
  if (d.state === "ended") return "ended";
  if (d.due === null) return "running";
  if (now < d.due - clock.repayWindowMs) return "before-window";
  if (now < d.due) return "repay-window";
  if (now < d.due + clock.graceMs) return "grace";
  return "claimable";
}

/** spec 4.1 Transitions and 4.2, with the stake account holding rewards and Settings not paused. */
function allowed(d, phase, payouts, holds) {
  const { lender, borrower } = holds;
  const active = d.state === "active";
  const rules = {
    take: phase === "waiting",
    repay: borrower && (phase === "repay-window" || phase === "grace"),
    claim: phase === "claimable" && (lender || payouts.proceedsTo),
    giveNotice: phase === "running" && (lender || borrower),
    // SM-P04: a dated Active only while a finite upper bound <= due - repay_window is possible.
    setPayouts: lender && (!active || d.due === null || phase === "before-window"),
    close: lender && !active,
    withdraw: lender || payouts.rewardsTo,
    changePool: lender,
    changeVote: borrower && active,
    transfer: lender || (borrower && active),
  };
  return Object.keys(rules)
    .filter((k) => rules[k])
    .sort();
}

const cases = [];
for (const s of shapes)
  for (const now of s.at)
    for (const rewardsTo of [false, true])
      for (const proceedsTo of [false, true]) {
        const phase = phaseOf(s.datum, now);
        const payouts = { rewardsTo, proceedsTo };
        const actions = {};
        for (const [key, holds] of Object.entries({
          none: { lender: false, borrower: false },
          lender: { lender: true, borrower: false },
          borrower: { lender: false, borrower: true },
          both: { lender: true, borrower: true },
        }))
          actions[key] = allowed(s.datum, phase, payouts, holds);
        cases.push({ case: `${s.name} at ${now}`, datum: s.datum, payouts, now, phase, actions });
      }

const out = {
  rule: "spec/v1.md 4.1 (phases, Transitions, SM-P04) and 4.2: who may act at each instant; the stake account holds rewards, Settings is not paused",
  termMs,
  clock,
  cases,
};
const path = fileURLToPath(new URL("../docs/v1/vectors/actions.json", import.meta.url));
writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
console.log(`${cases.length} cases → ${path}`);
