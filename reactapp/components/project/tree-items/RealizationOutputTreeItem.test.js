import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { act, render, screen } from "@testing-library/react";

import { mockBackend, mockBackendAfterEach } from "config/tests/mocks/backend";
import RealizationOutputTreeItem from "./RealizationOutputTreeItem";
import { AppContext, GraphicsWindowVisualsContext, LegendsRegistryContext, ProjectContext, SidePanelContext } from "react-tethys/context";
import { DO_NOT_SET_LAYER, FRAME_OBJECT } from "constants/GraphicsWindowConstants";
import newUUID from "lib/uuid";
import { makeTimeSeriesMesh, makeValueLayer } from "config/tests/mocks/meshMock";

const vizDataset = {
  "id": "ef458c1c-e390-4196-a152-405683d9b0c9",
  "name": "Node Dynamic Output",
  "type": "dataset_resource",
  "locked": false,
  "status": null,
  "attributes": {},
  "created_by": "_staff_user",
  "date_created": "2024-07-10T20:48:18.317243",
  "description": "Node Dynamic Output for tEST.",
  "display_type_plural": "Datasets",
  "display_type_singular": "Dataset",
  "organizations": [
    {
      "id": "67984deb-e430-435c-ba0f-fae786a0440f",
      "name": "Hello World"
    }
  ],
  "public": false,
  "slug": "datasets",
  "viz": {
    "type": "czml",
    "url": [
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Mi_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/GWflx_m3-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/HFlux_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/LngRadIn_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/SoilT_oC.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/RootMoist_d-l.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Nwt_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/NetRad_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Wind_m-s.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Intercept_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Srf_Hour_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/EvpTtrs_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Qstrm_m3-s.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Runon_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Nt_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Hlev_m.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/EvpSoil_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Trnsm_m2-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/CumIntercept_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/AirT_oC.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/SkyCov_d-l.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Srf_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/EvpDryCan_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/LngRadOutW-m2_.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/NetPrecip_mm-hr.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/EvpWetCan_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/SoilMoist_d-l.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Recharge_mm-hr.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ShortAbsbVeg_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/CanStorg_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Press_Pa.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ActEvp_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Rain_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Lflux_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/PotEvp_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ShortAbsbSoi_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/RelHum_d-l.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ShrtRadIn_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/SurfT_oC.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Nf_mm.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/QpOut_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ShrtRadIn_dir_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/ShrtRadIn_dif_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/DewT_oC.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Gflux_W-m2.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/QpIn_mm-h.czml",
      "4beeb62d-ca82-476a-9257-94092c419bf2/ce1b934d-a10e-466b-bf25-fbbc644a5a18/czml/Mu_mm.czml"
    ],
    "origin": [
      -112.5841635588148,
      34.29805405819842
    ],
    "extent": [
      -124.914551,
      24.766785,
      -67.412109,
      49.15297
    ]
  },
  "dataset_type": "TRIBS_OUT_PIXEL",
  "srid": null
};

const nonVizDataset = {
  "id": "26bf8339-38fa-4940-bd5a-6d6a75c9c937",
  "name": "Time-Integrated Variable Output",
  "type": "dataset_resource",
  "locked": false,
  "status": null,
  "attributes": {},
  "created_by": "_staff_user",
  "date_created": "2024-07-10T20:48:18.256012",
  "description": "Time-Integrated Variable Output for tEST.",
  "display_type_plural": "Datasets",
  "display_type_singular": "Dataset",
  "organizations": [
    {
      "id": "67984deb-e430-435c-ba0f-fae786a0440f",
      "name": "Hello World"
    }
  ],
  "public": false,
  "slug": "datasets",
  "dataset_type": "TRIBS_OUT_TIME_INTEGRATED",
  "srid": null
};

afterEach(() => {
  mockBackendAfterEach();
});

