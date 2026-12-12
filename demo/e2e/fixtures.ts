// Playwright fixtures per spec file: its devnet wallets (`chainFor`, opened once per worker)
// and one connected page per side, each in its own browser context, so a test can show both
// sides of one loan.
import { test as base, type Browser, type Page } from "@playwright/test";

import { e2eLabel, type E2eSpec } from "../src/wallets.js";
import { cfg, SpecChain, type Who } from "./support.js";
import { pageFor } from "./ui.js";

const opened = new Map<E2eSpec, Promise<SpecChain>>();

/** This spec file's wallets on the devnet. */
export function chainFor(spec: E2eSpec): Promise<SpecChain> {
  let chain = opened.get(spec);
  if (chain === undefined) {
    chain = SpecChain.open(spec);
    opened.set(spec, chain);
  }
  return chain;
}

interface SpecFixtures {
  lender: Page;
  borrower: Page;
  buyer: Page;
}

export function specTest(spec: E2eSpec) {
  const page =
    (who: Who) =>
    async ({ browser }: { browser: Browser }, use: (p: Page) => Promise<void>) => {
      const p = await pageFor(browser, cfg.frontendUrl, e2eLabel(spec, who));
      await use(p);
      await p.context().close();
    };
  return base.extend<SpecFixtures>({
    lender: page("lender"),
    borrower: page("borrower"),
    buyer: page("buyer"),
  });
}

export { expect } from "@playwright/test";
