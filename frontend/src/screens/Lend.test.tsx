import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { configFixture } from "../lib/api/mocks/fixtures";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { fakeWallet, renderApp, richWallet } from "../test/render";

setupMockServer();

const readout = () => screen.findByRole("region", { name: "What you earn" });

describe("Lend: four fields and a live readout", () => {
  it("3 mo defaults to 40%: ≈5.x%/yr, ADA locked, walk-away price, the 50% line", async () => {
    renderApp("/lend");
    const r = await readout();
    expect(screen.getByRole("radio", { name: "3 mo" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("radio", { name: "40%" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await waitFor(() => {
      expect(r).toHaveTextContent(/≈ 5\.\d%\/yr/);
    });
    expect(r).toHaveTextContent(/Borrower locks 2,016 ADA \(≈ \$1,250\)\./);
    expect(r).toHaveTextContent(/Walk-away price \$0\.25 per ADA/);
    expect(r).toHaveTextContent(
      /If ADA drops 50%, you still hold 2,016 ADA worth \$625 against 500 tUSDC lent\./,
    );
    expect(r).toHaveTextContent("No protocol fee.");
  });

  it("a term sets its default loan size; above the default an amber 'Riskier' chip", async () => {
    renderApp("/lend");
    await readout();
    await userEvent.click(screen.getByRole("radio", { name: "1 mo" }));
    expect(screen.getByRole("radio", { name: "45%" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.queryByText(/Riskier/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "50%" }));
    expect(
      screen.getByText(
        "Riskier: ADA can fall 50% before this loan is under water",
      ),
    ).toBeInTheDocument();
  });

  it("12 months is a preset, and Custom picks a date inside the bounds", async () => {
    renderApp("/lend");
    await readout();
    await userEvent.click(screen.getByRole("radio", { name: "12 mo" }));
    expect(screen.getByRole("radio", { name: "30%" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(await readout()).toHaveTextContent("over 12 months");
    await userEvent.click(screen.getByRole("radio", { name: "Custom" }));
    expect(screen.getByLabelText(/Ends on/)).toHaveAttribute("type", "date");
  });

  it("devnet: demo terms add minute-long loans", async () => {
    renderApp("/lend");
    await readout();
    expect(
      screen.queryByRole("radio", { name: "5 min" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("switch", { name: "Demo terms" }));
    expect(screen.getByRole("radio", { name: "5 min" })).toBeInTheDocument();
  });

  it("the staking yield fallback is marked as an estimate (DATA-3)", async () => {
    server.use(
      http.get(`${TEST_API}/api/market/staking-yield`, () =>
        HttpResponse.json({ points: [] }),
      ),
    );
    renderApp("/lend");
    expect(
      await screen.findByText(/estimate: the staking yield isn't live yet/),
    ).toBeInTheDocument();
  });
});

describe("Lend: form states", () => {
  it("no wallet: the button connects", async () => {
    renderApp("/lend");
    const r = await readout();
    expect(
      within(r).getByRole("button", { name: "Connect wallet" }),
    ).toBeEnabled();
  });

  it("more than the wallet holds is refused with the balance (FORM-2)", async () => {
    renderApp("/lend", { wallet: richWallet(100, 200) });
    expect(
      await screen.findByText(
        "You have 200 tUSDC. Lower the amount or get test funds.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Post offer/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Max 200" }));
    expect(
      screen.getByRole("button", { name: "Post offer · 200 tUSDC" }),
    ).toBeEnabled();
  });

  it("a wallet without a stake key cannot lend, and is told why before signing", async () => {
    renderApp("/lend", {
      wallet: richWallet(100, 2000, { stakeAddress: undefined }),
    });
    expect(
      await screen.findByText(/needs a wallet address with a stake key/),
    ).toBeInTheDocument();
  });

  it("garbage is not an amount", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    const input = await screen.findByRole("textbox", { name: "1 · Amount" });
    await userEvent.clear(input);
    await userEvent.type(input, "1.2.3");
    expect(
      await screen.findByText("Enter an amount, like 500."),
    ).toBeInTheDocument();
  });

  it("no term fits the deployment: says so and disables posting (FORM-3)", async () => {
    server.use(
      http.get(`${TEST_API}/api/config`, () =>
        HttpResponse.json({
          ...configFixture,
          params: {
            ...configFixture.params,
            minDurationMs: 1,
            maxDurationMs: 2,
          },
        }),
      ),
    );
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    expect(
      await screen.findByText(
        "No loan terms are available on this deployment.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Post offer/ })).toBeDisabled();
  });

  it("ready: Post opens the review sheet", async () => {
    renderApp("/lend", { wallet: richWallet(100, 2000) });
    const post = await screen.findByRole("button", {
      name: "Post offer · 500 tUSDC",
    });
    await waitFor(() => {
      expect(post).toBeEnabled();
    });
    await userEvent.click(post);
    const sheet = await screen.findByRole("dialog", {
      name: "Post offer · 500 tUSDC",
    });
    expect(sheet).toHaveTextContent("Lend 500 tUSDC for 3 months.");
  });
});

describe("Lend: your open offers", () => {
  it("lists them with an inline Cancel → Withdraw? / Keep, no modal", async () => {
    renderApp("/lend", { wallet: fakeWallet() });
    const list = await screen.findByRole("region", {
      name: "Your open offers",
    });
    await userEvent.click(
      await within(list).findByRole("button", { name: "Cancel" }),
    );
    const confirm = within(list).getByRole("group", {
      name: "Confirm withdraw",
    });
    expect(confirm).toHaveTextContent(/Withdraw [\d,]+ tUSDC\?/);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Keep" }),
    );
    await userEvent.click(within(list).getByRole("button", { name: "Cancel" }));
    await userEvent.click(
      within(list).getByRole("button", { name: "Yes, withdraw" }),
    );
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("an empty list says what will show there", async () => {
    server.use(
      http.get(`${TEST_API}/api/offers`, () =>
        HttpResponse.json({ offers: [] }),
      ),
    );
    renderApp("/lend", { wallet: fakeWallet() });
    expect(await screen.findByText(/None yet/)).toBeInTheDocument();
  });

  it("shows the Earn pool as coming soon", async () => {
    renderApp("/lend");
    expect(
      await screen.findByText("Earn pool, coming soon."),
    ).toBeInTheDocument();
  });
});
