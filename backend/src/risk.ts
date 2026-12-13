// Risk labels of spec 5 from docs/v1/backtest/risk.json (INTERFACES.md 5).
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const rowSchema = z.strictObject({
  ratio_bps: z.number().int(),
  term_days: z.number().int(),
  label: z.enum(["safe", "balanced", "aggressive"]),
  default_pct: z.number(),
  loss_pa: z.number(),
  fall_covered_pct: z.number(),
  worst_fall_pct: z.number(),
});
const fileSchema = z.strictObject({
  rows: z.array(rowSchema),
  source: z.string().optional(),
  from_day: z.number().int().optional(),
  to_day: z.number().int().optional(),
  grace_days: z.number().int().optional(),
  staking_rate: z.number().optional(),
  rules: z.record(z.string(), z.string()).optional(),
});

export interface RiskRow {
  ratioBps: number;
  termDays: number;
  label: "safe" | "balanced" | "aggressive";
  defaultPct: number;
  lossPa: number;
  fallCoveredPct: number;
  worstFallPct: number;
}

/** INTERFACES.md 4.1 RiskView. */
export type RiskView = Omit<RiskRow, "ratioBps" | "termDays">;

export function parseRiskTable(json: unknown): RiskRow[] {
  return fileSchema.parse(json).rows.map((r) => ({
    ratioBps: r.ratio_bps,
    termDays: r.term_days,
    label: r.label,
    defaultPct: r.default_pct,
    lossPa: r.loss_pa,
    fallCoveredPct: r.fall_covered_pct,
    worstFallPct: r.worst_fall_pct,
  }));
}

/** The table from risk.json; empty (every risk null) when the file is absent (rule 4: degrade). */
export function loadRiskTable(path: string): RiskRow[] {
  if (!existsSync(path)) return [];
  return parseRiskTable(JSON.parse(readFileSync(path, "utf8")));
}

export function riskOf(
  table: RiskRow[],
  ratioBps: number,
  termDays: number | null,
): RiskView | null {
  if (termDays === null) return null;
  const row = table.find((r) => r.ratioBps === ratioBps && r.termDays === termDays);
  if (row === undefined) return null;
  return {
    label: row.label,
    defaultPct: row.defaultPct,
    lossPa: row.lossPa,
    fallCoveredPct: row.fallCoveredPct,
    worstFallPct: row.worstFallPct,
  };
}
