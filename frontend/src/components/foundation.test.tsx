// The redesign's small shared components: Card, LabelValue(s), InfoTooltip, Button, Chip,
// RiskMeter, Ribbon, Logo, Sparkline, ConfirmMoment; and axe on all of them together.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { Button, CloseButton } from "./Button";
import { Card } from "./Card";
import { Dot, FilterChip, StatusChip } from "./Chip";
import { ConfirmMoment } from "./ConfirmMoment";
import { InfoTooltip, placeTip } from "./InfoTooltip";
import { LabelValue, LabelValues } from "./LabelValue";
import { Logo, LogoMark } from "./Logo";
import { Ribbon } from "./Ribbon";
import { RIBBON_PATHS } from "./ribbonPaths";
import { RiskMeter, riskLevel } from "./RiskMeter";
import { Sparkline } from "./Sparkline";

const risk = (label: "safe" | "balanced" | "aggressive") => ({
  label,
  defaultPct: 1,
  lossPa: 0.1,
  fallCoveredPct: 60,
  worstFallPct: 50,
});

describe("Card", () => {
  it("is a porcelain section by default, with lift and raised on request", () => {
    render(
      <Card aria-label="Offers" lift raised>
        x
      </Card>,
    );
    const c = screen.getByRole("region", { name: "Offers" });
    expect(c.tagName).toBe("SECTION");
    expect(c).toHaveClass("yl-card", "yl-card--lift", "yl-card--raised");
  });
  it("renders as another tag, plain by default", () => {
    render(
      <Card as="aside" aria-label="Your wallet">
        x
      </Card>,
    );
    const c = screen.getByRole("complementary", { name: "Your wallet" });
    expect(c).toHaveClass("yl-card");
    expect(c).not.toHaveClass("yl-card--lift");
  });
});

