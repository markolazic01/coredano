# YieldLoan redesign: foundation and screen ownership

The owner approved the redesign on 12 Dec 2026. This file maps each design frame to the shared
components and says which files each screen agent owns, so three agents can restyle the screens
in parallel without touching the same lines. Frontend only: on-chain, SDK and backend behaviour
do not change.

## Sources of truth, in order

1. The approved design artifact `P7RXfPWSuwu5pA7pFFG3NA` ("YieldLoan — redesign", a canvas of
   frames; read it with the claude-artifacts `list_files` / `read_file` tools, files under
   `project/`). Its local source: the session scratchpad `yl/` (`src/*.dc.html`, `assets/yl.css`,
   `ribbon_paths.txt`). The built frames there match the live artifact (sha256 checked).
2. The design kit `folio/second-column/Design/` (`tokens.css`, `brand/`, `AGENT-PROMPT.md`).
   Where the kit and the approved rules differ (the kit says "no springy" motion; the owner approved
   a spring on the nav pill and the segmented thumb), the approved rules win.
3. `spec/v1.md`, `docs/v1/INTERFACES.md`, `docs/v1/STATE_MACHINES.md` for behaviour. Every data
   path, test id and accessible name stays.

## The approved rules (short)

- Porcelain cards: 22px radius, contact + wide soft shadow, lift on hover, press on click.
- Ultramarine `#2048FA` (`--accent`) for primary, selected and reward figures. Vermilion
  (`--vermilion`) only as small attention dots and error states, never small text on white.
- Inter Tight, tabular figures (`.num`), one family for headings and data.
- The nine-strand ribbon draws in; one slow light loop only where rewards accrue.
- Nav: a segmented pill that slides (spring, 320 ms); pages slide in from the side they came from.
- Atomic micro-interactions: chips, counters, press, sheets, error shake <= 150 ms. All motion
  off under `prefers-reduced-motion`.
- Little text: label/value rows (about 5 per card), labels never wrap, one helper line at most,
  explanations in keyboard-reachable (i) tooltips.
- Risk = 3 ink bars + a word. Buttons by importance: one solid action per card (Repay solid
  ultramarine, Claim the ADA solid ink), the rest quiet.
- No pool picker, no voting, no Earn, no borrower-token explainer card.

## The foundation (done; do not edit, ask instead)

| Piece | File | Notes |
|---|---|---|
| Tokens, light + dark | `frontend/src/tokens.css` | Old names kept (`--accent`, `--surface`...), new: `--vermilion`, `--err`, `--control-line`, `--chart-line`, `--spring`, `--dur-nav`, `--dur-shake`, `--r-card` 22px. Dark follows the system; `data-theme="light|dark"` on `<html>` overrides. AA pairs tested in `src/tokens.test.ts`. |
| Shell + component CSS | `frontend/src/design.css` | Loaded after `styles.css`. Base, header, nav pill, page slide, banners, every shared component, phone layout (bottom tab bar, bottom sheets), reduced motion. |
| Fonts | `frontend/src/main.tsx` | Inter Tight 400/500/600/700 (self-hosted). Bricolage is no longer loaded. |
| App shell | `frontend/src/app/Layout.tsx` | Logo (from `brand/yieldloan.svg`, inlined so it themes), sliding nav pill, network chip, How it works, wallet. `pageIndex`, `navTab`, `pageEnter` are exported and tested (`Layout.test.tsx`). |
| Favicon | `frontend/public/favicon.svg` | `brand/ribbon.svg`. |
| ADA history asset | `frontend/public/data/ada-daily.json` | From `docs/v1/backtest/ada_daily.json`: every day of the last 400, weekly before; 4 decimals; ~16 KB. Regenerate: `WRITE_ADA_ASSET=1 npx vitest run adaHistory && npx prettier --write public/data`. A test fails if it drifts. |
| ADA history logic | `frontend/src/lib/adaHistory.ts` | Parse, ranges (30D/90D/1Y/All), chart geometry, nearest close, sparkline path, formatting. |
| ADA history loader | `deps.adaHistory()` + `frontend/src/app/useAdaHistory.ts` | Injected like the API; tests get `src/test/adaHistory.ts` (400 closes ending 12 Dec 2026). Loaded once and shared. Context only: the app's current price stays the protocol price from the API. |
| Role marks | `frontend/src/assets/brand/{lender,borrower}.svg` | For the role tokens on Position and Portfolio. |

