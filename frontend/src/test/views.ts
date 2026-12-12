// Parsed fixture views for unit tests: the same positions the mock API serves.
import { collateralFor } from "../lib/loan";
import {
  MOCK_ADDRESS,
  MOCK_NOW,
  MOCK_PRICE,
  portfolioOf,
  positionsFixture,
  wire,
  type Json,
} from "../lib/api/mocks/fixtures";
import { fixtureId, type FixtureKey } from "../lib/api/mocks/ids";
import {
  portfolioSchema,
  type OfferRow,
  type PortfolioItem,
  type PositionView,
} from "../lib/api/schemas";

/** The fixture position `key`, as the client parses it, phases as of `now`. */
export function view(key: FixtureKey, now = MOCK_NOW): PositionView {
  const id = fixtureId(key);
  const v = positionsFixture(now).find((p) => p.id === id);
  if (!v) throw new Error(`no fixture ${key}`);
  return v;
}

/** A waiting fixture as an offer-book row, quoted at the mock price. */
export function offerRow(key: FixtureKey, now = MOCK_NOW): OfferRow {
  const v = view(key, now);
  return {
    ...v,
    quote: {
      collateralLovelace: collateralFor(
        v.terms.principalAmount,
        v.terms.ratioBps,
        v.terms.minCollateralLovelace,
        MOCK_PRICE,
      ),
      priceAsOf: MOCK_NOW - 120_000,
    },
  };
}

/** The Mock wallet's portfolio, as the client parses it. */
export function portfolioItems(
  addresses: string[] = [MOCK_ADDRESS],
  now = MOCK_NOW,
): PortfolioItem[] {
  return portfolioSchema.parse(
    wire({ items: portfolioOf(addresses, now) as Json[], syncing: false }),
  ).items;
}
