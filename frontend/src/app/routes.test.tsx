import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it } from "vitest";
import { routes } from "./routes";

describe("routes", () => {
  it("shows Earn as coming soon", async () => {
    render(
      <RouterProvider
        router={createMemoryRouter(routes, { initialEntries: ["/earn"] })}
      />,
    );
    expect(await screen.findByText("Coming soon.")).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Main" }),
    ).toBeInTheDocument();
  });
});
