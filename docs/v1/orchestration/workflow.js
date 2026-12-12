export const meta = {
  name: 'yieldloan-v1-build',
  description: 'Build YieldLoan v1 from the spec in parallel streams, integrate, verify state machines and security, then merge to master and push',
  phases: [
    { title: 'Freeze', detail: 'spec, types and interfaces on v1/integration' },
    { title: 'Build', detail: 'six parallel streams in their own worktrees' },
    { title: 'Integrate', detail: 'merge streams, green checks, devnet e2e' },
    { title: 'Verify', detail: 'state-machine, security and UX audits with a fix loop' },
    { title: 'Land', detail: 'merge into master and push' },
  ],
}
const REPO = '/Users/conache/workspace/fun/hackathons/cardano-anywhere/coredano'
const WT = REPO + '/.claude/worktrees'
const SPEC = '/private/tmp/claude-501/s/657629739800/scratchpad/v1/SPEC.md'
const RULES = `
You are part of a team building YieldLoan v1 (Cardano: Aiken, MeshJS 2.0.1, Hono backend, React frontend). The product spec is ${SPEC} (copied into the repo as spec/v1.md by the freeze step); it is the source of truth. Also follow ${REPO}/AGENTS.md (spec first, tests in the same change, never weaken lint/thresholds/tests, Conventional Commits). Commit messages end with the line: Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>

HARD RULES (violating any of these can destroy a live demo the owner is presenting):
- A demo is running on this machine from ${REPO}/../coredano-demo (devnet ports 8080 and 10000, backend 8787, frontend 5173). Never touch that folder, its wallets, or those processes. Never start, stop, reset or restart a devnet. Never run a bare \`yaci-devkit\` command (even --version kills the devnet). Never run \`just demo\`, \`just demo-down\` or anything that calls them.
- You may USE the running devnet read/write through its APIs (Blockfrost-compatible http://localhost:8080/api/v1, admin http://localhost:10000 for topups) with NEW wallets you generate. Deploying new scripts to it is fine (it does not affect the demo).
- Bind only ports 5300-5399. Never bind 8080, 8787, 5173, 3001, 1337, 8090, 10000.
- Never use git stash. Never kill a process you did not start. Never touch the main checkout ${REPO} working tree (it stays on master); work only in your own worktree under ${WT}/. Do not push unless your task explicitly says so.
- Never commit secrets or a filled .env.
- Do not change another stream's directories. If you need a shape changed, write it in docs/v1/status/<stream>.md under "Interface requests" and code against the frozen interface with a stub.
`
const NOTE = `Finish with a short report: what you delivered, the tail of \`just check\` for your component (or the root), tests added (counts), anything blocked or deviating from the spec, and interface requests.`

// ---------- 0. Freeze ----------
phase('Freeze')
const freeze = await agent(RULES + `
TASK: interface freeze (step 0 in section 11 of the spec).
1. Create the integration branch and worktree: \`git -C ${REPO} fetch origin && git -C ${REPO} worktree add ${WT}/v1-integration -b v1/integration origin/master\`.
2. In that worktree:
   - Copy the spec to spec/v1.md. Update spec/yieldloan.md (and spec/README.md) so they agree with it; keep reward-router.md and ylpool.md as roadmap.
   - Write the Aiken TYPES ONLY in on-chain/lib/yieldloan/types.ak for section 4 (PositionDatum Offer/Active/Ended, LoanTerms with ratio_bps, min_collateral_lovelace, term_ms, end: EndOfTerm, rewards_to, proceeds_to; Holding; SpendAction with Take, Repay, ClaimDefault, GiveNotice, SetPayouts, Close; MintAction; ProtocolSettings additions; PriceRecord; stake script redeemer types; token name prefixes as constants). Keep existing handler code compiling if cheap; otherwise it is acceptable that on-chain handlers do not compile until stream 1a lands, but say so.
   - Read the vote trial at branch trial/vote-split (\`git -C ${REPO} show trial/vote-split:trial/vote-split/validators/vote_split.ak\`, results.jsonl, lib.ts) and record its lessons in docs/v1/STATE_MACHINES.md.
   - Write docs/v1/INTERFACES.md: blueprint validator names and parameters; SDK public API (one function per action in 4.1 and 4.2, price propose/apply, deploy, codecs, the PositionView type the backend and frontend share, error codes); REST endpoints and JSON shapes (positions list and detail, by holder for each token side, offers book with risk label, stake account info, price, config, health); devnet time mapping (1 day = 1 minute); env variables. Precise enough that four teams can build against it without talking.
   - Write docs/v1/STATE_MACHINES.md: every transition row of 4.1 and 4.2 and every "never possible" item and edge case from section 10 as a numbered checklist (ids SM-*, NP-*, EC-*), each with the test file that must cover it per layer (on-chain, SDK model test, e2e).
   - Copy /private/tmp/claude-501/s/657629739800/scratchpad/terms/{ada_daily.json,sim.py,grid.json} to docs/v1/backtest/ with a README, and generate docs/v1/backtest/risk.json: for ratios 25000/30000/40000 bps and terms 30/90/180 days, {label, default_pct, loss_pa, fall_covered_pct, worst_fall_pct} using the rules in spec section 5 (write a small script that produces it; check it in).
   - Create docs/v1/status/ with one empty file per stream: onchain-loan.md, onchain-stake.md, sdk.md, backend.md, frontend.md, demo.md.
   - Remove the old stage-1 planning files only if nothing references them (TICKETS.md, docs/stage1/PLAN.md, docs/stage1/status/); update AGENTS.md references to point at docs/v1/ and spec/v1.md.
3. Commit on v1/integration. Do not push.
Return: the commit hash, and a summary of the interfaces (key type and function names) that the streams must know.` + NOTE, { label: 'freeze', phase: 'Freeze', effort: 'high' })
log('freeze done')

