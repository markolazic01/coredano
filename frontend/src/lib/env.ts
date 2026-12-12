export type Network = "devnet" | "preview" | "preprod";

export interface AppEnv {
  network: Network;
  backendUrl: string;
  apiMocks: boolean;
}

type RawEnv = Partial<Record<string, string>>;

const DEFAULT_BACKEND_URL = "http://localhost:8787";

/** Reads VITE_* keys (docs/v1/INTERFACES.md section 7); a blank key falls back. */
export function readEnv(raw: RawEnv): AppEnv {
  const network: Network =
    raw.VITE_NETWORK === "devnet" || raw.VITE_NETWORK === "preview"
      ? raw.VITE_NETWORK
      : "preprod";
  const backendUrl = (raw.VITE_BACKEND_URL ?? "").trim() || DEFAULT_BACKEND_URL;
  return {
    network,
    backendUrl: backendUrl.replace(/\/+$/, ""),
    apiMocks: raw.VITE_API_MOCKS === "true",
  };
}

/** The network's name as the app shows it: "Devnet", "Preview" or "Preprod". */
export function networkLabel(network: Network): string {
  switch (network) {
    case "devnet":
      return "Devnet";
    case "preview":
      return "Preview";
    case "preprod":
      return "Preprod";
  }
}
