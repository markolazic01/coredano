# Back-test of the loan presets

Where the risk label next to each Lend preset comes from (spec/v1.md section 5).

| File | What it is |
|---|---|
| `ada_daily.json` | Binance ADA/USDT daily closes, 17 Apr 2018 to 12 Dec 2026, as `[day since 1970-01-01, close in USD]`, no gaps (3,162 days). |
| `sim.py` | The exploratory back-test: fixed terms, callable and rolling loans, worst N-day falls. Prints a report; not used by the app. |
| `grid.json` | `sim.py`'s fixed-term grid, `"<ratio %>-<term days>": [default %, loss %/yr, worst loss %, staking yield %/yr]`. Kept for reference. |
| `risk.py` | Generates `risk.json`. Deterministic; run `python3 docs/v1/backtest/risk.py` after changing the data or the rules. |
| `risk.json` | **The table the app uses.** Never edit it by hand. |

## Model

For every start day `s` in the data, a loan of ratio `R` (collateral value ÷ loan at the start) runs `term` days plus a 7-day grace, ending on day `e = s + term + 7`. The borrower walks away (a default) when the collateral is worth less than the loan at the last moment they can still repay: `R × P[e] / P[s] < 1`. The lender then keeps the collateral and loses `1 − R × P[e] / P[s]` of the loan.

- `default_pct`: share of start days that default.
- `loss_pa`: total loss ÷ total loan-years, in % of the loan per year.
- `fall_covered_pct`: `100 × (1 − 1/R)`. The app says "covered unless ADA falls more than X% in the term".
- `worst_fall_pct`: the largest ADA fall over any `term + 7`-day window in the data.

## Labels

| Label | Rule |
|---|---|
| `safe` | `default_pct < 1` and `loss_pa < 0.3` |
| `balanced` | `default_pct < 5` and `loss_pa` under a third of the staking yield (`2.1% × R` a year) |
| `aggressive` | otherwise |

## Result (generated, for reading; the source is `risk.json`)

| Ratio | 30 days | 90 days | 180 days |
|---|---|---|---|
| 250% (covers a 60% fall) | safe (0.22% defaulted, 0.14%/yr loss) | balanced (2.19%, 0.86%/yr) | aggressive (13.04%, 5.44%/yr) |
| 300% (covers a 66.7% fall) | safe (0%, 0%/yr) | safe (0.46%, 0.14%/yr) | aggressive (7.23%, 2.71%/yr) |
| 400% (covers a 75% fall) | safe (0%, 0%/yr) | safe (0%, 0%/yr) | balanced (2.12%, 0.76%/yr) |

Worst ADA falls in the data: 64.3% in 37 days, 72.2% in 97 days, 86.9% in 187 days.

## Shape of `risk.json`

```json
{
  "source": "...", "from_day": 17638, "to_day": 20799, "grace_days": 7, "staking_rate": 0.021,
  "rules": { "safe": "...", "balanced": "...", "aggressive": "..." },
  "rows": [
    { "ratio_bps": 30000, "term_days": 90, "label": "safe",
      "default_pct": 0.46, "loss_pa": 0.14, "fall_covered_pct": 66.7, "worst_fall_pct": 72.2 }
  ]
}
```

One row per (ratio, term) preset: ratios 25000 / 30000 / 40000 bps, terms 30 / 90 / 180 days. On the devnet a "day" is a minute (docs/v1/INTERFACES.md section 6); the label is looked up by the preset in days, never by the devnet milliseconds. A combination that is not a preset has no label (`risk: null` in the API).

Past prices are no promise. The app shows the label as a guide, next to the fall it covers.
