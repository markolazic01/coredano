// Layout and motion rules jsdom cannot see: checked on the stylesheets themselves.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(resolve(process.cwd(), f), "utf8");
const design = read("src/design.css");

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is in the stylesheet`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

/** The body of an at-rule block such as "@media (prefers-reduced-motion: reduce)". */
function block(css: string, head: string): string {
  const start = css.indexOf(`${head} {`);
  expect(start, `${head} is in the stylesheet`).toBeGreaterThanOrEqual(0);
  let depth = 0;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(start, i);
  }
  return css.slice(start);
}

describe("dialogs fit the screen", () => {
  it("a dialog sheet is capped at the viewport height and scrolls inside", () => {
    expect(rule(design, ".sheet--dialog")).toMatch(
      /max-height:\s*calc\(100vh - \d+px\)/,
    );
    expect(rule(design, ".sheet")).toMatch(/overflow-y:\s*auto/);
  });

  it("fails for a selector that is not there", () => {
    expect(() => rule(design, ".no-such-sheet")).toThrow();
  });
});

describe("the redesign's motion rules", () => {
  it("the nav pill slides on the spring, ~320 ms", () => {
    expect(rule(design, ".nav-pill")).toMatch(
      /transition:\s*transform var\(--dur-nav\) var\(--spring\)/,
    );
    expect(read("src/tokens.css")).toMatch(/--dur-nav:\s*320ms/);
  });

  it("an error line shakes for at most 150 ms", () => {
    expect(rule(design, ".yl-errline")).toMatch(/var\(--dur-shake\)/);
    expect(read("src/tokens.css")).toMatch(/--dur-shake:\s*150ms/);
  });

  it("reduced motion stops every animation and hides the light loop", () => {
    const rm = block(design, "@media (prefers-reduced-motion: reduce)");
    expect(rm).toMatch(/animation-duration:\s*0ms !important/);
    expect(rm).toMatch(/transition-duration:\s*0ms !important/);
    expect(rm).toMatch(/\.yl-ribbon-flow\s*{\s*display:\s*none/);
    // The drawings end drawn, not blank.
    expect(rm).toMatch(/\.yl-ribbon-base path[\s\S]*stroke-dashoffset:\s*0/);
  });

  it("the light loop is the ribbon's only infinite animation", () => {
    const infinite = design.match(/infinite/g) ?? [];
    expect(infinite).toHaveLength(1);
    expect(rule(design, ".yl-ribbon-flow path")).toMatch(/infinite/);
  });
});

describe("label / value rows", () => {
  it("labels and values never wrap", () => {
    expect(rule(design, ".yl-kv dt")).toMatch(/white-space:\s*nowrap/);
    expect(rule(design, ".yl-kv dd")).toMatch(/white-space:\s*nowrap/);
  });
});

describe("porcelain cards", () => {
  it("have a 22px radius and lift on hover, press on click", () => {
    expect(read("src/tokens.css")).toMatch(/--r-card:\s*22px/);
    expect(rule(design, ".yl-card")).toMatch(
      /border-radius:\s*var\(--r-card\)/,
    );
    expect(rule(design, ".yl-card--lift:hover")).toMatch(/translateY\(-3px\)/);
    expect(rule(design, ".yl-card--lift:active")).toMatch(/scale\(/);
  });
});

describe("test funds fit a phone header", () => {
  it("the wallet menu entry is hidden on wide screens, the header chip on phones", () => {
    const styles = read("src/styles.css");
    expect(rule(styles, ".faucet-menu-item")).toMatch(/display:\s*none/);
    expect(rule(styles, "  .header-right > .faucet-chip")).toMatch(
      /display:\s*none/,
    );
  });
});

describe("the theme toggle fits a phone header", () => {
  it("the wallet menu entry is hidden on wide screens, the header icon on phones", () => {
    const styles = read("src/styles.css");
    expect(rule(styles, ".theme-menu-item")).toMatch(/display:\s*none/);
    const phone = block(
      styles.slice(styles.indexOf("/* The header has no room")),
      "@media (max-width: 640px)",
    );
    expect(rule(phone, "  .header-right > .theme-toggle")).toMatch(
      /display:\s*none/,
    );
    expect(rule(phone, "  .theme-menu-item")).toMatch(/display:\s*inline-flex/);
  });
});

describe("test funds respect reduced motion", () => {
  it("the popover and the spinner do not animate", () => {
    const styles = read("src/styles.css");
    const css = styles.slice(
      styles.indexOf("/* Test funds (components/Faucet.tsx)"),
    );
    expect(
      rule(
        block(css, "@media (prefers-reduced-motion: reduce)"),
        "  .faucet-pop,\n  .faucet-spin",
      ),
    ).toMatch(/animation:\s*none/);
  });
});
