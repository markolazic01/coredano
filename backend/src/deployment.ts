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

/** INTERFACES.md section 2. */
export const deploymentSchema = z.object({
  network: z.enum(["devnet", "preprod"]),
  deployedAt: z.string(),
  yieldloan: z.object({
    scriptHash: hex(28),
    address: z.string(),
    referenceScript: utxoRef,
  }),
  settings: z.object({ policyId: hex(28), tokenName: hex(), utxo: utxoRef }),
  principal: z.object({
    policyId: hex(28),
    assetName: hex(),
    ticker: z.string(),
    decimals: z.number().int().min(0).max(18),
  }),
  params: z.object({
    minDurationMs: z.number().int(),
    maxDurationMs: z.number().int(),
    repayWindowMs: z.number().int(),
    graceMs: z.number().int(),
    feeFixedPpm: z.number().int(),
    feePerYearPpm: z.number().int(),
    minPrincipal: z.number().int(),
    /** Widest accept validity range: an offer can be filled while now + maxValidityMs <= expiresAt. */
    maxValidityMs: z.number().int().positive().optional(),
  }),
});

export type Deployment = z.infer<typeof deploymentSchema>;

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