const initAndRender = async (viz = false, disabled = false) => {
  const user = userEvent.setup();
  const { server, backend } = await mockBackend();
  const projectId = newUUID();
  const openFolders = {[projectId]: []};
  const visibleCZMLObject = {};
  const visibleSidePanel = [];
  const deleteCallback = jest.fn();
  const updateCallback = jest.fn();
  const hideObject = jest.fn();
  const revealObject = jest.fn();
  const setFramedObject = jest.fn();
  const setZoomToExtent = jest.fn();
  const showPanel = jest.fn();
  const setCZMLLayer = jest.fn();
  const setSelectedCZMLPoint = jest.fn();
  const hideSidePanel = jest.fn();
  const setProjectId = jest.fn();
  const closeFolder = jest.fn();
  const openFolder = jest.fn();

  const RealizationRender = (viz, disabled) => {
    const visibleObjects = {[projectId]: []};
    if (viz && !disabled) {
      visibleCZMLObject[vizDataset.id] =  "Mi_mm";
      if (!visibleObjects[projectId].includes(vizDataset.id)) {
        visibleObjects[projectId].push(vizDataset.id);
      }
    }

    if (viz && disabled) {
      visibleCZMLObject[vizDataset.id] = DO_NOT_SET_LAYER;
      if (visibleObjects[projectId].includes(vizDataset.id)) {
        visibleObjects[projectId] = visibleObjects[projectId].filter(id => id !== vizDataset.id);
      }
    }
    return (
      <AppContext.Provider value={{ backend: backend }}>
        <ProjectContext.Provider
          value={{
            projectId,
            setProjectId,
            openFolders,
            closeFolder,
            openFolder,
          }}
        >
          <GraphicsWindowVisualsContext.Provider
            value={{
              visibleObjects,
              hideObject,
              revealObject,
              setFramedObject,
              setZoomToExtent,
              visibleCZMLObject,
              setCZMLLayer,
              setSelectedCZMLPoint,
              activeTimeSeries: null,
              setActiveTimeSeries: jest.fn(),
              meshClockTime: null,
            }}
          >
            <SidePanelContext.Provider value={{ showPanel, hideSidePanel, visibleSidePanel }}>
              <RealizationOutputTreeItem
                dataset={viz ? vizDataset : nonVizDataset}
                onDelete={deleteCallback}
                onUpdate={updateCallback}
                realizationIndex={0}
              />
            </SidePanelContext.Provider>
          </GraphicsWindowVisualsContext.Provider>
        </ProjectContext.Provider>
      </AppContext.Provider>
    );
  };

  const { rerender } = render(RealizationRender(viz, disabled));

  return {
    user,
    rerender,
    RealizationRender,
    server,
    backend,
    deleteCallback,
    updateCallback,
    hideObject,
    revealObject,
    setCZMLLayer,
    setSelectedCZMLPoint,
    hideSidePanel,
    setFramedObject,
    setZoomToExtent,
    showPanel,
  };
}

it("Creates a tree item with an inline visibility action", async () => {
  await initAndRender(true);
  const visibilityButton = screen.getByRole("button", { name: /Visible/ });
  expect(visibilityButton).toBeInTheDocument();
});

it("Creates a tree item with frame, delete, properties, and rename actions in options menu", async () => {
  const { user } = await initAndRender(true);
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  expect(optionsButton).toBeInTheDocument();
  await user.click(optionsButton);
  const frameButton = await screen.findByRole("button", { name: /Frame/ });
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  const renameButton = await screen.findByRole("button", { name: /Rename/ });
  const propertiesButton = await screen.findByRole("button", { name: /Variable: Mi \(mm\)/ });
  expect(frameButton).toBeVisible();
  expect(deleteButton).toBeVisible();
  expect(renameButton).toBeVisible();
  expect(propertiesButton).toBeVisible();
});

it("Calls graphics toggle visibility callback and setCZMLLayer callback when visibilty button pressed", async () => {
  const { user, hideObject, revealObject, setCZMLLayer } = await initAndRender(true);
  const visibilityButton = screen.getByRole("button", { name: /Visible/ });

  await user.click(visibilityButton);
  expect(hideObject).toHaveBeenCalledWith(vizDataset.id);
  expect(setCZMLLayer).toHaveBeenCalledWith(vizDataset.id, DO_NOT_SET_LAYER);

  await user.click(visibilityButton);
  expect(revealObject).toHaveBeenCalledWith(vizDataset.id);

  const firstCZMLLayer = vizDataset.viz.url[0]
  const visibileLayerDatasetName = firstCZMLLayer.split("/").slice(-1)[0];
  const layerName = visibileLayerDatasetName.split(".").slice(0)[0];
  expect(setCZMLLayer).toHaveBeenCalledWith(vizDataset.id, layerName);
});

