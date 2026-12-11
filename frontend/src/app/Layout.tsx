import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { HowItWorks } from "../components/HowItWorks";
import { Mark } from "../components/ui";
import { WalletButton } from "../components/WalletButton";
import { Banners } from "./Banners";
import { useDeps } from "./deps";
import { NAV } from "./routes";
import { TxProvider } from "./tx";

export function Layout() {
  const { env } = useDeps();
  const [help, setHelp] = useState(false);
  // The one looping animation: the leaf sways on the Borrow page (UX_SPEC.md section 8).
  const onBorrow = useLocation().pathname === "/";
  // The transaction sheet lives inside the router, so its links navigate.
  return (
    <TxProvider>
      <div className="app">
        <header className="app-header">
          <div className="header-left">
            <NavLink to="/" className="brand" aria-label="yieldloan home">
              <Mark sway={onBorrow} />
              <span className="wordmark">
                y<span className="i-dot">i</span>eldloan
              </span>
            </NavLink>
            <nav aria-label="Main" className="nav">
              {NAV.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.to === "/"}>
                  {item.label}
                </NavLink>
              ))}
              <span
                className="pill pill--neutral nav-soon"
                aria-label="Earn, coming soon"
              >
                Earn · Soon
              </span>
            </nav>
          </div>
          <div className="header-right">
            <button
              type="button"
              className="icon-btn icon-btn--round"
              aria-label="How it works"
              onClick={() => {
                setHelp(true);
              }}
            >
              ?
            </button>
            <span className="chip" title="The network YieldLoan runs on">
              {env.network === "preprod" ? "Preprod" : "Devnet"}
            </span>
            <WalletButton />
          </div>
        </header>
        <Banners />
        <main className="main">
          <Outlet />
        </main>
        {help && (
          <HowItWorks
            close={() => {
              setHelp(false);
            }}
          />
        )}
      </div>
    </TxProvider>
  );
}
