import { BlockfrostProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { BLOCKFROST_PREPROD_URL, createProvider, loadEnv, type Env } from "./env.js";

const preprod = (keys: Partial<Env>): Env => ({
  network: "preprod",
  indexerUrl: "",
  blockfrostProjectId: "",
  yaciAdminUrl: "",
  deployerMnemonic: [],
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
    const env = loadEnv({
      CARDANO_NETWORK: "preprod",
      INDEXER_URL: "",
      BLOCKFROST_PROJECT_ID: "preprodKEY",
    });
    expect(env.indexerUrl).toBe(BLOCKFROST_PREPROD_URL);
  });

  it("keeps an explicit INDEXER_URL", () => {
    const env = loadEnv({
      CARDANO_NETWORK: "preprod",
      INDEXER_URL: "https://example.org/api/v0",
      BLOCKFROST_PROJECT_ID: "preprodKEY",
    });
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