it("Calls graphics delete and delete callback when delete button pressed", async () => {
  const { user, deleteCallback, rerender, RealizationRender } = await initAndRender();
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  await user.click(deleteButton);

  await rerender(RealizationRender());
  const confirmDelete = screen.getByRole("button", { name: "Yes" })
  await user.click(confirmDelete);

  expect(deleteCallback).toHaveBeenCalled();
});

it("Opens and then closes the Confirm Delete modal", async () => {
  const { user, rerender, RealizationRender } = await initAndRender();
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);
  const deleteButton = await screen.findByRole("button", { name: /Delete/ });
  await user.click(deleteButton);

  await rerender(RealizationRender());
  const deleteModal = screen.getByText("Confirm Delete");
  expect(deleteModal).toBeInTheDocument();
  const confirmDelete = screen.getByRole("button", { name: "Yes" });
  expect(confirmDelete).toBeInTheDocument();
  const cancelDelete = screen.getByRole("button", { name: "No" });
  expect(cancelDelete).toBeInTheDocument();
  await user.click(cancelDelete);

  await rerender(RealizationRender());
  expect(deleteModal).not.toBeInTheDocument();
});

it("Calls graphics frame callback when frame button pressed", async () => {
  const { user, setFramedObject, setZoomToExtent } = await initAndRender(true);
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);
  const frameButton = await screen.findByRole("button", { name: /Frame/ });
  await user.click(frameButton);
  expect(setFramedObject).toHaveBeenCalledWith(vizDataset.viz.extent, FRAME_OBJECT);
  expect(setZoomToExtent).toHaveBeenCalledWith(FRAME_OBJECT);
});

it("Calls update callback when rename save button pressed", async () => {
  const { user, updateCallback } = await initAndRender();
  const optionsButton = screen.getByRole("button", { name: /Options/ });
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

it("Calls the open side panel callback when Properties button is pressed", async () => {
  const {
    user,
    setCZMLLayer,
    showPanel,
    revealObject,
    rerender,
    RealizationRender
  } = await initAndRender(true, true);
  const visibilityButton = screen.getByRole("button", { name: /Hidden/ });
  await user.click(visibilityButton);
  expect(revealObject).toHaveBeenCalledWith(vizDataset.id);

  const firstCZMLLayer = vizDataset.viz.url[0]
  const visibileLayerDatasetName = firstCZMLLayer.split("/").slice(-1)[0];
  const layerName = visibileLayerDatasetName.split(".").slice(0)[0];
  expect(setCZMLLayer).toHaveBeenCalledWith(vizDataset.id, layerName);

  await rerender(RealizationRender(true));

  const newVisibilityButton = screen.getByRole("button", { name: /Visible/ });
  expect(newVisibilityButton).toBeInTheDocument();

  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);
  const propertiesButton = await screen.findByRole("button", { name: /Variable: Mi \(mm\)/ });
  await user.click(propertiesButton);

  expect(showPanel).toHaveBeenCalledWith(`slide-panel-${vizDataset.id}`);
});

it("Will not call the open side panel callback when the dataset is disabled", async () => {
  const { user, showPanel } = await initAndRender(true, true);
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);

  const propertiesButton = await screen.findByRole("button", { name: `Variable: ${DO_NOT_SET_LAYER}` });
  await user.click(propertiesButton);

  expect(showPanel).not.toHaveBeenCalled();
});

it("Creates a tree item with details and download actions in options menu", async () => {
  const { user } = await initAndRender(true);
  const optionsButton = screen.getByRole("button", { name: /Options/ });
  await user.click(optionsButton);
  const detailsButton = await screen.findByRole("button", { name: /Details/ });
  const downloadButton = await screen.findByRole("button", { name: /Download/ });
  expect(detailsButton).toBeVisible();
  expect(downloadButton).toBeVisible();
});