// ---------- 1. Build ----------
const STREAMS = [
  { key: 'onchain-loan', dirs: 'on-chain/lib/yieldloan/ (except types.ak, read-only for you), on-chain/validators/yieldloan.ak', task: 'Implement section 4.1 of the spec in the loan validator: Create, Take (price read with the checks in 4.3, collateral formula, borrower token per cycle, stake credential of the Active output = this position\'s stake script hash, computed from the stake validator\'s parameterised hash: coordinate via the blueprint name in docs/v1/INTERFACES.md and use a script-hash parameter if needed), Repay (three outcomes incl. KeepLending repost), ClaimDefault, GiveNotice (Renewable lazy periods), SetPayouts, Close. Tagged outputs against double satisfaction. A passing and a failing test for every row and every NP-* item in docs/v1/STATE_MACHINES.md, plus property tests. Keep the execution budget reported.' },
  { key: 'onchain-stake', dirs: 'on-chain/validators/stake.ak, on-chain/validators/price.ak, on-chain/validators/admin.ak, on-chain/lib/stake/, on-chain/lib/price/', task: 'Implement section 4.2 (the per-position stake script, starting from the proven trial validator on branch trial/vote-split) and 4.3 (price record as a ContractsLibrary Settings wrapper with the PriceRecord predicate, plus the M-of-N admin credential using contracts_library smart_wallet checks.members_signed and withdraw_zero). Expose a pure function the loan validator can call to check a price reference input (put it in on-chain/lib/price/ and document it in your status file). Tests per row of 4.2 and per price check, pass and fail.' },
  { key: 'sdk', dirs: 'off-chain/', task: 'Implement the SDK in docs/v1/INTERFACES.md: builders for every action in 4.1 and 4.2 (use the trial\'s MeshJS workarounds), codecs for every datum and redeemer, price propose/apply (prefer @contracts-library/meshjs where it fits), deploy for devnet/preview/preprod writing deployments/<network>.json, faucet, and a model-based lifecycle test covering every SM-* and EC-* row that applies to the SDK. Work against a stub blueprint until the on-chain streams land; keep the stub swappable.' },
  { key: 'backend', dirs: 'backend/', task: 'Implement the indexer and REST API in docs/v1/INTERFACES.md: positions by state token with their full state, token holders for both sides, stake accounts (rewards, pool, DRep), the offers book with risk labels from docs/v1/backtest/risk.json, price and config, health. A price updater job (median of at least two public ADA/USD sources, propose+apply via the SDK, 0.5% or 5 min rule; devnet uses a deterministic source switch). An optional keeper that withdraws rewards for rewards_to=Some positions. Tests for every endpoint and every state transition the indexer sees, against SDK fixtures/mocks.' },
  { key: 'frontend', dirs: 'frontend/', task: 'Implement section 7 of the spec in the existing design language (tokens.css and existing components; do not redesign). Lend (selectors with live risk line from risk.json, end-of-term choice, Advanced), Borrow (offer book with badges, plain pre-sign summary, optional DRep picker), Portfolio (cards per token held, both sides), Position (all actions per state and side, notices, countdowns), Transfer. Every state in 4.1 has a rendered state; no blank or error pages. Build against the mocked API in INTERFACES.md. Unit tests, accessibility (axe) tests, and screenshots of every screen and state into frontend/docs/screenshots/v1/.' },
  { key: 'demo', dirs: 'demo/, README.md, DEMO.md, deployments/, scripts/', task: 'Demo and docs: demo seeding so the devnet demo shows offers for every end-of-term option and loans in every state, the price record seeded and updated, day-to-minute time mapping; Playwright e2e specs for UC1 to UC9 of the spec (both sides, including transfer of a token to a second wallet that then acts); a README rewrite for v1 (product in five lines, how it works diagram, what is on-chain vs app-enforced, library modules used and rejected with reasons, deployments table, honest limitations); DEMO.md updated. Make every new demo/e2e command accept ports and a deployment file via env so it can run alongside the live demo (ports 5300-5399).' },
]
phase('Build')
const built = await parallel(STREAMS.map(s => () => agent(RULES + `
FROZEN INTERFACES (from the freeze step):
${freeze}

YOUR STREAM: ${s.key}. You own only: ${s.dirs}.
Setup: \`git -C ${REPO} worktree add ${WT}/v1-${s.key} -b v1/${s.key} v1/integration\`, work there, \`npm ci\` where needed.
TASK: ${s.task}
Done means your component's \`just check\` is green (run it from your worktree), every rule you add has a passing and a failing test, and docs/v1/status/${s.key}.md lists what you did and the tail of the check. Commit small on v1/${s.key}. Do not merge into v1/integration yourself.` + NOTE, { label: 'build:' + s.key, phase: 'Build', effort: 'high' })
  .then(r => ({ key: s.key, report: r }))))
