import { useState } from "react";
import PropTypes from "prop-types";
import { screen, act } from "@testing-library/react";
import { useFormContext, useWatch } from "react-hook-form";
import { renderWithForm } from "config/tests/renderWithForm";
import { ProjectObjectContext } from "react-tethys/context";

import SelectInput from "./SelectInput";
import FileSelect from "components/project/forms/FileSelect";
import { select } from "react-select-event";
import { object, string } from "yup";

const mockedOptions = [
  {value: '', label: 'Select an Option'},
  {value: '1', label: 'One'},
  {value: '2', label: 'Two'},
];

// This is to get rid of all the bogus errors.
// Even though all of the changes to the dropdown are wrapped in act
// These errors are unavoidable because of the React Select dropdown.
// This will still allow other errors to shine through.
const BOGUS_ERROR = "inside a test was not wrapped in act";
const originalWarn = console.error.bind(console.error);
beforeAll(() => {
  console.error = (msg) =>
    msg.toString().includes(BOGUS_ERROR) && originalWarn(msg);
});
afterAll(() => {
  console.error = originalWarn;
});

it("Renders a select input with given label and name and options", () => {
  renderWithForm(
    <SelectInput
      name="foo"
      label="Foo"
      options={mockedOptions}
    />
  );

  const input = screen.queryByTestId("Foo");
  expect(input).toBeVisible();
});

it("Gets initial value from form context", () => {
  const initialValues = {
    foo: "1",
  };

  renderWithForm(
    <SelectInput
      name="foo"
      label="Foo"
      options={mockedOptions}
    />,
    { initialValues }
  );

  expect(screen.queryByText('Select an option')).not.toBeInTheDocument()
  expect(screen.getByText('One')).toBeInTheDocument();
});

it("calls onChange prop with selected option value", async () => {
  const initialValues = {
    foo: "1",
  };
  renderWithForm(
    <SelectInput name="foo" label="Foo" options={mockedOptions} />,
    { initialValues, validationSchema: object() }
  );

  const dropdownElement = screen.getByLabelText("Foo");
  const selectOption = "Select an Option";
  expect(screen.queryByText(selectOption)).not.toBeInTheDocument();
  await act(() => {
    select(dropdownElement, selectOption);
  });

  expect(screen.getByText(selectOption)).toBeInTheDocument();
  expect(dropdownElement).toHaveValue("");
});

it("Does not change when readOnly", async () => {
  const initialValues = {
    foo: "1",
  };
  renderWithForm(
    <SelectInput name="foo" label="Foo" options={mockedOptions} readOnly />,
    { initialValues, validationSchema: object() }
  );

  const dropdownElement = screen.getByLabelText("Foo");
  const selectOption = "Select an Option";
  expect(screen.queryByText(selectOption)).not.toBeInTheDocument();
  await act(() => {
    select(dropdownElement, selectOption);
  });

  expect(screen.queryByText(selectOption)).not.toBeInTheDocument();
  expect(dropdownElement).toHaveValue("");
});

it("Displays error message when invalid", async () => {
  const initialValues = {
    foo: "1",
  };
  const schema = object().shape({
    foo: string().required(),
  });

  renderWithForm(
    <SelectInput name="foo" label="Foo" options={mockedOptions} />,
    { initialValues, validationSchema: schema }
  );
  const dropdownElement = screen.getByRole("combobox");
  const selectOption = "Select an Option";
  expect(screen.queryByText(selectOption)).not.toBeInTheDocument();
  await act(() => {
    select(dropdownElement, selectOption);
  });

  const error = await screen.findByText(/foo is a required field/i);
  expect(error).toBeVisible();
});

