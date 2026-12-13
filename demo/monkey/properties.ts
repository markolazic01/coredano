// The invariants the monkey (and Bombadil, bombadil/spec.ts) checks after every step.
import { expect, type Page } from "@playwright/test";

export interface Watch {
  errors: string[];
  busySince: number | null;
  /** Network errors right after going back online are expected for a moment. */
  graceUntil: number;
  /** Set by the walker while the context is offline. */
  offline: boolean;
  offlineEnded: () => void;
}

/** Collects uncaught exceptions and console errors the app itself logs. */
export function watch(page: Page): Watch {
  const w: Watch = {
    errors: [],
    busySince: null,
    graceUntil: 0,
    offline: false,
    offlineEnded: () => {
      w.graceUntil = Date.now() + 5_000;
    },
  };
  page.on("pageerror", (e) => w.errors.push(`uncaught: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // The browser's own network lines (a 404 for an unknown position, offline fetches) are not
    // app errors; the app shows those on the page, which the text checks cover.
    if (/^Failed to load resource|net::ERR_/.test(text)) return;
    if (w.graceUntil > Date.now() && /fetch|network/i.test(text)) return;
    w.errors.push(`console.error: ${text.slice(0, 300)}`);
  });
  return w;
}

/** Words that mean a value leaked unformatted. */
export const BAD_TEXT = /\b(undefined|NaN|null|Invalid Date|Infinity)\b|\[object Object\]/;
/** An amount shown negative (no amount the app shows can be; a price change % can). */
export const NEGATIVE = /(?:^|[\s(])[-−]\s?\d[\d,]*(?:\.\d+)?\s?(?:ADA|tUSDC)\b/;

export async function checkPage(page: Page, w: Watch, offline: boolean): Promise<void> {
  await page.waitForTimeout(250);
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- test code reading our own page text; BAD_TEXT and NEGATIVE are linear (no nested quantifiers)
  const state = await page
    .evaluate(() => ({
      text: document.body.innerText,
      // textContent, not innerText: an open sheet makes the page inert, a closed <details> hides text.
      root: document.getElementById("root")?.textContent.trim().length ?? 0,
      busy: document.querySelectorAll('[aria-busy="true"]').length,
      url: location.pathname,
      ours: location.protocol.startsWith("http"),
      // An empty amount: a value cell or amount that shows a unit and no number.
      empty: Array.from(
        document.querySelectorAll<HTMLElement>(
          'dd, [class*="amount"], [class*="balance"], [class*="value"]',
        ),
      )
        .filter((el) => !el.querySelector("input") && el.getClientRects().length > 0)
        .map((el) => el.innerText.trim())
        .filter(
          (t) => t !== "" && ["", "ADA", "tUSDC", "%"].includes(t.replace(/^[≈~$]/u, "").trim()),
        )
        .slice(0, 3),
    }))
    .catch(() => null);
  // Mid-navigation, or off the app (about:blank before the first page, the browser's offline page).
  if (!state?.ours) return;
  expect(w.errors, "no uncaught exception or console error").toEqual([]);
  expect(state.root, `the page at ${state.url} renders something`).toBeGreaterThan(0);
  const bad = BAD_TEXT.exec(state.text);
  expect(
    bad?.[0] ?? null,
    `no "${bad?.[0] ?? ""}" on ${state.url}: …${context(state.text, bad?.index)}…`,
  ).toBeNull();
  const neg = NEGATIVE.exec(state.text);
  expect(
    neg?.[0] ?? null,
    `no negative amount on ${state.url}: …${context(state.text, neg?.index)}…`,
  ).toBeNull();
  expect(state.empty, `no empty amount on ${state.url}`).toEqual([]);
  if (state.busy > 0 && !offline) {
    w.busySince ??= Date.now();
    expect(Date.now() - w.busySince, `a busy state on ${state.url} ends within 20 s`).toBeLessThan(
      20_000,
    );
  } else {
    w.busySince = null;
  }
}

function context(text: string, at: number | undefined): string {
  if (at === undefined) return "";
  return text.slice(Math.max(0, at - 60), at + 40).replace(/\s+/g, " ");
}
