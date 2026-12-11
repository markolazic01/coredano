import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../test/render";

describe("routes", () => {
  it("shows Earn as coming soon", async () => {
    renderApp("/earn");
    expect(await screen.findByText("Coming soon.")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Main" }),
    ).toBeInTheDocument();
  });
});
