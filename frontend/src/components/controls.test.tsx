// SegmentedControl, AmountInput, CountUp and Sheet: the redesign's interactive pieces.
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AmountInput } from "./AmountInput";
import { Button } from "./Button";
import { between, CountUp, easeOut } from "./CountUp";
import { SegmentedControl } from "./SegmentedControl";
import { Sheet } from "./Sheet";

function Seg({ start = "90" as string | null, disabled = false }) {
  const [v, setV] = useState<string | null>(start);
  return (
    <SegmentedControl
      label="Term"
      value={v}
      onChange={setV}
      disabled={disabled}
      options={[
        { value: "30", label: "30 d" },
        { value: "90", label: "90 d", count: 2 },
        { value: "180", label: "180 d" },
      ]}
    />
  );
}

describe("SegmentedControl", () => {
  it("is a radiogroup; the thumb sits at the choice", () => {
    const { container } = render(<Seg />);
    expect(screen.getByRole("radiogroup", { name: "Term" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "90 d 2" })).toBeChecked();
    const group = container.firstChild as HTMLElement;
    expect(group.style.getPropertyValue("--i")).toBe("1");
    expect(group.style.getPropertyValue("--n")).toBe("3");
    expect(group.querySelector(".segmented-thumb")).not.toBeNull();
  });
  it("click chooses and moves the thumb", async () => {
    const { container } = render(<Seg />);
    await userEvent.click(screen.getByRole("radio", { name: "180 d" }));
    expect(screen.getByRole("radio", { name: "180 d" })).toBeChecked();
    expect(
      (container.firstChild as HTMLElement).style.getPropertyValue("--i"),
    ).toBe("2");
  });
  it("is one tab stop; arrows, Home and End move and choose", async () => {
    render(<Seg />);
    await userEvent.tab();
    expect(screen.getByRole("radio", { name: "90 d 2" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "180 d" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "180 d" })).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}"); // wraps
    expect(screen.getByRole("radio", { name: "30 d" })).toBeChecked();
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("radio", { name: "180 d" })).toBeChecked();
    await userEvent.keyboard("{Home}");
    expect(screen.getByRole("radio", { name: "30 d" })).toBeChecked();
    await userEvent.keyboard("{End}");
    expect(screen.getByRole("radio", { name: "180 d" })).toBeChecked();
    await userEvent.keyboard("{Enter}"); // other keys do nothing
    expect(screen.getByRole("radio", { name: "180 d" })).toBeChecked();
    expect(
      screen.getAllByRole("radio").filter((r) => r.tabIndex === 0),
    ).toHaveLength(1);
  });
  it("with no choice: no thumb, the first option takes focus", async () => {
    const { container } = render(<Seg start={null} />);
    expect(container.querySelector(".segmented-thumb")).toBeNull();
    await userEvent.tab();
    expect(screen.getByRole("radio", { name: "30 d" })).toHaveFocus();
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
  });
  it("disabled options do not choose", async () => {
    render(<Seg disabled />);
    await userEvent.click(screen.getByRole("radio", { name: "30 d" }));
    expect(screen.getByRole("radio", { name: "90 d 2" })).toBeChecked();
  });
});

function Amount({
  start = "",
  max = 1_250_000_000n,
  error,
}: {
  start?: string;
  max?: bigint | null;
  error?: string | null;
}) {
  const [v, setV] = useState(start);
  return (
    <>
      <AmountInput
        label="Amount"
        value={v}
        onChange={setV}
        decimals={6}
        ticker="tUSDC"
        min={10_000_000n}
        max={max}
        hint="Wallet 1,250 tUSDC · min 10"
        error={error}
        testId="amount"
      />
      <output data-testid="plain">{v}</output>
    </>
  );
}

