import { setupWorker } from "msw/browser";
import { createHandlers } from "../lib/api/mocks/handlers";

/** Mocks the backend in the browser for `just dev-mock`; anything else passes through. */
export async function startMockApi(baseUrl: string): Promise<void> {
  await setupWorker(...createHandlers(baseUrl)).start({
    serviceWorker: { url: `${import.meta.env.BASE_URL}mockServiceWorker.js` },
    onUnhandledFrame: "bypass",
  });
}
