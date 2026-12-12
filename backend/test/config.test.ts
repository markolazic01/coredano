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
      stakingRefreshMs: 3_600_000,
    });
  });

  it("reads the documented keys", () => {
    const config = loadConfig({
      CARDANO_NETWORK: "preprod",
      INDEXER_URL: "http://localhost:8080/api/v1/",
      BACKEND_PORT: "9000",
      REWARDS_REFRESH_MS: "30000",
      STAKING_REFRESH_MS: "60000",
    });
    expect(config).toMatchObject({
      network: "preprod",
      indexerUrl: "http://localhost:8080/api/v1/",
      port: 9000,
      rewardsRefreshMs: 30_000,
      stakingRefreshMs: 60_000,
    });
  });

  it("on preprod, a project id alone means Blockfrost's preprod API", () => {
    const config = loadConfig({ CARDANO_NETWORK: "preprod", BLOCKFROST_PROJECT_ID: "preprodKEY" });
    expect(config.indexerUrl).toBe("https://cardano-preprod.blockfrost.io/api/v0");
    expect(config.blockfrostProjectId).toBe("preprodKEY");
  });

  it("keeps an explicit INDEXER_URL, and no chain without either key", () => {
    expect(
      loadConfig({
        CARDANO_NETWORK: "preprod",
        INDEXER_URL: "https://example.org/api/v0",
        BLOCKFROST_PROJECT_ID: "preprodKEY",
      }).indexerUrl,
    ).toBe("https://example.org/api/v0");
    expect(loadConfig({ CARDANO_NETWORK: "preprod" }).indexerUrl).toBeUndefined();
    expect(loadConfig({ BLOCKFROST_PROJECT_ID: "preprodKEY" }).indexerUrl).toBeUndefined();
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
