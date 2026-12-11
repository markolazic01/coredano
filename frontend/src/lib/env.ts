export type Network = "devnet" | "preprod";

export interface AppEnv {
  network: Network;
  backendUrl: string;
  apiMocks: boolean;
}

type RawEnv = Partial<Record<string, string>>;

const DEFAULT_BACKEND_URL = "http://localhost:8787";

/** Reads VITE_* keys (docs/stage1/INTERFACES.md section 5); a blank key falls back. */
export function readEnv(raw: RawEnv): AppEnv {
  const network: Network = raw.VITE_NETWORK === "devnet" ? "devnet" : "preprod";
  const backendUrl = (raw.VITE_BACKEND_URL ?? "").trim() || DEFAULT_BACKEND_URL;
  return {
    network,
    backendUrl: backendUrl.replace(/\/+$/, ""),
    apiMocks: raw.VITE_API_MOCKS === "true",
  };
}
