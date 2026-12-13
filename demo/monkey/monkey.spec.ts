import { randomInt } from "node:crypto";
// `just -f demo/Justfile monkey [seed] [steps]`: a seeded random walk through the real app on a
// running stack, checking the app's invariants after every step (MONKEY_SEED is printed first,
// so a failure reruns step for step). Actions: clicks, bad amounts, navigation, back/forward,
// reload, resizes, theme, demo-wallet switches (also with a sheet open, mid-flow), Escape,
// double-clicks, fast open/close, going offline for a while.
import { expect, test, type Page } from "@playwright/test";

import { corsShim } from "./cors.js";
import { checkPage, type Watch, watch } from "./properties.js";

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};
const SEED = process.env.MONKEY_SEED ? Number(process.env.MONKEY_SEED) : randomInt(2 ** 31 - 1);
const STEPS = process.env.MONKEY_STEPS ? Number(process.env.MONKEY_STEPS) : 150;

/** mulberry32: small, seedable, good enough to pick actions. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BAD_AMOUNTS = [
  "0",
  "-1",
  "1e30",
  "abc",
  "12345678901234567890",
  "1.1234567890123",
  "  ",
  "1,5",
  "0.000001",
  "99999999",
  "1..2",
  "",
];
const ROUTES = ["/", "/lend", "/portfolio", "/positions/nope", "/does-not-exist", "/borrow"];
const SIZES = [
  { width: 1280, height: 860 },
  { width: 390, height: 844 },
  { width: 820, height: 600 },
  { width: 1600, height: 1000 },
  { width: 320, height: 568 },
];

interface Ctx {
  page: Page;
  pick: <T>(xs: readonly T[]) => T;
  log: (s: string) => void;
  w: Watch;
}

/** Visible, enabled clickable elements, in the open dialog if there is one. */
async function clickables(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const dialogs = Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"], dialog[open]'),
    );
    const scope: ParentNode = dialogs.at(-1) ?? document;
    const els = Array.from(
      scope.querySelectorAll<HTMLElement>('button, a[href], [role="tab"]'),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        !(el as HTMLButtonElement).disabled &&
        // leaves the app: the faucet's explorer links, the docs
        !(el instanceof HTMLAnchorElement && el.target === "_blank")
      );
    });
    return els.map((el, i) => {
      el.dataset.monkey = String(i);
      return `${el.tagName.toLowerCase()}|${(el.getAttribute("aria-label") ?? el.textContent).trim().slice(0, 40)}|${el.className.includes("yl-btn--primary") ? "primary" : ""}`;
    });
  });
}

async function clickSomething(c: Ctx, double: boolean): Promise<void> {
  const items = await clickables(c.page);
  if (items.length === 0) return;
  const i = Math.floor(c.pick(items.map((_, k) => k)));
  const [, name, kind] = (items[i] ?? "").split("|");
  c.log(
    `${double ? "dblclick" : "click"} "${name ?? ""}"${kind === "primary" ? " (primary)" : ""}`,
  );
  const el = c.page.locator(`[data-monkey="${String(i)}"]`).first();
  const before = await snapshot(c.page);
  // A click that can't land (covered, gone) is not the app's fault: only a landed click is judged.
  const landed = await (
    double ? el.dblclick({ timeout: 3_000 }) : el.click({ timeout: 3_000 })
  ).then(
    () => true,
    () => false,
  );
  if (landed && kind === "primary" && !double) {
    // A primary button always leads somewhere: a sheet, a page, a message or a busy state.
    await expect
      .poll(async () => (await snapshot(c.page)) !== before, {
        message: `primary button "${name ?? ""}" did nothing`,
        timeout: 5_000,
      })
      .toBe(true)
      .catch((e: unknown) => {
        // The button may have unmounted itself (the page changed): that counts as leading somewhere.
        if (!c.page.isClosed()) throw e;
      });
  }
}

async function snapshot(page: Page): Promise<string> {
  return page
    .evaluate(
      () =>
        `${location.pathname}|${String(document.querySelectorAll('[role="dialog"], [role="alert"], [aria-busy="true"]').length)}|${String(document.body.innerText.length)}|${document.activeElement?.textContent ?? ""}|${document.body.innerText.slice(0, 4000)}`,
    )
    .catch(() => "navigating");
}

async function typeAmount(c: Ctx): Promise<void> {
  const inputs = c.page.locator(
    'input:not([type="hidden"]):not([disabled]):not([type="checkbox"]):not([type="radio"])',
  );
  const n = await inputs.count();
  if (n === 0) return;
  const k = c.pick([...Array(n).keys()]);
  const value = c.pick(BAD_AMOUNTS);
  const input = inputs.nth(k);
  if (!(await input.isVisible())) return;
  c.log(`type "${value}" in input ${String(k)}`);
  const paste = c.pick([true, false]);
  await input.fill("", { timeout: 2_000 }).catch(() => undefined);
  if (paste) await input.fill(value, { timeout: 2_000 }).catch(() => undefined);
  else await input.pressSequentially(value, { timeout: 4_000 }).catch(() => undefined);
}

