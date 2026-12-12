// AA contrast of the redesign's text pairs, computed from tokens.css (WCAG 2.x), light and dark.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/tokens.css"), "utf8");

function tokens(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("}", start));
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g))
    if (m[1] && m[2]) out.set(m[1], m[2].trim());
  return out;
}

const light = tokens(":root");
const dark = new Map([...light, ...tokens(':root[data-theme="dark"]')]);

function hex(t: Map<string, string>, name: string): string {
  let v = t.get(name);
  for (let i = 0; v?.startsWith("var(") && i < 5; i++)
    v = t.get(v.slice(4, -1));
  if (!v || !/^#[0-9a-f]{6}$/i.test(v))
    throw new Error(`${name} = ${String(v)}`);
  return v;
}

function luminance(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

// [text, background]: every pair the components put text on.
const TEXT_PAIRS: [string, string][] = [
  ["--ink", "--bg"],
  ["--ink", "--surface"],
  ["--ink", "--surface-2"],
  ["--muted", "--bg"],
  ["--muted", "--surface"],
  ["--muted", "--surface-2"],
  ["--accent", "--surface"],
  ["--accent", "--accent-soft"],
  ["--on-accent", "--accent"],
  ["--surface", "--ink"], // tooltips, toasts, the ink button
  ["--err", "--surface"],
  ["--success", "--success-soft"],
  ["--warning", "--warning-soft"],
  ["--danger", "--danger-soft"],
];

describe.each([
  ["light", light],
  ["dark", dark],
])("%s theme", (_name, t) => {
  it.each(TEXT_PAIRS)("%s on %s is AA (4.5:1)", (fg, bg) => {
    expect(contrast(hex(t, fg), hex(t, bg))).toBeGreaterThanOrEqual(4.5);
  });
  it("control boundaries and the chart line reach 3:1 on the surface", () => {
    expect(
      contrast(hex(t, "--control-line"), hex(t, "--surface")),
    ).toBeGreaterThanOrEqual(3);
    expect(
      contrast(hex(t, "--chart-line"), hex(t, "--surface")),
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("contrast", () => {
  it("is 21 for black on white and 1 for a colour on itself", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#2048fa", "#2048fa")).toBe(1);
  });
  it("a failing pair fails (vermilion is not small text on white)", () => {
    expect(contrast(hex(light, "--vermilion"), "#ffffff")).toBeLessThan(4.5);
  });
});
