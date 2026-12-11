import { Link } from "react-router";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { BarChart } from "../components/charts/BarChart";
import { Load, StatTile } from "../components/ui";
import type { AppConfig } from "../lib/api/schemas";
import {
  formatAda,
  formatPct,
  formatTerm,
  formatToken,
  formatUnits,
} from "../lib/format";
import { extraRepayPct, offeredBySize } from "../lib/loan";

export default function Market() {
  const config = useConfig();
  return (
    <>
      <h1>Market</h1>
      <Load value={config}>{(c) => <MarketView config={c} />}</Load>
    </>
  );
}

function MarketView({ config }: { config: AppConfig }) {
  const stats = useApi((a) => a.stats(), "stats");
  const offers = useApi((a) => a.offers(), "offers:all");
  const { decimals, ticker } = config.principal;
  const tok = (n: bigint) => formatToken(n, decimals, ticker);
  return (
    <>
      <Load value={stats}>
        {(s) => (
          <div className="grid tiles">
            <StatTile
              label={`${ticker} on offer`}
              value={formatUnits(s.offeredPrincipal, decimals, 0)}
            />
            <StatTile
              label="ADA locked"
              value={formatAda(s.lockedLovelace, 0)}
            />
            <StatTile label="Open loans" value={String(s.activeLoans)} />
            <StatTile label="Repaid" value={String(s.repaidLoans)} />
            <StatTile label="Not repaid" value={String(s.defaultedLoans)} />
            <StatTile label="Lenders" value={String(s.uniqueLenders)} />
          </div>
        )}
      </Load>

      <Load value={offers}>
        {({ offers: list }) => (
          <>
            <section className="card section">
              <h2>{ticker} on offer by loan size</h2>
              <BarChart
                ariaLabel={`${ticker} on offer for each loan size`}
                format={(v) => formatUnits(BigInt(Math.round(v)), decimals, 0)}
                bars={offeredBySize(list).map((b) => ({
                  label: `${String(b.loanSizePct)}%`,
                  value: Number(b.principal),
                }))}
              />
            </section>
            <section className="card section">
              <h2>Offers</h2>
              {list.length === 0 ? (
                <p className="muted">No offers yet.</p>
              ) : (
                <table>
                  <caption className="sr-only">Open offers</caption>
                  <thead>
                    <tr>
                      <th scope="col">You get</th>
                      <th scope="col">You lock</th>
                      <th scope="col">Loan size</th>
                      <th scope="col">Term</th>
                      <th scope="col">Extra repayment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((o) => (
                      <tr key={o.name}>
                        <td className="num">{tok(o.principalAmount)}</td>
                        <td className="num">
                          {formatAda(o.collateralLovelace, 0)}
                        </td>
                        <td className="num">{formatPct(o.loanSizePct, 0)}</td>
                        <td>{formatTerm(o.durationMs)}</td>
                        <td className="num">{formatPct(extraRepayPct(o))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="section">
                <Link to="/borrow" className="button">
                  Borrow
                </Link>
              </p>
            </section>
          </>
        )}
      </Load>
    </>
  );
}
