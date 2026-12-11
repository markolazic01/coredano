import { useStartTx } from "../app/tx";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { useWallet } from "../app/wallet";
import { LoansTable } from "../components/LoansTable";
import { Load } from "../components/ui";
import type { AppConfig } from "../lib/api/schemas";
import { formatAda, formatPct, formatTerm, formatToken } from "../lib/format";

export default function MyLoans() {
  const { wallet } = useWallet();
  const config = useConfig();
  return (
    <>
      <h1>My loans</h1>
      {wallet ? (
        <Load value={config}>
          {(c) => <Loans address={wallet.address} config={c} />}
        </Load>
      ) : (
        <p className="muted">Connect a wallet to see your loans.</p>
      )}
    </>
  );
}

function Loans({ address, config }: { address: string; config: AppConfig }) {
  const startTx = useStartTx();
  const loans = useApi((a) => a.loans(address), `loans:${address}`);
  const offers = useApi((a) => a.offers(), "offers:all");
  const tok = (n: bigint) =>
    formatToken(n, config.principal.decimals, config.principal.ticker);
  return (
    <>
      <section className="card section">
        <h2>You borrowed</h2>
        <Load value={loans}>
          {(l) => (
            <LoansTable
              caption="You borrowed"
              loans={l.asBorrower}
              side="borrower"
              config={config}
              onAction={(loan) => {
                startTx({ kind: "repay", loan });
              }}
            />
          )}
        </Load>
      </section>
      <section className="card section">
        <h2>You lent</h2>
        <Load value={loans}>
          {(l) => (
            <LoansTable
              caption="You lent"
              loans={l.asLender}
              side="lender"
              config={config}
              onAction={(loan) => {
                startTx({ kind: "claimDefault", loan });
              }}
            />
          )}
        </Load>
      </section>
      <section className="card section">
        <h2>Your open offers</h2>
        <Load value={offers}>
          {(o) => {
            const mine = o.offers.filter((x) => x.lender.address === address);
            if (mine.length === 0)
              return <p className="muted">Your open offers: none.</p>;
            return (
              <table>
                <caption className="sr-only">Your open offers</caption>
                <thead>
                  <tr>
                    <th scope="col">You lend</th>
                    <th scope="col">Loan size</th>
                    <th scope="col">Term</th>
                    <th scope="col">Borrower locks</th>
                    <th scope="col">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {mine.map((offer) => (
                    <tr key={offer.name}>
                      <td className="num">{tok(offer.principalAmount)}</td>
                      <td className="num">{formatPct(offer.loanSizePct, 0)}</td>
                      <td>{formatTerm(offer.durationMs)}</td>
                      <td className="num">
                        {formatAda(offer.collateralLovelace, 0)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            startTx({ kind: "cancelOffer", offer });
                          }}
                        >
                          Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          }}
        </Load>
      </section>
    </>
  );
}
