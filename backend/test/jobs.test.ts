import { describe, expect, it } from "vitest";
import { every } from "../src/jobs.js";
import { createLogger } from "../src/logger.js";

describe("every", () => {
  it("runs at once, repeats, survives failures and stops", async () => {
    let runs = 0;
    const stop = every(
      "test",
      5,
      () => {
        runs++;
        return runs === 1
          ? Promise.reject(new Error("first run fails"))
          : Promise.resolve("ok" as const);
      },
      createLogger("silent"),
    );
    await new Promise((r) => setTimeout(r, 30));
    stop();
    const seen = runs;
    expect(seen).toBeGreaterThan(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(runs).toBe(seen);
  });
});
