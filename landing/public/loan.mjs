// Illustrative USDCx per ADA, in hundredths. The loan is denominated in USDCx.
const openingRate = 62n
export const openingPrice = Number(openingRate) / 100

// Single fixed term. Work in hundredths of USDCx and whole lovelace.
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
  const lovelace = (BigInt(openingCents) * 1_000_000n + openingRate - 1n) / openingRate
  const ada = Number(lovelace) / 1e6
  // Reprice the same locked ADA. A price move never resizes the collateral.
  const rate = openingRate * BigInt(100 + percent)
  const cents = Number((lovelace * rate + 50_000_000n) / 100_000_000n)
  return {
    ada,
    termPrice: Number(rate) / 10_000,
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
