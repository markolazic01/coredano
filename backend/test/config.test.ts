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

  it("DM-IR-1 passes: DEPLOYMENT_FILE picks another deployment file; blank means deployments/<network>.json", () => {
    expect(loadConfig({ CARDANO_NETWORK: "preprod" }).deploymentFile).toBe(
      "deployments/preprod.json",
    );
    expect(loadConfig({ DEPLOYMENT_FILE: "" }).deploymentFile).toBe("deployments/devnet.json");
    expect(loadConfig({ DEPLOYMENT_FILE: "deployments/devnet-v1.json" }).deploymentFile).toBe(
      "deployments/devnet-v1.json",
    );
  });

  it("DM-IR-1 fails: a DEPLOYMENT_FILE that is not a .json file is refused by key", () => {
    expect(() => loadConfig({ DEPLOYMENT_FILE: "deployments/devnet" })).toThrow(
      "invalid environment: DEPLOYMENT_FILE",
    );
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

  it("price updater: on by default on the devnet only, three sources, 5 min and 0.5% (INTERFACES.md 7)", () => {
    expect(loadConfig({ CARDANO_NETWORK: "devnet" }).priceUpdater).toEqual({
      enabled: true,
      sources: ["coingecko", "binance", "kraken"],
      refreshMs: 300_000,
      moveBps: 50,
      fixedUsd: null,
      mnemonic: null,
    });
    expect(loadConfig({ CARDANO_NETWORK: "preview" }).priceUpdater.enabled).toBe(false);
    expect(
      loadConfig({ CARDANO_NETWORK: "preprod", PRICE_UPDATER: "on" }).priceUpdater.enabled,
    ).toBe(true);
    expect(loadConfig({ CARDANO_NETWORK: "devnet", PRICE_UPDATER: "0" }).priceUpdater.enabled).toBe(
      false,
    );
  });

  it("SM-PR05 reads the price keys; the signer is PRICE_SIGNER_MNEMONIC only, never the deployer key (review 2)", () => {
    const c = loadConfig({
      PRICE_SOURCES: " Binance, kraken ,",
      PRICE_REFRESH_MS: "60000",
      PRICE_MOVE_BPS: "25",
      PRICE_FIXED_USD: "0.42",
      DEPLOYER_MNEMONIC: "deployer words",
    });
    expect(c.priceUpdater).toMatchObject({
      sources: ["binance", "kraken"],
      refreshMs: 60_000,
      moveBps: 25,
      fixedUsd: 0.42,
      mnemonic: null,
    });
    expect(
      loadConfig({ DEPLOYER_MNEMONIC: "d", PRICE_SIGNER_MNEMONIC: "signer" }).priceUpdater.mnemonic,
    ).toBe("signer");
  });

  it.each([
    ["PRICE_SOURCES", "coingecko,okx"],
    ["PRICE_SOURCES", ","],
    ["PRICE_REFRESH_MS", "9999"],
    ["PRICE_MOVE_BPS", "0"],
    ["PRICE_FIXED_USD", "-1"],
    ["PRICE_UPDATER", "maybe"],
    ["KEEPER_MIN_LOVELACE", "-5"],
    ["KEEPER_INTERVAL_MS", "10"],
    ["STAKING_RATE_ESTIMATE_PCT", "101"],
    ["CARDANO_NETWORK", "mainnet"],
  ])("refuses %s=%s, naming the key only", (key, value) => {
    expect(() => loadConfig({ [key]: value })).toThrow(new RegExp(`^invalid environment: ${key}$`));
  });

  it("keeper: off by default; reads its keys", () => {
    expect(loadConfig({}).keeper).toEqual({
      enabled: false,
      intervalMs: 60_000,
      minLovelace: 2_000_000n,
      mnemonic: null,
    });
    expect(
      loadConfig({
        KEEPER_ENABLED: "true",
        KEEPER_INTERVAL_MS: "5000",
        KEEPER_MIN_LOVELACE: "1",
        KEEPER_MNEMONIC: "keeper words",
      }).keeper,
    ).toEqual({ enabled: true, intervalMs: 5000, minLovelace: 1n, mnemonic: "keeper words" });
  });

  it("accepts preview, with Blockfrost's preview API for a project id alone", () => {
    const c = loadConfig({ CARDANO_NETWORK: "preview", BLOCKFROST_PROJECT_ID: "previewKEY" });
    expect(c.indexerUrl).toBe("https://cardano-preview.blockfrost.io/api/v0");
    expect(loadConfig({ STAKING_RATE_ESTIMATE_PCT: "3.5" }).stakingRateEstimatePct).toBe(3.5);
  });

  it("DEFAULT_POOL names the protocol's default pool for new offers; blank means none", () => {
    expect(loadConfig({}).defaultPool).toBeNull();
    expect(loadConfig({ DEFAULT_POOL: "" }).defaultPool).toBeNull();
    expect(loadConfig({ DEFAULT_POOL: "pool1xyz" }).defaultPool).toBe("pool1xyz");
  });
});