describe("AmountInput", () => {
  it("groups thousands as you type and keeps a plain value", async () => {
    render(<Amount />);
    const input = screen.getByRole("textbox", { name: "Amount" });
    await userEvent.type(input, "1240.5");
    expect(input).toHaveValue("1,240.5");
    expect(screen.getByTestId("plain")).toHaveTextContent("1240.5");
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).toHaveAccessibleDescription(
      /tUSDC.*Wallet 1,250 tUSDC · min 10/,
    );
  });
  it("keeps at most 6 decimals and drops letters", async () => {
    render(<Amount />);
    const input = screen.getByRole("textbox", { name: "Amount" });
    await userEvent.type(input, "12a.12345678");
    expect(screen.getByTestId("plain")).toHaveTextContent(/^12\.123456$/);
  });
  it("an untouched empty field shows the hint, not an error", () => {
    render(<Amount />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Wallet 1,250 tUSDC · min 10")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
  });
  it("below the minimum: one inline error line, the field marked invalid", async () => {
    render(<Amount />);
    const input = screen.getByRole("textbox", { name: "Amount" });
    await userEvent.type(input, "5");
    expect(screen.getByRole("alert")).toHaveTextContent("Minimum is 10 tUSDC");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(/Minimum is 10 tUSDC/);
    expect(input.parentElement).toHaveClass("yl-field--err");
  });
  it("over the wallet: says so; Max fills the balance and clears it", async () => {
    render(<Amount start="2000" />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "More than your wallet (1,250 tUSDC)",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Max, 1,250 tUSDC" }),
    );
    expect(screen.getByRole("textbox")).toHaveValue("1,250");
    expect(screen.getByTestId("plain")).toHaveTextContent(/^1250$/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("textbox")).toHaveFocus();
  });
  it("leaving an empty field asks for an amount", async () => {
    render(<Amount />);
    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an amount");
  });
  it("no wallet: no Max chip and no upper limit", async () => {
    render(<Amount max={null} />);
    expect(screen.queryByRole("button", { name: /Max/ })).toBeNull();
    await userEvent.type(screen.getByRole("textbox"), "99999");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("a screen's own message overrides the built-in rules", async () => {
    const { rerender } = render(
      <Amount start="500" error="Offers are paused" />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Offers are paused");
    rerender(<Amount start="500" error={null} />);
    await userEvent.type(screen.getByRole("textbox"), "0");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("CountUp", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("between interpolates numbers and bigints; easeOut ends at 1", () => {
    expect(between(0, 10, 0.5)).toBe(5);
    expect(between(0n, 10_000n, 0.25)).toBe(2_500n);
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
  });
  it("counts from `from` to the value; a screen reader hears only the final value", () => {
    let t = 0;
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    vi.spyOn(performance, "now").mockReturnValue(0);
    const { container } = render(
      <CountUp
        value={500}
        from={0}
        format={(v) => `${String(Math.round(v))} tUSDC`}
      />,
    );
    const [shown, sr] = Array.from(container.querySelectorAll("span span"));
    expect(sr).toHaveTextContent("500 tUSDC");
    expect(shown).toHaveTextContent("0 tUSDC");
    const run = (ms: number) => {
      t = ms;
      const cb = frames.shift();
      act(() => {
        cb?.(t);
      });
    };
    run(300);
    const mid = Number(shown?.textContent.split(" ")[0]);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(500);
    run(600);
    expect(shown).toHaveTextContent("500 tUSDC");
    expect(frames).toHaveLength(0);
  });
  it("shows the value at once under reduced motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
    }));
    const { container } = render(
      <CountUp value={7n} from={0n} format={(v) => `${String(v)} ADA`} />,
    );
    expect(container.querySelector("[aria-hidden]")).toHaveTextContent("7 ADA");
  });
  it("without `from` it shows the value at once", () => {
    const { container } = render(<CountUp value={3} format={String} />);
    expect(container.querySelector("[aria-hidden]")).toHaveTextContent("3");
  });
});

describe("Sheet", () => {
  it("is a labelled modal with a subtitle, closes on Escape and returns focus", async () => {
    const onClose = vi.fn();
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            Open
          </button>
          {open && (
            <Sheet
              title="ADA price"
              subtitle="Binance daily close, ADA/USDT"
              size="wide"
              onClose={() => {
                onClose();
                setOpen(false);
              }}
            >
              <button type="button">Inside</button>
            </Sheet>
          )}
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByRole("button", { name: "Open" });
    await userEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "ADA price" });
    expect(dialog).toHaveClass("sheet--drawer", "sheet--wide");
    expect(dialog).toHaveTextContent("Binance daily close, ADA/USDT");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });
  it("the quiet close button closes it; tab stays inside", async () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Review loan" onClose={onClose}>
        <button type="button">Sign</button>
      </Sheet>,
    );
    expect(screen.getByRole("dialog")).not.toHaveClass("sheet--wide");
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Close Review loan" }),
    );
    expect(onClose).toHaveBeenCalled();
  });
  // Found by the monkey (demo/monkey, seed 14): when the focused button inside a sheet goes away
  // (review -> signing -> done), focus falls to <body>; Escape then did nothing and the page
  // behind the scrim stayed focusable and typeable, so the sheet could disagree with the form.
  it("focus lost to the page: Escape still closes it, Tab comes back, the page behind is inert", async () => {
    const onClose = vi.fn();
    function Host() {
      const [step, setStep] = useState<"review" | "done">("review");
      return (
        <>
          <input aria-label="Amount behind" />
          <Sheet title="Borrow" onClose={onClose}>
            {step === "review" ? (
              <button
                type="button"
                onClick={() => {
                  setStep("done");
                }}
              >
                Sign
              </button>
            ) : (
              <p>Loan open.</p>
            )}
            <button type="button">Close</button>
          </Sheet>
        </>
      );
    }
    const { container } = render(<Host />);
    await userEvent.click(screen.getByRole("button", { name: "Sign" }));
    expect(document.activeElement).toBe(document.body);
    expect(container).toHaveAttribute("inert");
    await userEvent.tab();
    expect(screen.getByRole("dialog")).toContainElement(
      document.activeElement as HTMLElement,
    );
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  // Found by the monkey race (demo/monkey/race.spec.ts): the sheet shrinks when signing starts,
  // so the second click of a double click on Borrow landed on the scrim and abandoned the loan.
  it("the scrim closes on a click, not on the second click of a double click", () => {
    const onClose = vi.fn();
    render(
      <Sheet title="Borrow" onClose={onClose}>
        <p>x</p>
      </Sheet>,
    );
    const scrim = document.querySelector(".scrim");
    if (!scrim) throw new Error("no scrim");
    fireEvent.click(scrim, { detail: 2 });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(scrim, { detail: 1 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("lifts inert from the page when it closes", () => {
    const { container, unmount } = render(
      <Sheet title="Review" onClose={() => undefined}>
        <p>x</p>
      </Sheet>,
    );
    expect(container).toHaveAttribute("inert");
    unmount();
    expect(container).not.toHaveAttribute("inert");
  });
});

describe("Button", () => {
  it("acts on a click and on Enter, not on the second click of a double click", async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Borrow</Button>);
    const button = screen.getByRole("button", { name: "Borrow" });
    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 2 });
    expect(onClick).toHaveBeenCalledTimes(1);
    button.focus();
    await userEvent.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});