### Shared components (`frontend/src/components/`)

| Component | Use it for | Key props |
|---|---|---|
| `Card` | every panel | `as`, `lift` (the card is the target), `raised` (the card to act on), `flush` |
| `LabelValues`, `LabelValue` | the facts of a card | `rows: {label, value, tip?, testId?, tone?: "accent"\|"err"}[]`, `closed`, `label` |
| `InfoTooltip` (also `InfoTip` in `ui.tsx`) | every explanation | `label` (button is "About {label}"), `align="end"` at a line's end |
| `Button`, `CloseButton` | actions | `importance: "primary"\|"ink"\|"quiet"`, `size`, `wide`, `busy`, `disabledReason` (disabled, the reason is the label) |
| `SegmentedControl` (also `Segmented` in `ui.tsx`) | term, ratio, side, range | radiogroup, sliding thumb, arrow keys; `options[].count`; `size="sm"` |
| `StatusChip`, `FilterChip`, `Dot` | status words, Portfolio filters, attention dots | `tone: active\|repay\|claim\|offer\|ended`; `pressed`, `count` |
| `RiskMeter`, `riskLevel` | risk anywhere | `risk: RiskView \| null` (null = "Custom terms") |
| `AmountInput` (+ `lib/amountInput.ts`) | the Lend amount, any amount | separators, <= 6 decimals, `min`, `max` (Max chip), one-line error with shake, `error` override, `hint`. Pair with `amountProblem` + `amountBlockedLabel` for the primary button's `disabledReason`. |
| `Sheet` | every sheet | existing API plus `size="wide"` (680px) and `subtitle`; slides in from the right, bottom on a phone |
| `CountUp`, `between`, `easeOut` | figures that change in place | `value` (number or bigint), `format`, `from`; screen readers get the final value |
| `Ribbon` | the confirm moment, a lender's rewards card | `flow` only where rewards accrue (active lender position) |
| `ConfirmMoment` | the done state of a sheet | `title`, `detail`, children (rows, next actions); `role="status"` |
| `Sparkline` | the ADA price row | `closes: number[]` (last 30 from `useAdaHistory`) |
| `PriceChart` | the ADA price sheet | `history`, `initialRange`, `note` ("Preprod uses a fixed ... oracle price") |
| `Logo`, `LogoMark` | shell only | |

The design's screen-specific pieces (offer table, role token `.tok`, timeline `.tl`, before/after
`.tile`, price row `.pricebtn`, Portfolio's "Needs you" strip) are not shared: port them from
`yl.css` into your screen's own CSS file.

## Frame to components

| Design frame | Screen | Components |
|---|---|---|
| Borrow (offers + review sheet) | `/` | `SegmentedControl` (term filter), `Card` (offers table, wallet card filling the left panel height), `RiskMeter`, `Button` quiet "Review", `LabelValues` with `InfoTooltip` (Max borrow), price row = button with `Sparkline`, `Sheet` review with `LabelValues`, primary "Sign and borrow" (`busy`), `ConfirmMoment` + `CountUp` |
| Borrow, ADA price history | `/` sheet | `Sheet size="wide" subtitle=...`, `PriceChart` (30D/90D/1Y/All, crosshair, keyboard, latest close dot, source "Binance daily close") |
| Mobile (offers + review sheet) | `/` at 390px | shell gives the ribbon mark, bottom tab bar and bottom sheets; offers become `Card lift` buttons |
| Lend (editor + live summary) | `/lend` | `AmountInput`, `SegmentedControl` (term, ratio, at the end), `RiskMeter`, `LabelValues` + `CountUp` summary, primary "Post offer" with `disabledReason` |
| Lend, amount error | `/lend` | `AmountInput` error state ("More than your wallet (1,250 tUSDC)"), button "Not enough tUSDC" |
| Portfolio | `/portfolio` | "Needs you" strip (Repay open, Claimable) with `Dot`, `SegmentedControl` Lending/Borrowing with counts (hidden when one side only), `FilterChip` All/Active/Offers/Ended, sort `select.yl-select` (Most urgent, Newest, Largest), `StatusChip`, `Card lift` rows |
| Position, lender (active) | `/positions/:name` | `Card raised` with `Ribbon flow` (rewards accrue), `LabelValues` (rewards `tone="accent"`), timeline, quiet actions |
| Position, borrower (repay open) | `/positions/:name` | role token, timeline with the vermilion "now" dot, `Button importance="primary"` Repay, `Sheet` review, `ConfirmMoment` |
| Transfer (selling a side) | position sheet | `Sheet`, address input, `LabelValues`, `ConfirmMoment` |
| Dark mode (lender position) | all | tokens only: no screen code for dark |

