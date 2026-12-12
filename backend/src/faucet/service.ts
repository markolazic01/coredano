// Test funds (README, Test funds; INTERFACES.md 4.2 `/api/faucet`). The backend holds only the
// faucet wallet's key (FAUCET_MNEMONIC), through the SDK's `openFaucet`: it sends tUSDC the
// deployer pre-funded it with, and tADA. Never on mainnet (FAU-NET).
import { parseAddress } from "../cardano/address.js";
import { ChainError } from "../chain/types.js";
import type { FaucetConfig } from "../config.js";
import type { Deployment } from "../deployment.js";
import { ApiError } from "../http/errors.js";
import type { Logger } from "../logger.js";
import type { FaucetAsset, FaucetLedger } from "./ledger.js";

export type { FaucetAsset };

/** The only networks the faucet answers on. */
export const FAUCET_NETWORKS: readonly string[] = ["devnet", "preview", "preprod"];

/** Preview and preprod tADA: the official faucet, behind a captcha, so never automated. */
export const TESTNET_FAUCET_URL = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** Lovelace the faucet keeps for fees and min-ADA when it sends tADA (as the SDK does). */
const FEE_RESERVE = 3_000_000n;

/** The SDK's faucet wallet (`openFaucet` in coredano-off-chain/node). */
export interface FaucetSender {
  address: string;
  balance(): Promise<{ lovelace: bigint; usdc: bigint }>;
  send(address: string, amounts: { usdc: bigint; lovelace?: bigint }): Promise<string>;
}
export type OpenFaucet = (deployment: Deployment) => Promise<FaucetSender>;

export interface AssetStatus {
  /** Base units per claim, a decimal string. */
  amount: string;
  available: boolean;
  /** When the given address may claim again (POSIX ms), or null. */
  nextClaimAt: number | null;
}
export interface FaucetStatus {
  network: string;
  /** False on mainnet, or without a faucet key / deployment. */
  enabled: boolean;
  cooldownSeconds: number;
  usdc: AssetStatus & { ticker: string; decimals: number };
  ada: AssetStatus & { externalUrl: string | null };
}

export interface FaucetClaim {
  asset: FaucetAsset;
  txHash: string;
  amount: string;
}

export interface FaucetServiceDeps {
  network: string;
  config: FaucetConfig;
  ledger: FaucetLedger;
  deployment: () => Deployment | null;
  /** Null without the built SDK or FAUCET_MNEMONIC. */
  open: OpenFaucet | null;
  now: () => number;
  logger: Logger;
}

const NETWORK_ERROR =
  /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|network/i;
const isTimeout = (err: unknown) => err instanceof Error && err.name === "TimeoutError";

/** Why a faucet transaction failed, as the documented error (FAU-1); the quota is refunded. */
export function faucetError(err: unknown): ApiError {
  const message = err instanceof Error ? err.message : String(err);
  if (/no mnemonic/i.test(message)) {
    return new ApiError(503, "faucet_unavailable", "faucet not configured");
  }
  if (/insufficient|not enough|no UTxOs|did not fund/i.test(message)) {
    return new ApiError(503, "faucet_empty", "the faucet has run out of funds");
  }
  if (/was not confirmed/i.test(message)) {
    return new ApiError(
      504,
      "faucet_timeout",
      "the faucet transaction was sent but not confirmed in time; check your balance before retrying",
    );
  }
  if (err instanceof ChainError || isTimeout(err) || NETWORK_ERROR.test(message)) {
    return new ApiError(503, "chain_unavailable", "the chain could not be reached");
  }
  return new ApiError(502, "faucet_failed", "the faucet transaction failed");
}

/** A 429 that says when to come back (the route sets Retry-After). */
export class RateLimited extends ApiError {
  readonly retryAfterSeconds: number;
  constructor(
    readonly retryAt: number,
    now: number,
  ) {
    super(429, "rate_limited", `already claimed; try again in ${waitText(retryAt - now)}`);
    this.retryAfterSeconds = Math.max(1, Math.ceil((retryAt - now) / 1000));
  }
}

