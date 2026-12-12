// The theme: light by default for everyone, even when the OS prefers dark; the toggle switches
// and the choice persists (owner decision, 13 Dec).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupMockServer } from "../test/msw";
import { fakeWallet, renderApp } from "../test/render";
import { savedTheme, setTheme, THEME_KEY } from "./theme";

setupMockServer();

const root = document.documentElement;
const reset = () => {
  localStorage.clear();
  delete root.dataset.theme;
  root.style.colorScheme = "";
};
/** Runs index.html's inline script, as the browser does before first paint. */
const runPaintScript = () => {
  const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
  const code = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (code === undefined) throw new Error("no inline theme script");
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const run = new Function(code) as () => void;
  run();
};
const osPrefersDark = () => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("dark"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
};

beforeEach(reset);
afterEach(() => {
  reset();
  vi.unstubAllGlobals();
});

describe("theme", () => {
  it("passes: light by default, even when the OS prefers dark", () => {
    osPrefersDark();
    runPaintScript();
    expect(root.dataset.theme).toBe("light");
    expect(root.style.colorScheme).toBe("light");
    expect(savedTheme()).toBe("light");
  });

  it("tokens.css never follows the OS dark setting", () => {
    const css = readFileSync(resolve(process.cwd(), "src/tokens.css"), "utf8");
    expect(css).not.toMatch(/prefers-color-scheme/);
    expect(css).toMatch(
      /:root\[data-theme="dark"\]\s*\{\s*color-scheme:\s*dark/,
    );
  });

  it("passes: a saved dark choice is applied before first paint", () => {
    localStorage.setItem(THEME_KEY, "dark");
    runPaintScript();
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.colorScheme).toBe("dark");
  });

  it("fails: an unknown saved value falls back to light", () => {
    localStorage.setItem(THEME_KEY, "sepia");
    runPaintScript();
    expect(root.dataset.theme).toBe("light");
    expect(savedTheme()).toBe("light");
  });

  it("the header toggle switches to dark and back, and the choice persists", async () => {
    renderApp("/portfolio");
    const toggle = await screen.findByRole("button", { name: "Dark theme" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    expect(root.dataset.theme).toBe("dark");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    // a reload: the paint script reads the saved choice
    delete root.dataset.theme;
    runPaintScript();
    expect(root.dataset.theme).toBe("dark");
    await userEvent.click(toggle);
    expect(root.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
  });

  it("the wallet menu repeats the toggle for phones, in step with the header", async () => {
    renderApp("/portfolio", { wallet: fakeWallet() });
    await userEvent.click(
      await screen.findByRole("button", { name: /^Wallet Test wallet/ }),
    );
    const menu = screen.getByRole("group", { name: "Wallet" });
    await userEvent.click(
      within(menu).getByRole("button", { name: "Dark theme" }),
    );
    expect(root.dataset.theme).toBe("dark");
    expect(
      within(menu).getByRole("button", { name: "Light theme" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Dark theme", pressed: true }),
    ).toBeInTheDocument();
  });

  it("fails soft: blocked storage keeps the choice for the page only", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    setTheme("dark");
    expect(root.dataset.theme).toBe("dark");
    expect(savedTheme()).toBe("light");
    vi.restoreAllMocks();
  });
});
