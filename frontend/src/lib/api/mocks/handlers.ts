// MSW handlers for every route of docs/v1/INTERFACES.md section 4.2. Used by
// the tests (msw/node) and by `just dev-mock` (msw/browser).
import { http, HttpResponse } from "msw";
import {
  configFixture,
  eventsOf,
  healthFixture,
  MOCK_NEW_POSITION_ID,
  MOCK_PRICE,
  MOCK_TX_HASH,
  poolsFixture,
  portfolioOf,
  positionsFixture,
  priceFixture,
  SEEDS,
  stakeDetailOf,
  statsFixture,
  viewOf,
  wire,
} from "./fixtures";
import { collateralFor } from "../../loan";

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

function hasString(body: unknown, key: string): body is Record<string, string> {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>)[key] === "string"
  );
}

const num = (v: string | null): number | null =>
  v === null || v === "" ? null : Number(v);

export function createHandlers(baseUrl: string) {
  const u = (path: string) => `${baseUrl}${path}`;
  // After a submit, every position shows the mock transaction as indexed, and
  // a mocked Create's position exists, so a flow can finish.
  let submitted = false;
  const all = () => {
    const list = positionsFixture();
    const seed = SEEDS.findIndex((s) => s.key === "lender-waiting");
    const like = SEEDS[seed];
    if (submitted && like)
      list.push({
        ...viewOf({ ...like, key: "new" }, seed),
        id: MOCK_NEW_POSITION_ID,
      });
    return list;
  };
  return [
    http.get(u("/api/health"), () => HttpResponse.json(healthFixture)),
    http.get(u("/api/config"), () => HttpResponse.json(configFixture)),
    http.get(u("/api/price"), () => HttpResponse.json(priceFixture)),
    http.get(u("/api/offers"), ({ request }) => {
      const q = new URL(request.url).searchParams;
      const ratio = num(q.get("ratio"));
      const termDays = num(q.get("termDays"));
      const end = q.get("end");
      const min = q.get("minAmount");
      const max = q.get("maxAmount");
      const offers = all()
        .filter(
          (p) =>
            p.phase === "waiting" &&
            (ratio === null || p.terms.ratioBps === ratio) &&
            (termDays === null || p.terms.termDays === termDays) &&
            (end === null || p.terms.end.kind === end) &&
            (min === null || p.terms.principalAmount >= BigInt(min)) &&
            (max === null || p.terms.principalAmount <= BigInt(max)),
        )
        .map((p) => ({
          ...p,
          quote: {
            collateralLovelace: collateralFor(
              p.terms.principalAmount,
              p.terms.ratioBps,
              p.terms.minCollateralLovelace,
              MOCK_PRICE,
            ),
            priceAsOf: priceFixture.asOf,
          },
        }));
      return HttpResponse.json(
        wire({ offers, price: priceFixture, syncing: false }),
      );
    }),
    http.get(u("/api/positions"), ({ request }) => {
      const state = new URL(request.url).searchParams.get("state");
      const positions = all().filter(
        (p) => state === null || p.state === state,
      );
      return HttpResponse.json(wire({ positions, next: null, syncing: false }));
    }),
    http.get(u("/api/positions/:id/stake"), ({ params }) => {
      const found = all().find((p) => p.id === params.id);
      if (!found) return apiError(404, "not_found", "no such position");
      return HttpResponse.json(wire(stakeDetailOf(found)));
    }),
    http.get(u("/api/positions/:id"), ({ params }) => {
      const found = all().find((p) => p.id === params.id);
      if (!found) return apiError(404, "not_found", "no such position");
      const events = [
        ...eventsOf(found),
        ...(submitted
          ? [
              {
                type: "payouts",
                txHash: MOCK_TX_HASH,
                time: found.updatedAt,
                cycle: found.cycle,
                detail: {},
              },
            ]
          : []),
      ];
      return HttpResponse.json(wire({ ...found, events }));
    }),
    http.get(u("/api/portfolio"), ({ request }) => {
      const addresses = new URL(request.url).searchParams.getAll("address");
      if (addresses.length === 0)
        return apiError(400, "bad_request", "address is required");
      return HttpResponse.json(
        wire({ items: portfolioOf(addresses), syncing: false }),
      );
    }),
    http.get(u("/api/pools"), () => HttpResponse.json(poolsFixture)),
    http.get(u("/api/stats"), () => HttpResponse.json(statsFixture)),
    http.post(u("/api/faucet"), async ({ request }) => {
      const body: unknown = await request.json();
      if (!hasString(body, "address"))
        return apiError(400, "bad_request", "address is required");
      return HttpResponse.json({ txHash: MOCK_TX_HASH });
    }),
    // The chain proxy's transaction lookup (SUB-3): only the mock hash is "on chain".
    http.get(u("/api/chain/txs/:hash"), ({ params }) =>
      params.hash === MOCK_TX_HASH
        ? HttpResponse.json({ hash: MOCK_TX_HASH })
        : HttpResponse.json({ status_code: 404 }, { status: 404 }),
    ),
    http.post(u("/api/submit"), async ({ request }) => {
      const body: unknown = await request.json();
      if (!hasString(body, "cbor"))
        return apiError(400, "bad_request", "cbor is required");
      submitted = true;
      return HttpResponse.json({ txHash: MOCK_TX_HASH });
    }),
  ];
}
