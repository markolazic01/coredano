import { Link, useParams } from "react-router";
import { useDeps } from "../app/deps";
import { useApi } from "../app/useApi";
import { useConfig } from "../app/useMarket";
import { ErrorMessage } from "../components/ErrorMessage";
import { Load, Skeleton } from "../components/ui";
import { ApiError } from "../lib/api/client";
import { formatDate, formatWhole } from "../lib/format";
import { loanPhase } from "../lib/portfolio";
import { termWords } from "../lib/terms";

/** ROUTE-2: a shareable position page; a 404 says so plainly, and keeps checking for a fresh tx. */
export default function Position() {
  const { name = "" } = useParams();
  const { now } = useDeps();
  const config = useConfig();
  const pos = useApi((a) => a.position(name), `position:${name}`, {
    pollMs: 10_000,
  });
  if (
    pos.state === "error" &&
    pos.error instanceof ApiError &&
    pos.error.status === 404
  ) {
    return (
      <section className="card empty">
        <h1 className="display">No such position yet.</h1>
        <p className="muted">
          If it was just created, it shows up here within a minute. Otherwise
          check the link.
        </p>
        <Link className="btn btn-secondary" to="/">
          Browse offers
        </Link>
      </section>
    );
  }
  if (config.state === "error")
    return <ErrorMessage error={config.error} retry={config.retry} />;
  return (
    <Load value={pos} skeleton={<Skeleton lines={5} height={28} />}>
      {(p) => {
        const c = config.state === "ready" ? config.data : null;
        const d = c?.principal.decimals ?? 6;
        const t = c?.principal.ticker ?? "tUSDC";
        const isLoan = "status" in p && "repayFrom" in p;
        return (
          <section className="card stack">
            <h1 className="display">
              {isLoan ? "Loan" : "Offer"} · {formatWhole(p.principalAmount, d)}{" "}
              {t}
            </h1>
            <p className="num">
              Locks {formatWhole(p.collateralLovelace, 6)} ADA · repay{" "}
              {formatWhole(p.repayAmount, d)} {t} · {termWords(p.durationMs)}
            </p>
            {isLoan && "defaultFrom" in p && (
              <p className="muted">
                {loanPhase(p, now()).replace("-", " ")} · repay by{" "}
                {formatDate(p.defaultFrom)}
              </p>
            )}
            <ul className="muted small">
              {p.events.map((e) => (
                <li key={e.txHash + e.type}>
                  {e.type} · {formatDate(e.time)} ·{" "}
                  <span className="mono">{e.txHash.slice(0, 8)}…</span>
                </li>
              ))}
            </ul>
          </section>
        );
      }}
    </Load>
  );
}
