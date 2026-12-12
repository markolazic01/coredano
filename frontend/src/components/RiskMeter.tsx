import type { RiskView } from "../lib/api/schemas";
import { RISK_TEXT } from "../lib/loan";

const LEVEL = { safe: 1, balanced: 2, aggressive: 3 } as const;

/** 1 Safe, 2 Balanced, 3 Aggressive; 0 for custom terms the back-test does not cover. */
export const riskLevel = (risk: RiskView | null): 0 | 1 | 2 | 3 =>
  risk === null ? 0 : LEVEL[risk.label];

/**
 * Risk as three bars and a word (Safe / Balanced / Aggressive, from the back-test,
 * spec/v1.md section 5), coloured by level (green / amber / red); the word carries it for
 * colour-blind readers, the bars only scan.
 */
export function RiskMeter({ risk }: { risk: RiskView | null }) {
  const level = riskLevel(risk);
  const word = risk === null ? "Custom terms" : RISK_TEXT[risk.label];
  return (
    <span className={`yl-risk yl-risk--${String(level)}`} data-level={level}>
      <span className="yl-risk-meter" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {word}
    </span>
  );
}
