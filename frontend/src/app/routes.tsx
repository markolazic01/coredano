import { lazy, Suspense, type ReactNode } from "react";
import type { RouteObject } from "react-router";
import { Layout } from "./Layout";

// One chunk per screen (QUALITY.md, Performance: code-split by route).
const HowItWorks = lazy(() => import("../screens/HowItWorks"));
const Borrow = lazy(() => import("../screens/Borrow"));
const MyLoans = lazy(() => import("../screens/MyLoans"));
const Lend = lazy(() => import("../screens/Lend"));
const Market = lazy(() => import("../screens/Market"));
const CrashTest = lazy(() => import("../screens/CrashTest"));
const Earn = lazy(() => import("../screens/Earn"));

function page(node: ReactNode): ReactNode {
  return (
    <Suspense fallback={<p className="muted">Loading…</p>}>{node}</Suspense>
  );
}

export const NAV = [
  { to: "/", label: "How it works" },
  { to: "/borrow", label: "Borrow" },
  { to: "/loans", label: "My loans" },
  { to: "/lend", label: "Lend" },
  { to: "/market", label: "Market" },
  { to: "/crash-test", label: "Crash test" },
  { to: "/earn", label: "Earn" },
] as const;

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: page(<HowItWorks />) },
      { path: "borrow", element: page(<Borrow />) },
      { path: "loans", element: page(<MyLoans />) },
      { path: "lend", element: page(<Lend />) },
      { path: "market", element: page(<Market />) },
      { path: "crash-test", element: page(<CrashTest />) },
      { path: "earn", element: page(<Earn />) },
    ],
  },
];
