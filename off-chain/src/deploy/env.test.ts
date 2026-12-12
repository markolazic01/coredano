import { BlockfrostProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import {
  BLOCKFROST_PREPROD_URL,
  BLOCKFROST_PREVIEW_URL,
  createProvider,
  loadEnv,
  type Env,
} from "./env.js";

const preprod = (keys: Partial<Env>): Env => ({
  network: "preprod",
  indexerUrl: "",
  blockfrostProjectId: "",
  yaciAdminUrl: "",
  deployerMnemonic: [],
  priceSignerMnemonic: [],
  faucetMnemonic: [],
  priceFixedUsd: null,
  priceSources: [],
  adminMembers: [],
  adminThreshold: 1,
  ...keys,
});

/** Mesh keeps its transport private; the tests read what it would send. */
const transport = (p: unknown) =>
  (
    p as {
      _axiosInstance: { defaults: { baseURL?: string; headers: Record<string, unknown> } };
    }
  )._axiosInstance.defaults;

const projectIdOf = (p: unknown): unknown => {
  const headers = transport(p).headers;
  return headers.project_id ?? (headers.common as Record<string, unknown> | undefined)?.project_id;
};

describe("loadEnv", () => {
  it("on preprod, a project id alone means Blockfrost's preprod API (as the backend reads it)", () => {
    const env = loadEnv(
      {
        CARDANO_NETWORK: "preprod",
        INDEXER_URL: "",
        BLOCKFROST_PROJECT_ID: "preprodKEY",
      },
      {},
    );
    expect(env.indexerUrl).toBe(BLOCKFROST_PREPROD_URL);
  });

  it("on preview, a project id alone means Blockfrost's preview API", () => {
    const env = loadEnv({ CARDANO_NETWORK: "preview", BLOCKFROST_PROJECT_ID: "previewKEY" }, {});
    expect(env.indexerUrl).toBe(BLOCKFROST_PREVIEW_URL);
  });

  it("refuses an unknown network", () => {
    expect(() => loadEnv({ CARDANO_NETWORK: "mainnet" }, {})).toThrow(/devnet, preview or preprod/);
  });

  it("regression: the root .env never leaks into an explicit source (a preprod .env, devnet asked)", () => {
    const files = { CARDANO_NETWORK: "preprod", BLOCKFROST_PROJECT_ID: "fileKEY" };
    expect(loadEnv({}, files).network).toBe("preprod");
    expect(loadEnv({ CARDANO_NETWORK: "devnet" }, files)).toMatchObject({
      network: "devnet",
      indexerUrl: "",
    });
  });

  it("devnet never falls back to Blockfrost", () => {
    expect(loadEnv({ BLOCKFROST_PROJECT_ID: "key" }, {}).indexerUrl).toBe("");
  });

  it("the price signer never falls back to the deployer (review 2); price and admin keys parse", () => {
    const env = loadEnv(
      {
        DEPLOYER_MNEMONIC: "a b c",
        PRICE_FIXED_USD: "0.5",
        PRICE_SOURCES: "binance, kraken",
        ADMIN_MEMBERS: "aa,bb cc",
        ADMIN_THRESHOLD: "2",
      },
      {},
    );
    expect(env.priceSignerMnemonic).toEqual([]);
    expect(env.priceFixedUsd).toBe(0.5);
    expect(env.priceSources).toEqual(["binance", "kraken"]);
    expect(env.adminMembers).toEqual(["aa", "bb", "cc"]);
    expect(env.adminThreshold).toBe(2);
    const other = loadEnv(
      {
        DEPLOYER_MNEMONIC: "a",
        PRICE_SIGNER_MNEMONIC: "x y",
        FAUCET_MNEMONIC: " f g ",
        PRICE_FIXED_USD: "-1",
      },
      {},
    );
    expect(other.priceSignerMnemonic).toEqual(["x", "y"]);
    expect(env.faucetMnemonic).toEqual([]);
    expect(other.faucetMnemonic).toEqual(["f", "g"]);
    expect(other.priceFixedUsd).toBeNull();
    expect(other.priceSources).toEqual(["coingecko", "binance", "kraken"]);
  });

  it("keeps an explicit INDEXER_URL", () => {
    const env = loadEnv(
      {
        CARDANO_NETWORK: "preprod",
        INDEXER_URL: "https://example.org/api/v0",
        BLOCKFROST_PROJECT_ID: "preprodKEY",
      },
      {},
    );
    expect(env.indexerUrl).toBe("https://example.org/api/v0");
  });
});

describe("createProvider on preprod", () => {
  it("sends the project id to the indexer URL when both are set", () => {
    const provider = createProvider(
      preprod({ indexerUrl: "https://example.org/api/v0", blockfrostProjectId: "preprodKEY" }),
    );
    expect(provider).toBeInstanceOf(BlockfrostProvider);
    expect(transport(provider).baseURL).toBe("https://example.org/api/v0");
    expect(projectIdOf(provider)).toBe("preprodKEY");
  });

  it("sends no key when only a (key-embedding) URL is set", () => {
    const provider = createProvider(preprod({ indexerUrl: "https://key.demeter.run/api/v0" }));
    expect(projectIdOf(provider)).toBeUndefined();
  });

  it("refuses to run with neither key", () => {
    expect(() => createProvider(preprod({}))).toThrow(/INDEXER_URL or BLOCKFROST_PROJECT_ID/);
  });
});
