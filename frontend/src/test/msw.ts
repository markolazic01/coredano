import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { createHandlers, resetMockFaucet } from "../lib/api/mocks/handlers";

export const TEST_API = "http://api.test";
export const server = setupServer(...createHandlers(TEST_API));

/** Call at the top of a test file that talks to the mocked backend. */
export function setupMockServer(): void {
  beforeAll(() => {
    server.listen({ onUnhandledFrame: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
    resetMockFaucet();
  });
  afterAll(() => {
    server.close();
  });
}
