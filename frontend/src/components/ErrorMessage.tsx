import { friendlyError } from "../lib/errors";

export function ErrorMessage({ error }: { error: unknown }) {
  const { message, detail } = friendlyError(error);
  return (
    <div className="error" role="alert">
      <p>{message}</p>
      <details>
        <summary>Details</summary>
        <pre>{detail}</pre>
      </details>
    </div>
  );
}