const reports = built.filter(Boolean).map(b => `\n===== ${b.key} =====\n${b.report}`).join('')
log('build streams finished: ' + built.filter(Boolean).length + '/' + STREAMS.length)

// ---------- 2. Integrate ----------
phase('Integrate')
const integ = await agent(RULES + `
TASK: integration (step 2). Worktree ${WT}/v1-integration on branch v1/integration.
Merge, in this order, the stream branches: v1/onchain-stake, v1/onchain-loan, v1/sdk, v1/backend, v1/frontend, v1/demo (\`git merge --no-ff\`). Resolve conflicts by the spec. Then:
1. Rebuild the blueprint; replace every stub with the real blueprint and SDK; fix seams so components talk through the frozen interfaces (update docs/v1/INTERFACES.md where a stream's interface request was accepted).
2. Root \`just build\`, \`just check\` and \`just test\` green (the devnet integration test uses the running devnet through its API; never restart it).
3. Deploy the new scripts to the running devnet into a separate deployments file (e.g. deployments/devnet-v1.json), start the new backend and frontend on ports 5310 and 5311 from this worktree, seed with NEW wallets, and run the e2e specs for UC1–UC9 against them. Stop the processes you started when done.
4. Commit on v1/integration. SPEED (the owner demands it): the default e2e run is the fast suite (21 tests; do not set E2E_FULL). After a failure, fix and rerun ONLY the failing specs (npx playwright test --last-failed or the spec file), never the whole suite again until the final check. Prefer component unit tests over e2e for any fix. Do not add new e2e tests unless a critical user path has none. Keep the stack on 5310/5311 running instead of restarting it; reuse seeded data. CHECKPOINTS: after every commit run \`git push origin v1/integration\` (this is allowed and required) and append one line to docs/v1/HANDOFF.md under 'Status log' saying what was done and what is next, so another agent can resume from origin if this run stops.
Stream reports:${reports}` + NOTE + ' Also list every failing check or test you could not fix, with the error.', { label: 'integrate', phase: 'Integrate', effort: 'high' })