async function switchWallet(c: Ctx, viaReload: boolean): Promise<void> {
  const id = c.pick([0, 1, 2, 3, 4, 5]);
  if (viaReload) {
    // What a wallet extension switching accounts amounts to on the next load (TX-5 restore).
    c.log(`switch to demo-${String(id)} (storage + reload)`);
    await c.page.evaluate((i) => {
      localStorage.setItem("yieldloan.wallet", `demo-${String(i)}`);
    }, id);
    await c.page.reload();
    return;
  }
  c.log(`switch wallet through the menu`);
  const header = c.page.getByRole("banner");
  await c.page.keyboard.press("Escape");
  const chip = header.getByRole("button", { name: /^Wallet / });
  if (await chip.isVisible()) {
    await chip.click({ timeout: 3_000 }).catch(() => undefined);
    await c.page
      .getByRole("group", { name: "Wallet" })
      .getByRole("button", { name: "Disconnect" })
      .click({ timeout: 3_000 })
      .catch(() => undefined);
  }
  await header
    .getByRole("button", { name: "Connect wallet" })
    .click({ timeout: 3_000 })
    .catch(() => undefined);
  const picker = c.page.getByRole("dialog", { name: "Connect a wallet" });
  const options = picker.getByRole("button", { name: /\(demo\)$/ });
  const n = await options.count();
  if (n === 0) return;
  const k = c.pick([...Array(n).keys()]);
  c.log(`  -> ${(await options.nth(k).textContent()) ?? ""}`);
  await options
    .nth(k)
    .click({ timeout: 3_000 })
    .catch(() => undefined);
}

async function escapeRestoresFocus(c: Ctx): Promise<void> {
  const open = c.page.locator('[role="dialog"]:visible');
  if ((await open.count()) === 0) {
    await c.page.keyboard.press("Escape");
    return;
  }
  c.log("Escape on an open dialog");
  await c.page.keyboard.press("Escape");
  await expect(open, "Escape closes the dialog").toHaveCount(0, { timeout: 3_000 });
}

test(`monkey: seed ${String(SEED)}, ${String(STEPS)} steps`, async ({ browser }) => {
  test.setTimeout(Math.max(10 * 60_000, STEPS * 8_000));
  say(`MONKEY_SEED=${String(SEED)} MONKEY_STEPS=${String(STEPS)}`);
  const random = rng(SEED);
  const context = await browser.newContext({ viewport: SIZES[SEED % SIZES.length] ?? null });
  if (process.env.MONKEY_CORS_SHIM) await corsShim(context, process.env.MONKEY_CORS_SHIM);
  const page = await context.newPage();
  const trail: string[] = [];
  const c: Ctx = {
    page,
    pick: (xs) => xs[Math.floor(random() * xs.length)] as (typeof xs)[number],
    log: (s) => trail.push(`${String(trail.length)}: ${s}`),
    w: watch(page),
  };
  await page.goto("/");
  let offlineUntil = -1;
  const actions: [number, (step: number) => Promise<void>][] = [
    [40, () => clickSomething(c, false)],
    [6, () => clickSomething(c, true)],
    [14, () => typeAmount(c)],
    [
      6,
      async () => {
        const r = c.pick(ROUTES);
        c.log(`goto ${r}`);
        await page.goto(r);
      },
    ],
    [
      5,
      async () => {
        c.log("back");
        await page.goBack().catch(() => undefined);
      },
    ],
    [
      2,
      async () => {
        c.log("forward");
        await page.goForward().catch(() => undefined);
      },
    ],
    [
      2,
      async () => {
        c.log("reload");
        await page.reload();
      },
    ],
    [
      3,
      async () => {
        const s = c.pick(SIZES);
        c.log(`resize ${String(s.width)}x${String(s.height)}`);
        await page.setViewportSize(s);
      },
    ],
    [
      2,
      async () => {
        c.log("toggle theme");
        await page.evaluate(() => {
          const dark = localStorage.getItem("yl-theme") === "dark";
          localStorage.setItem("yl-theme", dark ? "light" : "dark");
        });
        await page.reload();
      },
    ],
    [5, () => switchWallet(c, false)],
    [4, () => switchWallet(c, true)],
    [5, () => escapeRestoresFocus(c)],
    [
      2,
      async (step) => {
        if (offlineUntil >= 0) return;
        c.log("go offline for 4 steps");
        await context.setOffline(true);
        c.w.offline = true;
        offlineUntil = step + 4;
      },
    ],
  ];
  const total = actions.reduce((s, [w]) => s + w, 0);
  for (let step = 0; step < STEPS; step++) {
    let r = random() * total;
    const act = actions.find(([w]) => (r -= w) < 0)?.[1] ?? actions[0]?.[1];
    try {
      await act?.(step);
    } catch (e) {
      // Offline, a reload or goto fails, and the browser's error page has no storage: expected.
      const off = offlineUntil >= 0 || !page.url().startsWith("http");
      if (!off) {
        say(trail.slice(-15).join("\n"));
        say(`reproduce: MONKEY_SEED=${String(SEED)} MONKEY_STEPS=${String(step + 1)}`);
        throw e;
      }
    }
    if (step === offlineUntil) {
      c.log("back online");
      await context.setOffline(false);
      c.w.offline = false;
      offlineUntil = -1;
      c.w.offlineEnded();
    }
    try {
      await checkPage(page, c.w, offlineUntil >= 0);
    } catch (e) {
      say(trail.slice(-15).join("\n"));
      say(`reproduce: MONKEY_SEED=${String(SEED)} MONKEY_STEPS=${String(step + 1)}`);
      throw e;
    }
  }
  say(`${String(STEPS)} steps, no violation (seed ${String(SEED)})`);
  await context.close();
});
