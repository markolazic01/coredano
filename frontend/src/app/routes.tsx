import { Suspense, type ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";
import { Skeleton } from "../components/ui";
import { Layout } from "./Layout";
import { lazyScreen } from "./lazyScreen";
import { NotFound, RouteError } from "./RouteError";

// One chunk per screen (QUALITY.md, Performance: code-split by route).
const Borrow = lazyScreen(() => import("../screens/Borrow"));
const Lend = lazyScreen(() => import("../screens/Lend"));
const Portfolio = lazyScreen(() => import("../screens/Portfolio"));
const Position = lazyScreen(() => import("../screens/Position"));

function page(node: ReactNode): ReactNode {
  return (
    <Suspense fallback={<Skeleton lines={6} height={28} />}>
      <div className="page">{node}</div>
    </Suspense>
  );
}

const redirect = (to: string) => <Navigate to={to} replace />;

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: page(<Borrow />) },
      { path: "lend", element: page(<Lend />) },
      { path: "portfolio", element: page(<Portfolio />) },
      { path: "positions/:name", element: page(<Position />) },
      { path: "borrow", element: redirect("/") },
      { path: "market", element: redirect("/") },
      { path: "loans", element: redirect("/portfolio") },
      { path: "crash-test", element: redirect("/lend") },
      { path: "*", element: <NotFound /> },
    ],
  },
];
