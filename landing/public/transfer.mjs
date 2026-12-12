import { rewardSnapshots } from './loan.mjs'
import { ease } from './weave.mjs'

// A pass starts behind the locked ADA and ends at the edge of the lender's disc.
// The receipts and the light on the mesh share a clock, even on a slow device.
const lead = 0.26,
  period = 1.32,
  flight = 0.87,
  settle = 0.34
const count = rewardSnapshots.length - 1
export const duration = lead + count * period
export function transferAt(seconds) {
  const elapsed = Math.max(0, seconds - lead)
  const pass = Math.min(count - 1, Math.floor(elapsed / period))
  const phase = elapsed - pass * period
  const received = ease((phase - flight) / settle)
  const prior = rewardSnapshots[pass],
    next = rewardSnapshots[pass + 1]
  return {
    pulse: phase >= flight ? -450 : 405 - (744 * phase) / flight,
    fraction: (pass + received) / count,
    amount: prior.net + (next.net - prior.net) * received,
    days: received === 1 ? next.days : prior.days,
    hit: Math.sin(Math.PI * received),
  }
}
