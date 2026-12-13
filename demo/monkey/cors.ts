import type { BrowserContext } from "@playwright/test";

/**
 * A frontend from a branch on its own port talks to the stack's backend, which allows only the
 * stack's own frontend origin: answer CORS for it (MONKEY_CORS_SHIM=http://localhost:5350).
 */
export async function corsShim(context: BrowserContext, backend: string): Promise<void> {
  await context.route(`${backend}/**`, async (route) => {
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const response = await route.fetch().catch(() => null);
    if (response === null) {
      await route.abort();
      return;
    }
    await route.fulfill({ response, headers: { ...response.headers(), ...cors } });
  });
}
