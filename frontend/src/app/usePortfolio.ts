import type { Portfolio } from "../lib/api/schemas";
import { withoutSent } from "../lib/portfolio";
import { useTx } from "./txContext";
import { useApi, type Loadable } from "./useApi";

/**
 * What `address` holds, for every page (TX-7): the backend's portfolio less the tokens this tab
 * just transferred away. The only way screens read the portfolio (eslint `local/use-portfolio`).
 */
export function usePortfolio(
  address: string | null,
  pollMs = 20_000,
): Loadable<Portfolio> {
  const { state } = useTx();
  const data = useApi(
    (a) => a.portfolio(address === null ? [] : [address]),
    address === null ? null : `portfolio:${address}`,
    { pollMs },
  );
  if (data.state !== "ready" || address === null) return data;
  return {
    state: "ready",
    data: {
      ...data.data,
      items: withoutSent(data.data.items, state.tracked, address),
    },
  };
}
