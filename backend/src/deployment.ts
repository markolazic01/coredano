import { existsSync, readFileSync } from "node:fs";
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
  const parsed = deploymentSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) throw new Error(`invalid deployment file ${path}`);
  return parsed.data;
}