## Ownership for the three screen agents

Each agent works in its own worktree off `v1/integration`, edits only its files, and puts its CSS
in its own new file imported by its screen. Nobody edits the foundation files above; if you need a
change there (a prop, a token, a fix), write it under "Interface requests" in
`docs/v1/status/frontend.md` and work around it locally (a wrapper in your own file).

| Agent | Owns (may edit) | New CSS file |
|---|---|---|
| **A**: Borrow + ADA price sheet + take / pre-sign sheet | `src/screens/Borrow.tsx`, `src/screens/Borrow.test.tsx`, `src/lib/offerBook.ts` (+ test), `src/components/TxSheet.tsx` (the shared review / sign / tracking / done sheet; keep its states and test ids for every flow) and `src/app/tx.test.tsx` only where TxSheet text changes, a new `src/components/AdaPriceSheet.tsx` if wanted | `src/screens/Borrow.css` (and `src/components/TxSheet.css`) |
| **B**: Lend (+ amount error) | `src/screens/Lend.tsx`, `src/screens/Lend.test.tsx`, `src/lib/lendForm.ts` (+ test) | `src/screens/Lend.css` |
| **C**: Portfolio + Position (all states) + transfer / payouts / repay / claim / close / notice sheets | `src/screens/Portfolio.tsx`, `src/screens/Position.tsx` (+ tests), `src/lib/position.ts`, `src/lib/portfolio.ts` (+ tests) | `src/screens/Portfolio.css`, `src/screens/Position.css` |

Shared files, with rules:

- `src/styles.css` (legacy): delete only rules that only your screen used, inside your screen's
  section (`/* Borrow */` A, `/* Lend */` B, `/* Portfolio */` and the v1 position rules C). Do not
  edit the shared mobile block; override in your own CSS file instead.
- `src/a11y.test.tsx`, `e2e/screens.spec.ts`: change only the lines for your screen's states; put
  new tests in your screen's test file.
- `docs/screenshots/v1/`: do not commit re-shot screenshots; they are re-shot once after the merge.
- The review sheet copy for repay / claim / close comes through `TxSheet`: C asks A (status file)
  rather than editing it.
- `ui.tsx`: `RiskBadge`, `Pill`, `Facts`, `WarnLine` stay for now; move your screen to `RiskMeter`,
  `StatusChip`, `LabelValues`; the last one out deletes the unused ones.

## Deviations and open points

- Tooltips open below the (i), not above as in the frames: a tip on a sheet's first row would be
  cut off by the sheet's scroll box (the old reason, kept).
- The "How it works" (?) button stays in the header (not in the frames): it is an existing,
  tested feature; removing it is the owner's call.
- Dark mode follows the system preference. There is no in-app toggle (none in the frames).
- The header keeps the existing wallet button (connect, menu, demo wallets); the frames show a
  simplified wallet pill. Only its outer chip is restyled.
- The chart's dark line is `#7390ff`, one step darker than the dark accent, to sit in the dataviz
  lightness band on the dark surface (validated).
