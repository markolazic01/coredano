import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { InfoTooltip } from "./InfoTooltip";
import { Facts, WarnLine } from "./ui";

describe("InfoTip (owner decision, 12 Dec: explanations in a tip, not inline)", () => {
  it("is a labelled button whose explanation is its accessible description", () => {
    render(
      <InfoTooltip label="Risk">Covered unless ADA falls a lot.</InfoTooltip>,
    );
    const btn = screen.getByRole("button", { name: "About Risk" });
    expect(btn).toHaveAccessibleDescription("Covered unless ADA falls a lot.");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("opens on keyboard focus and closes on Escape without closing what is around it", async () => {
    // The sheet listens on its own node (components/Sheet.tsx): a tip's Escape must not reach it.
    const outer = vi.fn();
    const { container } = render(
      <InfoTooltip label="Risk">Details.</InfoTooltip>,
    );
    container.addEventListener("keydown", (e) => {
      if (e.key === "Escape") outer();
    });
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "About Risk" })).toHaveFocus();
    expect(screen.getByRole("tooltip")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(outer).not.toHaveBeenCalled();
    // A second Escape, with the tip closed, reaches the sheet.
    await userEvent.keyboard("{Escape}");
    expect(outer).toHaveBeenCalledOnce();
  });

  it("opens on hover and on tap, and stays open on a click after hover", async () => {
    render(<InfoTooltip label="Term">Ninety days.</InfoTooltip>);
    const btn = screen.getByRole("button", { name: "About Term" });
    await userEvent.hover(btn);
    expect(screen.getByRole("tooltip")).toBeVisible();
    await userEvent.click(btn);
    expect(screen.getByRole("tooltip")).toBeVisible();
    await userEvent.unhover(btn);
    await userEvent.click(document.body);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("Facts", () => {
  it("renders label / value rows, a tip only where one is given", () => {
    render(
      <Facts
        label="Summary"
        rows={[
          { label: "You lock", value: "1,389 ADA" },
          { label: "Interest", value: "None", tip: "No interest is paid." },
        ]}
      />,
    );
    const list = screen.getByLabelText("Summary");
    expect(
      screen.getAllByRole("term").map((t) => t.firstChild?.textContent),
    ).toEqual(["You lock", "Interest"]);
    expect(screen.getAllByRole("definition").map((d) => d.textContent)).toEqual(
      ["1,389 ADA", "None"],
    );
    expect(list.querySelectorAll("button")).toHaveLength(1);
  });

  it("renders nothing for no rows", () => {
    const { container } = render(<Facts rows={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("WarnLine", () => {
  it("one short line, with its details in a tip", () => {
    render(
      <WarnLine
        text="Miss the window and the ADA goes to the lender."
        tip="After the grace period the lender may claim the ADA."
      />,
    );
    expect(
      screen.getByText("Miss the window and the ADA goes to the lender."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "About this warning" }),
    ).toHaveAccessibleDescription(/lender may claim/);
  });
});
