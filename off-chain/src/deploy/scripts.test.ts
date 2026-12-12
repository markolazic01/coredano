// The blueprint seam: the default path, the YIELDLOAN_BLUEPRINT override, and
// clear errors for a missing or incomplete blueprint.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { networkArg } from "./cli.js";
import { describeError } from "./deploy.js";
import { ROOT_DIR } from "./env.js";
import { blueprintPath, loadBlueprint } from "./scripts.js";

describe("blueprint", () => {
  it("defaults to blueprint/plutus.json; YIELDLOAN_BLUEPRINT swaps it", () => {
    expect(blueprintPath({})).toBe(resolve(ROOT_DIR, "blueprint", "plutus.json"));
    expect(blueprintPath({ YIELDLOAN_BLUEPRINT: "/x/plutus.json" })).toBe("/x/plutus.json");
    expect(blueprintPath({ YIELDLOAN_BLUEPRINT: "  " })).toBe(
      resolve(ROOT_DIR, "blueprint", "plutus.json"),
    );
  });

  it("loads the stub blueprint with every v1 validator", () => {
    expect(loadBlueprint(blueprintPath({})).validators.length).toBeGreaterThan(0);
  });

  it("a missing file or a missing validator is a clear error", () => {
    const dir = mkdtempSync(join(tmpdir(), "yl-blueprint-"));
    expect(() => loadBlueprint(join(dir, "none.json"))).toThrow(/missing/);
    const partial = join(dir, "plutus.json");
    writeFileSync(partial, JSON.stringify({ validators: [] }));
    expect(() => loadBlueprint(partial)).toThrow(/has no validator/);
  });
});

describe("cli", () => {
  it("network argument: devnet, preview, preprod, or the default", () => {
    expect(networkArg(undefined, "devnet")).toBe("devnet");
    expect(networkArg("", "preprod")).toBe("preprod");
    expect(networkArg("preview", "devnet")).toBe("preview");
    expect(() => networkArg("mainnet", "devnet")).toThrow(/devnet, preview or preprod/);
  });
});

describe("describeError", () => {
  it("passes: prints the node's reason that a refused submit carries in its cause and details", () => {
    const node = new Error("ConwayUtxowFailure (MissingRequiredSigners)");
    const refused = Object.assign(
      new Error("the ledger refused the transaction", { cause: node }),
      {
        details: { code: 3, fee: 1n },
      },
    );
    expect(describeError(refused)).toBe(
      'the ledger refused the transaction {"code":3,"fee":"1"}\ncaused by: ConwayUtxowFailure (MissingRequiredSigners)',
    );
  });

  it("fails safe: a plain message, a non-Error cause and a cause loop stay readable and bounded", () => {
    expect(describeError(new Error("no deployer key"))).toBe("no deployer key");
    expect(describeError("text")).toBe("text");
    expect(describeError(new Error("outer", { cause: { status: 400 } }))).toBe(
      'outer\ncaused by: {"status":400}',
    );
    const loop = new Error("loop");
    (loop as Error & { cause: unknown }).cause = loop;
    expect(describeError(loop).split("\n")).toHaveLength(5);
  });
});
