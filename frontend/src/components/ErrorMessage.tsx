import { friendlyError } from "../lib/errors";

/** UX_SPEC.md section 3, Error: plain cause, Retry, details collapsed. */
export function ErrorMessage({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  const { message, detail } = friendlyError(error);
  return (
    <div className="error-card shake" role="alert">
      <p>{message}</p>
      <div className="error-actions">
        {retry && (
          <button type="button" className="btn btn-secondary" onClick={retry}>
            Retry
          </button>
        )}
        <details>
          <summary>Details</summary>
          <pre>{detail}</pre>
        </details>
      </div>
    </div>
  );
}
