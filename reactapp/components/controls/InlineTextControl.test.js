import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen } from "@testing-library/react";

import InlineTextControl from "./InlineTextControl";

it("Creates a text input control.", () => {
  render(<InlineTextControl />);
  const textInput = screen.getByRole("textbox");
  expect(textInput).toBeInTheDocument();
});

it("Creates save button.", () => {
  render(<InlineTextControl />);
  const saveButton = screen.getByRole("button", { name: /^Save$/ });
  expect(saveButton).toBeInTheDocument();
});

it("Creates cancel button.", () => {
  render(<InlineTextControl />);
  const cancelButton = screen.getByRole("button", { name: /Cancel/ });
  expect(cancelButton).toBeInTheDocument();
});

it("Calls the save callback when save button after typing is pressed.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl onSave={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo");
  const saveButton = screen.getByRole("button", { name: /^Save$/ });
  await user.click(saveButton);
  expect(mockCallback).toHaveBeenCalledWith("Foo");
});

it("Calls the save callback when enter key is pressed.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl onSave={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo");
  await user.keyboard("[Enter]");
  expect(mockCallback).toHaveBeenCalledWith("Foo");
});

it("Calls the save callback when numpad enter key is pressed.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl onSave={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo");
  await user.keyboard("[NumpadEnter]");
  expect(mockCallback).toHaveBeenCalledWith("Foo");
});

it("Calls the save callback when save button is pressed with valid default value.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(
    <InlineTextControl defaultValue="Foo" pattern="\w+" onSave={mockCallback} />
  );
  const saveButton = screen.getByRole("button", { name: /^Save$/ });
  await user.click(saveButton);
  expect(mockCallback).toHaveBeenCalledWith("Foo");
});

it("Calls the cancel callback when cancel button is pressed.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl onCancel={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo");
  const cancelButton = screen.getByRole("button", { name: /Cancel/ });
  await user.click(cancelButton);
  expect(mockCallback).toHaveBeenCalled();
});

it("Calls the cancel callback when escape key is pressed.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl onCancel={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo");
  await user.keyboard("[Escape]");
  expect(mockCallback).toHaveBeenCalled();
});

it("Does not call save callback when save button is pressed and text is invalid.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(<InlineTextControl pattern="\w+" onSave={mockCallback} />);
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo$%");
  const saveButton = screen.getByRole("button", { name: /^Save$/ });
  await user.click(saveButton);
  expect(mockCallback).not.toHaveBeenCalled();
});

it("Does not call save callback when enter key is pressed and text is invalid.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(
    <InlineTextControl pattern="\w+" defaultValue="Foo" onSave={mockCallback} />
  );
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo$%");
  await user.keyboard("[Enter]");
  expect(mockCallback).not.toHaveBeenCalled();
});

it("Does not call save callback when numpad enter key is pressed and text is invalid.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(
    <InlineTextControl pattern="\w+" defaultValue="Foo" onSave={mockCallback} />
  );
  const textInput = screen.getByRole("textbox");
  await user.type(textInput, "Foo$%");
  await user.keyboard("[NumpadEnter]");
  expect(mockCallback).not.toHaveBeenCalled();
});

it("Does not call save callback when save button is pressed with invalid default value.", async () => {
  const user = userEvent.setup();
  const mockCallback = jest.fn();
  render(
    <InlineTextControl
      defaultValue="Foo$%"
      pattern="\w+"
      onSave={mockCallback}
    />
  );
  const saveButton = screen.getByRole("button", { name: /^Save$/ });
  await user.click(saveButton);
  expect(mockCallback).not.toHaveBeenCalled();
});

it("Focuses the field and selects its text when it opens.", () => {
  render(<InlineTextControl defaultValue="Foo" />);
  const textInput = screen.getByRole("textbox");
  expect(textInput).toHaveFocus();
  expect([textInput.selectionStart, textInput.selectionEnd]).toEqual([0, 3]);
});

it("Keeps the typed text when its parent re-renders with new callbacks.", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<InlineTextControl onSave={() => {}} onCancel={() => {}} />);
  await user.keyboard("Foo");
  rerender(<InlineTextControl onSave={() => {}} onCancel={() => {}} />);
  await user.keyboard("Bar");
  expect(screen.getByRole("textbox")).toHaveValue("FooBar");
});

it("Saves once on enter after its parent re-renders with new callbacks.", async () => {
  const user = userEvent.setup();
  const save = jest.fn();
  const { rerender } = render(<InlineTextControl onSave={(value) => save(value)} />);
  rerender(<InlineTextControl onSave={(value) => save(value)} />);
  rerender(<InlineTextControl onSave={(value) => save(value)} />);
  await user.keyboard("Foo[Enter]");
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith("Foo");
});

it("Does not save on the enter that confirms an input method composition.", () => {
  const onSave = jest.fn();
  render(<InlineTextControl onSave={onSave} />);
  const textInput = screen.getByRole("textbox");
  fireEvent.keyDown(textInput, { code: "Enter", key: "Enter", isComposing: true });
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.keyDown(textInput, { code: "Enter", key: "Enter" });
  expect(onSave).toHaveBeenCalledTimes(1);
});
