import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseAddress } from "./cardano/address.js";
import type { ChainUtxo } from "./chain/types.js";
import type { Deployment } from "./deployment.js";
import type { Network, Position, PriceRecord, ProtocolSettings } from "./domain.js";
import type { FaucetSender, OpenFaucet } from "./faucet/service.js";
import type { Logger } from "./logger.js";

/** INTERFACES.md 3.3: null for anything that is not an authentic position. */
export type DecodePosition = (utxo: ChainUtxo, deployment: Deployment) => Position | null;
export type DecodeSettings = (utxo: ChainUtxo, deployment: Deployment) => ProtocolSettings | null;
export type { OpenFaucet };

/** INTERFACES.md 3.4: what every builder takes from the caller's wallet. */
export interface WalletInput {
  walletAddress: string;
  walletUtxos: unknown[];
  collateralUtxo: unknown;
}
export interface BuiltTx {
  cbor: string;
  positionId: string;
  validFrom: number | null;
  validTo: number | null;
}

/** A backend-held wallet (price signer, keeper): build with its inputs, sign, submit. */
export interface WalletSession {
  address: string;
  /** The payment key hash: an admin member when it signs price updates. */
  keyHash: string;
  run(build: (w: WalletInput) => Promise<BuiltTx>): Promise<string>;
}

/** The SDK's builders that the backend jobs call (INTERFACES.md 3.4), bound to a chain context. */
export interface SdkBuilders {
  withdrawRewards(w: WalletInput & { positionId: string }): Promise<BuiltTx>;
  proposePrice(w: WalletInput & { record: PriceRecord; signers: string[] }): Promise<BuiltTx>;
  applyPrice(w: WalletInput & { signers: string[] }): Promise<BuiltTx>;
}

export interface Sdk {
  decodePosition: DecodePosition | null;
  decodeSettings: DecodeSettings | null;
  /** Null without the SDK or FAUCET_MNEMONIC: the faucet then reports itself disabled. */
  openFaucet: OpenFaucet | null;
  /** Opens a mnemonic wallet and the builders on the configured chain; null without the SDK. */
  connect:
    | ((deployment: Deployment) => {
        builders: SdkBuilders;
        openWallet: (mnemonic: string) => Promise<WalletSession>;
      })
    | null;
}

type AnyFn = (...args: never[]) => unknown;
const isFunction = (value: unknown): value is AnyFn => typeof value === "function";

async function importIfPresent(path: string): Promise<Record<string, unknown> | null> {
  if (!existsSync(path)) return null;
  return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
}

/**
 * The faucet signs with its own key (FAUCET_MNEMONIC), never the deployer's; without one every
 * call would fail, so the faucet is reported disabled instead (FAU-1). An SDK without `loadEnv`
 * can't be asked: assume the key is there and let a failing call say so.
 */
function hasFaucetKey(loadEnv: unknown, logger: Logger): boolean {
  if (!isFunction(loadEnv)) return true;
  try {
    const env = (loadEnv as () => { faucetMnemonic?: unknown })();
    const words = env.faucetMnemonic;
    return Array.isArray(words) && words.length > 0;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "could not read the faucet key");
    return false;
  }
}

/** The MeshWallet methods the session uses (MeshJS 2.0.1). */
interface MeshWalletLike {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<unknown[]>;
  getCollateral(): Promise<unknown[]>;
  signTx(cbor: string, partial?: boolean): Promise<string>;
  submitTx(cbor: string): Promise<string>;
}

export interface ChainEnv {
  network: Network;
  indexerUrl: string | undefined;
  blockfrostProjectId: string | undefined;
}

/**
 * Wraps the SDK node entry's `createProvider`, `walletFrom` and builders into the backend's
 * `connect`. Exported for tests: `node` is the imported module.
 */
export function connectWith(node: Record<string, unknown>, env: ChainEnv): Sdk["connect"] {
  const { createProvider, walletFrom } = node;
  const builders = {
    withdraw: node.buildWithdrawRewards,
    propose: node.buildProposePrice,
    apply: node.buildApplyPrice,
  };
  if (!isFunction(createProvider) || !isFunction(walletFrom)) return null;
  if (
    !isFunction(builders.withdraw) ||
    !isFunction(builders.propose) ||
    !isFunction(builders.apply)
  ) {
    return null;
  }
  return (deployment) => {
    const provider = (createProvider as (e: unknown) => unknown)({
      network: env.network,
      indexerUrl: env.indexerUrl ?? "",
      blockfrostProjectId: env.blockfrostProjectId ?? "",
      yaciAdminUrl: "",
      deployerMnemonic: [],
    });
    const ctx = { deployment, fetcher: provider, network: env.network };
    type Build<T> = (c: unknown, w: T) => Promise<BuiltTx>;
    return {
      builders: {
        withdrawRewards: (w) => (builders.withdraw as Build<typeof w>)(ctx, w),
        proposePrice: (w) => (builders.propose as Build<typeof w>)(ctx, w),
        applyPrice: (w) => (builders.apply as Build<typeof w>)(ctx, w),
      },
      openWallet: async (mnemonic) => {
        const words = mnemonic.split(/\s+/).filter(Boolean);
        const wallet = (await (walletFrom as (w: string[], p: unknown) => Promise<unknown>)(
          words,
          provider,
        )) as MeshWalletLike;
        const address = await wallet.getChangeAddress();
        const keyHash = parseAddress(address)?.payment?.hash;
        if (keyHash === undefined) throw new Error("the wallet has no payment key");
        return {
          address,
          keyHash,
          run: async (build) => {
            const [walletUtxos, collateral] = await Promise.all([
              wallet.getUtxos(),
              wallet.getCollateral(),
            ]);
            const collateralUtxo = collateral[0];
            if (collateralUtxo === undefined) throw new Error("no-collateral-utxo");
            const built = await build({ walletAddress: address, walletUtxos, collateralUtxo });
            return wallet.submitTx(await wallet.signTx(built.cbor, true));
          },
        };
      },
    };
  };
}

/**
 * Loads the built SDK (`off-chain/dist`) at runtime, so the backend builds and tests without it.
 * A missing export disables its feature instead of crashing (AGENTS.md rule 4).
 */
export async function loadSdk(distDir: string, logger: Logger, env?: ChainEnv): Promise<Sdk> {
  const sdk: Sdk = {
    decodePosition: null,
    decodeSettings: null,
    openFaucet: null,
    connect: null,
  };
  try {
    const main = await importIfPresent(`${distDir}/index.js`);
    const node = await importIfPresent(`${distDir}/node.js`);
    if (isFunction(main?.decodePosition))
      sdk.decodePosition = main.decodePosition as DecodePosition;
    if (isFunction(main?.decodeSettings))
      sdk.decodeSettings = main.decodeSettings as DecodeSettings;
    if (node !== null) {
      const open = node.openFaucet;
      if (isFunction(open) && hasFaucetKey(node.loadEnv, logger)) {
        sdk.openFaucet = (deployment) =>
          (open as (d: Deployment) => Promise<FaucetSender>)(deployment);
      }
      // Builders are in the main entry (INTERFACES.md 3.4), provider and wallet in the node one.
      if (env !== undefined) sdk.connect = connectWith({ ...(main ?? {}), ...node }, env);
    }
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "SDK failed to load");
  }
  if (!sdk.decodePosition) logger.warn("SDK decodePosition unavailable: the indexer is idle");
  if (!sdk.openFaucet) logger.warn("faucet off: needs the built SDK and FAUCET_MNEMONIC");
  return sdk;
}
