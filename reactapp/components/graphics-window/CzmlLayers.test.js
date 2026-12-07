/* eslint-disable react/prop-types -- the resium CzmlDataSource mock below just echoes its props */
import { act, render, screen } from "@testing-library/react";

import { GraphicsWindowVisualsContext, ProjectContext } from "react-tethys/context";
import { makeLayerValues, makeMrfDataset, makeValueLayer } from "config/tests/mocks/meshMock";
import { DO_NOT_SET_LAYER } from "constants/GraphicsWindowConstants";
import CzmlLayer, { colorFeatures, featureColor, setPolygonColor } from "./CzmlLayers";

const mockSources = {};
let mockModel = null; // the props of the mesh surface model, when one is drawn
jest.mock("resium", () => ({
  Model: (props) => {
    // eslint-disable-next-line no-undef
    mockModel = props;
    return <div data-testid="surface" data-url={props.url} data-show={String(props.show)} />;
  },
  CzmlDataSource: (props) => {
    // eslint-disable-next-line no-undef
    mockSources[props.data] = props;
    return <div data-testid="czml" data-url={props.data} data-show={String(props.show)} />;
  },
}));
// The columns of a node layer, as the layer asks for them (NodeColumns.test.js covers the columns themselves)
let mockColumns = null;
jest.mock("components/graphics-window/NodeColumns", () => ({
  __esModule: true,
  default: (props) => {
    // eslint-disable-next-line no-undef
    mockColumns = props;
    return <div data-testid="columns" data-show={String(props.show)} />;
  },
}));
// The values of the selected variable, as the hook returns them once loaded (null while loading). A plain
// function, not jest.fn: the jest config resets mock implementations before every test.
let mockValuesByUrl = {};
let mockLoadingUrls = [];
jest.mock("hooks/useLayerValues", () => ({
  __esModule: true,
  // eslint-disable-next-line no-undef
  useLayerValuesState: (url) => ({ values: mockValuesByUrl[url] ?? null, loading: mockLoadingUrls.includes(url) }),
}));

const T0 = Date.UTC(2004, 5, 1, 0);
const HOUR = 60 * 60 * 1000;
const projectId = "project-1";
const WHITE = [255, 255, 255, 255];
const BLUE = [0, 0, 255, 255];
const GRAY = [160, 160, 160, 255];

/** A loaded data source with the two points of makeLayerValues. */
function makeDataSource(dataset) {
  const entities = {
    [`point_42 [${dataset.id}]`]: { point: { color: null } },
    [`point_1656 [${dataset.id}]`]: { point: { color: null } },
  };
  return { entities: { getById: (id) => entities[id], values: Object.values(entities) }, features: entities };
}

const bytes = (dataSource, node, dataset) => dataSource.features[`point_${node} [${dataset.id}]`].point.color?.toBytes();

function layerTree(
  dataset,
  { selected = "Nwt_mm", meshClockTime = null, colorRamps = {}, colorScales = {}, visible = true, columns = {} } = {}
) {
  const value = {
    visibleObjects: { [projectId]: visible ? [dataset.id] : [] },
    visibleCZMLObject: { [dataset.id]: selected },
    meshClockTime,
    colorRamps,
    colorScales,
    columns,
  };
  return (
    <ProjectContext.Provider value={{ projectId }}>
      <GraphicsWindowVisualsContext.Provider value={value}>
        <CzmlLayer dataset={dataset} />
      </GraphicsWindowVisualsContext.Provider>
    </ProjectContext.Provider>
  );
}

/** Render a value layer whose document and values have loaded. */
function renderLoaded(dataset, options) {
  const utils = render(layerTree(dataset, options));
  const dataSource = makeDataSource(dataset);
  act(() => mockSources["/media/" + dataset.viz.url[0]].onLoad(dataSource));
  return { ...utils, dataSource, rerenderWith: (next) => utils.rerender(layerTree(dataset, next)) };
}

beforeEach(() => {
  process.env.TETHYS_MEDIA_URL = "/media/";
  Object.keys(mockSources).forEach((key) => delete mockSources[key]);
  mockModel = null;
  mockColumns = null;
  const dataset = makeValueLayer();
  mockLoadingUrls = [];
  mockValuesByUrl = {
    ["/media/" + dataset.viz.variables[0].values]: makeLayerValues(dataset.id, "Nwt_mm"),
    ["/media/" + dataset.viz.variables[1].values]: { ...makeLayerValues(dataset.id, "Srf_mm"), values: [[0, 0, 0], [0, 0, 0]] },
  };
});