export function waitText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} h` : `${String(h)} h ${String(m)} min`;
}

/** A test-network payment address (CIP-19 network id 0, `addr_test`), or a 400. */
export function testAddress(address: string): string {
  const parsed = address.startsWith("addr_test1") ? parseAddress(address) : null;
  if (!parsed?.payment || !parsed.testnet) {
    throw new ApiError(400, "bad_request", "address: not a test-network payment address");
  }
  return address;
}

export class FaucetService {
  /** The faucet wallet per deployment (re-opened when the deployment file changes). */
  private sender: { deployedAt: string; wallet: Promise<FaucetSender> } | null = null;
  private balance: { lovelace: bigint; usdc: bigint } | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: FaucetServiceDeps) {}

  /** FAU-NET: never on mainnet, whatever else is configured. */
  get enabled(): boolean {
    return (
      FAUCET_NETWORKS.includes(this.deps.network) &&
      this.deps.open !== null &&
      this.deps.deployment() !== null
    );
  }

  private amounts(deployment: Deployment | null) {
    const decimals = deployment?.principal.decimals ?? 6;
    return {
      usdc: this.deps.config.usdcWhole * 10n ** BigInt(decimals),
      lovelace: this.deps.config.adaLovelace,
    };
  }

  private wallet(deployment: Deployment): Promise<FaucetSender> {
    const open = this.deps.open;
    if (open === null) throw new ApiError(503, "faucet_unavailable", "faucet not configured");
    if (this.sender?.deployedAt !== deployment.deployedAt) {
      const wallet = open(deployment);
      // A failed open is retried on the next call.
      wallet.catch(() => {
        if (this.sender?.wallet === wallet) this.sender = null;
      });
      this.sender = { deployedAt: deployment.deployedAt, wallet };
      this.balance = null;
    }
    return this.sender.wallet;
  }

  /** The background job: re-read the faucet wallet's balance, so GET never calls the chain. */
  async refreshBalance(): Promise<"ok" | "empty"> {
    const deployment = this.deps.deployment();
    if (!this.enabled || deployment === null) return "empty";
    this.balance = await (await this.wallet(deployment)).balance();
    return "ok";
  }

  /** The faucet's address, once opened (for the README's "fund it" step). */
  async address(): Promise<string | null> {
    const deployment = this.deps.deployment();
    if (!this.enabled || deployment === null) return null;
    return (await this.wallet(deployment)).address;
  }

  private cooldownMs(): number {
    return this.deps.config.cooldownMs;
  }

  status(address: string | null): FaucetStatus {
    const deployment = this.deps.deployment();
    const enabled = this.enabled;
    const { usdc, lovelace } = this.amounts(deployment);
    const devnet = this.deps.network === "devnet";
    const enabledNetwork = FAUCET_NETWORKS.includes(this.deps.network);
    const now = this.deps.now();
    const next = (asset: FaucetAsset) =>
      address === null || !enabledNetwork
        ? null
        : this.deps.ledger.nextAt(
            asset,
            { kind: "address", key: address },
            1,
            this.cooldownMs(),
            now,
          );
    // The devnet refills itself; elsewhere an unknown balance is given the benefit of the doubt.
    const has = (need: bigint, of: "usdc" | "lovelace") =>
      devnet || this.balance === null || this.balance[of] >= need;
    return {
      network: this.deps.network,
      enabled,
      cooldownSeconds: Math.round(this.cooldownMs() / 1000),
      usdc: {
        amount: usdc.toString(),
        ticker: deployment?.principal.ticker ?? "tUSDC",
        decimals: deployment?.principal.decimals ?? 6,
        available: enabled && usdc > 0n && has(usdc, "usdc"),
        nextClaimAt: next("usdc"),
      },
      ada: {
        amount: lovelace.toString(),
        available: enabled && lovelace > 0n && has(lovelace + FEE_RESERVE, "lovelace"),
        nextClaimAt: next("ada"),
        externalUrl: enabledNetwork && !devnet ? TESTNET_FAUCET_URL : null,
      },
    };
  }

  /** One faucet transaction at a time: one wallet, so two builds would spend the same UTxOs. */
  private oneAtATime<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async claim(rawAddress: string, asset: FaucetAsset, ip: string): Promise<FaucetClaim> {
    if (!FAUCET_NETWORKS.includes(this.deps.network)) {
      throw new ApiError(404, "faucet_disabled", "there is no faucet on this network");
    }
    const address = testAddress(rawAddress);
    const deployment = this.deps.deployment();
    if (deployment === null) {
      throw new ApiError(503, "not_deployed", "no deployment file for this network yet");
    }
    if (this.deps.open === null) {
      throw new ApiError(503, "faucet_unavailable", "faucet not configured");
    }
    const amounts = this.amounts(deployment);
    const amount = asset === "usdc" ? amounts.usdc : amounts.lovelace;
    if (amount === 0n) {
      throw new ApiError(
        409,
        asset === "ada" ? "use_external_faucet" : "faucet_unavailable",
        asset === "ada"
          ? `get tADA from the Cardano testnet faucet: ${TESTNET_FAUCET_URL}`
          : "this faucet gives no tUSDC",
      );
    }
    const now = this.deps.now();
    const held = this.deps.ledger.reserve(
      asset,
      [
        { key: { kind: "address", key: address }, limit: 1 },
        { key: { kind: "ip", key: ip }, limit: this.deps.config.claimsPerIp },
      ],
      this.cooldownMs(),
      now,
    );
    if (!held.ok) throw new RateLimited(held.retryAt, now);
    try {
      const wallet = await this.wallet(deployment);
      const send = asset === "usdc" ? { usdc: amount } : { usdc: 0n, lovelace: amount };
      const txHash = await this.oneAtATime(() => wallet.send(address, send));
      this.deps.ledger.confirm(held.ids, txHash);
      this.deps.logger.info({ txHash, asset }, "faucet sent");
      return { asset, txHash, amount: amount.toString() };
    } catch (err) {
      this.deps.ledger.release(held.ids);
      const apiError = err instanceof ApiError ? err : faucetError(err);
      if (apiError.code === "faucet_empty" && this.balance !== null) {
        this.balance = { ...this.balance, [asset === "usdc" ? "usdc" : "lovelace"]: 0n };
      }
      this.deps.logger.warn({ err: (err as Error).message, asset }, "faucet failed");
      throw apiError;
    }
  }
}
