// `just demo`, first step: point the root .env at the devnet and hand the
// frontend the demo wallets. Devnet only; `just demo-down` leaves the keys,
// and the preprod switch in DEMO.md overwrites them.
import { resolve } from "node:path";

import { quoted, setEnvKeys } from "./env-file.js";
import { demoWallets, viteDemoWallets } from "./wallets.js";

const ROOT_ENV = resolve(import.meta.dirname, "..", "..", ".env");

setEnvKeys(ROOT_ENV, {
  CARDANO_NETWORK: "devnet",
  VITE_NETWORK: "devnet",
  VITE_BACKEND_URL: "http://localhost:8787",
  VITE_DEMO_WALLETS: quoted(viteDemoWallets(demoWallets())),
  // Epochs are a minute long, so rewards are worth re-reading often.
  REWARDS_REFRESH_MS: "20000",
});
