import { NavLink, Outlet } from "react-router";
import { WalletButton } from "../components/WalletButton";
import { NAV } from "./routes";

export function Layout() {
  return (
    <>
      <header className="app-header">
        <NavLink to="/" className="brand">
          YieldLoan
        </NavLink>
        <nav aria-label="Main" className="nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === "/"}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <WalletButton />
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}
