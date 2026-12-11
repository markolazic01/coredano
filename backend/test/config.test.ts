import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("applies defaults when keys are blank", () => {
    const config = loadConfig({ CARDANO_NETWORK: "", INDEXER_URL: "", BACKEND_PORT: "" });
    expect(config).toMatchObject({
      network: "devnet",
      indexerUrl: undefined,
      port: 8787,
      frontendOrigin: "http://localhost:5173",
      rewardsRefreshMs: 300_000,
    });
  });

  it("reads the documented keys", () => {
    const config = loadConfig({
      CARDANO_NETWORK: "preprod",
      INDEXER_URL: "http://localhost:8080/api/v1/",
      BACKEND_PORT: "9000",
      REWARDS_REFRESH_MS: "30000",
    });
    expect(config).toMatchObject({
      network: "preprod",
      indexerUrl: "http://localhost:8080/api/v1/",
      port: 9000,
      rewardsRefreshMs: 30_000,
    });
  });

  it("rejects an unknown network and names the key, not the value", () => {
    expect(() => loadConfig({ CARDANO_NETWORK: "mainnet" })).toThrow(
      /invalid environment: CARDANO_NETWORK/,
    );
  });

  it("never echoes a secret in its error", () => {
    expect(() =>
      loadConfig({ BLOCKFROST_PROJECT_ID: "preprodSECRET", BACKEND_PORT: "nope" }),
    ).toThrow(/^invalid environment: BACKEND_PORT$/);
  });
});