// ---------- 3. Verify (audit + fix loop) ----------
phase('Verify')
const FINDINGS = { type: 'object', properties: { findings: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, severity: { type: 'string', enum: ['Critical', 'Major', 'Minor'] }, area: { type: 'string' }, problem: { type: 'string' }, evidence: { type: 'string' }, fix: { type: 'string' } }, required: ['id', 'severity', 'area', 'problem', 'evidence', 'fix'] } }, summary: { type: 'string' } }, required: ['findings', 'summary'] }
const AUDITS = [
  { key: 'state-machine', p: 'STATE-MACHINE AUDIT. For every SM-*, NP-* and EC-* id in docs/v1/STATE_MACHINES.md, find the test(s) at each layer that cover it and run them. A missing passing test, a missing failing test, an untested transition, any reachable state not in the spec (on-chain datum, indexer status, frontend view state), or any state the UI renders as blank or as an error is a finding. Also check the stake script and price record tables the same way. Then hunt for INCOMPLETE STATES across every layer: on-chain handlers or branches that are stubs or always fail/succeed; SDK actions with no builder or a builder that is never called; backend statuses the indexer can produce but the API or UI does not handle; frontend view states with no rendering, buttons with no handler, disabled controls with no reason shown, TODO/FIXME/stub/mock code reachable in production paths; flows that dead-end (a user cannot get from a state to its next state through the app). Each is a finding (Critical if a user can get stuck or lose funds).' },
  { key: 'security', p: 'SECURITY REVIEW of on-chain/ (and the SDK where it decides what to sign). Try to break: double satisfaction of payouts and treasury shares, forged or duplicated state/lender/borrower tokens, old-cycle borrower tokens, minting outside Create/Take, value injection at the script, datum tampering on Repay/KeepLending/SetPayouts/GiveNotice, price spoofing or staleness, validity-range abuse, stake credential substitution on Take, vote hijack, withdrawal without the treasury share, deregistration while a position lives, griefing that blocks repayment, execution-budget or size blowups. Write a failing test that demonstrates every real issue.' },
  { key: 'ux', p: 'PRODUCT AND UX REVIEW on the running app (start backend on 5320 and frontend on 5321 from the integration worktree against the devnet-v1 deployment, with new wallets; stop them after). Walk UC1 to UC9 as lender and as borrower with Playwright, take screenshots, and check: every state has a clear screen, every date and amount matches the chain, the pre-sign summary is correct, warnings for total-loss default, custom payout address after transfer, and price published by the protocol are present, copy is plain and consistent with spec/v1.md, the existing design language is respected, no console errors, axe clean. Test CLICK BY CLICK, RISK-BASED (do not exhaustively press every control): walk the critical paths end to end once each, as the right side: UC1 post an offer (each end-of-term option once), UC2 take it, UC3 withdraw rewards and change the vote, UC4/UC5 repay (pay back and keep lending), UC6 give notice on a renewable loan, UC7 claim a default, UC8 close, UC9 transfer a token to a second wallet that then acts. Along those paths, check the controls that move money or change state, the pre-sign summary numbers against the chain, and these failure cases only: insufficient funds, a rejected signature, a page reload mid-loan. Skip cosmetic controls already covered by unit tests. Aim for the widest state coverage with the fewest clicks; reuse one seeded scenario per state rather than recreating loans. Record a short checklist (path, step, result) in docs/v1/QA_CLICKTHROUGH.md (commit it in the fix step) and only the screenshots of defects or key states under docs/v1/qa/.' },
]
const LEAN = ` Token budget matters: read only the files you need (grep first, then targeted reads), run tests with output trimmed to failures and tails, never paste whole logs or files into your answer.`
let open = []
const audits = (await parallel(AUDITS.map(a => () => agent(RULES + LEAN + `
Work in ${WT}/v1-integration (read and run; do not commit in this step). ` + a.p + ` Report only real, verified findings with evidence (file:line, test output, screenshot path). Severity: Critical = loss of funds, a stuck position, a broken flow or a false promise to users; Major = an untested rule or state, wrong numbers shown, confusing flow; Minor = polish.`, { label: `audit:${a.key}`, phase: 'Verify', schema: FINDINGS, effort: 'high' })))).filter(Boolean)
open = audits.flatMap(a => a.findings).filter(f => f.severity !== 'Minor')
const minors = audits.flatMap(a => a.findings).filter(f => f.severity === 'Minor')
log(`audit: ${open.length} critical/major, ${minors.length} minor`)
if (open.length + minors.length > 0) {
  await agent(RULES + LEAN + `
TASK: fix round. Worktree ${WT}/v1-integration, branch v1/integration. Fix EVERY finding below (Critical, Major and Minor: the owner wants everything fixed), each with a test that fails before the fix and passes after, updating spec/v1.md and docs/v1/* where the finding is a spec gap. Commit the auditor's on-chain/lib/yieldloan/tests/security.ak with the SEC-01 fix. SPEED: after each fix run only the affected component's tests (e.g. \`aiken check -m <module>\`, one vitest file); group fixes per component; run root \`just check\` and \`just test\` ONCE at the end, and the fast e2e suite (21) ONCE at the end on ports 5310/5311 (stop what you start), plus E2E_FULL=1 for the @full specs once (finding F3). Record in docs/v1/HANDOFF.md the HEAD on which the final checks were green. Commit on v1/integration. CHECKPOINTS: after every commit run \`git push origin v1/integration\` (this is allowed and required) and append one line to docs/v1/HANDOFF.md under 'Status log' saying what was done and what is next, so another agent can resume from origin if this run stops.
FINDINGS:
${JSON.stringify(open.concat(minors), null, 1)}` + NOTE, { label: 'fix', phase: 'Verify', effort: 'high' })
  if (open.length > 0) {
    const recheck = await agent(RULES + LEAN + `
Work in ${WT}/v1-integration (read and run; do not commit). Re-verify ONLY these findings after the fix round: for each, is it fixed and covered by a test that would fail without the fix? Report the ones that are not, with evidence. Do not look for new issues.
${JSON.stringify(open, null, 1)}`, { label: 'recheck', phase: 'Verify', schema: FINDINGS, effort: 'medium' })
    open = (recheck && recheck.findings || []).filter(f => f.severity !== 'Minor')
    if (open.length > 0) {
      await agent(RULES + LEAN + `
TASK: final fix round on v1/integration (worktree ${WT}/v1-integration) for these still-open findings, same rules as before (test that fails before, passes after; checks green; commit). SPEED (the owner demands it): the default e2e run is the fast suite (21 tests; do not set E2E_FULL). After a failure, fix and rerun ONLY the failing specs (npx playwright test --last-failed or the spec file), never the whole suite again until the final check. Prefer component unit tests over e2e for any fix. Do not add new e2e tests unless a critical user path has none. Keep the stack on 5310/5311 running instead of restarting it; reuse seeded data. CHECKPOINTS: after every commit run \`git push origin v1/integration\` (this is allowed and required) and append one line to docs/v1/HANDOFF.md under 'Status log' saying what was done and what is next, so another agent can resume from origin if this run stops.
${JSON.stringify(open, null, 1)}` + NOTE, { label: 'fix-2', phase: 'Verify', effort: 'high' })
    }
  }
}