// `clockDatasetId` is the dataset whose variable drives the Cesium clock: "own" for the rendered dataset.
async function renderGltfWithLegendRegistry({
  visible, selectedLayer = "Nwt", meshClockTime = null, updateCallback = jest.fn(), clockDatasetId = null,
  dataset = makeTimeSeriesMesh(),
}) {
  const { backend } = await mockBackend();
  const projectId = newUUID();
  const registerLegend = jest.fn();
  const unregisterLegend = jest.fn();
  const setActiveTimeSeries = jest.fn();
  const activeTimeSeries = clockDatasetId
    ? { datasetId: clockDatasetId === "own" ? dataset.id : clockDatasetId, variableName: "Nwt" }
    : null;
  const { unmount } = render(
    <AppContext.Provider value={{ backend, csrf: "12345" }}>
      <ProjectContext.Provider value={{ projectId, setProjectId: jest.fn(), openFolders: {}, closeFolder: jest.fn(), openFolder: jest.fn() }}>
        <GraphicsWindowVisualsContext.Provider
          value={{
            visibleObjects: { [projectId]: visible ? [dataset.id] : [] },
            hideObject: jest.fn(),
            revealObject: jest.fn(),
            setFramedObject: jest.fn(),
            setZoomToExtent: jest.fn(),
            visibleCZMLObject: { [dataset.id]: selectedLayer },
            setCZMLLayer: jest.fn(),
            setSelectedCZMLPoint: jest.fn(),
            activeTimeSeries,
            setActiveTimeSeries,
            meshClockTime,
          }}
        >
          <SidePanelContext.Provider value={{ showPanel: jest.fn(), hideSidePanel: jest.fn(), visibleSidePanel: [] }}>
            <LegendsRegistryContext.Provider value={{ registerLegend, unregisterLegend, setShowLegends: jest.fn() }}>
              <RealizationOutputTreeItem
                dataset={dataset}
                onDelete={jest.fn()}
                onUpdate={updateCallback}
                realizationIndex={1}
                realizationName="Run 1"
                outputIndex={3}
              />
            </LegendsRegistryContext.Provider>
          </SidePanelContext.Provider>
        </GraphicsWindowVisualsContext.Provider>
      </ProjectContext.Provider>
    </AppContext.Provider>
  );
  return { dataset, registerLegend, unregisterLegend, setActiveTimeSeries, unmount };
}

it("Releases the Cesium clock when the output that drives it leaves the tree (e.g. it was deleted)", async () => {
  const { setActiveTimeSeries, unmount } = await renderGltfWithLegendRegistry({ visible: true, clockDatasetId: "own" });
  setActiveTimeSeries.mockClear();
  unmount();
  expect(setActiveTimeSeries).toHaveBeenCalledTimes(1);
  expect(setActiveTimeSeries).toHaveBeenCalledWith(null);
});

it("Leaves the Cesium clock alone when another output drives it", async () => {
  const { setActiveTimeSeries, unmount } = await renderGltfWithLegendRegistry({ visible: false, clockDatasetId: newUUID() });
  setActiveTimeSeries.mockClear();
  unmount();
  expect(setActiveTimeSeries).not.toHaveBeenCalled();
});

