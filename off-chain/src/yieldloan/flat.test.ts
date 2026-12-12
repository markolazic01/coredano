// Applying parameters to a compiled script (flat.ts). The loan validator takes the stake
// template, a byte string of about 2.9 KB; MeshJS 2.0.1's applyParamsToScript kept only its first
// 64 bytes, so the deployed loan script computed the wrong stake hash and every Create failed
// SM-C05 on the devnet (found at integration).
import { parseUPLC } from "@harmoniclabs/uplc";
import { applyParamsToScript } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { cborOf, type PlutusJson } from "./data.js";
import { DataError } from "./errors.js";
import { applyDataParams, cborBytes, flatOf } from "./flat.js";
import { adminParams, compiledCode, loanParams, TITLES, unwrapCbor } from "./scripts.js";
import { blueprint, deployment } from "./test/fixtures.js";

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const bytesHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");

const settingsNft = {
  policyId: deployment.settings.policyId,
  assetName: deployment.settings.tokenName,
};
const apply = (title: string, params: PlutusJson[]) =>
  applyDataParams(
    compiledCode(blueprint, title),
    params.map((p) => cborOf(p)),
  );

/** The data constants a program applies to its body, last first (harmoniclabs decodes fine). */
function appliedData(cbor: string): unknown[] {
  const program = parseUPLC(hexBytes(unwrapCbor(unwrapCbor(cbor))), "flat");
  const out: unknown[] = [];
  let term = program.body as unknown as { funcTerm?: unknown; argTerm?: { value: unknown } };
  while (term.argTerm !== undefined) {
    out.push(term.argTerm.value);
    term = term.funcTerm as typeof term;
  }
  return out;
}

const prefixLength = (data: unknown): number =>
  (data as { fields: { bytes: { toBuffer(): Uint8Array } }[] }).fields[0]?.bytes.toBuffer()
    .length ?? -1;

describe("applyDataParams", () => {
  it("passes: short parameters give MeshJS's exact bytes (stake script, admin script)", () => {
    const stake: PlutusJson[] = [
      { bytes: "aa".repeat(28) },
      { bytes: "bb".repeat(5) },
      { bytes: "cc".repeat(28) },
      { bytes: "dd".repeat(28) },
    ];
    expect(apply(TITLES.stake, stake)).toBe(
      applyParamsToScript(compiledCode(blueprint, TITLES.stake), stake, "JSON"),
    );
    const admin = adminParams(["ab".repeat(28), "cd".repeat(28)], 2);
    expect(apply(TITLES.admin, admin)).toBe(
      applyParamsToScript(compiledCode(blueprint, TITLES.admin), admin, "JSON"),
    );
  });

  it("regression SM-C05: the loan script holds the whole stake template, not its first 64 bytes", () => {
    const { template } = deployment.stake;
    expect(template.prefix.length / 2).toBeGreaterThan(64);
    const ours = appliedData(apply(TITLES.loan, loanParams(settingsNft, template)));
    expect(prefixLength(ours[0])).toBe(template.prefix.length / 2);
    // The bug it replaces: MeshJS 2.0.1 cuts the same parameter to one 64-byte chunk.
    const mesh = appliedData(
      applyParamsToScript(
        compiledCode(blueprint, TITLES.loan),
        loanParams(settingsNft, template),
        "JSON",
      ),
    );
    expect(prefixLength(mesh[0])).toBe(64);
  });

  it("passes: fillers are rewritten where the program shifts (an odd number of parameters)", () => {
    // Three parameters shift the body by 12 bits; byte strings inside it must stay aligned.
    const three: PlutusJson[] = [{ bytes: "01" }, { bytes: "02".repeat(70) }, { int: 7n }];
    const data = appliedData(apply(TITLES.stake, three));
    expect(data).toHaveLength(3);
  });

  it("fails: bytes after the program, a cut program and non-hex input are refused", () => {
    const code = compiledCode(blueprint, TITLES.admin);
    const flat = bytesHex(flatOf(code));
    expect(() => applyDataParams(`${flat}00`, [])).toThrow(DataError);
    expect(() => applyDataParams(flat.slice(0, 20), [])).toThrow(/ends early/);
    expect(() => applyDataParams("zz", [])).toThrow(DataError);
  });
});

describe("cborBytes and flatOf", () => {
  it("wraps and unwraps every CBOR byte-string length form", () => {
    for (const n of [0, 23, 24, 255, 256, 65_535, 65_536]) {
      const bytes = new Uint8Array(n).fill(7);
      const wrapped = bytesHex(cborBytes(cborBytes(bytes)));
      expect(flatOf(wrapped)).toEqual(bytes);
    }
  });
});
