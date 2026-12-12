"""Generate docs/v1/backtest/risk.json: the risk label of every app preset.

Rules: spec/v1.md section 5. Run from anywhere: `python3 docs/v1/backtest/risk.py`.
The output is deterministic (same data, same file); never edit risk.json by hand.

Model (the same as `fixed()` in sim.py): a loan starts on every day of the data,
runs `term` days plus a 7-day grace, and the borrower walks away (a default)
when the collateral is worth less than the loan at the last moment they can
repay. The lender's loss is then 1 - ratio * P[end] / P[start] of the loan.
"""

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RATIOS_BPS = (25_000, 30_000, 40_000)
TERMS_DAYS = (30, 90, 180)
GRACE_DAYS = 7
STAKING_RATE = 0.021  # net ADA staking rate per year, the estimate sim.py uses

with open(os.path.join(HERE, "ada_daily.json"), encoding="utf-8") as f:
    DATA = json.load(f)
PRICES = [p for _, p in DATA]
N = len(PRICES)


def backtest(ratio, term):
    """(default_pct, loss_pa, worst_fall_pct) over every start day."""
    window = term + GRACE_DAYS
    starts = range(N - window)
    losses = []
    worst_fall = 0.0
    for s in starts:
        move = PRICES[s + window] / PRICES[s]
        losses.append(max(0.0, 1 - ratio * move))
        worst_fall = max(worst_fall, 1 - move)
    years = len(losses) * window / 365
    default_pct = 100 * sum(1 for x in losses if x > 0) / len(losses)
    loss_pa = 100 * sum(losses) / years
    return default_pct, loss_pa, 100 * worst_fall


def label(default_pct, loss_pa, staking_yield_pa):
    if default_pct < 1 and loss_pa < 0.3:
        return "safe"
    if default_pct < 5 and loss_pa < staking_yield_pa / 3:
        return "balanced"
    return "aggressive"


def main():
    rows = []
    for ratio_bps in RATIOS_BPS:
        ratio = ratio_bps / 10_000
        staking_yield_pa = 100 * STAKING_RATE * ratio
        for term in TERMS_DAYS:
            default_pct, loss_pa, worst = backtest(ratio, term)
            rows.append(
                {
                    "ratio_bps": ratio_bps,
                    "term_days": term,
                    "label": label(default_pct, loss_pa, staking_yield_pa),
                    "default_pct": round(default_pct, 2),
                    "loss_pa": round(loss_pa, 2),
                    "fall_covered_pct": round(100 * (1 - 1 / ratio), 1),
                    "worst_fall_pct": round(worst, 1),
                }
            )
    first, last = DATA[0][0], DATA[-1][0]
    out = {
        "source": "Binance ADA/USDT daily closes (ada_daily.json), every start day",
        "from_day": first,
        "to_day": last,
        "grace_days": GRACE_DAYS,
        "staking_rate": STAKING_RATE,
        "rules": {
            "safe": "default_pct < 1 and loss_pa < 0.3",
            "balanced": "default_pct < 5 and loss_pa < staking yield / 3 (staking_rate x ratio)",
            "aggressive": "otherwise",
        },
        "rows": rows,
    }
    with open(os.path.join(HERE, "risk.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
