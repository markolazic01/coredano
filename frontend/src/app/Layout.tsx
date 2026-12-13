import { useState, type CSSProperties } from "react";
import { NavLink, Outlet, useHref, useLocation } from "react-router";
import { HowItWorks } from "../components/HowItWorks";
import { FaucetChip } from "../components/Faucet";
import { Logo, LogoMark } from "../components/Logo";
import { HeaderMenu } from "../components/HeaderMenu";
import { WalletButton } from "../components/WalletButton";
import { Banners } from "./Banners";
import { NAV } from "./nav";
import { TxProvider } from "./tx";

/** A path's position left to right (a position page is 3, right of Portfolio); unknown paths are -1. */
export function pageIndex(pathname: string): number {
  if (pathname.startsWith("/positions/")) return 3;
  return NAV.findIndex((n) => n.to === pathname);
}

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
  const [help, setHelp] = useState(false);
  const { pathname } = useLocation();
  const index = pageIndex(pathname);
  const tab = navTab(pathname);
  const enter = usePageEnter(index);
  const hosted = useHref("/") === "/app/";
  const logo = (
    <>
      <Logo />
      <LogoMark />
    </>
  );
  return (
    <TxProvider>
      <div className="app">
        <header className="app-header">
          {hosted ? (
            <a
              href={index === 0 ? "/?side=borrow" : "/"}
              className="brand"
              aria-label="YieldLoan home"
            >
              {logo}
            </a>
          ) : (
            <NavLink to="/" className="brand" aria-label="YieldLoan home">
              {logo}
            </NavLink>
          )}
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
            <FaucetChip />
            <HeaderMenu
              onHelp={() => {
                setHelp(true);
              }}
            />
            <WalletButton />
          </div>
        </header>
        <Banners />
        <main className="main">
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
