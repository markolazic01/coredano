import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { server, setupMockServer, TEST_API } from "../test/msw";
import { NOW, renderApp } from "../test/render";
import { fixtureId } from "../lib/api/mocks/ids";
import { RouteError } from "./RouteError";

setupMockServer();

describe("routes (UX_SPEC.md section 2)", () => {
  it("three tabs, no Earn item (owner decision 12 Dec), the network chip and the mark", async () => {
    renderApp("/");
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Borrow", "Lend", "Portfolio"]);
    expect(within(nav).queryByText(/Earn/)).toBeNull();
    expect(screen.getByText("Devnet")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "YieldLoan home" }),
    ).toBeInTheDocument();
    await screen.findByRole("heading", { level: 1 });
  });

  it.each([
    ["preview", "Preview"],
    ["preprod", "Preprod"],
  ] as const)(
    "the network chip names %s (it used to say Devnet on preview)",
    async (network, label) => {
      renderApp("/", {
        deps: { env: { network, backendUrl: TEST_API, apiMocks: false } },
      });
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.queryByText("Devnet")).toBeNull();
      await screen.findByRole("heading", { level: 1 });
    },
  );

  it.each([
    ["/borrow", /Borrow against your ADA/],
    ["/market", /Borrow against your ADA/],
    ["/loans", /Portfolio/],
    ["/crash-test", /Lend tUSDC/],
  ])("old route %s redirects", async (path, heading) => {
    renderApp(path);
    expect(
      await screen.findByRole("heading", { level: 1, name: heading }),
    ).toBeInTheDocument();
  });

  it("/earn is gone: it is an unknown path", async () => {
    renderApp("/earn");
    expect(await screen.findByText("Nothing here.")).toBeInTheDocument();
  });

  it("an unknown path is a page with the nav, not a crash (ROUTE-1)", async () => {
    renderApp("/nope");
    expect(await screen.findByText("Nothing here.")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Main" }),
    ).toBeInTheDocument();
  });

  it("a chunk that failed to load asks for a reload (ROUTE-1)", async () => {
    function Boom(): never {
      throw new Error("Failed to fetch dynamically imported module");
    }
    const router = createMemoryRouter([
      { path: "/", element: <Boom />, errorElement: <RouteError /> },
    ]);
    render(<RouterProvider router={router} />);
    expect(
      await screen.findByText(/YieldLoan was updated while this tab was open/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("the How it works sheet opens from the More menu with the steps", async () => {
    renderApp("/");
    await userEvent.click(screen.getByRole("button", { name: "More" }));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "How it works" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "How it works" });
    expect(
      within(sheet).getByRole("list", { name: "How a loan works" }),
    ).toBeInTheDocument();
    expect(sheet).toHaveTextContent(
      "Can my ADA be liquidated?No. The price is read only when a loan opens; nothing is ever sold.",
    );
    expect(sheet).toHaveTextContent(/ADA now worth.*\$750/);
    expect(
      within(sheet).getByRole("button", { name: "About Sold" }),
    ).toHaveAccessibleDescription("You repay 500 and get all the ADA back.");
  });
});

describe("position page (ROUTE-2)", () => {
  it("routes /positions/:id to the position page (a malformed id: no such position)", async () => {
    renderApp("/positions/" + "x");
    expect(await screen.findByText("No such position.")).toBeInTheDocument();
  });

  it("renders an offer by id", async () => {
    renderApp(`/positions/${fixtureId("book-safe")}`);
    expect(
      await screen.findByRole("heading", { name: "500 tUSDC offer" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Offer posted/)).toBeInTheDocument();
  });
});

describe("health bar (DATA-2)", () => {
  it("says when the server cannot be reached", async () => {
    server.use(http.get(`${TEST_API}/api/health`, () => HttpResponse.error()));
    renderApp("/");
    expect(
      await screen.findByText(/Can't reach the YieldLoan server/),
    ).toBeInTheDocument();
  });

  it("stays quiet when the indexer is behind the chain", async () => {
    server.use(
      http.get(`${TEST_API}/api/health`, () =>
        HttpResponse.json({
          ok: true,
          network: "devnet",
          tip: { slot: 1, time: new Date(NOW - 3_600_000).toISOString() },
        }),
      ),
    );
    renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    // Owner, 13 Dec: no banner for an indexer that is catching up; the data just updates.
    expect(screen.queryByText(/Catching up with the chain/)).toBeNull();
  });

  it("stays quiet when the backend reports the indexer stale (API-1)", async () => {
    server.use(
      http.get(`${TEST_API}/api/health`, () =>
        HttpResponse.json({
          ok: false,
          network: "devnet",
          tip: { slot: 1, time: new Date(NOW).toISOString() },
          indexer: { state: "stale", lagMs: 400_000 },
        }),
      ),
    );
    renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    // Owner, 13 Dec: no banner for an indexer that is catching up; the data just updates.
    expect(screen.queryByText(/Catching up with the chain/)).toBeNull();
  });
});
