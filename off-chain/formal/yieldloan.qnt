// YieldLoan at the protocol level (spec/v1.md, docs/v1/STATE_MACHINES.md): offers,
// loans, the clock, the repay window, notice, claim, close, price bounds, the
// protocol fee and the treasury's share of rewards. Each action's guard is the
// validator rule it names; anyone may attempt any action. Small integers stand
// for amounts and minutes. Checked by `just -f off-chain/Justfile formal`.
module yieldloan {
  type Actor = str
  type State = None | Offer | Active | Ended | Closed
  type End = PayBack | KeepLending | Renewable

  pure val ACTORS = Set("lender", "borrower", "keeper", "mallory")
  pure val POSITIONS = Set(0, 1)
  pure val P = 10          // principal (tUSDC)
  pure val RESERVE = 1     // min_reserve (ADA)
  pure val FEE = 1         // protocol fee on Take (tUSDC)
  pure val RATIO = 2       // collateral = P * RATIO / price
  pure val PRICES = Set(0, 1, 2, 3)
  pure val MIN_PRICE = 1
  pure val MAX_PRICE = 2
  pure val TERM = 4
  pure val WINDOW = 1      // repay_window_ms
  pure val GRACE = 1
  pure val NOTICE = 2
  pure val EXPIRY = 6      // an Offer's expires_at, after Create
  pure val UNTIL = 12      // KeepLending's until, after Create
  pure val REWARD = 5      // one epoch's rewards
  pure val SHARE = 1       // the treasury's share of one REWARD (20%)
  pure val T_MAX = 24

  var t: int
  var price: int
  var ada: Actor -> int
  var usdc: Actor -> int
  var treasury: int        // tUSDC fees + ADA shares, counted apart below
  var treasuryAda: int
  var state: int -> State
  var end: int -> End
  var cycle: int -> int
  var expiresAt: int -> int
  var until: int -> int
  var due: int -> int      // -1: none
  var collateral: int -> int
  var posAda: int -> int
  var posUsdc: int -> int
  var rewards: int -> int
  var minted: int          // rewards the chain created (ADA enters here)
  var lenderOf: int -> Actor
  var borrowerOf: int -> Actor
  // Ghosts: how many loans each (position, cycle) backed; the last collateral payout.
  var backed: (int, int) -> int
  var paid: { pos: int, to: Actor, why: str, rightful: bool }

  pure val NOBODY = ""

  action init = all {
    t' = 0,
    price' = 1,
    ada' = ACTORS.mapBy(a => 100),
    usdc' = ACTORS.mapBy(a => if (a == "lender") 30 else 0),
    treasury' = 0,
    treasuryAda' = 0,
    state' = POSITIONS.mapBy(p => None),
    end' = POSITIONS.mapBy(p => PayBack),
    cycle' = POSITIONS.mapBy(p => 0),
    expiresAt' = POSITIONS.mapBy(p => 0),
    until' = POSITIONS.mapBy(p => 0),
    due' = POSITIONS.mapBy(p => -1),
    collateral' = POSITIONS.mapBy(p => 0),
    posAda' = POSITIONS.mapBy(p => 0),
    posUsdc' = POSITIONS.mapBy(p => 0),
    rewards' = POSITIONS.mapBy(p => 0),
    minted' = 0,
    lenderOf' = POSITIONS.mapBy(p => NOBODY),
    borrowerOf' = POSITIONS.mapBy(p => NOBODY),
    backed' = tuples(POSITIONS, 0.to(4)).mapBy(k => 0),
    paid' = { pos: -1, to: NOBODY, why: "", rightful: true },
  }

  // Everything an action leaves alone, by default.
  action keepLoan = all {
    end' = end, expiresAt' = expiresAt, until' = until, lenderOf' = lenderOf,
  }
  action keepMoney = all { minted' = minted, treasuryAda' = treasuryAda }

  // SM-C01..C06: the lender posts principal + reserve and holds the lender token.
  action create(p: int, a: Actor, e: End): bool = all {
    state.get(p) == None, usdc.get(a) >= P, ada.get(a) >= RESERVE,
    state' = state.set(p, Offer), end' = end.set(p, e),
    expiresAt' = expiresAt.set(p, t + EXPIRY), until' = until.set(p, t + UNTIL),
    lenderOf' = lenderOf.set(p, a),
    usdc' = usdc.setBy(a, x => x - P), ada' = ada.setBy(a, x => x - RESERVE),
    posUsdc' = posUsdc.set(p, P), posAda' = posAda.set(p, RESERVE),
    t' = t, price' = price, treasury' = treasury, cycle' = cycle, due' = due,
    collateral' = collateral, rewards' = rewards, borrowerOf' = borrowerOf,
    backed' = backed, paid' = paid, keepMoney,
  }

