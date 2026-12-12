// The redesign's app shell: the sliding nav pill and the page that slides in from its side.
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fixtureId } from "../lib/api/mocks/ids";
import { setupMockServer } from "../test/msw";
import { renderApp } from "../test/render";
import { navTab, pageEnter, pageIndex } from "./Layout";

setupMockServer();

describe("page order", () => {
  it.each([
    ["/", 0, 0],
    ["/lend", 1, 1],
    ["/portfolio", 2, 2],
    ["/positions/abc", 3, 2],
    ["/nope", -1, -1],
  ])("%s is page %i under tab %i", (path, page, tab) => {
    expect(pageIndex(path)).toBe(page);
    expect(navTab(path)).toBe(tab);
  });

  it("a page enters from the side it came from", () => {
    expect(pageEnter(0, 1)).toBe("page-in-r");
    expect(pageEnter(2, 0)).toBe("page-in-l");
    expect(pageEnter(2, 3)).toBe("page-in-r");
  });

  it("no slide on first paint, the same page or an unknown one", () => {
    expect(pageEnter(null, 1)).toBe("");
    expect(pageEnter(1, 1)).toBe("");
    expect(pageEnter(-1, 1)).toBe("");
    expect(pageEnter(1, -1)).toBe("");
  });
});

const pill = () => document.querySelector<HTMLElement>(".nav-pill");
const navIndex = () =>
  screen
    .getByRole("navigation", { name: "Main" })
    .style.getPropertyValue("--i");
const page = () => document.querySelector<HTMLElement>(".page-enter");

describe("the app shell", () => {
  it.each([
    ["/app/", "/?side=borrow"],
    ["/app/lend", "/"],
  ])(
    "UC1/UC2: the hosted app at %s links home and keeps tabs under /app/",
    async (path, home) => {
      renderApp(path, { basename: "/app/" });
      await screen.findByRole("heading", { level: 1 });
      expect(
        screen.getByRole("link", { name: "YieldLoan home" }),
      ).toHaveAttribute("href", home);
      const nav = within(screen.getByRole("navigation", { name: "Main" }));
      expect(nav.getByRole("link", { name: "Borrow" })).toHaveAttribute(
        "href",
        "/app/",
      );
      expect(nav.getByRole("link", { name: "Lend" })).toHaveAttribute(
        "href",
        "/app/lend",
      );
    },
  );

  it("the logo links home; the pill sits under Borrow; no slide on first paint", async () => {
    renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    const home = screen.getByRole("link", { name: "YieldLoan home" });
    expect(home).toHaveAttribute("href", "/");
    expect(home.querySelector(".yl-logo")).not.toBeNull();
    expect(pill()).toHaveAttribute("aria-hidden", "true");
    expect(navIndex()).toBe("0");
    expect(page()?.className).toBe("page-enter");
  });

  it("going right slides the pill and the page in from the right, and back from the left", async () => {
    renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    const nav = screen.getByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("link", { name: "Portfolio" }));
    await screen.findByRole("heading", { level: 1, name: /Portfolio/ });
    expect(navIndex()).toBe("2");
    expect(page()).toHaveClass("page-in-r");
    expect(
      within(nav).getByRole("link", { name: "Portfolio" }),
    ).toHaveAttribute("aria-current", "page");
    await userEvent.click(within(nav).getByRole("link", { name: "Lend" }));
    await screen.findByRole("heading", { level: 1, name: /Lend/ });
    expect(navIndex()).toBe("1");
    expect(page()).toHaveClass("page-in-l");
  });

  it("a position keeps the pill under Portfolio", async () => {
    renderApp(`/positions/${fixtureId("lender-running")}`);
    await screen.findAllByRole("heading", { level: 1 });
    expect(navIndex()).toBe("2");
    expect(pill()).not.toBeNull();
  });

  it("an unknown path has no pill", async () => {
    renderApp("/nope");
    await screen.findByText("Nothing here.");
    expect(pill()).toBeNull();
  });
});
