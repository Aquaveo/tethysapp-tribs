import userEvent from "@testing-library/user-event";
import { render, screen } from "@testing-library/react";

import RealizationTreeItem from "./RealizationTreeItem";
import { makeRealization } from "config/tests/mocks/realizationMock";
import { ModalContext } from "react-tethys/context";
import { serialized_project } from "config/tests/mocks/projectContext";
import { filterDatasets } from "../utils/DatasetCreation";
import { DATASET_GROUPS } from "constants/projectConstants";

function initAndRender(
  datasets = filterDatasets(serialized_project.datasets, DATASET_GROUPS.OTHER), realizationFields = {}
) {
  const user = userEvent.setup();
  const linked_datasets = serialized_project.scenarios[0].realizations[0].linked_datasets
  const realization = { ...makeRealization("Basin Tin", linked_datasets), ...realizationFields };
  const outputDatasets = datasets;
  const updateCallback = jest.fn();
  const openCallback = jest.fn();
  const deleteCallback = jest.fn();
  const updateDatasetCallback = jest.fn();
  const deleteDatasetCallback = jest.fn();
  const setRealizationCallback = jest.fn();
  const setShowRealizationModelControl = jest.fn();
  const RealizationRender = (
    <ModalContext.Provider value={{setShowRealizationModelControl}}>
      <RealizationTreeItem
        realization={realization}
        onUpdate={updateCallback}
        onDelete={deleteCallback}
        onDeleteDataset={deleteDatasetCallback}
        onUpdateDataset={updateDatasetCallback}
        outputDatasets={outputDatasets}
        openModelControl={openCallback}
        setRealizationIndex={setRealizationCallback}
        realizationIndex={0}
      />
    </ModalContext.Provider>
  )
  const { rerender } = render(RealizationRender);

  return {
    user,
    rerender,
    realization,
    RealizationRender,
    updateCallback,
    deleteCallback,
    openCallback,
    setRealizationCallback,
    setShowRealizationModelControl
  };
}

it("Creates a tree item with delete and rename actions in options menu", async () => {
  const { user } = initAndRender();
  const optionsButton = screen.getAllByRole("button", { name: /Options/ })[0];
  expect(optionsButton).toBeInTheDocument();
  await user.click(optionsButton);
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  const renameButton = await screen.findByRole("button", { name: /Rename/ });
  expect(deleteButton).toBeVisible();
  expect(renameButton).toBeVisible();
});

it("Calls delete callback when delete button pressed", async () => {
  const { user, deleteCallback, rerender, RealizationRender } = initAndRender();
  const optionsButton = screen.getAllByRole("button", { name: /Options/ })[0];
  await user.click(optionsButton);
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  await user.click(deleteButton);

  await rerender(RealizationRender);
  const confirmDelete = screen.getByRole("button", { name: "Yes" });
  await user.click(confirmDelete);

  expect(deleteCallback).toHaveBeenCalled();
});

it("Opens and then closes the Confirm Delete modal", async () => {
  const { user, rerender, RealizationRender } = initAndRender();
  const optionsButton = screen.getAllByRole("button", { name: /Options/ })[0];
  await user.click(optionsButton);
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  await user.click(deleteButton);

  await rerender(RealizationRender);
  const deleteModal = screen.getByText("Confirm Delete");
  expect(deleteModal).toBeInTheDocument();
  const confirmDelete = screen.getByRole("button", { name: "Yes" });
  expect(confirmDelete).toBeInTheDocument();
  const cancelDelete = screen.getByRole("button", { name: "No" });
  expect(cancelDelete).toBeInTheDocument();
  await user.click(cancelDelete);

  await rerender(RealizationRender);
  expect(deleteModal).not.toBeInTheDocument();
});

it("Calls update callback when rename save button pressed", async () => {
  const { user, updateCallback } = initAndRender();
  const optionsButton = screen.getAllByRole("button", { name: /Options/ })[0];
  await user.click(optionsButton);
  const renameButton = await screen.findByRole("button", { name: /Rename/ });
  await user.click(renameButton);
  const renameTextbox = await screen.findByRole("textbox");
  const renameSave = await screen.findByRole("button", { name: /^Save$/ });
  await user.clear(renameTextbox);
  await user.type(renameTextbox, "New Name");
  await user.click(renameSave);
  expect(updateCallback).toHaveBeenCalled();
  const callArg = updateCallback.mock.calls[0][0];
  expect(callArg.name).toBe("New Name");
});

it("Calls updateRealizationIndex callback when open modal button pressed", async () => {
  const { user, setRealizationCallback } = initAndRender();
  const settingsButton = screen.getByRole("button", { name: /Settings/ });
  await user.click(settingsButton);
  expect(setRealizationCallback).toHaveBeenCalled();
});

it("Navigates to the realization download_all endpoint when download button pressed", async () => {
  const originalLocation = window.location;
  delete window.location;
  window.location = { href: "" };

  const { user, realization } = initAndRender();
  const optionsButton = screen.getAllByRole("button", { name: /Options/ })[0];
  await user.click(optionsButton);
  const downloadButton = await screen.findByRole("button", { name: /Download/ });
  await user.click(downloadButton);
  expect(window.location.href).toBe(
    `/apps/tribs/realizations/${realization.id}/details/datasets/?tab_action=download_all`
  );

  window.location = originalLocation;
});

it("Lists the realization's output datasets except the hidden types", () => {
  initAndRender(serialized_project.datasets); // every dataset, the hidden types included
  for (const name of ["Basin Averaged Hydrograph File", "Qout File", "Node Dynamic Output"]) {
    expect(screen.getByText(name)).toBeInTheDocument();
  }
  expect(screen.queryByText("Control File")).not.toBeInTheDocument();
  expect(screen.queryByText("Hydrograph Runoff Types File")).not.toBeInTheDocument();
});

// The tooltip is the name and the reason on two lines: matched as it is, not with its white space collapsed
const EXACT = { normalizer: (text) => text };

describe("a realization whose upload failed", () => {
  it.each(["Error", "Failed"])("is marked with the failure icon and says why (%s)", (status) => {
    const reason = 'The output of the run in "salas.in" could not all be collected: no mesh.';
    initAndRender(undefined, { status, attributes: { upload_error: reason } });
    expect(screen.getByAltText("Upload failed")).toBeInTheDocument();
    expect(screen.queryByAltText("Realization Data")).not.toBeInTheDocument();
    expect(screen.getByTitle(`Basin Tin\nThe upload failed: ${reason}`, EXACT)).toHaveTextContent("Basin Tin");
  });

  it("is marked without a reason when none was recorded", () => {
    initAndRender(undefined, { status: "Failed", attributes: {} });
    expect(screen.getByTitle("Basin Tin\nThe upload failed.", EXACT)).toBeInTheDocument();
  });

  it.each(["Success", "Pending", null])("is not marked for the status %s", (status) => {
    initAndRender(undefined, { status });
    expect(screen.getByAltText("Realization Data")).toBeInTheDocument();
    expect(screen.queryByAltText("Upload failed")).not.toBeInTheDocument();
  });
});
