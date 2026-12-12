import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { DepsProvider } from "../app/deps";
import { useAdaHistory } from "../app/useAdaHistory";
import type { AdaHistory } from "../lib/adaHistory";
import { TEST_ADA_HISTORY } from "../test/adaHistory";
import { testDeps } from "../test/render";
import { PriceChart } from "./PriceChart";

const last = TEST_ADA_HISTORY.points.at(-1);
const lastText = `$${(last?.[1] ?? 0).toFixed(4)}`;

describe("PriceChart", () => {
  it("opens on 1Y with the latest close marked and the source named", () => {
    const { container } = render(
      <PriceChart
        history={TEST_ADA_HISTORY}
        note="Preprod uses a fixed price"
      />,
    );
    expect(screen.getByRole("radio", { name: "1Y" })).toBeChecked();
    expect(
      screen.getByText(`Latest close ${lastText} · 12 Dec 2026`),
    ).toBeVisible();
    expect(screen.getByText("Binance daily close, ADA/USDT")).toBeVisible();
    expect(screen.getByText("Preprod uses a fixed price")).toBeVisible();
    expect(container.querySelector("circle.now")).not.toBeNull();
    expect(container.querySelectorAll("line.gl")).toHaveLength(4);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "364");
  });

  it("each range shows its own slice and change", async () => {
    render(<PriceChart history={TEST_ADA_HISTORY} />);
    await userEvent.click(screen.getByRole("radio", { name: "30D" }));
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "29");
    expect(screen.getByText(/over 30 days/)).toBeVisible();
    await userEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuemax", "399");
    expect(screen.getByText(/over all time/)).toBeVisible();
    expect(screen.getAllByText("2026").length).toBeGreaterThan(0); // year ticks
  });

  it("the keyboard reads each close: arrows, Page keys, Home, End, Escape", async () => {
    render(<PriceChart history={TEST_ADA_HISTORY} initialRange="30D" />);
    const chart = screen.getByRole("slider", { name: /ADA price, 30D/ });
    chart.focus();
    expect(chart).toHaveAttribute("aria-valuenow", "29");
    await userEvent.keyboard("{ArrowLeft}");
    expect(chart).toHaveAttribute("aria-valuenow", "28");
    expect(chart).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/on 11 Dec 2026/),
    );
    await userEvent.keyboard("{PageDown}");
    expect(chart).toHaveAttribute("aria-valuenow", "21");
    await userEvent.keyboard("{Home}");
    expect(chart).toHaveAttribute("aria-valuenow", "0");
    await userEvent.keyboard("{ArrowLeft}"); // clamps
    expect(chart).toHaveAttribute("aria-valuenow", "0");
    await userEvent.keyboard("{PageUp}{ArrowRight}{ArrowUp}{ArrowDown}");
    expect(chart).toHaveAttribute("aria-valuenow", "8");
    await userEvent.keyboard("{End}");
    expect(chart).toHaveAttribute("aria-valuenow", "29");
    await userEvent.keyboard("{Escape}");
    expect(document.querySelector(".yl-ctip")).toBeNull();
    await userEvent.keyboard("a");
    expect(chart).toHaveAttribute("aria-valuenow", "29");
  });

  it("the crosshair snaps to the nearest close under the pointer", () => {
    const { container } = render(
      <PriceChart history={TEST_ADA_HISTORY} initialRange="30D" />,
    );
    const chart = screen.getByRole("slider");
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue({
      left: 0,
      width: 616,
      top: 0,
      height: 280,
      right: 616,
      bottom: 280,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerMove(chart, { clientX: 0 });
    expect(container.querySelector("line.xh")).not.toBeNull();
    expect(chart).toHaveAttribute("aria-valuenow", "0");
    expect(container.querySelector(".yl-ctip")).toHaveTextContent(
      "13 Nov 2026",
    );
    fireEvent.pointerMove(chart, { clientX: 560 });
    expect(chart).toHaveAttribute("aria-valuenow", "29");
    fireEvent.pointerLeave(chart);
    expect(container.querySelector("line.xh")).toBeNull();
  });

  it("has a sampled table for screen readers and no axe violations", async () => {
    render(
      <main>
        <h1>Price</h1>
        <PriceChart history={TEST_ADA_HISTORY} />
      </main>,
    );
    const table = screen.getByRole("table", {
      name: /ADA daily close, 1 year/,
    });
    expect(table.querySelectorAll("tbody tr")).toHaveLength(12);
    const r = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false } },
      resultTypes: ["violations"],
    });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });

  it("renders nothing for an empty history", () => {
    const { container } = render(
      <PriceChart history={{ source: "s", points: [] }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

function Probe() {
  const h = useAdaHistory();
  if (h.state === "loading") return <p>loading</p>;
  if (h.state === "error")
    return (
      <button type="button" onClick={h.retry}>
        retry
      </button>
    );
  return <p>{h.data.points.length} closes</p>;
}

describe("useAdaHistory", () => {
  it("loads once through the injected loader and shares it", async () => {
    const loader = vi.fn(() => Promise.resolve(TEST_ADA_HISTORY));
    render(
      <DepsProvider deps={testDeps({ adaHistory: loader })}>
        <Probe />
        <Probe />
      </DepsProvider>,
    );
    expect(await screen.findAllByText("400 closes")).toHaveLength(2);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("a failed load offers a retry that loads again", async () => {
    let calls = 0;
    const loader = vi.fn((): Promise<AdaHistory> =>
      ++calls === 1
        ? Promise.reject(new Error("offline"))
        : Promise.resolve(TEST_ADA_HISTORY),
    );
    render(
      <DepsProvider deps={testDeps({ adaHistory: loader })}>
        <Probe />
      </DepsProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "retry" }));
    await waitFor(() => {
      expect(screen.getByText("400 closes")).toBeVisible();
    });
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
