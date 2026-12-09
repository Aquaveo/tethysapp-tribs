import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Cartesian2, Cartesian3, Entity, Ray, ScreenSpaceEventType } from "cesium";
import { useCesium } from "resium";

import { TWO_CELLS, TWO_CELL_IDS } from "config/tests/mocks/glbMock";
import { makeStaticMesh, makeTimeSeriesMesh, makeValueLayer } from "config/tests/mocks/meshMock";
import { GraphicsWindowVisualsContext, ProjectContext } from "react-tethys/context";
import { buildCells } from "lib/meshCells";
import { loadMesh } from "lib/meshData";
import { meshPointsToWorld, meshToWorldMatrix } from "lib/meshFrame";
import CellProbe, { HOVER_INTERVAL_MS, PENDING, UNAVAILABLE, probeLayers, shownLayers, valueText } from "./CellProbe";

jest.mock("resium", () => ({ useCesium: jest.fn() }));
jest.mock("lib/meshData", () => ({ loadMesh: jest.fn() }));

// The mouse of the map: the actions the component registers, to be called as Cesium would.
const mockHandlers = [];
jest.mock("cesium", () => {
  const actual = jest.requireActual("cesium");
  class MockHandler {
    constructor() {
      this.actions = {};
      this.destroyed = false;
      mockHandlers.push(this);
    }
    setInputAction(action, type) { this.actions[type] = action; }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }
  return { ...actual, ScreenSpaceEventHandler: MockHandler };
});

const PROJECT_ID = "project-1";
const positions = Float32Array.from(TWO_CELLS.positions);
const indices = Uint32Array.from(TWO_CELLS.indices);
const mesh = {
  positions,
  indices,
  cells: buildCells(indices, 8),
  cellIds: Float32Array.from(TWO_CELL_IDS), // cell 0 is node 17, cell 1 node 42
  texcoords: Float32Array.from(TWO_CELLS.texcoords),
};
// The same mesh from a file written before the backend wrote cell IDs
const meshWithoutIds = { ...mesh, cellIds: null };

/** A ray on the globe that comes straight down on a point of the mesh file of a dataset. */
const rayOnto = (dataset, [x, z]) => {
  const [from, to] = meshPointsToWorld([[x, 10, z], [x, 0, z]], meshToWorldMatrix(dataset.viz.origin));
  return new Ray(from, Cartesian3.subtract(to, from, new Cartesian3()));
};
const ON_CELL_0 = [0.5, 0.5]; // normalized value 0.25
const ON_CELL_1 = [1.5, 0.5]; // no value
const OFF_MESH = [9, 9];

describe("shownLayers", () => {
  const output = makeTimeSeriesMesh();
  const tin = makeStaticMesh();

  it("lists the glTF layers on the map with the variable and the file shown", () => {
    const layers = shownLayers([output, tin], [output.id], { [output.id]: "Nwt" }, Date.UTC(2004, 5, 1, 20));
    expect(layers).toHaveLength(1);
    expect(layers[0].dataset).toBe(output);
    expect(layers[0].variable.name).toBe("Nwt");
    expect(layers[0].url).toBe(output.viz.variables[1].timesteps[1].url);
    expect(layers[0].worldToMesh).toBeDefined();
  });

  it("falls back on a layer's first variable, and leaves out what is hidden or cannot be read", () => {
    expect(shownLayers([output, tin], [tin.id], {}, null).map((layer) => layer.variable.name)).toEqual(["Elevation"]);
    expect(shownLayers([output], [], {}, null)).toEqual([]);
    expect(shownLayers([output], undefined, {}, null)).toEqual([]);
    const noOrigin = { ...output, viz: { ...output.viz, origin: undefined } };
    const noVariables = { ...output, viz: { ...output.viz, variables: undefined } };
    expect(shownLayers([noOrigin, noVariables], [output.id], {}, null)).toEqual([]);
    expect(shownLayers(undefined, [output.id], {}, null)).toEqual([]);
  });
});