  // SM-T01..T09, SM-T04: an Offer, before expiry, at a price inside the bounds.
  action take(p: int, a: Actor): bool = {
    val c = if (price > 0) P * RATIO / price else 0
    all {
      state.get(p) == Offer, t < expiresAt.get(p),
      MIN_PRICE <= price, price <= MAX_PRICE, ada.get(a) >= c,
      state' = state.set(p, Active),
      due' = due.set(p, if (end.get(p) == Renewable) -1 else t + TERM),
      collateral' = collateral.set(p, c),
      ada' = ada.setBy(a, x => x - c), posAda' = posAda.setBy(p, x => x + c),
      usdc' = usdc.setBy(a, x => x + P - FEE), posUsdc' = posUsdc.set(p, 0),
      treasury' = treasury + FEE,
      borrowerOf' = borrowerOf.set(p, a),
      backed' = backed.setBy((p, cycle.get(p)), n => n + 1),
      t' = t, price' = price, cycle' = cycle, rewards' = rewards, paid' = paid,
      keepLoan, keepMoney,
    }
  }

  // SM-R01..R08: the borrower-token holder, inside [due - window, due + grace).
  action repay(p: int, a: Actor): bool = {
    val repost = end.get(p) == KeepLending and t < until.get(p)
    val c = collateral.get(p)
    all {
      state.get(p) == Active, due.get(p) >= 0, borrowerOf.get(p) == a,
      due.get(p) - WINDOW <= t, t < due.get(p) + GRACE, usdc.get(a) >= P,
      state' = state.set(p, if (repost) Offer else Ended),
      cycle' = if (repost) cycle.setBy(p, n => n + 1) else cycle,
      expiresAt' = if (repost) expiresAt.set(p, until.get(p)) else expiresAt,
      due' = due.set(p, -1),
      usdc' = usdc.setBy(a, x => x - P), posUsdc' = posUsdc.set(p, P),
      ada' = ada.setBy(a, x => x + c), posAda' = posAda.setBy(p, x => x - c),
      collateral' = collateral.set(p, 0),
      borrowerOf' = borrowerOf.set(p, NOBODY),
      paid' = { pos: p, to: a, why: "repay", rightful: a == borrowerOf.get(p) },
      t' = t, price' = price, treasury' = treasury, rewards' = rewards, backed' = backed,
      end' = end, until' = until, lenderOf' = lenderOf, keepMoney,
    }
  }

  // SM-D01..D04: the lender-token holder, from due + grace; the collateral stays
  // at the position (Ended Collateral) until Close.
  action claim(p: int, a: Actor): bool = all {
    state.get(p) == Active, due.get(p) >= 0, t >= due.get(p) + GRACE, lenderOf.get(p) == a,
    state' = state.set(p, Ended), collateral' = collateral.set(p, 0),
    borrowerOf' = borrowerOf.set(p, NOBODY),
    t' = t, price' = price, ada' = ada, usdc' = usdc, treasury' = treasury, cycle' = cycle,
    due' = due, posAda' = posAda, posUsdc' = posUsdc, rewards' = rewards, backed' = backed,
    paid' = paid, keepLoan, keepMoney,
  }

  // SM-N01..N03: either side of a running Renewable loan; due = the first period
  // end at or after t + notice (opened at due's base: we count from t's period).
  action notice(p: int, a: Actor): bool = all {
    state.get(p) == Active, end.get(p) == Renewable, due.get(p) < 0,
    lenderOf.get(p) == a or borrowerOf.get(p) == a,
    due' = due.set(p, ((t + NOTICE + TERM - 1) / TERM) * TERM),
    t' = t, price' = price, ada' = ada, usdc' = usdc, treasury' = treasury, state' = state,
    cycle' = cycle, collateral' = collateral, posAda' = posAda, posUsdc' = posUsdc,
    rewards' = rewards, borrowerOf' = borrowerOf, backed' = backed, paid' = paid,
    keepLoan, keepMoney,
  }

  // SM-S06..S08: the lender-token holder withdraws; the treasury takes its share.
  action withdraw(p: int, a: Actor): bool = {
    val r = rewards.get(p)
    val share = r / REWARD * SHARE
    all {
      state.get(p) != None, state.get(p) != Closed, r > 0, lenderOf.get(p) == a,
      rewards' = rewards.set(p, 0), ada' = ada.setBy(a, x => x + r - share),
      treasuryAda' = treasuryAda + share,
      t' = t, price' = price, usdc' = usdc, treasury' = treasury, state' = state,
      cycle' = cycle, due' = due, collateral' = collateral, posAda' = posAda,
      posUsdc' = posUsdc, borrowerOf' = borrowerOf, backed' = backed, minted' = minted,
      paid' = paid, keepLoan,
    }
  }

