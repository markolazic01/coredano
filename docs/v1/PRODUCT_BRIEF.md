# YieldLoan: product brief for the demo and teaser

You are helping team Coredano make the demo video and the teaser for **YieldLoan**, their entry in the Cardano DevX Hackathon 2026 (organised by AlwaysTrue with IOG). This brief tells you what the product is, who it is for, how it works, why it is designed this way, what makes it different, and what you must not claim. Read all of it before writing a word of script.

Key dates: submission 13 Dec 2026 18:00 UTC; pitches 14 to 15 Dec 2026. Judges score five things equally: technical execution, innovation (including real-world fit), completion, security, and use of the hackathon's tools (cardano-init and the ContractsLibrary). The rules also ask for a pitch PDF that shows the product can be profitable.

---

## 1. The idea in one sentence

**Borrow stablecoins against your ADA with no interest and no liquidation: your ADA's staking rewards pay the lender, your ADA stays staked, and both sides of every loan are tokens you can sell.**

Three short value lines (use them as-is):
- **For borrowers:** cash for your ADA. No interest, no liquidation, and your ADA stays staked.

App scope (owner decisions, 12 Dec 2026): the app shows no stake pool picker and no voting, and has no Earn page. The protocol still gives the pool to the lender side and the vote to the borrower side (an SDK caller can use both); the app does not show them.
- **For lenders:** earn ADA staking yield on your stablecoins. Set it once and it keeps lending.
- **For both:** your position is a token in your wallet. Sell it whenever you want out.

Pitch line for the close: **"One pile of ADA, three owners: the contract holds the coins, the lender holds the yield, the borrower holds the vote. Only possible on Cardano."**

---

## 2. The problem

**Borrowers: ADA holders who need cash but will not sell.**
- Selling ADA means losing the upside, maybe a taxable event, and leaving staking.
- Today's crypto loans (Aave-style, and Cardano lending protocols such as Liqwid) use a price oracle and liquidate you automatically when the price drops. A short crash can wipe out a position at the worst moment, with a penalty on top.
- They charge interest in cash that the borrower must find and pay.
- On Cardano there is one more cost: ADA locked in most DeFi contracts stops counting toward the holder's governance vote (Conway era DRep delegation). Holders who care about Cardano governance lose their voice.

**Lenders: holders of stablecoins (funds, treasuries, passive savers, stake pool operators).**
- Stablecoins sitting idle earn nothing.
- Lending them usually means trusting a pool, watching health factors, and being exposed to oracle failures and liquidation cascades.
- They want a yield they can set and forget, for long periods.

## 3. Who it is for

| Side | Who | What they want |
|---|---|---|
| Borrower | Long-term ADA holders, DReps and governance-active holders, builders who need runway without selling | Cash now, keep the ADA and its upside, never be liquidated, keep their vote |
| Lender | Stablecoin funds and treasuries, passive savers, **stake pool operators** | Yield for long periods without babysitting; collateral well above the loan |

Stake pool operators are the natural first lenders: every loan delegates the locked ADA to the pool the lender chooses, so an operator gains delegation (pool fees, ranking) on top of the yield.

## 4. How it works

### 4.1 The core mechanism: the staking rewards are the interest

A Cardano address has two independent parts: a **payment part** (who can spend the coins) and a **stake part** (who gets the staking rewards and who the ADA votes for). Nobody else can split them like this.

YieldLoan locks the borrower's ADA at an address where:
- the **payment part** is the loan contract, so only the contract's rules can move the coins;
- the **stake part** is a small per-loan stake script, which gives the staking rewards and the pool choice to the lender side, and the vote to the borrower side.

The ADA never stops earning rewards and never stops voting. The ledger itself pays the lender every epoch. The borrower never makes an interest payment, so there is no interest to default on.