it("Registers the legend of the selected glTF variable at the current time step, and saves a ramp chosen there", async () => {
  const updateCallback = jest.fn();
  const { dataset, registerLegend } = await renderGltfWithLegendRegistry({ visible: true, updateCallback });
  const variable = dataset.viz.variables.find((v) => v.name === "Nwt");
  expect(registerLegend).toHaveBeenCalledWith(
    dataset.id,
    expect.objectContaining({
      id: dataset.id,
      uniqueId: "Nwt",
      order: [3, 1, 3],
      realizationName: "Run 1",
      variable,
      legendUrls: [variable.timesteps[0].legend],
      subtitle: variable.timesteps[0].time,
    })
  );
  registerLegend.mock.calls.at(-1)[1].onColorRampChange("viridis");
  // Only the id and the ramp are sent; the backend merges attributes one key at a time
  expect(updateCallback).toHaveBeenCalledWith({ id: dataset.id, attributes: { color_ramp: "viridis" } });
  // The 3D column setting of node output is saved the same way
  registerLegend.mock.calls.at(-1)[1].onColumnsChange({ enabled: true, scale: 2 });
  expect(updateCallback).toHaveBeenCalledWith({
    id: dataset.id, attributes: { columns_3d: { enabled: true, scale: 2 } },
  });
  // and the color scales of its variables, all of them at once
  registerLegend.mock.calls.at(-1)[1].onColorScalesChange({ Nwt: { type: "sqrt" } });
  expect(updateCallback).toHaveBeenCalledWith({
    id: dataset.id, attributes: { color_scales: { Nwt: { type: "sqrt" } } },
  });
  // (The legend card itself is covered by LegendCard.test.js.)
});

it("Registers the legend of the time step at the mesh clock time", async () => {
  const { dataset, registerLegend } = await renderGltfWithLegendRegistry({
    visible: true,
    meshClockTime: Date.UTC(2004, 5, 1, 20), // the Nwt mock has steps at hours 0 and 20
  });
  const variable = dataset.viz.variables.find((v) => v.name === "Nwt");
  const step = variable.timesteps[1];
  expect(registerLegend).toHaveBeenLastCalledWith(dataset.id, expect.objectContaining({ legendUrls: [step.legend], subtitle: step.time }));
});

it("Does not register a legend while the output is hidden", async () => {
  const { dataset, registerLegend, unregisterLegend } = await renderGltfWithLegendRegistry({ visible: false });
  expect(registerLegend).not.toHaveBeenCalled();
  expect(unregisterLegend).toHaveBeenCalledWith(dataset.id);
});

it("Registers the first glTF variable while no layer has been picked yet (after a reload)", async () => {
  const { dataset, registerLegend } = await renderGltfWithLegendRegistry({ visible: true, selectedLayer: null }); // nothing picked yet
  const first = dataset.viz.variables[0];
  expect(registerLegend).toHaveBeenCalledWith(
    dataset.id,
    expect.objectContaining({ uniqueId: first.name, variable: first, legendUrls: [first.timesteps[0].legend] })
  );
});

it("Does not register a legend while the output has no layer selected", async () => {
  const { registerLegend } = await renderGltfWithLegendRegistry({ visible: true, selectedLayer: DO_NOT_SET_LAYER });
  expect(registerLegend).not.toHaveBeenCalled();
});

it("Registers the browser-drawn legend of a value layer, and saves a ramp chosen there", async () => {
  const updateCallback = jest.fn();
  const { dataset, registerLegend } = await renderGltfWithLegendRegistry({
    visible: true, selectedLayer: "Nwt_mm", updateCallback, dataset: makeValueLayer(),
  });
  expect(dataset.viz.legend).toEqual([]); // no legend images: the legend card draws the scale
  expect(registerLegend).toHaveBeenCalledWith(
    dataset.id,
    expect.objectContaining({ id: dataset.id, uniqueId: "Nwt_mm", realizationName: "Run 1" })
  );
  registerLegend.mock.calls.at(-1)[1].onColorRampChange("plasma");
  expect(updateCallback).toHaveBeenCalledWith({ id: dataset.id, attributes: { color_ramp: "plasma" } });
});

it("Hands the Cesium clock to a value layer when it is revealed", async () => {
  const { dataset, setActiveTimeSeries } = await renderGltfWithLegendRegistry({
    visible: false, selectedLayer: "Nwt_mm", dataset: makeValueLayer(),
  });
  setActiveTimeSeries.mockClear();
  await userEvent.setup().click(screen.getByRole("button", { name: /Hidden/ }));
  expect(setActiveTimeSeries).toHaveBeenCalledWith(
    expect.objectContaining({ datasetId: dataset.id, variableName: "Nwt_mm", start: "2004-06-01T01:00:00Z" })
  );
});


