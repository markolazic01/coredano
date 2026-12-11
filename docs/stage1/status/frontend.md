# Status: frontend

Append one entry per ticket: id, done or blocked, the tail of `just check`, interface changes needed.

## D1 done
- Vite 8, React 19, react-router 8, TS 6.0 (typescript-eslint needs <6.1), ESLint 9 (jsx-a11y needs ≤9), Vitest 5. All pins exact.
- `frontend/Justfile`: build, test, dev, dev-mock, check, clean. Env read from the root `.env` (`envDir: ".."`), VITE_* only.
- Check tail: `Lines 100% · npm audit: found 0 vulnerabilities`; root `just check`: `✓ check passed`.
