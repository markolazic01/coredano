// Fixture identities without the fixtures (no JSON import), for the Playwright screenshot spec.

export const hex = (seed: number, bytes: number): string =>
  Array.from({ length: bytes }, (_, i) =>
    ((seed * 31 + i * 17) % 256).toString(16).padStart(2, "0"),
  ).join("");

/** The fixture positions, in order; `fixtures.ts` SEEDS follow it (a test checks). */
export const FIXTURE_KEYS = [
  "book-safe",
  "book-renewable",
  "book-keep",
  "book-small",
  "book-big",
  "lender-waiting",
  "lender-expired",
  "lender-reposted",
  "lender-running",
  "lender-lent",
  "lender-grace",
  "lender-claimable",
  "lender-proceeds",
  "lender-collateral",
  "lender-paid-out",
  "borrower-window",
  "borrower-soon",
  "borrower-lent",
  "borrower-grace",
  "borrower-claimable",
  "borrower-running",
  "borrower-noticed",
  "borrower-defaulted",
  "closed",
] as const;

export type FixtureKey = (typeof FIXTURE_KEYS)[number];

export function fixtureId(key: FixtureKey): string {
  return hex(100 + FIXTURE_KEYS.indexOf(key), 28);
}