describe("a layer that is hidden and shown again", () => {
  /**
   * The output in a tree that keeps what is shown, each dataset's selected layer and the series that drives the
   * clock, as the app does. The dataset starts on its first variable (its Variables panel selects it as it
   * mounts); `pick` selects another, as the legend and the Variables panel do. `swap` puts another dataset in the
   * same place in the tree, as a deleted output or a new visualization does. `setActiveTimeSeries` tells what the
   * clock was handed.
   */
  async function renderWithLiveLayers(first, { shown = true } = {}) {
    const { backend } = await mockBackend();
    const projectId = newUUID();
    const setActiveTimeSeries = jest.fn();
    const layers = { current: null };
    let pick = null;
    let swap = null;
    const Tree = () => {
      const [dataset, setDataset] = useState(first);
      const [onMap, setOnMap] = useState(shown ? [first.id] : []);
      const [selected, setSelected] = useState(shown ? {} : { [first.id]: DO_NOT_SET_LAYER });
      const [driving, setDriving] = useState(null);
      layers.current = selected;
      pick = (name) => act(() => setSelected((previous) => ({ ...previous, [dataset.id]: name })));
      swap = (next) => act(() => setDataset(next));
      return (
        <AppContext.Provider value={{ backend, csrf: "12345" }}>
          <ProjectContext.Provider value={{ projectId, setProjectId: jest.fn(), openFolders: {}, closeFolder: jest.fn(), openFolder: jest.fn() }}>
            <GraphicsWindowVisualsContext.Provider
              value={{
                visibleObjects: { [projectId]: onMap },
                hideObject: (id) => setOnMap((ids) => ids.filter((other) => other !== id)),
                revealObject: (id) => setOnMap((ids) => [...ids, id]),
                setFramedObject: jest.fn(),
                setZoomToExtent: jest.fn(),
                visibleCZMLObject: selected,
                setCZMLLayer: (id, name) => setSelected((previous) => ({ ...previous, [id]: name })),
                setSelectedCZMLPoint: jest.fn(),
                activeTimeSeries: driving,
                setActiveTimeSeries: (series) => {
                  setActiveTimeSeries(series);
                  setDriving(series);
                },
                meshClockTime: null,
              }}
            >
              <SidePanelContext.Provider value={{ showPanel: jest.fn(), hideSidePanel: jest.fn(), visibleSidePanel: [] }}>
                <LegendsRegistryContext.Provider value={{ registerLegend: jest.fn(), unregisterLegend: jest.fn(), setShowLegends: jest.fn() }}>
                  <RealizationOutputTreeItem dataset={dataset} onDelete={jest.fn()} onUpdate={jest.fn()} realizationIndex={0} />
                </LegendsRegistryContext.Provider>
              </SidePanelContext.Provider>
            </GraphicsWindowVisualsContext.Provider>
          </ProjectContext.Provider>
        </AppContext.Provider>
      );
    };
    render(<Tree />);
    return {
      layers, setActiveTimeSeries, user: userEvent.setup(), pick: (name) => pick(name), swap: (next) => swap(next),
    };
  }

  /** The variables the clock was handed, in order. */
  const handedTheClock = (setActiveTimeSeries) => setActiveTimeSeries.mock.calls.map(([series]) => series?.variableName);

  it("comes back with the variable it showed, which alone takes the clock, not with its first one", async () => {
    const dataset = makeValueLayer(); // Nwt_mm first, then Srf_mm
    const { layers, setActiveTimeSeries, user, pick } = await renderWithLiveLayers(dataset);
    expect(layers.current[dataset.id]).toBe("Nwt_mm");
    pick("Srf_mm");
    await user.click(screen.getByRole("button", { name: /Visible/ }));
    expect(layers.current[dataset.id]).toBe(DO_NOT_SET_LAYER);
    setActiveTimeSeries.mockClear();
    await user.click(await screen.findByRole("button", { name: /Hidden/ }));
    expect(layers.current[dataset.id]).toBe("Srf_mm");
    expect(handedTheClock(setActiveTimeSeries)).toEqual(["Srf_mm"]);
  });

  it("comes back with the variable of a glTF mesh too", async () => {
    const dataset = makeTimeSeriesMesh(); // Mu first, then Nwt
    const { layers, setActiveTimeSeries, user, pick } = await renderWithLiveLayers(dataset);
    pick("Nwt");
    await user.click(screen.getByRole("button", { name: /Visible/ }));
    setActiveTimeSeries.mockClear();
    await user.click(await screen.findByRole("button", { name: /Hidden/ }));
    expect(layers.current[dataset.id]).toBe("Nwt");
    expect(handedTheClock(setActiveTimeSeries)).toEqual(["Nwt"]);
  });

  it("comes back with its first variable when the one it showed is no longer there", async () => {
    const dataset = makeValueLayer();
    const { layers, user, pick, swap } = await renderWithLiveLayers(dataset);
    pick("Srf_mm");
    await user.click(screen.getByRole("button", { name: /Visible/ }));
    // the output was visualized again, without that variable
    const variables = dataset.viz.variables.filter((variable) => variable.name !== "Srf_mm");
    swap({ ...dataset, viz: { ...dataset.viz, variables } });
    await user.click(await screen.findByRole("button", { name: /Hidden/ }));
    expect(layers.current[dataset.id]).toBe("Nwt_mm");
  });

  it("does not come back with the variable another output showed in its place in the tree", async () => {
    const dataset = makeValueLayer();
    const { layers, user, pick, swap } = await renderWithLiveLayers(dataset);
    pick("Srf_mm");
    // that output is deleted: the next one, hidden so far, moves up into its place
    const next = makeValueLayer("0c9d8e7f-6a5b-4c3d-9e2f-1a0b9c8d7e6f");
    swap(next);
    await user.click(await screen.findByRole("button", { name: /Hidden/ }));
    expect(layers.current[next.id]).toBe("Nwt_mm");
  });

  it("is shown with its first variable when it showed none before", async () => {
    const dataset = makeValueLayer();
    const { layers, user } = await renderWithLiveLayers(dataset, { shown: false });
    await user.click(screen.getByRole("button", { name: /Hidden/ }));
    expect(layers.current[dataset.id]).toBe("Nwt_mm");
  });
});