describe("value layers", () => {
  it("loads the one document of the dataset and shows it while a variable is selected", () => {
    const dataset = makeValueLayer();
    render(layerTree(dataset));
    const sources = screen.getAllByTestId("czml");
    expect(sources).toHaveLength(1);
    expect(sources[0]).toHaveAttribute("data-url", "/media/" + dataset.viz.url[0]);
    expect(sources[0]).toHaveAttribute("data-show", "true");
  });

  it("hides the document when the dataset is hidden or has no layer selected", () => {
    const dataset = makeValueLayer();
    const { rerender } = render(layerTree(dataset, { visible: false }));
    expect(screen.getByTestId("czml")).toHaveAttribute("data-show", "false");
    rerender(layerTree(dataset, { selected: DO_NOT_SET_LAYER }));
    expect(screen.getByTestId("czml")).toHaveAttribute("data-show", "false");
  });

  it("colors each feature by its value at the first row until the clock has a time", () => {
    const dataset = makeValueLayer(); // Nwt_mm: min 0, max 100; node 42 = 0, 50, 100; node 1656 = 100, null, 0
    const { dataSource } = renderLoaded(dataset);
    expect(bytes(dataSource, 42, dataset)).toEqual(WHITE); // the minimum on the white to blue default
    expect(bytes(dataSource, 1656, dataset)).toEqual(BLUE); // the maximum
  });

  it("follows the clock: the row of the last time at or before it, gray where there is no value", () => {
    const dataset = makeValueLayer();
    const { dataSource, rerenderWith } = renderLoaded(dataset, { meshClockTime: T0 + 2.5 * HOUR }); // row of hour 2
    expect(bytes(dataSource, 42, dataset)).toEqual([128, 128, 255, 255]); // 50 of 0..100
    expect(bytes(dataSource, 1656, dataset)).toEqual(GRAY);
    rerenderWith({ meshClockTime: T0 + 3 * HOUR });
    expect(bytes(dataSource, 42, dataset)).toEqual(BLUE);
    expect(bytes(dataSource, 1656, dataset)).toEqual(WHITE);
  });

  it("recolors with a newly picked ramp and with another variable without loading the document again", () => {
    const dataset = makeValueLayer();
    const { dataSource, rerenderWith } = renderLoaded(dataset);
    const loaded = mockSources["/media/" + dataset.viz.url[0]];
    rerenderWith({ colorRamps: { [dataset.id]: "viridis" } });
    expect(bytes(dataSource, 42, dataset)).toEqual([68, 1, 84, 255]); // viridis at the minimum
    rerenderWith({ selected: "Srf_mm" }); // every value 0, range 0..0: the low end of the default ramp
    expect(bytes(dataSource, 1656, dataset)).toEqual(WHITE);
    // Still the same single document: a selected feature stays selected
    expect(screen.getAllByTestId("czml")).toHaveLength(1);
    expect(Object.keys(mockSources)).toEqual(["/media/" + dataset.viz.url[0]]);
    expect(mockSources["/media/" + dataset.viz.url[0]].data).toBe(loaded.data);
  });

  it("recolors with a newly picked color scale: its type, its range and a reversed ramp", () => {
    const dataset = makeValueLayer();
    const at = { meshClockTime: T0 + 2.5 * HOUR }; // node 42 = 50 of 0..100
    const { dataSource, rerenderWith } = renderLoaded(dataset, at);
    const scaled = (setting) => rerenderWith({ ...at, colorScales: { [dataset.id]: { Nwt_mm: setting } } });
    scaled({ type: "sqrt" });
    expect(bytes(dataSource, 42, dataset)).toEqual([75, 75, 255, 255]); // the square root of a half up the ramp
    scaled({ type: "linear", max: 50 });
    expect(bytes(dataSource, 42, dataset)).toEqual(BLUE); // at the typed maximum
    scaled({ type: "linear", reversed: true });
    rerenderWith({ meshClockTime: T0 + 3 * HOUR, colorScales: { [dataset.id]: { Nwt_mm: { reversed: true } } } });
    expect(bytes(dataSource, 42, dataset)).toEqual(WHITE); // the maximum, on the ramp run backwards
  });

  it("gives zero a color of its own on a log scale, which starts at the smallest value above zero", () => {
    const dataset = makeValueLayer();
    const colorScales = { [dataset.id]: { Nwt_mm: { type: "log" } } };
    const { dataSource, rerenderWith } = renderLoaded(dataset, { colorScales });
    expect(bytes(dataSource, 42, dataset)).toEqual([225, 225, 225, 255]); // 0
    expect(bytes(dataSource, 1656, dataset)).toEqual(BLUE); // 100, the maximum
    rerenderWith({ colorScales, meshClockTime: T0 + 2.5 * HOUR });
    expect(bytes(dataSource, 42, dataset)).toEqual(WHITE); // 50, the smallest value above zero
  });

  it("shows the features without colors when there are no values for the selected variable", () => {
    const dataset = makeValueLayer();
    mockValuesByUrl = {};
    const { dataSource } = renderLoaded(dataset);
    expect(bytes(dataSource, 42, dataset)).toEqual(GRAY);
  });

  it("keeps the colors it has while the values of a newly selected variable load, then recolors", () => {
    const dataset = makeValueLayer();
    const srfUrl = "/media/" + dataset.viz.variables[1].values;
    const srfValues = mockValuesByUrl[srfUrl];
    const { dataSource, rerenderWith } = renderLoaded(dataset);
    expect(bytes(dataSource, 1656, dataset)).toEqual(BLUE); // Nwt_mm
    delete mockValuesByUrl[srfUrl];
    mockLoadingUrls = [srfUrl];
    rerenderWith({ selected: "Srf_mm" });
    expect(bytes(dataSource, 1656, dataset)).toEqual(BLUE); // no gray flash
    mockValuesByUrl[srfUrl] = srfValues;
    mockLoadingUrls = [];
    rerenderWith({ selected: "Srf_mm" }); // the loaded values arrive with a render
    expect(bytes(dataSource, 1656, dataset)).toEqual(WHITE);
  });

  it("drops the colors of the previous variable when the values of the new one could not be loaded", () => {
    const dataset = makeValueLayer();
    const { dataSource, rerenderWith } = renderLoaded(dataset);
    expect(bytes(dataSource, 1656, dataset)).toEqual(BLUE); // Nwt_mm
    delete mockValuesByUrl["/media/" + dataset.viz.variables[1].values]; // Srf_mm failed to load
    rerenderWith({ selected: "Srf_mm" });
    expect(bytes(dataSource, 1656, dataset)).toEqual(GRAY);
    expect(bytes(dataSource, 42, dataset)).toEqual(GRAY);
  });

  it("colors the basin polygon of basin averaged output", () => {
    const dataset = makeValueLayer();
    const polygonId = `polygon [${dataset.id}]`;
    mockValuesByUrl = {
      ["/media/" + dataset.viz.variables[0].values]: { ...makeLayerValues(dataset.id), ids: [polygonId], values: [[100, 0, 50]] },
    };
    render(layerTree(dataset));
    const polygon = { polygon: { material: null } };
    const dataSource = { entities: { getById: (id) => (id === polygonId ? polygon : undefined), values: [polygon] } };
    act(() => mockSources["/media/" + dataset.viz.url[0]].onLoad(dataSource));
    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 175]);
  });
});

