import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithForm } from "config/tests/renderWithForm";
import LockedDateInput from "./LockedDateInput";

const WARNING = "Only change this if you know what you are doing.";

const renderLocked = (date = new Date("07/20/2021")) =>
  renderWithForm(<LockedDateInput name="date" label="Startdate" warning={WARNING} />, {
    initialValues: { date },
  });

it("Starts read-only, with a button to unlock it", () => {
  renderLocked();

  const input = screen.getByRole("textbox", { name: "Startdate" });
  expect(input.value).toBe("07/20/2021");
  expect(input).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Unlock Startdate" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Clear Startdate" })).not.toBeInTheDocument();
});

it("Has the lock on the same line as the date field", () => {
  renderLocked();

  const line = within(screen.getByTestId("date-line"));

  expect(line.getByRole("textbox", { name: "Startdate" })).toBeInTheDocument();
  expect(line.getByRole("button", { name: "Unlock Startdate" })).toBeInTheDocument();
});

it("Takes the warning away again on a second click on the lock", async () => {
  const user = userEvent.setup();
  renderLocked();

  await user.click(screen.getByRole("button", { name: "Unlock Startdate" }));
  expect(screen.getByText(WARNING)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Unlock Startdate" }));
  expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Startdate" })).toHaveAttribute("readonly");
});

it("Shows the warning before it unlocks, and stays locked on Cancel", async () => {
  const user = userEvent.setup();
  renderLocked();

  await user.click(screen.getByRole("button", { name: "Unlock Startdate" }));

  expect(screen.getByText(WARNING)).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Startdate" })).toHaveAttribute("readonly");

  await user.click(screen.getByRole("button", { name: "Cancel" }));

  expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Startdate" })).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Unlock Startdate" })).toBeInTheDocument();
});

it("Can be changed and cleared once unlocked, and locked again", async () => {
  const user = userEvent.setup();
  renderLocked();

  await user.click(screen.getByRole("button", { name: "Unlock Startdate" }));
  await user.click(screen.getByRole("button", { name: "Unlock anyway" }));

  const input = screen.getByRole("textbox", { name: "Startdate" });
  expect(input).not.toHaveAttribute("readonly");
  expect(screen.queryByText(WARNING)).not.toBeInTheDocument();

  await user.clear(input);
  await user.type(input, "01/02/2020");
  expect(input.value).toBe("01/02/2020");

  await user.click(screen.getByRole("button", { name: "Clear Startdate" }));
  expect(input.value).toBe("");
  expect(screen.getByRole("button", { name: "Clear Startdate" })).toBeDisabled();

  expect(screen.getByRole("button", { name: "Lock Startdate" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Lock Startdate" }));
  expect(screen.getByRole("textbox", { name: "Startdate" })).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Unlock Startdate" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Clear Startdate" })).not.toBeInTheDocument();
});

it("Shows a blank date as blank", () => {
  renderLocked(null);

  expect(screen.getByRole("textbox", { name: "Startdate" }).value).toBe("");
});