describe("LabelValue(s)", () => {
  it("renders label / value rows in a named list with a tip and a test id", () => {
    render(
      <LabelValues
        label="Loan"
        closed
        rows={[
          { label: "You lock", value: "1,667 ADA", testId: "lock" },
          { label: "Max borrow", value: "756 tUSDC", tip: "At 250%." },
          { label: "Rewards", value: "12 ADA", tone: "accent" },
        ]}
      />,
    );
    const list = screen.getByTestId("lock").closest("dl");
    expect(list).toHaveAttribute("aria-label", "Loan");
    expect(list).toHaveClass("yl-kvs--closed");
    expect(screen.getByTestId("lock")).toHaveTextContent("You lock1,667 ADA");
    expect(
      screen.getByRole("button", { name: "About Max borrow" }),
    ).toBeVisible();
    expect(screen.getByText("12 ADA")).toHaveClass("yl-kv--accent");
  });
  it("renders nothing for no rows", () => {
    const { container } = render(<LabelValues rows={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("a single row has no tip unless given one", () => {
    render(
      <dl>
        <LabelValue label="Term" value="90 days" />
      </dl>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("InfoTooltip", () => {
  it("opens on focus as the button's description, closes on Escape and blur", async () => {
    render(
      <InfoTooltip label="the window">Repay any time in 7 days.</InfoTooltip>,
    );
    const btn = screen.getByRole("button", { name: "About the window" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    await userEvent.tab();
    expect(btn).toHaveFocus();
    expect(screen.getByRole("tooltip")).toBeVisible();
    expect(btn).toHaveAccessibleDescription("Repay any time in 7 days.");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
    await userEvent.click(btn);
    expect(screen.getByRole("tooltip")).toBeVisible();
    fireEvent.blur(btn);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
  it("opens on hover, rendered on the page body so no card clips it", async () => {
    const { container } = render(
      <InfoTooltip label="x" align="end">
        Text
      </InfoTooltip>,
    );
    expect(screen.queryByRole("tooltip")).toBeNull();
    await userEvent.hover(screen.getByRole("button"));
    expect(screen.getByRole("tooltip")).toBeVisible();
    // Not inside the (i)'s own wrapper: a card that clips its overflow can't cut it off.
    expect(container.querySelector(".tip [role=tooltip]")).toBeNull();
    await userEvent.unhover(screen.getByRole("button"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("Button", () => {
  it("is quiet by default and primary or ink on request", () => {
    render(
      <>
        <Button>Done</Button>
        <Button importance="primary" wide>
          Repay
        </Button>
        <Button importance="ink" size="sm">
          Claim the ADA
        </Button>
      </>,
    );
    expect(screen.getByRole("button", { name: "Done" })).toHaveClass(
      "yl-btn--quiet",
    );
    expect(screen.getByRole("button", { name: "Repay" })).toHaveClass(
      "yl-btn--primary",
      "yl-btn--wide",
    );
    expect(screen.getByRole("button", { name: "Claim the ADA" })).toHaveClass(
      "yl-btn--ink",
      "yl-btn--sm",
    );
  });
  it("disabled with a reason shows the reason and does not click", async () => {
    const onClick = vi.fn();
    render(
      <Button
        importance="primary"
        disabledReason="Not enough tUSDC"
        onClick={onClick}
      >
        Post offer
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Not enough tUSDC" });
    expect(b).toBeDisabled();
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it("busy says it is waiting for the wallet; otherwise it clicks", async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button importance="primary" busy onClick={onClick}>
        Sign and borrow
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Waiting for wallet…" });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("aria-busy", "true");
    rerender(
      <Button importance="primary" disabledReason={null} onClick={onClick}>
        Sign and borrow
      </Button>,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Sign and borrow" }),
    );
    expect(onClick).toHaveBeenCalledTimes(1);
  });
  it("CloseButton is a named icon button", async () => {
    const onClick = vi.fn();
    render(<CloseButton label="Close Review loan" onClick={onClick} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Close Review loan" }),
    );
    expect(onClick).toHaveBeenCalled();
  });
});

describe("Chips", () => {
  it("a status chip carries its word and tone", () => {
    render(<StatusChip tone="repay">Repay open</StatusChip>);
    expect(screen.getByText("Repay open")).toHaveClass(
      "yl-chip",
      "yl-chip--repay",
    );
  });
  it("a filter chip is a toggle button with a count", async () => {
    const onClick = vi.fn();
    render(
      <FilterChip pressed={false} count={3} onClick={onClick}>
        Active
      </FilterChip>,
    );
    const b = screen.getByRole("button", { name: "Active 3" });
    expect(b).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(b);
    expect(onClick).toHaveBeenCalled();
  });
  it("a pressed filter chip without a count", () => {
    render(
      <FilterChip pressed onClick={() => undefined}>
        All
      </FilterChip>,
    );
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
  it("the dot is decorative", () => {
    const { container } = render(<Dot />);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
});

describe("RiskMeter", () => {
  it.each([
    ["safe", 1, "Safe"],
    ["balanced", 2, "Balanced"],
    ["aggressive", 3, "Aggressive"],
  ] as const)("%s fills %i bars and says %s", (label, level, word) => {
    const { container } = render(<RiskMeter risk={risk(label)} />);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveTextContent(word);
    expect(el).toHaveAttribute("data-level", String(level));
    expect(el.querySelectorAll("i")).toHaveLength(3);
    expect(riskLevel(risk(label))).toBe(level);
  });
  it("custom terms fill none", () => {
    const { container } = render(<RiskMeter risk={null} />);
    expect(container.firstChild).toHaveTextContent("Custom terms");
    expect(container.firstChild).toHaveAttribute("data-level", "0");
  });
});

describe("Ribbon and logo", () => {
  it("the ribbon has nine strands and no light loop by default", () => {
    render(<Ribbon />);
    const svg = screen.getByTestId("ribbon");
    expect(RIBBON_PATHS).toHaveLength(9);
    expect(svg.querySelectorAll(".yl-ribbon-base path")).toHaveLength(9);
    expect(svg.querySelector(".yl-ribbon-flow")).toBeNull();
    expect(svg).toHaveAttribute("aria-hidden", "true");
  });
  it("flow adds the light loop over the same nine strands", () => {
    render(<Ribbon flow height={80} />);
    const svg = screen.getByTestId("ribbon");
    expect(svg).toHaveClass("yl-ribbon--flow");
    expect(svg.querySelectorAll(".yl-ribbon-flow path")).toHaveLength(9);
  });
  it("the logo keeps the brand proportions and is decorative", () => {
    const { container } = render(
      <>
        <Logo />
        <LogoMark />
      </>,
    );
    const [logo, mark] = Array.from(container.querySelectorAll("svg"));
    expect(logo).toHaveAttribute(
      "width",
      String(Math.round((27 * 1145) / 200)),
    );
    expect(logo).toHaveAttribute("aria-hidden", "true");
    expect(mark?.querySelectorAll("path")).toHaveLength(9);
  });
});

describe("Sparkline", () => {
  it("draws one path, decorative", () => {
    const { container } = render(<Sparkline closes={[1, 2, 1.5]} />);
    expect(container.querySelectorAll("path")).toHaveLength(1);
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });
  it("draws nothing for fewer than two closes", () => {
    const { container } = render(<Sparkline closes={[1]} />);
    expect(container.querySelector("path")).toBeNull();
  });
});

describe("ConfirmMoment", () => {
  it("announces the title with its detail and rows", () => {
    render(
      <ConfirmMoment title="Loan confirmed" detail="On chain" testId="done">
        <LabelValues rows={[{ label: "You received", value: "500 tUSDC" }]} />
      </ConfirmMoment>,
    );
    const s = screen.getByRole("status");
    expect(s).toHaveAttribute("data-testid", "done");
    expect(
      within(s).getByRole("heading", { name: "Loan confirmed" }),
    ).toBeVisible();
    expect(s).toHaveTextContent("On chain");
    expect(s).toHaveTextContent("500 tUSDC");
    expect(within(s).getByTestId("ribbon")).toBeInTheDocument();
  });
  it("needs only a title", () => {
    render(<ConfirmMoment title="Repaid" />);
    expect(screen.getByRole("status")).toHaveTextContent("Repaid");
  });
});

describe("axe: the shared components together", () => {
  it("has no violations", async () => {
    render(
      <main>
        <h1>Gallery</h1>
        <Card aria-label="Card">
          <LabelValues
            label="Facts"
            rows={[{ label: "Max borrow", value: "756", tip: "Why." }]}
          />
          <RiskMeter risk={risk("balanced")} />
          <StatusChip tone="claim">Claimable</StatusChip>
          <FilterChip pressed onClick={() => undefined} count={2}>
            Offers
          </FilterChip>
          <Button importance="primary">Repay</Button>
          <Button disabledReason="Enter an amount">Post</Button>
          <CloseButton label="Close" onClick={() => undefined} />
          <Ribbon flow />
          <Sparkline closes={[1, 2]} />
          <Logo />
        </Card>
        <section aria-labelledby="sheet-title">
          <h2 id="sheet-title">Review loan</h2>
          <ConfirmMoment title="Done" />
        </section>
      </main>,
    );
    const r = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
      resultTypes: ["violations"],
    });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("placeTip: the tip always stays inside the window", () => {
  const view = { width: 400, height: 800 };
  const tip = { width: 260, height: 60 };
  it("opens below the (i), aligned to its left", () => {
    expect(
      placeTip(
        { left: 100, right: 120, top: 100, bottom: 120 },
        tip,
        view,
        "start",
      ),
    ).toEqual({ left: 90, top: 128 });
  });
  it("is pushed back inside when it would run off the left or right edge", () => {
    expect(
      placeTip({ left: 2, right: 22, top: 0, bottom: 20 }, tip, view, "end")
        .left,
    ).toBe(8);
    expect(
      placeTip(
        { left: 380, right: 400, top: 0, bottom: 20 },
        tip,
        view,
        "start",
      ).left,
    ).toBe(132);
  });
  it("flips above when there is no room below", () => {
    expect(
      placeTip(
        { left: 100, right: 120, top: 760, bottom: 780 },
        tip,
        view,
        "start",
      ).top,
    ).toBe(692);
  });
});
