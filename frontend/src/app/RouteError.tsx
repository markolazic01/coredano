import { Link, useRouteError } from "react-router";
import { Mark } from "../components/ui";

/** ROUTE-1: an unknown path. */
export function NotFound() {
  return (
    <section className="empty page">
      <h1 className="display">Nothing here.</h1>
      <p className="muted">That page doesn't exist, or it moved.</p>
      <Link className="btn btn-primary" to="/">
        Browse offers
      </Link>
    </section>
  );
}

/** ROUTE-1: a screen chunk that failed to load (often after a redeploy) or crashed. */
export function RouteError() {
  const error = useRouteError();
  const chunk =
    error instanceof Error &&
    /dynamically imported module|Loading chunk|import/i.test(error.message);
  return (
    <main className="empty page">
      <Mark size={40} />
      <h1 className="display">This page didn't load.</h1>
      <p className="muted">
        {chunk
          ? "YieldLoan was updated while this tab was open. Reload to get the new version."
          : "Something broke on our side. Reloading usually fixes it."}
      </p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          window.location.reload();
        }}
      >
        Reload
      </button>
    </main>
  );
}