```
                 10,000 ADA locked
 ┌─────────────────────────────────────────────────┐
 │ the coins  ──► the loan contract                 │
 │ the yield  ──► the lender side (90%)             │
 │                the protocol    (10%)             │
 │ the vote   ──► the borrower side (chooses DRep)  │
 └─────────────────────────────────────────────────┘
```

### 4.2 One loan, step by step

1. **The lender posts an offer:** an amount of stablecoin, a collateral ratio (250, 300 or 400%), a term (30, 90 or 180 days), and what happens at the end of the term (the app delegates to the protocol's default pool). They receive a **lender token** in their wallet.
2. **A borrower takes it:** the app reads the current ADA price once, and the borrower locks ADA worth `ratio × amount`. They receive the stablecoins and a **borrower token**. (The protocol lets the borrower side choose a DRep for the locked ADA; the app does not show it.)
3. **During the loan:** nothing to do. Rewards flow to the lender side every epoch (the first ones arrive about 20 days after the ADA is locked on mainnet). The lender can withdraw them any time. Nobody can liquidate the borrower, whatever the price does.
4. **At the end of the term:** inside a repayment window, the borrower repays exactly what they borrowed (no interest) and takes their ADA back.
5. **If the borrower does not repay** by the end of a short grace period, the lender side takes the ADA. Because the collateral is 2.5 to 4 times the loan, this only costs the lender money if ADA has fallen a lot.

Example (illustrative, ADA at $0.125): to borrow 1,000 stablecoins at 300%, the borrower locks 24,000 ADA. They repay 1,000 at the end of the term and get the 24,000 ADA back. Meanwhile the 24,000 ADA earned staking rewards for the lender.

### 4.3 What happens at the end of the term (the lender chooses)

| Option | What happens | Who it is for |
|---|---|---|
| **Pay back** | The borrower repays; the loan is over. | One-off lending |
| **Keep lending** (until a date) | The repayment goes straight back on the market as a new offer, priced at the current ADA price, until the date the lender picked. Fully automatic: the borrower's repayment transaction itself re-creates the offer. | Funds and savers who want "lend for a year and forget it" |
| **Auto-renew** | The loan rolls over every term with no transaction at all, until either side gives notice (14 days before a renewal date). | Borrowers who want continuity; lenders who check in now and then |

"Keep lending" re-prices the collateral every term, which keeps the lender's protection reset to the chosen ratio. In the back-test it was the safest way to lend for a year.

### 4.4 Positions are tokens: composability

Every loan creates two tokens:
- the **lender token** carries the rewards, the stake pool choice, the repayment (or the ADA if unpaid), and the keep-lending chain. Economically it is a bond that pays ADA staking yield.
- the **borrower token** carries the right to repay and take the ADA back, and the vote. Economically it is the right to buy back the ADA at a fixed price by a fixed date: if ADA rises, it is worth real money.

Whoever holds a token holds that side. Either side can sell or transfer it at any time, to anyone, through any Cardano wallet or marketplace; the contract honours the holder, not the original person. A lender who needs cash early sells the lender token; a borrower who wants out, or wants to cash in an ADA rally without repaying, sells the borrower token.

Payouts can follow the token, or go to a fixed address that can be another contract (a DAO treasury, a savings vault, another protocol), with nobody needing to sign: that is how rewards become composable building blocks for the rest of Cardano DeFi.

### 4.5 The price

The ADA price is read **once, when a loan opens**, to size the collateral. It is never used to liquidate anyone. Repaying, claiming and closing never depend on it, so a price problem can pause new loans but can never trap or harm an open one. For the hackathon the protocol publishes the price itself on-chain (built on the ContractsLibrary's Settings module, refreshed from several exchanges, with freshness and sanity bounds and a lender-set minimum collateral). On mainnet it moves to a decentralised oracle (Pyth is deployed on Cardano) behind the same interface.

## 5. Why it is designed this way

| Decision | Why |
|---|---|
| Staking rewards as the interest | The borrower pays nothing in cash; the lender's income comes from the ledger, so it cannot be missed. It uses ADA that would otherwise sit idle in a lock. |
| No liquidation | Liquidations hurt borrowers at the worst moment and need constant price feeds. Over-collateralisation plus fixed terms protect the lender instead. |
| Fixed terms, collateral 250% to 400% | A back-test over every start day of 8.6 years of ADA prices (Apr 2018 to Dec 2026) showed that short and medium terms at these ratios rarely lose the lender money, while long fixed terms at low ratios do. |
| Keep lending and renewal | Long lending periods without long fixed terms: the risk window stays one term long, while the money keeps working for a year or more. |
| Vote split | Locking ADA should not cost the holder their governance voice. It also prevents a lender (or a stake pool operator) from accumulating other people's voting power through loans. |
| Position tokens | Liquidity without a pool: either side can exit any time by selling, and other protocols can hold and build on positions. |
| 10% of rewards as the protocol fee | The protocol earns only when lenders earn; the borrower is never charged. One number, easy to explain. |
| Price read only at opening | Needed to size collateral fairly when the ADA price moves, without ever giving an oracle the power to liquidate. |

## 6. The numbers (always present them as estimates)

Assumption: net staking about 2.1% a year (current trackers show roughly 2.1 to 2.6%). Yield is paid in ADA and only while the money is lent.

| Collateral | Covers an ADA fall of | Lender yield while lent (before the 10% fee) |
|---|---|---|
| 250% | 60% | about 5.2% a year |
| 300% | 67% | about 6.3% a year |
| 400% | 75% | about 8.4% a year |

Back-test highlights (every start day, Apr 2018 to Dec 2026):
- 300% for 90 days: about 1 loan in 200 ended with the borrower walking away; losses about 0.1% a year.
- 250% for 90 days: about 2% of loans defaulted; losses about 0.9% a year.
- Fixed one-year loans at 250 to 300% lost lenders more than staking paid, which is why we use renewal and keep lending instead.
- Keep lending at 300%, re-priced every 90 days for two years: about 6.6% a year with almost no losses (assuming offers are taken promptly).

The app shows a label for each ratio and term combination: **Safe**, **Balanced** or **Aggressive**, with "covered unless ADA falls more than X% in the term".

## 7. Strengths and the competitive edge

**What only YieldLoan does:**
1. **Interest paid by the ledger itself.** It works only because a Cardano address separates payment from stake. No other chain can split the coins from their yield inside one UTxO.
2. **The borrower keeps the vote.** Collateral that still votes for its owner, using Conway-era DRep delegation. Proven on-chain: in our tests the lender's attempt to change the vote was refused by the chain.
3. **No liquidation, no interest, no oracle risk for open loans.**
4. **Both sides are tradable tokens**, so positions are liquid without a pool and composable with the rest of Cardano DeFi.
5. **Set-and-forget lending** through automatic re-posting at the current price, done by the repayment transaction itself, with no bot.

**Compared with the field** (the hackathon has two other lending entries):
- **Kolatra:** fixed-rate loans with partial fills. Classic interest-bearing lending; no staking yield, no vote, standard pattern.
- **CushionLend Shield:** loans with a third party who underwrites default risk. Broad and well tested, but needs underwriters pricing risk without a price feed, and has no revenue model.
- **YieldLoan:** the only entry where staking pays the lender, the only one that protects governance power, and the only one with both sides tradable.
- Other strong entries (klok, Ulysses, Sluice, Tranche) are in payments, agents, rewards and crowdfunding, not lending against ADA.

**Engineering strength (say it briefly, judges care):**
- Contracts in Aiken (Plutus V3), an SDK, an indexer and API, and a web app, built from cardano-init.
- Every state of a position is specified as a state machine; every allowed transition and every forbidden one has a passing and a failing test, plus property tests and model-based tests.
- The vote split, the reward split and token-based rights were proven with real transactions on a local Cardano chain, including every attack being refused by the node.
- ContractsLibrary used where it fits: Settings for protocol parameters and the price record, its signature checks for a multi-signature admin, its off-chain SDK. Modules that did not fit (vesting, DAO, smart wallet treasury, tokenised bond) were deliberately not forced in.

## 8. Honest limits (do not hide them, do not lead with them)

- The borrower must repay inside the window; missing it loses the collateral (the app warns clearly, with reminders and a grace period).
- No early repayment in v1; a borrower who wants out early sells the borrower token.
- The yield is modest and paid in ADA; its dollar value moves with the price.
- Borrowers get 25 to 40% of their ADA's value in cash, less than with a liquidating loan; that is the price of never being liquidated.
- The price record is published by the protocol for the hackathon; mainnet uses a decentralised oracle.
- Positions are tradable by design, but there is no marketplace inside the app yet.
- Rewards take a few epochs to start (about 20 days on mainnet).

## 9. Claims to avoid

Do not say: "trustless price", "risk-free", "guaranteed yield", "safe" as an absolute, "profitable" as a fact, "5 to 9% yield" without "about", "in ADA" and "while lent", "8.6 years" without "from April 2018", or that the vote is protected by anything other than the stake script.
Safe to say: "no liquidation", "no interest", "the price is read once, when a loan opens", "repayment can never be blocked by the price", "the protocol earns only when lenders earn".

## 10. Demo story (suggested, about 90 seconds)

1. **Hook (0 to 10 s):** "You love your ADA. You need dollars. Today you either sell it, or borrow and pray you are not liquidated."
2. **The idea (10 to 25 s):** the three-owners diagram: coins, yield, vote.
3. **Lender (25 to 40 s):** posts 10,000 stablecoins at 300% for 90 days with "Keep lending" until next year; the risk line reads Safe, covered unless ADA falls more than 67%.
4. **Borrower (40 to 55 s):** takes it, sees "You lock 24,000 ADA, get 1,000, repay 1,000 by [date], no interest, no liquidation", signs.
5. **Time-lapse on the local chain (55 to 70 s):** epochs tick (1 minute each), rewards land for the lender, who withdraws them (10% to the protocol).
6. **Liquidity (70 to 80 s):** the lender sells (transfers) the lender token to another wallet, which then withdraws the rewards.
7. **Close (80 to 90 s):** borrower repays, gets the ADA back, the offer re-posts itself at today's price. End card: "YieldLoan. One pile of ADA, three owners. Only possible on Cardano."

Label every devnet scene honestly ("local chain, 1-minute epochs, rewards accelerated").

## 11. Look and feel

- Palette: Cloud Dancer `#F4F1EA` (background), phthalo green `#0F5C4A` (primary), marigold `#F2B33D` (accent).
- Fonts: Bricolage Grotesque (headings), Inter Tight (text).
- Tone: warm, plain, confident. Short sentences. No jargon without a one-line explanation. "Simple on the surface, powerful underneath."
- Design tokens are in the repo at `frontend/src/tokens.css`; screenshots of every v1 screen are in `frontend/docs/screenshots/v1/` on branch `v1/integration`.

## 12. Glossary for the script

| Term | Plain meaning |
|---|---|
| Collateral ratio | How many dollars of ADA are locked per dollar lent (300% = 3 to 1). |
| Term | How long the loan runs before repayment is due. |
| Staking rewards | ADA the Cardano network pays to staked ADA every epoch (5 days). |
| DRep | A delegated representative who votes on Cardano governance on your behalf. |
| Lender token / borrower token | The tokens that carry each side of a loan; selling one hands over that side. |
| Keep lending | The lender's money goes back on the market automatically after each repayment. |
| Renewable | The loan rolls over until someone gives notice. |
| Default | The borrower did not repay in time; the lender takes the ADA. |

Repository: github.com/markolazic01/coredano (v1 is on branch `v1/integration` and lands on `master` when the build finishes). Full specification: `spec/v1.md`.
