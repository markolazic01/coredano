import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { deploymentSchema } from "../src/deployment.js";

// Regression: z.object drops unknown keys, so the price and Settings reference scripts were
// stripped and the backend's price updater failed with "the deployment has no price reference
// script" on every hosted network (the price then went stale and new loans waited).
describe("deployment file: reference scripts survive parsing", () => {
  it("keeps price.referenceScript and settings.referenceScript (preview deployment)", () => {
    const raw: unknown = JSON.parse(
      readFileSync(resolve(__dirname, "../../deployments/preview.json"), "utf8"),
    );
    const d = deploymentSchema.parse(raw);
    expect(d.price.referenceScript).toEqual({
      txHash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      outputIndex: expect.any(Number) as unknown,
    });
    expect(d.settings.referenceScript).toBeDefined();
    expect(d.settings.applyDelayMs).toEqual(expect.any(Number));
  });

  it("still loads an older file without them", () => {
    const raw = JSON.parse(
      readFileSync(resolve(__dirname, "../../deployments/preview.json"), "utf8"),
    ) as { price: Record<string, unknown>; settings: Record<string, unknown> };
    delete raw.price.referenceScript;
    delete raw.settings.referenceScript;
    const d = deploymentSchema.parse(raw);
    expect(d.price.referenceScript).toBeUndefined();
  });
});
