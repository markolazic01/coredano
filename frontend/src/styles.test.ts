// Layout rules jsdom cannot see: checked on the stylesheet itself.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function rule(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is in styles.css`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start));
}

describe("dialogs fit the screen", () => {
  it("a dialog sheet is capped at the viewport height and scrolls inside", () => {
    expect(rule(".sheet--dialog")).toMatch(
      /max-height:\s*calc\(100vh - \d+px\)/,
    );
    expect(rule(".sheet")).toMatch(/overflow-y:\s*auto/);
  });

  it("fails for a selector that is not there", () => {
    expect(() => rule(".no-such-sheet")).toThrow();
  });
});

describe("test funds fit a phone header", () => {
  it("the wallet menu entry is hidden on wide screens, the header chip on phones", () => {
    expect(rule(".faucet-menu-item")).toMatch(/display:\s*none/);
    expect(rule("  .header-right > .faucet-chip")).toMatch(/display:\s*none/);
  });
});
