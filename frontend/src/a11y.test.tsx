// Accessibility: axe-core on every screen and state, in jsdom (spec 7; QUALITY.md).
// jsdom cannot compute colours, so colour contrast is checked in a real browser
// by the screenshot run (e2e/screens.spec.ts); everything else is checked here.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import { FIXTURE_KEYS, fixtureId } from "./lib/api/mocks/ids";
import { setupMockServer } from "./test/msw";
import { renderApp, richWallet } from "./test/render";

setupMockServer();

async function violations(): Promise<string[]> {
  const r = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false } },
    resultTypes: ["violations"],
  });
  return r.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
}

const settle = async (text: RegExp | string) => {
  await screen.findAllByText(text);
  // let the polled lists land
  await new Promise((r) => setTimeout(r, 50));
};

describe("axe: the harness", () => {
  it("catches a violation (a button without a name)", async () => {
    const b = document.createElement("button");
    document.body.appendChild(b);
    try {
      expect(
        (await violations()).some((v) => v.startsWith("button-name")),
      ).toBe(true);
    } finally {
      b.remove();
    }
  });
});

describe("axe: no violations", () => {
  it("Borrow, no wallet", async () => {
    renderApp("/");
    await screen.findByRole("table");
    expect(await violations()).toEqual([]);
  });

  it("Borrow, with a wallet", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await screen.findByTestId("max-borrow");
    expect(await violations()).toEqual([]);
  });

  it("Borrow, the ADA price sheet", async () => {
    renderApp("/");
    await screen.findByRole("table");
    await userEvent.click(
      await screen.findByRole("button", {
        name: /^ADA price .*Open price history$/,
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "ADA price" });
    await within(sheet).findByRole("radiogroup", { name: "Range" });
    expect(await violations()).toEqual([]);
  });

  it("Borrow, the review sheet", async () => {
    renderApp("/", { wallet: richWallet(4120) });
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Review: borrow 500 tUSDC for 90 days",
      }),
    );
    const sheet = await screen.findByRole("dialog");
    expect(
      (await within(sheet).findAllByText(/^You lock/)).length,
    ).toBeGreaterThan(0);
    expect(await violations()).toEqual([]);
  });

  it("Lend, with Keep lending and Advanced open", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    await settle(/^~[\d,]+ ADA$/);
    await userEvent.click(screen.getByRole("radio", { name: "Keep lending" }));
    await userEvent.click(screen.getByText("Advanced · payouts"));
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Rewards go to" }),
      "A fixed address",
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "Send rewards to" }),
      "addr1nope",
    );
    // An info tip open: the popover is part of the page axe checks.
    await userEvent.click(
      screen.getByRole("button", { name: "About the yield" }),
    );
    expect(screen.getByRole("tooltip")).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  it("Portfolio", async () => {
    renderApp("/portfolio", { wallet: richWallet(4120) });
    await screen.findByRole("region", { name: "Needs action" });
    expect(await violations()).toEqual([]);
  });

  it("Portfolio, no wallet", async () => {
    renderApp("/portfolio");
    await settle("Connect your wallet to see your loans and offers.");
    expect(await violations()).toEqual([]);
  });

  it.each(FIXTURE_KEYS)("Position %s", async (key) => {
    renderApp(`/positions/${fixtureId(key)}`, { wallet: richWallet(4120) });
    await screen.findByRole("region", { name: "Position" });
    await new Promise((r) => setTimeout(r, 50));
    expect(await violations()).toEqual([]);
  });

  it("Position forms: payouts, transfer", async () => {
    renderApp(`/positions/${fixtureId("lender-lent")}`, {
      wallet: richWallet(4120),
    });
    const panel = await screen.findByRole("region", {
      name: "Your lender side",
    });
    for (const name of ["Change payouts", "Transfer"]) {
      await userEvent.click(within(panel).getByRole("button", { name }));
      expect(await violations()).toEqual([]);
    }
  });

  it("Position not found", async () => {
    renderApp(`/positions/${"ab".repeat(28)}`);
    await settle("No such position yet.");
    expect(await violations()).toEqual([]);
  });
});
