# frontend/AGENTS.md

Vite + React + TypeScript web app. Screens in `src/screens/`, pure logic (tested, 70% floor) in `src/lib/`.

- `just -f frontend/Justfile check` is the gate (it also proves a preprod build has no demo wallets); `dev` (real backend) or `dev-mock` (MSW, no backend; a "Mock wallet" with 4,120 ADA and 2,000 tUSDC, mock builders, and a clock started at the fixtures' moment, so every flow runs end to end).
- API: only through `src/lib/api/client.ts`; shapes from INTERFACES.md section 4; mocks in `src/lib/api/mocks/`.
- Wallets: one `WalletAdapter` (`src/lib/wallet/`). Demo wallets only when `VITE_NETWORK=devnet`.
- Transactions: builders are injected (`src/lib/tx/`); always show the review dialog before signing.
- Dependencies reach screens through `src/app/deps.tsx`, so tests swap them for mocks. Screen tests: `renderApp(path, { wallet })` from `src/test/render.tsx`.
- UI states are reducers or discriminated unions in `src/lib/` (`position.ts`: phase, buttons per side, status words and notices for every state of spec/v1.md 4.1; `tx/machine.ts`, `wallet/machine.ts`, `offerBook.ts`, `lendForm.ts`, `portfolio.ts`), each with a test.
- Mock positions: one per state, by key (`fixtureId("lender-claimable")`, `src/lib/api/mocks/ids.ts`); `src/test/views.ts` gives them parsed to tests.
- Accessibility: `src/a11y.test.tsx` runs axe on every screen and state (jsdom, no colour contrast); `just screenshots` re-shoots `docs/screenshots/v1/` with axe in Chromium, contrast included. Motion is CSS only, zeroed under `prefers-reduced-motion`.
- Design tokens live in `src/tokens.css` (from the UX spec); `src/styles.css` uses only them. Plain words: "you lock", "you repay", "no interest", "no liquidation".
- Amounts are `bigint` base units; format only at the edge (`src/lib/format.ts`).
- Loan math (`src/lib/loan.ts`) gets `fast-check` properties as well as examples.
