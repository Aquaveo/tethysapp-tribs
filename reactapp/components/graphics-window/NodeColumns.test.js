import { act, render, waitFor } from "@testing-library/react";
import { Cartesian3, Event, Matrix4, SceneMode, sampleTerrainMostDetailed } from "cesium";
import { useCesium } from "resium";

import { makeLayerValues, makeValueLayer } from "config/tests/mocks/meshMock";
import NodeColumns from "./NodeColumns";

jest.mock("resium", () => ({ useCesium: jest.fn() }));
jest.mock("cesium", () => ({ ...jest.requireActual("cesium"), sampleTerrainMostDetailed: jest.fn() }));

const dataset = makeValueLayer();
const variable = dataset.viz.variables[0]; // Nwt_mm, 0..100
const values = makeLayerValues(dataset.id); // point_42: 0, 50, 100; point_1656: 100, null, 0
// The nodes are 0.1 degrees of latitude (11.1 km) apart: columns 111 m in radius, 1668 m tall at the maximum and
// 33 m (the stub) at the minimum
const NODES = { 42: [-106.5, 34.3], 1656: [-106.5, 34.4] };
const GROUND = { 42: 1500, 1656: 1800 };
const FULL_HEIGHT = 1667.9;
const STUB = 33.4;
const GRAY = [160, 160, 160, 255];

function makeDataSource() {
  const entities = Object.entries(NODES).map(([node, [longitude, latitude]]) => ({
    id: `point_${node} [${dataset.id}]`,
    point: {},
    position: { getValue: () => Cartesian3.fromDegrees(longitude, latitude, 20) },
  }));
  return { entities: { values: [...entities, { id: "document-extra" }] } };
}

function makeScene(overrides = {}) {
  const added = [];
  return {
    added,
    mode: SceneMode.SCENE3D,
    morphStart: new Event(),
    morphComplete: new Event(),
    terrainProviderChanged: new Event(),
    terrainProvider: { availability: {} },
    globe: { getHeight: () => 7 },
    primitives: {
      add: (primitive) => added.push(primitive),
      remove: (primitive) => added.splice(added.indexOf(primitive), 1),
    },
    requestRender: jest.fn(),
    isDestroyed: () => false,
    ...overrides,
  };
}

const heightOf = (primitive) => Matrix4.getScale(primitive.modelMatrix, new Cartesian3()).z;
const radiusOf = (primitive) => Matrix4.getScale(primitive.modelMatrix, new Cartesian3()).x;
const centerOf = (primitive) => Matrix4.getTranslation(primitive.modelMatrix, new Cartesian3());
const colorOf = (primitive) => primitive.appearance.material.uniforms.color.toBytes();

async function renderColumns(props = {}, scene = makeScene()) {
  useCesium.mockReturnValue({ scene });
  const dataSource = makeDataSource();
  const defaults = { dataSource, values, row: 0, rampName: "white_blue", colorScale: variable, scale: 1, show: true };
  const utils = render(<NodeColumns {...defaults} {...props} />);
  // the columns are built once the terrain under them has been read
  await act(async () => {
    await Promise.resolve();
  });
  // until the columns are on the map and have their sizes
  await waitFor(() => expect(scene.added).toHaveLength(2));
  await waitFor(() => expect(scene.requestRender).toHaveBeenCalled());
  return {
    ...utils,
    scene,
    dataSource,
    columns: scene.added,
    rerenderWith: (next) => utils.rerender(<NodeColumns {...defaults} {...props} {...next} />),
  };
}

beforeEach(() => {
  // the terrain under the two nodes, in the order asked
  sampleTerrainMostDetailed.mockImplementation(async (provider, cartographics) => (
    cartographics.map((cartographic, i) => {
      cartographic.height = Object.values(GROUND)[i];
      return cartographic;
    })
  ));
});

it("stands a column on the terrain at each node, as tall and as colored as the node's value", async () => {
  const { columns } = await renderColumns();
  const [low, high] = columns; // point_42 at the minimum, point_1656 at the maximum
  expect(heightOf(low)).toBeCloseTo(STUB, 1);
  expect(heightOf(high)).toBeCloseTo(FULL_HEIGHT, 1);
  expect(radiusOf(low)).toBeCloseTo(111.2, 1);
  expect(colorOf(low)).toEqual([255, 255, 255, 255]);
  expect(colorOf(high)).toEqual([0, 0, 255, 255]);
  // the middle of the column is half its height above the ground
  const expected = Cartesian3.fromDegrees(...NODES[1656], GROUND[1656] + heightOf(high) / 2);
  expect(Cartesian3.distance(centerOf(high), expected)).toBeLessThan(0.01);
  expect(low.show).toBe(true);
});