describe("basin output on the surface of the mesh", () => {
  const surface = { url: "fdb/fc/czml/surface.glb", origin: [-106.58, 34.31, 1960] };

  /** A basin layer written with the mesh surface, its document loaded: one polygon, values 100, 0, 50 of 0..100. */
  function renderBasin(options, { ready = true } = {}) {
    const base = makeValueLayer();
    const dataset = { ...base, viz: { ...base.viz, surface } };
    const polygonId = `polygon [${dataset.id}]`;
    mockValuesByUrl = {
      ["/media/" + dataset.viz.variables[0].values]: { ...makeLayerValues(dataset.id), ids: [polygonId], values: [[100, 0, 50]] },
    };
    const utils = render(layerTree(dataset, options));
    const polygon = { id: polygonId, polygon: { material: null } };
    const dataSource = { entities: { getById: (id) => (id === polygonId ? polygon : undefined), values: [polygon] } };
    act(() => mockSources["/media/" + dataset.viz.url[0]].onLoad(dataSource));
    if (ready) act(() => mockModel.onReady());
    return { ...utils, dataset, polygon, rerenderWith: (next) => utils.rerender(layerTree(dataset, next)) };
  }

  const surfaceBytes = () => {
    const { x, y, z } = mockModel.customShader.uniforms.u_color.value;
    return [x, y, z].map((channel) => Math.round(channel * 255));
  };

  it("draws the surface in the color of the basin's value, picked as the basin's feature", () => {
    const { polygon } = renderBasin();
    expect(screen.getByTestId("surface")).toHaveAttribute("data-url", "/media/" + surface.url);
    expect(screen.getByTestId("surface")).toHaveAttribute("data-show", "true");
    expect(mockModel.id).toBe(polygon); // a click on the surface selects the basin
    expect(surfaceBytes()).toEqual([0, 0, 255]); // 100 of 0..100 on white to blue
    // the polygon under it is all but transparent
    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 1]);
  });

  it("recolors the surface with the time and the ramp without building the model again", () => {
    const { rerenderWith, dataset } = renderBasin();
    const shader = mockModel.customShader;
    rerenderWith({ meshClockTime: T0 + 2 * HOUR }); // the row of hour 2: 0
    expect(surfaceBytes()).toEqual([255, 255, 255]);
    rerenderWith({ meshClockTime: T0 + 2 * HOUR, colorRamps: { [dataset.id]: "viridis" } });
    expect(surfaceBytes()).toEqual([68, 1, 84]);
    expect(mockModel.customShader).toBe(shader);
  });

  it("is gray without values for the selected variable and hidden with the layer", () => {
    const { rerenderWith } = renderBasin();
    mockValuesByUrl = {};
    rerenderWith({});
    expect(surfaceBytes()).toEqual([160, 160, 160]);
    rerenderWith({ visible: false });
    expect(screen.getByTestId("surface")).toHaveAttribute("data-show", "false");
  });

  it("keeps the flat polygon until the surface is on the map", () => {
    const { polygon } = renderBasin({}, { ready: false });
    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 175]);
    act(() => mockModel.onReady());
    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 1]);
  });

  it("keeps the flat polygon and logs the error when the surface cannot be loaded", () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    const { polygon } = renderBasin({}, { ready: false });
    act(() => mockModel.onError(new Error("404")));
    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 175]);
    expect(consoleError).toHaveBeenCalledWith(expect.stringMatching(/Failed to load the mesh surface/), expect.any(Error));
    consoleError.mockRestore();
  });

  it("is not drawn for a layer written without it: the basin is the flat polygon", () => {
    const dataset = makeValueLayer();
    renderLoaded(dataset);
    expect(screen.queryByTestId("surface")).not.toBeInTheDocument();
  });
});

