import { pino, type Logger } from "pino";

export type { Logger };

/** Secrets never reach the log: these paths are censored wherever they appear. */
const REDACT = [
  "project_id",
  "headers.project_id",
  "*.project_id",
  "mnemonic",
  "*.mnemonic",
  "BLOCKFROST_PROJECT_ID",
  "DEPLOYER_MNEMONIC",
  "PRICE_SIGNER_MNEMONIC",
  "KEEPER_MNEMONIC",
];

export function createLogger(level: string): Logger {
  return pino({ level, redact: { paths: REDACT, censor: "[redacted]" } });
}