// ---------- 4. Land ----------
phase('Land')
const land = await agent(RULES + `
TASK: land v1 (step 4). This task is explicitly allowed to push to origin/master. SPEED (the owner demands it): the default e2e run is the fast suite (21 tests; do not set E2E_FULL). After a failure, fix and rerun ONLY the failing specs (npx playwright test --last-failed or the spec file), never the whole suite again until the final check. Prefer component unit tests over e2e for any fix. Do not add new e2e tests unless a critical user path has none. Keep the stack on 5310/5311 running instead of restarting it; reuse seeded data. CHECKPOINTS: after every commit run \`git push origin v1/integration\` (this is allowed and required) and append one line to docs/v1/HANDOFF.md under 'Status log' saying what was done and what is next, so another agent can resume from origin if this run stops.
In ${WT}/v1-integration:
1. \`git fetch origin\`; merge origin/master into v1/integration (a teammate may have pushed). Resolve conflicts by the spec; if a conflict touches the teammate's on-chain fixes, keep the intent of both and add a test.
2. SPEED: if the merge in step 1 brought nothing new (origin/master is already an ancestor) and docs/v1/HANDOFF.md records root check, test and the fast e2e green on the current HEAD, do NOT re-run them; otherwise run root \`just build\`, \`just check\`, \`just test\` and the fast e2e once on ports 5310/5311 (stop what you start).
3. If and only if everything is green: \`git push origin v1/integration\`, then fast-forward or merge v1/integration into master WITHOUT using the main checkout's working tree: \`git -C ${WT}/v1-integration push origin v1/integration:master\` (this fails safely if master moved; if so, repeat from step 1).
4. If anything is red, do NOT push master; push only v1/integration and report exactly what is red.
Findings still open after the verify step (they were fixed in a last round; confirm each with its test): ${JSON.stringify(open)}` + NOTE + ' Include the final commit hash on master (or why it was not pushed). Do not start any app for the owner: a preview already runs on 5350/5351 and the owner's assistant updates it.', { label: 'land', phase: 'Land' })
return { freeze, reports, integ, open, land }