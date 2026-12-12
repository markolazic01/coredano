// No oracle calls. Opening prices are illustrative at $0.62/ADA and $1/stablecoin.
// Work in integer cents and lovelace until display. Single, non-renewing loan.
export function estimate(principal, ratio, days, percent) {
  if (
    !Number.isInteger(principal) ||
    principal < 100 ||
    principal > 1e6 ||
    ![250, 300, 400].includes(ratio) ||
    ![30, 90, 180].includes(days) ||
    !Number.isInteger(percent) ||
    percent < -100 ||
    percent > 100
  )
    throw new RangeError('Outside the example range')
  const openingCents = principal * ratio
  const lovelace = (BigInt(openingCents) * 1_000_000n + 61n) / 62n
  const ada = Number(lovelace) / 1e6
  const cents = Math.round((openingCents * (100 + percent)) / 100)
  return {
    ada,
    opening: openingCents / 100,
    value: cents / 100,
    coverage: (ratio * (100 + percent)) / 100,
    shortfall: Math.max(0, principal * 100 - cents) / 100,
    ...rewardsAt(lovelace, days),
  }
}

// Each snapshot assumes a single withdrawal to date, never three separate fees.
function rewardsAt(lovelace, days) {
  const gross = (lovelace * 21n * BigInt(days)) / 365_000n
  const share = (gross + 9n) / 10n
  const fee = gross === 0n ? 0n : share < 1_000_000n ? 1_000_000n : share
  return {
    gross: Number(gross) / 1e6,
    fee: Number(fee) / 1e6,
    net: Number(gross - fee) / 1e6,
  }
}

// The story has fixed terms so a visitor can compare it to the initial simulator.
export const principalExample = 1000
export const example = estimate(principalExample, 300, 90, 0)
export const rewardSnapshots = [0, 30, 60, 90].map((days) => ({
  days,
  net: rewardsAt(BigInt(Math.round(example.ada * 1e6)), days).net,
}))
