import { describe, expect, it } from "vitest";
import { networkLabel, readEnv } from "./env";

describe("readEnv", () => {
  it("defaults to preprod, the local backend and no mocks", () => {
    expect(readEnv({})).toEqual({
      network: "preprod",
      backendUrl: "http://localhost:8787",
      apiMocks: false,
    });
  });

  it("reads devnet, a custom backend and mocks", () => {
    expect(
      readEnv({
        VITE_NETWORK: "devnet",
        VITE_BACKEND_URL: "http://api.local:9000/",
        VITE_API_MOCKS: "true",
      }),
    ).toEqual({
      network: "devnet",
      backendUrl: "http://api.local:9000",
      apiMocks: true,
    });
  });

  it("never turns an unknown network into devnet", () => {
    expect(readEnv({ VITE_NETWORK: "mainnet" }).network).toBe("preprod");
  });

  it("falls back when the backend URL is blank", () => {
    expect(readEnv({ VITE_BACKEND_URL: "  " }).backendUrl).toBe(
      "http://localhost:8787",
    );
  });
});

describe("networkLabel", () => {
  it("names each network, so a preview build never reads Devnet", () => {
    expect(networkLabel("devnet")).toBe("Devnet");
    expect(networkLabel("preview")).toBe("Preview");
    expect(networkLabel("preprod")).toBe("Preprod");
    expect(networkLabel(readEnv({ VITE_NETWORK: "preview" }).network)).toBe(
      "Preview",
    );
  });
});
