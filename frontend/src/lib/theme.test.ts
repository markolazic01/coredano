// The theme: light by default for everyone, even when the OS prefers dark; the toggle switches
// and the choice persists (owner decision, 13 Dec).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupMockServer } from "../test/msw";
import { renderApp } from "../test/render";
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

  it("the More menu switches to dark and back, and the choice persists", async () => {
    renderApp("/portfolio");
    const open = async () => {
      await userEvent.click(
        await screen.findByRole("button", { name: "More" }),
      );
      return screen.getByRole("menuitemcheckbox", { name: "Dark mode" });
    };
    const item = await open();
    expect(item).toHaveAttribute("aria-checked", "false");
    await userEvent.click(item);
    expect(root.dataset.theme).toBe("dark");
    expect(item).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    // a reload: the paint script reads the saved choice
    delete root.dataset.theme;
    runPaintScript();
    expect(root.dataset.theme).toBe("dark");
    await userEvent.click(item);
    expect(root.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
  });

  it("needs no wallet: the More menu is there before connecting (phones too)", async () => {
    renderApp("/portfolio");
    await screen.findAllByRole("button", { name: "Connect wallet" });
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Dark mode" }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(
      screen.queryByRole("menu", { name: "More" }),
    ).not.toBeInTheDocument();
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
