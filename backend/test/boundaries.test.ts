import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadDeployment } from "../src/deployment.js";
import { parseRiskTable } from "../src/risk.js";
import { getJson, makeApp } from "./helpers.js";

// Files and requests we own are parsed strictly: an unknown field is an error, never dropped.
// Regression: a lenient schema dropped price.referenceScript from deployments/preview.json and
// the price updater stopped.

const DEPLOYMENTS = resolve(__dirname, "../../deployments");
const files = readdirSync(DEPLOYMENTS).filter((f) => f.endsWith(".json"));

/** Every path to a leaf ("price.referenceScript.txHash"), sorted. */
function leafPaths(v: unknown, at = ""): string[] {
  if (v === null || typeof v !== "object") return [at];
  const entries = Array.isArray(v) ? v.map((x, i) => [String(i), x] as const) : Object.entries(v);
  if (entries.length === 0) return [at];
  return entries.flatMap(([k, x]) => leafPaths(x, at === "" ? k : `${at}.${k}`)).sort();
}

const raw = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(DEPLOYMENTS, file), "utf8")) as Record<string, unknown>;

function writeTemp(json: unknown): string {
  const path = join(mkdtempSync(join(tmpdir(), "deployment-")), "d.json");
  writeFileSync(path, JSON.stringify(json));
  return path;
}

describe("deployment files load with no field lost", () => {
  it("there is at least one committed deployment file", () => {
    expect(files).toContain("preview.json");
  });

  it.each(files)("deployments/%s: every leaf of the file is in the parsed deployment", (file) => {
    const parsed = loadDeployment(join(DEPLOYMENTS, file));
    expect(leafPaths(parsed)).toEqual(leafPaths(raw(file)));
  });

  it.each([
    ["at the top level", (d: Record<string, unknown>) => ({ ...d, extra: 1 })],
    [
      "inside price",
      (d: Record<string, unknown>) => ({ ...d, price: { ...(d.price as object), lostField: "x" } }),
    ],
    [
      "inside a reference script",
      (d: Record<string, unknown>) => {
        const loan = d.loan as { referenceScript: object };
        return { ...d, loan: { ...loan, referenceScript: { ...loan.referenceScript, extra: 0 } } };
      },
    ],
  ])("an unknown field %s is an error, not dropped", (_where, change) => {
    expect(() => loadDeployment(writeTemp(change(raw("preview.json"))))).toThrow(
      /invalid deployment file/,
    );
  });
});

describe("risk.json rows are strict", () => {
  const row = {
    ratio_bps: 30000,
    term_days: 90,
    label: "safe",
    default_pct: 0,
    loss_pa: 0,
    fall_covered_pct: 66.7,
    worst_fall_pct: 40,
  };
  it("the committed docs/v1/backtest/risk.json parses", () => {
    const json: unknown = JSON.parse(
      readFileSync(resolve(__dirname, "../../docs/v1/backtest/risk.json"), "utf8"),
    );
    expect(parseRiskTable(json).length).toBeGreaterThan(0);
  });
  it("a known row parses", () => {
    expect(parseRiskTable({ rows: [row] })).toHaveLength(1);
  });
  it("an unknown column is an error", () => {
    expect(() => parseRiskTable({ rows: [{ ...row, new_column: 1 }] })).toThrow();
    expect(() => parseRiskTable({ rows: [row], generated: "today" })).toThrow();
  });
});

describe("request parameters are strict: an unknown one is a 400, not ignored", () => {
  const { app } = makeApp();
  it.each([
    "/api/offers?ratio=30000",
    "/api/positions?limit=5",
    "/api/market/ada-price?days=30",
    "/api/market/staking-yield?epochs=5",
  ])("%s is accepted", async (path) => {
    expect((await getJson(app, path)).status).not.toBe(400);
  });
  it.each([
    "/api/offers?ratio=30000&ratioBps=30000",
    "/api/positions?limit=5&page=2",
    "/api/market/ada-price?days=30&range=1y",
    "/api/market/staking-yield?epochs=5&epoch=5",
  ])("%s is refused", async (path) => {
    const { status } = await getJson(app, path);
    expect(status).toBe(400);
  });
});
