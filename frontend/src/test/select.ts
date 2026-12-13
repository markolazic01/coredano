import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** Picks an option in a components/Select dropdown, the way a person does: open, then click. */
export async function choose(name: string, option: string): Promise<void> {
  await userEvent.click(screen.getByRole("combobox", { name }));
  await userEvent.click(screen.getByRole("option", { name: option }));
}
