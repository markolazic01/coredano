import { existsSync, readFileSync, statSync } from "node:fs";
import { z } from "zod";

const hex = (bytes?: number) =>
  z
    .string()
    .regex(/^([0-9a-f]{2})*$/)
    .refine(
      (s) => bytes === undefined || s.length === bytes * 2,
      `expected ${String(bytes)} bytes`,
    );

const utxoRef = z.object({ txHash: hex(32), outputIndex: z.number().int().min(0) });
/** Integers that can exceed 2^53 are decimal strings (INTERFACES.md section 2). */
const bigString = z.string().regex(/^\d+$/);
const fraction = z.object({ num: bigString, den: bigString });
const adminScript = z.object({
  scriptHash: hex(28),
  rewardAddress: z.string().min(1),
  members: z.array(hex(28)),
  threshold: z.number().int().min(1),
  referenceScript: utxoRef,
});

/** INTERFACES.md section 2: `deployments/<network>.json`. */
export const deploymentSchema = z.object({
  version: z.literal(1),
  network: z.enum(["devnet", "preview", "preprod"]),
  deployedAt: z.string(),
  dayMs: z.number().int().positive(),
  loan: z.object({
    scriptHash: hex(28),
    policyId: hex(28),
    address: z.string().min(1),
    referenceScript: utxoRef,
  }),
  stake: z.object({ template: z.object({ prefix: hex(), middle: hex(), suffix: hex() }) }),
  // referenceScript is kept: the price updater and Settings updates spend these instances
  // (z.object drops unknown keys, so leaving it out silently broke the backend's updater).
  settings: z.object({
    scriptHash: hex(28),
    address: z.string().min(1),
    policyId: hex(28),
    tokenName: hex(),
    referenceScript: utxoRef.optional(),
    applyDelayMs: z.number().int().min(0).optional(),
  }),
  price: z.object({
    scriptHash: hex(28),
    address: z.string().min(1),
    policyId: hex(28),
    tokenName: hex(),
    applyDelayMs: z.number().int().min(0),
    referenceScript: utxoRef.optional(),
  }),
  admin: adminScript,
  // The price record's own admin (external review 2); absent in older deployment files.
  priceAdmin: adminScript.optional(),
  principal: z.object({
    policyId: hex(28),
    assetName: hex(),
    ticker: z.string(),
    decimals: z.number().int().min(0).max(18),
  }),
  treasury: z.string().min(1),
  params: z.object({
    minPrincipal: bigString,
    minDurationMs: z.number().int(),
    maxDurationMs: z.number().int(),
    feeFixedPpm: z.number().int(),
    feePerYearPpm: z.number().int(),
    repayWindowMs: z.number().int(),
    graceMs: z.number().int(),
    maxValidityMs: z.number().int().positive(),
    minRatioBps: z.number().int(),
    maxRatioBps: z.number().int(),
    maxPriceAgeMs: z.number().int().positive(),
    minPrice: fraction,
    maxPrice: fraction,
    // The Settings validator's bounds (external review 2): a notice of at least a minute, a
    // treasury share of at most 20%.
    noticeMs: z.number().int().min(60_000),
    treasuryShareBps: z.number().int().min(0).max(2_000),
  }),
});

export type Deployment = z.infer<typeof deploymentSchema>;

/** The unit of the position's state token: loan policy + `00` + id (INTERFACES.md 1.3). */
export const stateUnit = (d: Deployment, id: string) => `${d.loan.policyId}00${id}`;
export const lenderUnit = (d: Deployment, id: string) => `${d.loan.policyId}01${id}`;
export const settingsUnit = (d: Deployment) => d.settings.policyId + d.settings.tokenName;
export const priceUnit = (d: Deployment) => d.price.policyId + d.price.tokenName;
export const principalUnit = (d: Deployment) => d.principal.policyId + d.principal.assetName;

/** The data a deployment's index belongs to: a redeploy starts the index over (IDX-6, IDX-7). */
export const deploymentIdentity = (d: Deployment) => `${d.loan.scriptHash}@${d.deployedAt}`;

/** The deployment may not exist yet (rule 4: degrade gracefully). Malformed files are an error. */
export function loadDeployment(path: string): Deployment | null {
  if (!existsSync(path)) return null;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(`invalid deployment file ${path}`);
  }
  const parsed = deploymentSchema.safeParse(json);
  if (!parsed.success) throw new Error(`invalid deployment file ${path}`);
  return parsed.data;
}

/**
 * The deployment file, re-read when it changes (IDX-7): a deploy after boot, or a redeploy, is
 * picked up without a restart. A file that disappears or stops parsing reads as "not deployed".
 */
export function deploymentSource(
  path: string,
  onError: (err: Error) => void,
): () => Deployment | null {
  let seen: { mtimeMs: number; size: number } | null = null;
  let current: Deployment | null = null;
  return () => {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat === undefined) {
      seen = null;
      current = null;
      return null;
    }
    if (seen?.mtimeMs === stat.mtimeMs && seen.size === stat.size) return current;
    seen = { mtimeMs: stat.mtimeMs, size: stat.size };
    try {
      current = loadDeployment(path);
    } catch (err) {
      onError(err as Error);
      current = null;
    }
    return current;
  };
}
