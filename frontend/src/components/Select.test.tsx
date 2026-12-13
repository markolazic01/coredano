import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { placeList, Select } from "./Select";

const OPTIONS = [
  { value: "urgent", label: "Most urgent" },
  { value: "new", label: "Newest" },
  { value: "large", label: "Largest" },
] as const;
type V = (typeof OPTIONS)[number]["value"];

function Harness({ onChange }: { onChange?: (v: V) => void }) {
  const [v, setV] = useState<V>("urgent");
  return (
    <main>
      <Select<V>
        label="Sort"
        value={v}
        options={OPTIONS}
        onChange={(n) => {
          setV(n);
          onChange?.(n);
        }}
      />
      <button type="button">elsewhere</button>
    </main>
  );
}
const box = () => screen.getByRole("combobox", { name: "Sort" });

describe("Select (owner, 13 Dec: the app's own dropdown)", () => {
  it("is a combobox showing the value; a click opens the list with the value checked", async () => {
    render(<Harness />);
    expect(box()).toHaveTextContent("Most urgent");
    expect(box()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
    await userEvent.click(box());
    expect(box()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("option", { name: "Most urgent" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("picks with a click, closes and keeps focus on the trigger", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(box());
    await userEvent.click(screen.getByRole("option", { name: "Largest" }));
    expect(onChange).toHaveBeenCalledWith("large");
    expect(box()).toHaveTextContent("Largest");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box()).toHaveFocus();
  });

  it("works from the keyboard: arrows, Enter, End, type-ahead, Escape", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    box().focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("new");
    await userEvent.keyboard("{Enter}{End}{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("large");
    await userEvent.keyboard("m");
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("urgent");
    await userEvent.keyboard("{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box()).toHaveFocus();
  });

  it("does not call onChange when the current value is picked again", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(box());
    await userEvent.click(screen.getByRole("option", { name: "Most urgent" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes on a click outside", async () => {
    render(<Harness />);
    await userEvent.click(box());
    await userEvent.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("mounts the list in <main>, not next to the trigger, so a clipping card can't cut it", async () => {
    const { container } = render(<Harness />);
    await userEvent.click(box());
    expect(screen.getByRole("listbox").parentElement).toBe(
      container.querySelector("main"),
    );
  });
});

describe("placeList: the list stays in the window", () => {
  const view = { width: 400, height: 800 };
  it("sits under the trigger, as wide", () => {
    expect(
      placeList({ left: 20, top: 100, bottom: 148, width: 300 }, 120, view),
    ).toEqual({
      left: 20,
      top: 154,
      width: 300,
    });
  });
  it("flips above when there is no room below", () => {
    expect(
      placeList({ left: 20, top: 700, bottom: 748, width: 300 }, 120, view).top,
    ).toBe(574);
  });
  it("is pulled back inside the right edge", () => {
    expect(
      placeList({ left: 200, top: 0, bottom: 48, width: 300 }, 50, view).left,
    ).toBe(92);
  });
});