it("sizes the column of a layer's only node from the extent of the layer, and does not build it again for an equal extent", async () => {
  // an outlet, in a basin 0.1 degrees of latitude long: half its 11.1 km diagonal stands in for the spread
  const scene = makeScene();
  useCesium.mockReturnValue({ scene });
  const outletOnly = makeDataSource().entities.values.filter((entity) => entity.id.startsWith("point_1656"));
  const props = {
    dataSource: { entities: { values: outletOnly } },
    values, row: 0, rampName: "white_blue", colorScale: variable, scale: 1, show: true,
  };
  const extent = [-106.5, 34.3, -106.5, 34.4];
  const view = render(<NodeColumns {...props} extent={extent} />);
  await waitFor(() => expect(scene.added).toHaveLength(1));
  await waitFor(() => expect(scene.requestRender).toHaveBeenCalled());
  const [outlet] = scene.added; // point_1656 is at the maximum in the first row
  expect(radiusOf(outlet)).toBeCloseTo(55.6, 1);
  expect(heightOf(outlet)).toBeCloseTo(834.0, 1);
  view.rerender(<NodeColumns {...props} extent={[...extent]} />); // the dataset was saved: a new, equal extent
  expect(scene.added).toHaveLength(1);
  expect(scene.added[0]).toBe(outlet);
});

it("sizes the columns of two nodes or more from their own spread, whatever the extent of the layer", async () => {
  const { columns } = await renderColumns({ extent: [-107, 34, -106, 35] });
  const [low, high] = columns;
  expect(radiusOf(low)).toBeCloseTo(111.2, 1);
  expect(heightOf(high)).toBeCloseTo(FULL_HEIGHT, 1);
});

it("is picked as the node's entity, so a click on a column selects the node", async () => {
  const { columns, dataSource } = await renderColumns();
  expect(columns[0].geometryInstances.id).toBe(dataSource.entities.values[0]);
  expect(columns[1].geometryInstances.id).toBe(dataSource.entities.values[1]);
});

it("follows the row shown, the ramp and the height scale without building the columns again", async () => {
  const { columns, rerenderWith, scene } = await renderColumns();
  const [first, second] = columns;
  rerenderWith({ row: 2 });
  expect(heightOf(first)).toBeCloseTo(FULL_HEIGHT, 1);
  expect(heightOf(second)).toBeCloseTo(STUB, 1);
  rerenderWith({ row: 2, scale: 2, rampName: "viridis" });
  expect(heightOf(first)).toBeCloseTo(2 * FULL_HEIGHT, 0);
  expect(colorOf(first)).not.toEqual([0, 0, 255, 255]);
  expect(scene.added).toEqual([first, second]);
  expect(sampleTerrainMostDetailed).toHaveBeenCalledTimes(1);
});

it("is as tall as its value is far up the color scale, with a stub for zero on a log scale", async () => {
  /** The height of node 42's column drawn with `props`. */
  const heightWith = async (props) => {
    const { columns } = await renderColumns(props);
    return heightOf(columns[0]);
  };
  const linear = await heightWith({ row: 1 }); // node 42 = 50 of 0..100
  expect(await heightWith({ colorScale: { type: "sqrt", min: 0, max: 100 }, row: 1 })).toBeGreaterThan(linear + 1);
  const stub = await heightWith({ values: null });
  expect(await heightWith({ colorScale: { type: "log", min: 1, max: 100 } })).toBeCloseTo(stub, 5); // row 0: 0
});

it("leaves a gray stub at a node without a value and while the layer has no values", async () => {
  const { columns, rerenderWith } = await renderColumns({ row: 1 });
  expect(heightOf(columns[1])).toBeCloseTo(STUB, 1); // point_1656 has no value in the second row
  expect(colorOf(columns[1])).toEqual(GRAY);
  rerenderWith({ values: null });
  expect(heightOf(columns[0])).toBeCloseTo(STUB, 1);
  expect(colorOf(columns[0])).toEqual(GRAY);
});