  // SM-X01..X04, SM-S09: Offer or Ended; the lender-token holder takes everything,
  // rewards included (with the treasury share), and the stake account closes.
  action close(p: int, a: Actor): bool = {
    val r = rewards.get(p)
    val share = r / REWARD * SHARE
    val c = posAda.get(p) - RESERVE
    all {
      state.get(p) == Offer or state.get(p) == Ended, lenderOf.get(p) == a,
      state' = state.set(p, Closed),
      ada' = ada.setBy(a, x => x + posAda.get(p) + r - share),
      usdc' = usdc.setBy(a, x => x + posUsdc.get(p)),
      treasuryAda' = treasuryAda + share,
      posAda' = posAda.set(p, 0), posUsdc' = posUsdc.set(p, 0), rewards' = rewards.set(p, 0),
      lenderOf' = lenderOf.set(p, NOBODY),
      paid' = if (c > 0) { pos: p, to: a, why: "close", rightful: a == lenderOf.get(p) } else paid,
      t' = t, price' = price, treasury' = treasury, cycle' = cycle, due' = due,
      collateral' = collateral, borrowerOf' = borrowerOf, backed' = backed, minted' = minted,
      end' = end, expiresAt' = expiresAt, until' = until,
    }
  }

  // The world: an epoch's rewards on a registered account, the price moves, time passes.
  action env = all {
    nondet p = POSITIONS.oneOf()
    nondet q = PRICES.oneOf()
    any {
      all {
        state.get(p) != None, state.get(p) != Closed,
        rewards' = rewards.setBy(p, x => x + REWARD), minted' = minted + REWARD,
        t' = t, price' = price,
      },
      all { price' = q, t' = t, rewards' = rewards, minted' = minted },
      all { t < T_MAX, t' = t + 1, price' = price, rewards' = rewards, minted' = minted },
    },
    ada' = ada, usdc' = usdc, treasury' = treasury, treasuryAda' = treasuryAda, state' = state,
    cycle' = cycle, due' = due, collateral' = collateral, posAda' = posAda, posUsdc' = posUsdc,
    borrowerOf' = borrowerOf, backed' = backed, paid' = paid, keepLoan,
  }

  action step = {
    nondet p = POSITIONS.oneOf()
    nondet a = ACTORS.oneOf()
    nondet b = Set("lender", "borrower").oneOf()
    nondet e = Set(PayBack, KeepLending, Renewable).oneOf()
    // The keeper and mallory hold no token and post nothing: they try every other action.
    any {
      create(p, b, e), take(p, b), repay(p, a), claim(p, a), notice(p, a),
      withdraw(p, a), close(p, a), env,
    }
  }

  // ---- Safety ----
  pure def sum(m: Actor -> int): int = ACTORS.fold(0, (s, a) => s + m.get(a))
  pure def sumP(m: int -> int): int = POSITIONS.fold(0, (s, p) => s + m.get(p))

  // NP-11, SM-T07, SM-R04..06: value is conserved (ADA enters only as rewards).
  val conservation = and {
    sum(ada) + sumP(posAda) + sumP(rewards) + treasuryAda == 400 + minted,
    sum(usdc) + sumP(posUsdc) + treasury == 30,
  }
  // SM-R08, SM-D01, SM-D02, SM-X02, NP-03, NP-06: collateral leaves only to the
  // borrower on Repay, or to the lender (token holder) by Close after a claim.
  val collateralSafety = paid.rightful
  // Nobody without a token ever gains: mallory and the keeper never gain.
  val nobodyElse = and {
    ada.get("mallory") <= 100, usdc.get("mallory") == 0,
    ada.get("keeper") <= 100, usdc.get("keeper") == 0,
  }
  // NP-01, NP-02, SM-T06: one Offer cycle backs at most one loan.
  val oneLoanPerOffer = backed.keys().forall(k => backed.get(k) <= 1)
  // SM-T07: an Active loan holds its collateral and the reserve.
  val activeHoldsCollateral =
    POSITIONS.forall(p => state.get(p) == Active implies posAda.get(p) == collateral.get(p) + RESERVE)

  // ---- Liveness, as a bounded check: every open position has a way out ----
  // A loan with a due date ends by Repay or Claim (claim opens at due + grace and
  // stays open); a running Renewable loan can always take notice; an Offer or an
  // Ended position can always be closed by its lender. Nothing is stuck.
  val exitAvailable = POSITIONS.forall(p => and {
    state.get(p) == Active implies (due.get(p) >= 0 or end.get(p) == Renewable),
    (state.get(p) == Offer or state.get(p) == Ended) implies lenderOf.get(p) != NOBODY,
    state.get(p) == Closed implies posAda.get(p) == 0 and posUsdc.get(p) == 0 and rewards.get(p) == 0,
  })

  val safety = and {
    conservation, collateralSafety, nobodyElse, oneLoanPerOffer, activeHoldsCollateral, exitAvailable,
  }
}
