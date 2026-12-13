// Pure e2e oracles written from the spec, not the SDK (DM-CHK-*; INTERFACES.md 1.6, EC-08, SM-N03).
const ADA = 1_000_000n;

export function treasuryMinimum(amount: bigint, shareBps: number): bigint {
  if (amount < 0n || shareBps < 0 || shareBps > 10_000) throw new RangeError("bad amount or share");
  return (amount * BigInt(shareBps) + 9_999n) / 10_000n;
}

export function treasuryPaid(amount: bigint, shareBps: number): bigint {
  const min = treasuryMinimum(amount, shareBps);
  if (min === 0n) return 0n;
  return min > ADA ? min : ADA;
}

/** Whether `due` can be what GiveNotice set, for a notice signed at `noticeAt` (≤ upper bound). */
export function validNoticeDue(
  due: number,
  openedAt: number,
  termMs: number,
  noticeAt: number,
  noticeMs: number,
): boolean {
  const k = (due - openedAt) / termMs;
  return Number.isInteger(k) && k >= 1 && due >= noticeAt + noticeMs;
}
