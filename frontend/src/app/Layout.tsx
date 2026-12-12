import { useState, type CSSProperties } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { HowItWorks } from "../components/HowItWorks";
import { FaucetChip } from "../components/Faucet";
import { Logo, LogoMark } from "../components/Logo";
import { ThemeToggle } from "../components/ThemeToggle";
import { WalletButton } from "../components/WalletButton";
import { Banners } from "./Banners";
import { networkLabel } from "../lib/env";
import { useDeps } from "./deps";
import { NAV } from "./routes";
import { TxProvider } from "./tx";

/**
 * Where a path sits left to right: Borrow 0, Lend 1, Portfolio 2, a position 3 (it opens from
 * Portfolio, so it slides in from the right). Unknown paths are -1.
 */
export function pageIndex(pathname: string): number {
  if (pathname.startsWith("/positions/")) return 3;
  return NAV.findIndex((n) => n.to === pathname);
}

/** The nav tab a path belongs to: a position stays under Portfolio. */
export const navTab = (pathname: string): number =>
  Math.min(pageIndex(pathname), NAV.length - 1);

/** A page enters from the side of the tab it came from ("" on first paint or the same tab). */
export function pageEnter(from: number | null, to: number): string {
  if (from === null || from < 0 || to < 0 || from === to) return "";
  return to > from ? "page-in-r" : "page-in-l";
}

/** The class a page enters with: remembers the last page index (derived state, set in render). */
function usePageEnter(index: number): string {
  const [seen, setSeen] = useState({ index, enter: "" });
  if (seen.index !== index) {
    const enter = pageEnter(seen.index, index);
    setSeen({ index, enter });
    return enter;
  }
  return seen.enter;
}

export function Layout() {
  const { env } = useDeps();
  const [help, setHelp] = useState(false);
  const { pathname } = useLocation();
  const index = pageIndex(pathname);
  const tab = navTab(pathname);
  const enter = usePageEnter(index);
  // The transaction sheet lives inside the router, so its links navigate.
  return (
    <TxProvider>
      <div className="app">
        <header className="app-header">
          <NavLink to="/" className="brand" aria-label="YieldLoan home">
            <Logo />
            <LogoMark />
          </NavLink>
          <nav
            aria-label="Main"
            className="nav"
            style={{ "--i": Math.max(tab, 0) } as CSSProperties}
          >
            {tab >= 0 && <span className="nav-pill" aria-hidden="true" />}
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.to === "/"}>
                {item.label}
              </NavLink>
            ))}
          </nav>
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
            <span className="net-chip" title="The network YieldLoan runs on">
              {networkLabel(env.network)}
            </span>
            <ThemeToggle />
            <FaucetChip />
            <WalletButton />
          </div>
        </header>
        <Banners />
        <main className="main">
          {/* Keyed by page index, so a page change replays the slide in. */}
          <div key={index} className={`page-enter ${enter}`.trim()}>
            <Outlet />
          </div>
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
