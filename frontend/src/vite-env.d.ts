/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_NETWORK?: string;
  readonly VITE_BACKEND_URL?: string;
  readonly VITE_API_MOCKS?: string;
  readonly VITE_INDEXER_URL?: string;
  readonly VITE_DEMO_WALLETS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
