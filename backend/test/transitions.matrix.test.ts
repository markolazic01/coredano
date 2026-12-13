// The whole datum-pair matrix (spec 4.1 Transitions, STATE_MACHINES.md 1.1): every kind of
// position datum before × after × cycle step, compared with the transition the spec allows.
import { describe, expect, it } from "vitest";
import type { EndOfTerm, PositionDatum } from "../src/domain.js";
import { classify } from "../src/transitions.js";
import { activeDatum, endedDatum, keepLending, offerDatum } from "./fakes.js";

const T = 1_000_000;
const DUE = T + 1_800_000;

type Kind =
  | "offer"
  | "active payBack"
  | "active keepLending"
  | "renewable, no notice"
  | "renewable, notice"
  | "ended proceeds"
  | "ended collateral"
  | "ended nothing";

/** An Offer or Ended carries the terms of the loan it comes from (`from`), or PayBack. */
function datum(kind: Kind, cycle: number, from: Kind | null = null): PositionDatum {
  const end: EndOfTerm =
    from === "active keepLending"
      ? keepLending(DUE * 2)
      : from?.startsWith("renewable")
        ? { kind: "renewable" }
        : { kind: "payBack" };
  switch (kind) {
    case "offer":
      return offerDatum({ end }, cycle);
    case "active payBack":
      return activeDatum({}, { cycle, openedAt: T, due: DUE });
    case "active keepLending":
      return activeDatum({ end: keepLending(DUE * 2) }, { cycle, openedAt: T, due: DUE });
    case "renewable, no notice":
      return activeDatum({ end: { kind: "renewable" } }, { cycle, openedAt: T, due: null });
    case "renewable, notice":
      return activeDatum({ end: { kind: "renewable" } }, { cycle, openedAt: T, due: DUE });
    case "ended proceeds":
      return endedDatum("proceeds", { end }, cycle);
    case "ended collateral":
      return endedDatum("collateral", { end }, cycle);
    case "ended nothing":
      return endedDatum("nothing", { end }, cycle);
  }
}

const KINDS: Kind[] = [
  "offer",
  "active payBack",
  "active keepLending",
  "renewable, no notice",
  "renewable, notice",
  "ended proceeds",
  "ended collateral",
  "ended nothing",
];

/** spec 4.1: the event a valid transaction makes from `prev` to `next`, or null if none can. */
function allowed(
  prev: Kind | null,
  next: Kind | null,
  step: number,
  nextCycle: number,
): string | null {
  if (prev === null) return next === "offer" && nextCycle === 0 ? "created" : null;
  if (next === null)
    return prev.startsWith("active") || prev.startsWith("renewable") ? null : "closed";
  const prevActive = prev.startsWith("active") || prev.startsWith("renewable");
  const dated = prev !== "renewable, no notice";
  if (prev === "offer") {
    if (step !== 0) return null;
    if (next === "offer") return "payouts";
    // Take opens a dated PayBack loan of the same terms, or a Renewable one without notice; here
    // the offer's terms are PayBack, so only that.
    if (next === "active payBack") return "taken";
    return null;
  }
  if (prevActive) {
    if (next === "offer") return prev === "active keepLending" && step === 1 ? "reposted" : null;
    if (step !== 0) return null;
    if (next.startsWith("ended")) return dated ? "ended" : null;
    // SetPayouts keeps everything but the payouts; GiveNotice only sets a missing due date.
    if (next === prev) return "payouts";
    if (prev === "renewable, no notice" && next === "renewable, notice") return "notice";
    return null;
  }
  // Ended: only SetPayouts (same holding) or Close.
  return step === 0 && next === prev ? "payouts" : null;
}

describe("classify over every datum pair (spec 4.1)", () => {
  const cells: [Kind | null, Kind | null, number][] = [];
  for (const prev of [null, ...KINDS])
    for (const next of [null, ...KINDS])
      for (const step of [-1, 0, 1, 2]) cells.push([prev, next, step]);

  it.each(cells)("%s -> %s, cycle step %i", (prev, next, step) => {
    const c = 1;
    const nextCycle = prev === null ? c + step - 1 : c + step;
    const p = prev === null ? null : datum(prev, c);
    const n = next === null ? null : datum(next, Math.max(0, nextCycle), prev);
    if (nextCycle < 0) return;
    const got = classify(p, n, DUE)?.type ?? null;
    const want = allowed(prev, next, step, nextCycle);
    const norm = got === "repaid" || got === "claimed" ? "ended" : got;
    expect(norm).toBe(want);
  });
});