describe("3D columns of node output", () => {
  it("draws no columns until they are switched on", () => {
    renderLoaded(makeValueLayer());
    expect(screen.queryByTestId("columns")).not.toBeInTheDocument();
  });

  it("draws the columns of the row shown, on the layer's ramp, at the scale set", () => {
    const dataset = makeValueLayer();
    const { dataSource } = renderLoaded(dataset, {
      columns: { [dataset.id]: { enabled: true, scale: 2 } },
      colorRamps: { [dataset.id]: "viridis" },
      meshClockTime: T0 + 2 * HOUR,
    });
    expect(screen.getByTestId("columns")).toHaveAttribute("data-show", "true");
    expect(mockColumns).toEqual(expect.objectContaining({
      dataSource,
      values: makeLayerValues(dataset.id, "Nwt_mm"),
      row: 1,
      rampName: "viridis",
      colorScale: expect.objectContaining({ type: "linear", min: 0, max: 100 }),
      scale: 2,
    }));
  });

  it("draws the columns saved on the dataset, hidden with the layer", () => {
    const dataset = { ...makeValueLayer(), attributes: { columns_3d: { enabled: true, scale: 1 } } };
    renderLoaded(dataset, { visible: false });
    expect(screen.getByTestId("columns")).toHaveAttribute("data-show", "false");
  });

  it("gives the columns no values while those of the first variable load", () => {
    const dataset = makeValueLayer();
    mockLoadingUrls = ["/media/" + dataset.viz.variables[0].values];
    mockValuesByUrl = {};
    renderLoaded(dataset, { columns: { [dataset.id]: { enabled: true, scale: 1 } } });
    expect(mockColumns.values).toBeNull();
  });

  it("keeps the columns of the variable before while those of a newly selected one load", () => {
    const dataset = makeValueLayer();
    const columns = { [dataset.id]: { enabled: true, scale: 1 } };
    const { rerenderWith } = renderLoaded(dataset, { columns });
    const srfUrl = "/media/" + dataset.viz.variables[1].values;
    const srfValues = mockValuesByUrl[srfUrl];
    delete mockValuesByUrl[srfUrl];
    mockLoadingUrls = [srfUrl];
    rerenderWith({ columns, selected: "Srf_mm" });
    expect(mockColumns.values.variable).toBe("Nwt_mm");
    expect(mockColumns.colorScale).toMatchObject({ min: 0, max: 100 }); // with the range its values belong to
    mockLoadingUrls = [];
    mockValuesByUrl[srfUrl] = srfValues;
    rerenderWith({ columns, selected: "Srf_mm" });
    expect(mockColumns.values.variable).toBe("Srf_mm");
    expect(mockColumns.colorScale).toMatchObject({ min: 0, max: 1 }); // Srf_mm: one value, 0
  });

  it("drops the columns' values when those of the selected variable cannot be loaded", () => {
    const dataset = makeValueLayer();
    const columns = { [dataset.id]: { enabled: true, scale: 1 } };
    const { rerenderWith } = renderLoaded(dataset, { columns });
    delete mockValuesByUrl["/media/" + dataset.viz.variables[1].values];
    rerenderWith({ columns, selected: "Srf_mm" });
    expect(mockColumns.values).toBeNull();
  });

  it("draws the columns of outlet output too, and gives them the extent of the layer to size a lone outlet", () => {
    const dataset = { ...makeValueLayer(), dataset_type: "TRIBS_OUT_QOUT" };
    renderLoaded(dataset, { columns: { [dataset.id]: { enabled: true, scale: 1 } } });
    expect(screen.getByTestId("columns")).toHaveAttribute("data-show", "true");
    expect(mockColumns.extent).toEqual(dataset.viz.extent);
  });

  it("draws no columns for basin output", () => {
    const dataset = { ...makeValueLayer(), dataset_type: "TRIBS_OUT_MRF" };
    renderLoaded(dataset, { columns: { [dataset.id]: { enabled: true, scale: 1 } } });
    expect(screen.queryByTestId("columns")).not.toBeInTheDocument();
  });
});

