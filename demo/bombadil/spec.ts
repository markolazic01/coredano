// Bombadil (antithesishq/bombadil v0.8.1) properties for the app: `just -f demo/Justfile bombadil`.
// The defaults explore (clicks, inputs, back, reload); we add a demo-wallet switch and bad
// amounts, and check the same properties as the Playwright monkey (e2e/monkey.spec.ts).
import { always, eventually, now } from "@antithesishq/bombadil";
import { actions, extract, registerCustomAction, weighted } from "@antithesishq/bombadil/browser";
import {
  clicks,
  inputs,
  back,
  forward,
  reload,
  scroll,
} from "@antithesishq/bombadil/browser/defaults/actions";

export {
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
  noConsoleErrors,
} from "@antithesishq/bombadil/browser/defaults/properties";

const BAD_WORDS = /\b(undefined|NaN|null|Invalid Date)\b|\[object Object\]/;

const visibleText = extract((state) => (state.document.body?.innerText ?? "").slice(0, 20_000));
const busy = extract((state) => state.document.querySelectorAll('[aria-busy="true"]').length > 0);
const rootEmpty = extract((state) => {
  const root = state.document.getElementById("root");
  return root !== null && (root.innerText ?? "").trim() === "";
});
const negatives = extract((state) => {
  const text = state.document.body?.innerText ?? "";
  return (text.match(/(?:^|\s)[-−]\s?[\d,]+(?:\.\d+)?\s?(?:ADA|tUSDC)\b/g) ?? []).slice(0, 5);
});
const dialogOpen = extract((state) => state.document.querySelector('[role="dialog"]') !== null);

export const noBadWords = always(() => !BAD_WORDS.test(visibleText.current));
export const noNegativeAmounts = always(() => negatives.current.length === 0);
export const neverBlank = always(() => !rootEmpty.current);
export const busyEnds = always(
  now(() => busy.current).implies(eventually(() => !busy.current).within(20, "seconds")),
);

// Connect (or switch to) demo wallet i: the app restores the last wallet on load (TX-5).
const useWallet = registerCustomAction("useWallet", async (_document, window, i: number) => {
  window.localStorage.setItem("yieldloan.wallet", `demo-${String(i)}`);
  window.location.reload();
});
const escape = registerCustomAction("escape", async (document) => {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }),
  );
});

const wallets = actions(() => [0, 1, 2, 3, 4].map((i) => useWallet(i)));
const closeDialog = actions(() => (dialogOpen.current ? [escape()] : []));
export const exploring = weighted([
  [4, wallets],
  [6, closeDialog],
  [100, clicks],
  [40, inputs],
  [20, scroll],
  [10, back],
  [3, forward],
  [3, reload],
]);