describe("probeLayers", () => {
  const dataset = makeTimeSeriesMesh(); // Mu: 0 .. 10
  const [layer] = shownLayers([dataset], [dataset.id], {}, null);

  beforeEach(() => {
    loadMesh.mockReset();
    loadMesh.mockResolvedValue(mesh);
  });

  it("gives the cell under the ray with its value in the variable's range", async () => {
    const hit = await probeLayers(rayOnto(dataset, ON_CELL_0), [layer], "/media/");
    expect(hit).toMatchObject({ dataset, cell: 0, cellId: 17, value: 2.5, url: layer.url });
    expect(hit.variable.name).toBe("Mu");
    expect(hit.distance).toBeCloseTo(10); // meters along the ray, from 10 above the mesh
    expect(loadMesh).toHaveBeenCalledWith(dataset.id, `/media/${layer.url}`);
  });

  it("gives a cell without a value as such, and nothing off the mesh", async () => {
    expect(await probeLayers(rayOnto(dataset, ON_CELL_1), [layer], "/media/")).toMatchObject({ cell: 1, cellId: 42, value: null });
    expect(await probeLayers(rayOnto(dataset, OFF_MESH), [layer], "/media/")).toBeNull();
    expect(await probeLayers(rayOnto(dataset, ON_CELL_0), [], "/media/")).toBeNull();
  });

  it("gives no cell ID for a mesh file written without them", async () => {
    loadMesh.mockResolvedValue(meshWithoutIds);
    expect(await probeLayers(rayOnto(dataset, ON_CELL_0), [layer], "/media/")).toMatchObject({ cell: 0, cellId: null });
  });

  it("passes over a layer whose file cannot be read and still reads the others", async () => {
    const other = makeStaticMesh();
    const [otherLayer] = shownLayers([{ ...other, viz: { ...other.viz, origin: dataset.viz.origin } }], [other.id], {}, null);
    loadMesh.mockRejectedValueOnce(new Error("HTTP 404"));
    const hit = await probeLayers(rayOnto(dataset, ON_CELL_0), [layer, otherLayer], "/media/");
    expect(hit.dataset.id).toBe(other.id);
  });
});

describe("valueText", () => {
  it("writes the value with the variable's units, or says there is none", () => {
    expect(valueText(12.3, { name: "Nwt", label: "Depth", units: "mm" })).toBe("12.30 mm");
    expect(valueText(0.004, { name: "Mu", label: "Mu", units: null })).toBe("0.0040");
    expect(valueText(null, { name: "Mu", label: "Mu", units: "mm" })).toBe("No value");
  });

  it("tells a value that is on its way and a file that cannot be read from an empty cell", () => {
    expect(valueText(PENDING, { name: "Mu", units: "mm" })).toBe("…");
    expect(valueText(UNAVAILABLE, { name: "Mu", units: "mm" })).toBe("Not available");
  });
});