describe("a shown layer and a clock nobody drives", () => {
  it("takes the clock with its selected variable when it is already shown as the project loads", async () => {
    const { dataset, setActiveTimeSeries } = await renderGltfWithLegendRegistry({
      visible: true, selectedLayer: "Srf_mm", dataset: makeValueLayer(),
    });
    expect(setActiveTimeSeries).toHaveBeenCalledWith(
      expect.objectContaining({ datasetId: dataset.id, variableName: "Srf_mm", start: "2004-06-01T01:00:00Z" })
    );
  });

  it("takes the clock as a glTF mesh with a time series too", async () => {
    const { dataset, setActiveTimeSeries } = await renderGltfWithLegendRegistry({ visible: true, selectedLayer: "Nwt" });
    expect(setActiveTimeSeries).toHaveBeenCalledWith(expect.objectContaining({ datasetId: dataset.id, variableName: "Nwt" }));
  });

  it("leaves the clock alone while it is hidden", async () => {
    const { setActiveTimeSeries } = await renderGltfWithLegendRegistry({
      visible: false, selectedLayer: "Nwt_mm", dataset: makeValueLayer(),
    });
    expect(setActiveTimeSeries).not.toHaveBeenCalled();
  });

  it("leaves the clock alone while another layer drives it", async () => {
    const { setActiveTimeSeries } = await renderGltfWithLegendRegistry({
      visible: true, selectedLayer: "Srf_mm", dataset: makeValueLayer(), clockDatasetId: newUUID(),
    });
    // (the dataset's Variables panel hands over its first variable, Nwt_mm, as it mounts; that is not this rule)
    expect(setActiveTimeSeries).not.toHaveBeenCalledWith(expect.objectContaining({ variableName: "Srf_mm" }));
  });

  it("leaves the clock alone without a selected variable", async () => {
    const { setActiveTimeSeries } = await renderGltfWithLegendRegistry({
      visible: true, selectedLayer: DO_NOT_SET_LAYER, dataset: makeValueLayer(),
    });
    expect(setActiveTimeSeries).not.toHaveBeenCalled();
  });
});
