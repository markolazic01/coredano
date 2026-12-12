// Pure oracles the e2e specs compare the chain against: written from the spec, not from the
// SDK, so a builder bug cannot hide behind its own arithmetic (tests: checks.test.ts, DM-CHK-*).
//   DM-CHK-01 treasury share: on-chain minimum ceil(amount × bps / 10000); the SDK pays at
//             least 1 ADA when there is anything to share (INTERFACES.md 1.6, EC-08)
//   DM-CHK-02 a GiveNotice due date is a period end, at least notice_ms after the notice (SM-N03)
const ADA = 1_000_000n;

export function treasuryMinimum(amount: bigint, shareBps: number): bigint {
  if (amount < 0n || shareBps < 0 || shareBps > 10_000) throw new RangeError("bad amount or share");
  return (amount * BigInt(shareBps) + 9_999n) / 10_000n;
}

export function treasuryPaid(amount: bigint, shareBps: number): bigint {
  if (amount === 0n) return 0n;
  const min = treasuryMinimum(amount, shareBps);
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