describe("selecting a dataset uploaded with the + button", () => {
  // Holds the real ProjectObjectContext state, and shows the form value and the pending location to the test.
  let context;
  const Harness = ({ children }) => {
    const [projectObjectLocation, setProjectObjectLocation] = useState("foo");
    const [dataObject, setDataObject] = useState();
    context = { setDataObject, setProjectObjectLocation };
    return (
      <ProjectObjectContext.Provider
        value={{ projectObjectLocation, setProjectObjectLocation, dataObject, setDataObject }}
      >
        {children}
        <span data-testid="location">{String(projectObjectLocation)}</span>
      </ProjectObjectContext.Provider>
    );
  };
  Harness.propTypes = { children: PropTypes.node };
  const FormValue = () => <span data-testid="value">{String(useWatch({ name: "foo" }))}</span>;

  const renderPendingUpload = () => {
    renderWithForm(
      <Harness>
        <SelectInput name="foo" label="Foo" options={mockedOptions} />
        <FormValue />
      </Harness>,
      { initialValues: { foo: "1" } }
    );
    // Clicking Add records where the new dataset goes, before the server has made it
    act(() => context.setDataObject({ "action-1": { objectLocation: "foo" } }));
  };

  it("Keeps the value and waits while the upload is processed", () => {
    renderPendingUpload();

    expect(screen.getByTestId("value")).toHaveTextContent("1");
    expect(screen.getByTestId("location")).toHaveTextContent("foo");
  });

  it("Selects the new dataset when it arrives", () => {
    renderPendingUpload();

    act(() => context.setDataObject((prev) => (
      { ...prev, "action-1": { ...prev["action-1"], id: "2" } }
    )));

    expect(screen.getByTestId("value")).toHaveTextContent("2");
    expect(screen.getByText("Two")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("null");
  });

  it("Selects a second upload, after one that failed and one that was selected", () => {
    renderPendingUpload();
    act(() => context.setDataObject((prev) => (
      { ...prev, "action-1": { ...prev["action-1"], id: "2" } }
    )));
    // Then two more uploads to the same field: the first fails (never gets an id), the second arrives
    act(() => context.setProjectObjectLocation("foo"));
    act(() => context.setDataObject((prev) => ({ ...prev, "action-2": { objectLocation: "foo" } })));
    act(() => context.setDataObject((prev) => ({ ...prev, "action-3": { objectLocation: "foo" } })));

    expect(screen.getByTestId("value")).toHaveTextContent("2");
    expect(screen.getByTestId("location")).toHaveTextContent("foo");

    act(() => context.setDataObject((prev) => (
      { ...prev, "action-3": { ...prev["action-3"], id: "1" } }
    )));

    expect(screen.getByTestId("value")).toHaveTextContent("1");
    expect(screen.getByTestId("location")).toHaveTextContent("null");
  });
  it("Does not select an earlier upload when + is clicked again on its field", () => {
    renderWithForm(
      <Harness>
        <FileSelect label="Foo" selectOptions={{ name: "foo", options: mockedOptions }} />
        <FormValue />
      </Harness>,
      { initialValues: { foo: "1" } }
    );
    // An upload to foo, then + on another field before it arrives
    act(() => context.setDataObject({ "action-1": { objectLocation: "foo" } }));
    act(() => context.setProjectObjectLocation("bar"));
    act(() => context.setDataObject((prev) => (
      { ...prev, "action-1": { ...prev["action-1"], id: "2" } }
    )));

    // + on foo again: the earlier upload is not picked up
    act(() => screen.getByTitle("Upload New File").click());

    expect(screen.getByTestId("value")).toHaveTextContent("1");
    expect(screen.getByTestId("location")).toHaveTextContent("foo");
  });
});

describe("a field with no value", () => {
  // Empties the field as the form does when it is reset or loads another scenario
  const EmptyButton = () => {
    const { setValue } = useFormContext();
    return <button type="button" onClick={() => setValue("foo", null)}>Empty the field</button>;
  };

  it("Shows the empty option when the value is null", () => {
    renderWithForm(
      <SelectInput name="foo" label="Foo" options={mockedOptions} />,
      { initialValues: { foo: null } }
    );

    expect(screen.getByText("Select an Option")).toBeInTheDocument();
  });

  it("Shows the empty option, not the option picked before, once the form empties the field", async () => {
    renderWithForm(
      <>
        <SelectInput name="foo" label="Foo" options={mockedOptions} />
        <EmptyButton />
      </>,
      { initialValues: { foo: "1" } }
    );
    await act(() => {
      select(screen.getByLabelText("Foo"), "Two");
    });
    expect(screen.getByText("Two")).toBeInTheDocument();

    act(() => screen.getByText("Empty the field").click());

    expect(screen.queryByText("Two")).not.toBeInTheDocument();
    expect(screen.getByText("Select an Option")).toBeInTheDocument();
  });

  it("Shows no option when the options have no empty one", async () => {
    const options = mockedOptions.slice(1);
    renderWithForm(
      <>
        <SelectInput name="foo" label="Foo" options={options} />
        <EmptyButton />
      </>,
      { initialValues: { foo: "1" } }
    );
    await act(() => {
      select(screen.getByLabelText("Foo"), "Two");
    });

    act(() => screen.getByText("Empty the field").click());

    expect(screen.queryByText("One")).not.toBeInTheDocument();
    expect(screen.queryByText("Two")).not.toBeInTheDocument();
  });
});

it("Raises an error if id or name props not given", () => {
  const mockError = jest.spyOn(console, "error").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});
  expect(() => {
    renderWithForm(
      <SelectInput
        label="Foo"
        options={mockedOptions}
      />
    );
  }).toThrow();
  expect(mockError.mock.calls[0][2]).toBe(
    'One of the props "id" or "name" was not specified in "SelectInput"'
  );
  jest.restoreAllMocks();
});