describe("featureColor / colorFeatures", () => {
  const variable = { min: 0, max: 100 };

  it("gives a polygon its own alpha and a missing value gray", () => {
    expect(featureColor("white_blue", 100, variable, 175).toBytes()).toEqual([0, 0, 255, 175]);
    expect(featureColor("white_blue", null, variable, 175).toBytes()).toEqual([160, 160, 160, 175]);
  });

  it("keeps the one material of a polygon and changes the color it reads, so the polygon is not rebuilt", () => {
    const polygon = { polygon: { material: null } };
    setPolygonColor(polygon, featureColor("white_blue", 0, variable, 175));
    const material = polygon.polygon.material;
    expect(material.isConstant).toBe(false); // Cesium updates the color in place instead of rebuilding
    setPolygonColor(polygon, featureColor("white_blue", 100, variable, 175));
    expect(polygon.polygon.material).toBe(material);
    expect(material.color.getValue().toBytes()).toEqual([0, 0, 255, 175]);
  });

  it("colors points and polygons, and skips ids the document does not have", () => {
    const polygon = { polygon: { material: null } };
    const point = { point: { color: null } };
    const dataSource = { entities: { getById: (id) => ({ a: polygon, b: point })[id] } };
    const values = { ids: ["a", "b", "gone"], values: [[100], [0], [5]] };

    expect(colorFeatures(dataSource, values, 0, "white_blue", variable)).toBe(2);

    expect(polygon.polygon.material.color.getValue().toBytes()).toEqual([0, 0, 255, 175]);
    expect(point.point.color.toBytes()).toEqual(WHITE);
  });
});

describe("CZML written with its colors", () => {
  it("still loads the document of the selected layer (station data, output visualized before value layers)", () => {
    const dataset = makeMrfDataset();
    render(layerTree(dataset, { selected: "MDGW" }));
    const source = screen.getByTestId("czml");
    expect(source).toHaveAttribute("data-url", "/media/" + dataset.viz.url[1]);
    expect(source).toHaveAttribute("data-show", "true");
  });

  it("does not load a document before its layer is shown: station data can be a document of over 100 MB", () => {
    const dataset = makeMrfDataset();
    const { rerender } = render(layerTree(dataset, { selected: "MDGW", visible: false }));
    expect(screen.queryByTestId("czml")).not.toBeInTheDocument();
    rerender(layerTree(dataset, { selected: DO_NOT_SET_LAYER })); // on the map, but with no layer selected
    expect(screen.queryByTestId("czml")).not.toBeInTheDocument();
    rerender(layerTree(dataset, { selected: "MDGW" }));
    expect(screen.getByTestId("czml")).toHaveAttribute("data-url", "/media/" + dataset.viz.url[1]);
    expect(screen.getByTestId("czml")).toHaveAttribute("data-show", "true");
  });

  it("keeps the document of a layer that was shown while it is hidden, so it comes back at once", () => {
    const dataset = makeMrfDataset();
    const { rerender } = render(layerTree(dataset, { selected: "MDGW" }));
    rerender(layerTree(dataset, { selected: DO_NOT_SET_LAYER, visible: false }));
    expect(screen.getByTestId("czml")).toHaveAttribute("data-url", "/media/" + dataset.viz.url[1]);
    expect(screen.getByTestId("czml")).toHaveAttribute("data-show", "false");
  });
});