describe("CellProbe", () => {
  const dataset = makeTimeSeriesMesh();
  const URL_0 = dataset.viz.variables[0].timesteps[0].url; // the file shown at the start: Mu, first time step
  const pin = (extra = {}) => ({ datasetId: dataset.id, cell: 0, cellId: 17, value: 2.5, url: URL_0, ...extra });
  let viewer;
  let target; // the point of the mesh the mouse is over

  const makeViewer = () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    return {
      container,
      scene: {
        canvas: document.createElement("canvas"),
        pick: jest.fn(() => undefined),
        primitives: { add: jest.fn((primitive) => primitive), remove: jest.fn(), isDestroyed: () => false },
      },
      camera: { getPickRay: jest.fn(() => rayOnto(dataset, target)) },
    };
  };

  const renderProbe = ({ pinnedCell = null, shown = [dataset.id], datasets = [dataset], ...visuals } = {}) => {
    const setPinnedCell = jest.fn();
    const ui = (pinned, shownIds, more = {}) => (
      <ProjectContext.Provider value={{ projectId: PROJECT_ID }}>
        <GraphicsWindowVisualsContext.Provider
          value={{
            visibleObjects: { [PROJECT_ID]: shownIds }, visibleCZMLObject: {}, meshClockTime: null,
            pinnedCell: pinned, setPinnedCell, ...visuals, ...more,
          }}
        >
          <CellProbe datasets={datasets} />
        </GraphicsWindowVisualsContext.Provider>
      </ProjectContext.Provider>
    );
    const utils = render(ui(pinnedCell, shown));
    return {
      ...utils,
      setPinnedCell,
      rerenderWith: (pinned, shownIds = shown, more = {}) => utils.rerender(ui(pinned, shownIds, more)),
    };
  };

  const mouse = () => mockHandlers[mockHandlers.length - 1];
  const move = (x = 100, y = 200) => act(() => {
    mouse().actions[ScreenSpaceEventType.MOUSE_MOVE]({ endPosition: new Cartesian2(x, y) });
  });
  const click = () => act(() => {
    mouse().actions[ScreenSpaceEventType.LEFT_CLICK]({ position: new Cartesian2(100, 200) });
  });

  beforeEach(() => {
    mockHandlers.length = 0;
    loadMesh.mockReset();
    loadMesh.mockResolvedValue(mesh);
    target = ON_CELL_0;
    viewer = makeViewer();
    useCesium.mockReturnValue({ viewer });
  });

  afterEach(() => {
    viewer.container.remove();
  });

  it("shows the value of the cell under the pointer next to it", async () => {
    renderProbe();
    move(100, 200);
    const tooltip = await screen.findByTestId("cell-probe-tooltip");
    expect(tooltip).toHaveTextContent("Cell 17 · Mu: 2.50");
    expect(tooltip).toHaveStyle({ left: "114px", top: "214px" });
    expect(viewer.container).toContainElement(tooltip);
  });

  it("leaves the cell ID out for a mesh file written without them", async () => {
    loadMesh.mockResolvedValue(meshWithoutIds);
    renderProbe();
    move();
    const tooltip = await screen.findByTestId("cell-probe-tooltip");
    expect(tooltip).toHaveTextContent(/^Mu: 2\.50$/);
  });

  it("says so when the cell has no value", async () => {
    target = ON_CELL_1;
    renderProbe();
    move();
    expect(await screen.findByTestId("cell-probe-tooltip")).toHaveTextContent("Cell 42 · Mu: No value");
  });

  it("shows nothing off the mesh, over a feature drawn on it, or once the pointer leaves the map", async () => {
    target = OFF_MESH;
    const { unmount } = renderProbe();
    move();
    await waitFor(() => expect(viewer.camera.getPickRay).toHaveBeenCalled());
    expect(screen.queryByTestId("cell-probe-tooltip")).not.toBeInTheDocument();
    unmount();

    target = ON_CELL_0;
    viewer.scene.pick.mockReturnValue({ id: new Entity() });
    const view = renderProbe();
    move();
    await waitFor(() => expect(viewer.scene.pick).toHaveBeenCalled());
    expect(screen.queryByTestId("cell-probe-tooltip")).not.toBeInTheDocument();
    view.unmount();

    viewer.scene.pick.mockReturnValue(undefined);
    renderProbe();
    move();
    await screen.findByTestId("cell-probe-tooltip");
    act(() => { viewer.scene.canvas.dispatchEvent(new Event("mouseleave")); });
    expect(screen.queryByTestId("cell-probe-tooltip")).not.toBeInTheDocument();
  });

  it("does not look at all while no mesh layer is on the map", async () => {
    renderProbe({ shown: [] });
    move();
    await waitFor(() => expect(loadMesh).not.toHaveBeenCalled());
    expect(viewer.camera.getPickRay).not.toHaveBeenCalled();
  });

  it("pins the clicked cell with its value, and lets it go on a click off the mesh", async () => {
    const { setPinnedCell } = renderProbe();
    click();
    await waitFor(() => expect(setPinnedCell).toHaveBeenCalledWith(pin()));
    target = OFF_MESH;
    click();
    await waitFor(() => expect(setPinnedCell).toHaveBeenCalledWith(null));
  });

  it("leaves the pinned cell alone when a feature is clicked", async () => {
    viewer.scene.pick.mockReturnValue({ id: new Entity() });
    const { setPinnedCell } = renderProbe({ pinnedCell: pin() });
    click();
    await waitFor(() => expect(viewer.scene.pick).toHaveBeenCalled());
    expect(setPinnedCell).not.toHaveBeenCalledWith(null);
    expect(viewer.camera.getPickRay).not.toHaveBeenCalled();
  });

  it("names the pinned cell's layer and value on the map, outlines it, and clears it from its button", async () => {
    const user = userEvent.setup();
    const { setPinnedCell } = renderProbe({ pinnedCell: pin() });
    const pinned = screen.getByTestId("cell-probe-pinned");
    expect(pinned).toHaveTextContent(`Selected cell 17 · ${dataset.name}`);
    expect(pinned).toHaveTextContent("Mu: 2.50");
    await waitFor(() => expect(viewer.scene.primitives.add).toHaveBeenCalledTimes(1));
    const outline = viewer.scene.primitives.add.mock.calls[0][0];
    expect(outline.length).toBe(1);
    expect(outline.get(0).positions).toHaveLength(5); // the four corners of the cell, closed
    await user.click(screen.getByRole("button", { name: "Clear selected cell" }));
    expect(setPinnedCell).toHaveBeenCalledWith(null);
  });

  it("names a pinned cell without an ID (from a file written without them) by its layer alone", async () => {
    renderProbe({ pinnedCell: pin({ cellId: null }) });
    expect(screen.getByTestId("cell-probe-pinned")).toHaveTextContent(`Selected cell · ${dataset.name}`);
    await waitFor(() => expect(viewer.scene.primitives.add).toHaveBeenCalledTimes(1));
  });

  it("takes the outline off the map when the cell is let go", async () => {
    const { rerenderWith } = renderProbe({ pinnedCell: pin() });
    await waitFor(() => expect(viewer.scene.primitives.add).toHaveBeenCalledTimes(1));
    rerenderWith(null);
    expect(viewer.scene.primitives.remove).toHaveBeenCalledWith(viewer.scene.primitives.add.mock.calls[0][0]);
    expect(screen.queryByTestId("cell-probe-pinned")).not.toBeInTheDocument();
  });

  // The pinned cell as the updates the component asked for leave it, starting from `state`
  const applyUpdates = (setPinnedCell, state) => setPinnedCell.mock.calls
    .filter(([arg]) => typeof arg === "function")
    .reduce((current, [updater]) => updater(current), state);

  it("brings the pinned value up to date with the file shown, showing none from another file meanwhile", async () => {
    const before = pin({ value: 9, url: "the-file-shown-before.glb" });
    const { setPinnedCell } = renderProbe({ pinnedCell: before });
    expect(screen.getByTestId("cell-probe-pinned")).toHaveTextContent("Mu: …"); // not the 9 of the other file
    const pending = setPinnedCell.mock.calls[0][0](before);
    expect(pending).toEqual({ ...before, value: PENDING });
    await waitFor(() => expect(setPinnedCell).toHaveBeenCalledTimes(2));
    expect(applyUpdates(setPinnedCell, before)).toEqual(pin());
  });

  it("leaves the pinned cell as it is when nothing changed, or when another cell was pinned meanwhile", async () => {
    const { setPinnedCell } = renderProbe({ pinnedCell: pin() });
    await waitFor(() => expect(setPinnedCell).toHaveBeenCalledTimes(2));
    const same = pin();
    expect(applyUpdates(setPinnedCell, same)).toBe(same);
    const another = pin({ cell: 1, value: 9 });
    expect(applyUpdates(setPinnedCell, another)).toBe(another);
  });

  it("says the value is not available when the file shown cannot be read, and pins without an outline", async () => {
    loadMesh.mockRejectedValue(new Error("HTTP 404"));
    const before = pin({ url: "the-file-shown-before.glb" });
    const { setPinnedCell } = renderProbe({ pinnedCell: before });
    await waitFor(() => expect(setPinnedCell).toHaveBeenCalledTimes(2));
    expect(applyUpdates(setPinnedCell, before)).toEqual(pin({ value: UNAVAILABLE }));
    expect(viewer.scene.primitives.add).not.toHaveBeenCalled();
  });

  it("reads the value under a resting pointer again when the time step shown changes", async () => {
    const { rerenderWith } = renderProbe();
    move();
    expect(await screen.findByTestId("cell-probe-tooltip")).toHaveTextContent("Mu: 2.50");
    loadMesh.mockResolvedValue({ ...mesh, texcoords: mesh.texcoords.map((x, i) => (i % 2 === 1 && i < 8 ? 0.75 : x)) });
    await new Promise((resolve) => { setTimeout(resolve, HOVER_INTERVAL_MS + 20); }); // the pause between two looks
    rerenderWith(null, [dataset.id], { meshClockTime: Date.UTC(2004, 5, 1, 10) });
    await waitFor(() => expect(screen.getByTestId("cell-probe-tooltip")).toHaveTextContent("Mu: 7.50"));
  });

  it("looks at one position at a time and takes the latest one next", async () => {
    renderProbe();
    move(100, 200);
    move(110, 200);
    move(120, 200); // while the first look is under way: only this one is looked at next
    expect(viewer.camera.getPickRay).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(viewer.camera.getPickRay).toHaveBeenCalledTimes(2));
    expect(viewer.camera.getPickRay.mock.calls[1][0]).toMatchObject({ x: 120, y: 200 });
    await waitFor(() => expect(screen.getByTestId("cell-probe-tooltip")).toHaveStyle({ left: "134px" }));
  });

  it("does not bring the tooltip back for a look that ends after the pointer left the map", async () => {
    let finish;
    loadMesh.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderProbe();
    move();
    act(() => { viewer.scene.canvas.dispatchEvent(new Event("mouseleave")); });
    await act(async () => { finish(mesh); });
    await waitFor(() => expect(loadMesh).toHaveBeenCalled());
    expect(screen.queryByTestId("cell-probe-tooltip")).not.toBeInTheDocument();
  });

  it("keeps the pinned cell when Escape is typed into a field", async () => {
    const user = userEvent.setup();
    const { setPinnedCell } = renderProbe({ pinnedCell: pin() });
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    await user.keyboard("{Escape}");
    field.remove();
    expect(setPinnedCell).not.toHaveBeenCalledWith(null);
  });

  it("lets the pinned cell go on Escape and when its layer is hidden", async () => {
    const user = userEvent.setup();
    const { setPinnedCell, rerenderWith } = renderProbe({ pinnedCell: pin() });
    await user.keyboard("{Escape}");
    expect(setPinnedCell).toHaveBeenCalledWith(null);
    setPinnedCell.mockClear();
    rerenderWith(pin(), []);
    expect(setPinnedCell).toHaveBeenCalledWith(null);
    expect(screen.queryByTestId("cell-probe-pinned")).not.toBeInTheDocument();
  });

  it("ignores layers that are not glTF meshes and stops listening when it is removed", () => {
    const { unmount } = renderProbe({ datasets: [makeValueLayer()], shown: [makeValueLayer().id] });
    move();
    expect(viewer.camera.getPickRay).not.toHaveBeenCalled();
    const handler = mouse();
    unmount();
    expect(handler.isDestroyed()).toBe(true);
  });
});
