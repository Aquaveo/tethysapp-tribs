import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@testing-library/react";
import ModelControl from "./ModelControl";
import { serialized_project } from "config/tests/mocks/projectContext";
import { ModalContext, ProjectObjectContext } from "react-tethys/context";
import AddGenericDatasetModal from "./AddGenericDatasetModal";

const datasets = serialized_project.datasets;
const modelScenario = serialized_project.scenarios;

// The real dropdown searches spatial references over the network; a plain select is enough here.
jest.mock("../forms/SpatialDropdown", () => {
  // eslint-disable-next-line react/prop-types
  const MockSpatialDropdown = ({ onSelect, select, isDisabled }) => (
    <select
      aria-label="Spatial Reference"
      value={select}
      disabled={isDisabled}
      onChange={(e) => onSelect({ value: e.target.value, label: e.target.value })}
    >
      <option value="">None</option>
      <option value="26913">26913</option>
      <option value="32613">32613</option>
    </select>
  );
  return MockSpatialDropdown;
});

const TIN_ID = "2508e47b-e6dd-41da-9784-461049f013c3";
const withTinSrid = (srid) =>
  datasets.map((d) => (d.id === TIN_ID ? { ...d, srid: srid } : d));

jest.setTimeout(60000);
describe("Model Control", () => {
  it("Creates a modal dialog", () => {
    render(
      <ModelControl
        modelScenario={modelScenario[0]}
        datasets={datasets}
        show
      />
    );
    const modal = screen.getByRole("dialog");
    expect(modal).toBeInTheDocument();
  });

  it("Creates correct title for the modal dialog", () => {
    render(
      <ModelControl
        modelScenario={modelScenario[0]}
        datasets={datasets}
        show
      />
    );

    const modal = screen.getByRole("dialog");
    const title = screen.getByRole("heading", { name: /Model Control/ });
    expect(modal).toContainElement(title);
  });

  it("Creates close button with correct title in the modal dialog", () => {
    render(
      <ModelControl
        modelScenario={modelScenario[0]}
        datasets={datasets}
        show
      />
    );

    const modal = screen.getByRole("dialog");
    const closeButton = screen.getByRole("button", { name: /Close/ });
    expect(modal).toContainElement(closeButton);
  });

  it("Creates correct input fields in the modal dialog", () => {
    render(
      <ModelControl
        modelScenario={modelScenario[0]}
        datasets={datasets}
        show
      />
    );

    const modal = screen.getByRole("dialog");
    const nameInput = screen.getByLabelText(/RUNTIME/);
    expect(modal).toContainElement(nameInput);
  });

  it("Calls submit and close callbacks when submit button pressed.", async () => {
    const user = userEvent.setup();
    const submitCallback = jest.fn();
    const closeCallback = jest.fn();
    render(
      <ModelControl
        modelScenario={modelScenario[0]}
        datasets={datasets}
        updateScenario={submitCallback}
        onClose={closeCallback}
        show
      />
    );

    const textInput = screen.getByLabelText(/RUNTIME/);
    await user.clear(textInput);
    await user.type(textInput, "900");
    const submitButton = screen.getByRole("button", { name: /Save & Close/ });
    await user.click(submitButton);

    const pauseFor = (milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds));
    await pauseFor(500);

    expect(submitCallback).toHaveBeenCalled();
    expect(closeCallback).toHaveBeenCalled();
  });

  it("Shows the scenario's saved spatial reference system", () => {
    render(<ModelControl modelScenario={modelScenario[0]} datasets={datasets} show />);

    expect(screen.getByLabelText("Spatial Reference")).toHaveValue("26913");
  });

  it("Disables the spatial reference system when read only", () => {
    render(<ModelControl modelScenario={modelScenario[0]} datasets={datasets} readOnly show />);

    expect(screen.getByLabelText("Spatial Reference")).toBeDisabled();
  });

  it("Hides the spatial reference system when read only and not set", () => {
    const scenario = { ...modelScenario[0], attributes: { ...modelScenario[0].attributes, srid: null } };
    render(<ModelControl modelScenario={scenario} datasets={datasets} readOnly show />);

    expect(screen.queryByLabelText("Spatial Reference")).not.toBeInTheDocument();
  });

  it("Warns when the spatial reference system differs from the TIN's", async () => {
    const user = userEvent.setup();
    render(<ModelControl modelScenario={modelScenario[0]} datasets={withTinSrid("26913")} show />);

    expect(screen.queryByText(/The TIN uses/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Spatial Reference"), "32613");

    expect(screen.getByText(/The TIN uses EPSG:26913/)).toBeInTheDocument();
  });

  it("Submits a changed spatial reference system", async () => {
    const user = userEvent.setup();
    const submitCallback = jest.fn();
    render(
      <ModelControl modelScenario={modelScenario[0]} datasets={datasets} updateScenario={submitCallback} show />
    );

    await user.selectOptions(screen.getByLabelText("Spatial Reference"), "32613");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(submitCallback).toHaveBeenCalled());
    expect(submitCallback.mock.calls[0][0].attributes.srid).toBe("32613");
  });

  it("Submits STARTDATE as the time shown, with no time zone", async () => {
    const user = userEvent.setup();
    const submitCallback = jest.fn();
    const scenario = JSON.parse(JSON.stringify(modelScenario[0]));
    scenario.input_file.run_parameters.time_variables.STARTDATE = "2021-07-20T00:00:00";
    render(<ModelControl modelScenario={scenario} datasets={datasets} updateScenario={submitCallback} show />);

    // Save shows once something has changed
    await user.selectOptions(screen.getByLabelText("Spatial Reference"), "32613");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(submitCallback).toHaveBeenCalled());
    const sent = submitCallback.mock.calls[0][0];
    expect(sent.input_file.run_parameters.time_variables.STARTDATE).toBe("2021-07-20T00:00:00");
    expect(JSON.stringify(sent)).not.toMatch(/\d{2}:\d{2}:\d{2}\.\d{3}Z/);
  });

  describe("channel transmission losses", () => {
    const CARDS = {
      CHANNELCONDUCTIVITY: 1.5,
      TRANSIENTCONDUCTIVITY: 3,
      TRANSIENTTIME: 2,
      CHANNELPOROSITY: 0.4,
      CHANPOREINDEX: 0.6,
      CHANPSIB: -200,
    };

    it("Shows the six cards with the scenario's values, and the option that turns them on", () => {
      render(<ModelControl modelScenario={modelScenario[0]} datasets={datasets} show />);

      const shown = Object.fromEntries(
        Object.keys(CARDS).map((card) => [card, screen.getByLabelText(card).valueAsNumber])
      );
      expect(shown).toEqual(CARDS);
      expect(screen.getByLabelText("OPTPERCOLATION")).toBeInTheDocument();
    });

    it("Submits a changed card with the others unchanged", async () => {
      const user = userEvent.setup();
      const submitCallback = jest.fn();
      render(
        <ModelControl modelScenario={modelScenario[0]} datasets={datasets} updateScenario={submitCallback} show />
      );

      const input = screen.getByLabelText("CHANNELPOROSITY");
      await user.clear(input);
      await user.type(input, "0.35");
      await user.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(submitCallback).toHaveBeenCalled());
      expect(submitCallback.mock.calls[0][0].input_file.modes.channel_transmission_losses).toEqual({
        ...CARDS,
        CHANNELPOROSITY: 0.35,
      });
    });
  });

  it.skip("Auto Selects the new dataset type when it's added.", async () => {
    // TODO Finish this test when the backend methods are fully mocked.
    // const user = userEvent.setup();
    const submitCallback = jest.fn();
    const closeCallback = jest.fn();

    const dataObject = ""
    const setDataObject = jest.fn();
    const projectObjectLocation = "input_file.files_and_pathnames.mesh_generation.POINTFILENAME.resource_id"
    const setProjectObjectLocation = jest.fn();

    const projectObjectValue = {
      dataObject,
      setDataObject,
      projectObjectLocation,
      setProjectObjectLocation  
    }

    const setShowAddGenericDataset = jest.fn();
    const closeAddGenericDataset = jest.fn();
    const handleAddDatasetSubmit = () => setDataObject({ "12345": "input_file.files_and_pathnames.mesh_generation.POINTFILENAME.resource_id" });

    const modalContextValue = {
      setShowAddGenericDataset,
    }

    // add `const { rerender } = render()` when backend methods are fully mocked.
    render(
      <ProjectObjectContext.Provider value={projectObjectValue}>
        <ModalContext.Provider value={modalContextValue}>
          <ModelControl
            modelScenario={modelScenario[0]}
            datasets={datasets}
            updateScenario={submitCallback}
            onClose={closeCallback}
            show
          />
          <AddGenericDatasetModal
            show={setShowAddGenericDataset}
            onClose={closeAddGenericDataset}
            onSubmit={handleAddDatasetSubmit}
          />
        </ModalContext.Provider>
      </ProjectObjectContext.Provider>
    );

    // Test will go as follows:
    // 1. Find the "Files and Pathnames" tab on screen.
    // 2. Click on that tab to open it. (await)
    // 3. Find the "Upload New File" button that corresponds to the "POINTFILENAME" key
    // 4. Click that button and wait for the Generic Dataset Modal to appear. (await rerender)
    // 5. Fill out the Generic Dataset Modal so it can be submitted.
    // 6. Find and click the "Add" button. (await)
    // 7, Wait for the Generic Dataset Modal to disappear (await rerender)
    // 8. Wait for the SelectInput field to fill with the Test data from the Generic Dataset Modal form submission
  });
});