it("is hidden with the layer and outside the 3D view", async () => {
  const { columns, rerenderWith, scene } = await renderColumns();
  rerenderWith({ show: false });
  expect(columns.map((column) => column.show)).toEqual([false, false]);
  rerenderWith({ show: true });
  expect(columns.map((column) => column.show)).toEqual([true, true]);

  act(() => scene.morphStart.raiseEvent());
  expect(columns.map((column) => column.show)).toEqual([false, false]);
  scene.mode = SceneMode.SCENE2D;
  act(() => scene.morphComplete.raiseEvent());
  expect(columns.map((column) => column.show)).toEqual([false, false]);
  scene.mode = SceneMode.SCENE3D;
  act(() => scene.morphComplete.raiseEvent());
  expect(columns.map((column) => column.show)).toEqual([true, true]);
});

it("takes its columns off the map when it is removed", async () => {
  const { scene, unmount } = await renderColumns();
  unmount();
  expect(scene.added).toHaveLength(0);
});

it("stands on the ellipsoid when the globe has no terrain", async () => {
  const { columns } = await renderColumns({}, makeScene({ terrainProvider: {} }));
  const expected = Cartesian3.fromDegrees(...NODES[1656], heightOf(columns[1]) / 2);
  expect(Cartesian3.distance(centerOf(columns[1]), expected)).toBeLessThan(0.01);
  expect(sampleTerrainMostDetailed).not.toHaveBeenCalled();
});

it("stands on the new terrain when the globe gets another one", async () => {
  const scene = makeScene({ terrainProvider: {} });
  const { columns } = await renderColumns({}, scene);
  const before = [...columns];
  scene.terrainProvider = { availability: {} };
  await act(async () => scene.terrainProviderChanged.raiseEvent());
  await waitFor(() => expect(sampleTerrainMostDetailed).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(scene.added).toHaveLength(2));
  expect(scene.added[0]).not.toBe(before[0]);
  await waitFor(() => {
    const expected = Cartesian3.fromDegrees(...NODES[1656], GROUND[1656] + FULL_HEIGHT / 2);
    expect(Cartesian3.distance(centerOf(scene.added[1]), expected)).toBeLessThan(0.1);
  });
});

it("says so and uses the terrain on screen when the terrain cannot be read", async () => {
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  sampleTerrainMostDetailed.mockRejectedValue(new Error("no terrain"));
  const { columns } = await renderColumns();
  const expected = Cartesian3.fromDegrees(...NODES[1656], 7 + heightOf(columns[1]) / 2);
  expect(Cartesian3.distance(centerOf(columns[1]), expected)).toBeLessThan(0.01);
  expect(error).toHaveBeenCalledWith(expect.stringContaining("terrain"), expect.any(Error));
  error.mockRestore();
});

it("adds no columns when it is removed before the terrain has been read", async () => {
  let resolveTerrain;
  sampleTerrainMostDetailed.mockImplementation((provider, cartographics) => new Promise((resolve) => {
    resolveTerrain = () => resolve(cartographics);
  }));
  const scene = makeScene();
  useCesium.mockReturnValue({ scene });
  const { unmount } = render(
    <NodeColumns dataSource={makeDataSource()} values={values} row={0} rampName="white_blue" colorScale={variable} show />
  );
  unmount();
  await act(async () => {
    resolveTerrain();
    await Promise.resolve();
  });
  expect(scene.added).toHaveLength(0);
});

it("hides its columns as soon as the view starts to leave 3D", async () => {
  const { columns, scene } = await renderColumns();
  let shownAtMorph = null;
  scene.morphStart.addEventListener(() => {
    shownAtMorph = columns.map((column) => column.show);
  });
  // read by a listener that runs right after the component's, before React renders again
  act(() => scene.morphStart.raiseEvent());
  expect(shownAtMorph).toEqual([false, false]);
});

it("draws nothing for a layer without nodes", async () => {
  const scene = makeScene();
  useCesium.mockReturnValue({ scene });
  render(<NodeColumns dataSource={{ entities: { values: [] } }} values={values} row={0} show />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(scene.added).toHaveLength(0);
});
