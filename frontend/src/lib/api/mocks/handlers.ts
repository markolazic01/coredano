// MSW handlers for every route in INTERFACES.md section 4. Used by the tests
// (msw/node) and by `just dev-mock` (msw/browser).
import { http, HttpResponse } from "msw";
import {
  adaPriceFixture,
  configFixture,
  healthFixture,
  loansFixture,
  MOCK_TX_HASH,
  offersFixture,
  rewardsFixture,
  stakingYieldFixture,
  statsFixture,
} from "./fixtures";

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

function hasString(body: unknown, key: string): body is Record<string, string> {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as Record<string, unknown>)[key] === "string"
  );
}

export function createHandlers(baseUrl: string) {
  const u = (path: string) => `${baseUrl}${path}`;
  // After a submit, every position shows the mock transaction as indexed, so a flow can finish.
  let submitted = false;
  return [
    http.get(u("/api/health"), () => HttpResponse.json(healthFixture)),
    http.get(u("/api/config"), () => HttpResponse.json(configFixture)),
    http.get(u("/api/offers"), ({ request }) => {
      const q = new URL(request.url).searchParams;
      const minLoanSize = Number(q.get("minLoanSize") ?? 0);
      const term = q.get("term");
      const lender = q.get("lender");
      const offers = offersFixture.filter(
        (o) =>
          (lender === null || o.lender.address === lender) &&
          o.loanSizePct >= minLoanSize &&
          (term === null || o.durationMs === Number(term)),
      );
      return HttpResponse.json({ offers });
    }),
    http.get(u("/api/loans"), ({ request }) => {
      const address = new URL(request.url).searchParams.get("address");
      if (!address) return apiError(400, "bad-request", "address is required");
      const mine = (a: string) => a === address;
      return HttpResponse.json({
        asBorrower: loansFixture.asBorrower.filter((l) =>
          mine(l.borrowerAddress),
        ),
        asLender: loansFixture.asLender.filter((l) => mine(l.lender.address)),
      });
    }),
    http.get(u("/api/positions/:name"), ({ params }) => {
      const all = [
        ...offersFixture,
        ...loansFixture.asBorrower,
        ...loansFixture.asLender,
      ];
      const found = all.find((p) => p.name === params.name);
      if (!found) return apiError(404, "not-found", "no such position");
      return HttpResponse.json({
        ...found,
        events: [
          { type: "created", txHash: found.utxo.txHash, time: found.expiresAt },
          ...(submitted
            ? [
                {
                  type: "accepted",
                  txHash: MOCK_TX_HASH,
                  time: found.expiresAt,
                },
              ]
            : []),
        ],
      });
    }),
    http.get(u("/api/stats"), () => HttpResponse.json(statsFixture)),
    http.get(u("/api/market/ada-price"), () =>
      HttpResponse.json(adaPriceFixture),
    ),
    http.get(u("/api/market/staking-yield"), () =>
      HttpResponse.json(stakingYieldFixture),
    ),
    http.get(u("/api/rewards"), () => HttpResponse.json(rewardsFixture)),
    http.post(u("/api/faucet"), async ({ request }) => {
      const body: unknown = await request.json();
      if (!hasString(body, "address"))
        return apiError(400, "bad-request", "address is required");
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
        return apiError(400, "bad-request", "cbor is required");
      submitted = true;
      return HttpResponse.json({ txHash: MOCK_TX_HASH });
    }),
  ];
}
