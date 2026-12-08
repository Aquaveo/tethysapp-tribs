import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { select } from "react-select-event";

import { GraphicsWindowVisualsContext } from "react-tethys/context";
import {
  makeLayerValues,
  makeMrfDataset,
  makeStaticMesh,
  makeTimeSeriesMesh,
  makeValueLayer,
} from "config/tests/mocks/meshMock";
import LegendCard from "./LegendCard";

// The values of a value layer's variable, as the hook returns them once loaded (null: still loading). A plain
// function, not jest.fn: the jest config resets mock implementations before every test.
let mockLayerValues = null;
jest.mock("hooks/useLayerValues", () => ({
  __esModule: true,
  // eslint-disable-next-line no-undef
  default: (url) => (url ? mockLayerValues : null),
}));

// The ramp is picked from the menu of the small button at the bar's right, where the one in use is checked
const rampName = () => screen.getByRole("menuitemradio", { checked: true }).textContent.replace(" (default)", "");
const rampButton = () => screen.getByRole("button", { name: "Change color ramp" });
const pickRamp = async (label) => {
  await userEvent.click(rampButton());
  await userEvent.click(screen.getByRole("menuitemradio", { name: label }));
};

function renderCard({
  dataset, colorRamps = {}, colorScales = {}, meshClockTime = null, selectedCZMLPoint = null, pinnedCell = null,
  columns = {}, ...props
}) {
  const setColorScale = jest.fn();
  const onColorScalesChange = jest.fn();
  const setColorRamp = jest.fn();
  const setCZMLLayer = jest.fn();
  const setActiveTimeSeries = jest.fn();
  const onColorRampChange = jest.fn();
  const setColumns = jest.fn();
  const onColumnsChange = jest.fn();
  const utils = render(
    <GraphicsWindowVisualsContext.Provider
      value={{
        colorRamps, setColorRamp, colorScales, setColorScale, meshClockTime, selectedCZMLPoint, pinnedCell,
        setCZMLLayer, setActiveTimeSeries, columns, setColumns,
      }}
    >
      <LegendCard
        dataset={dataset}
        onColorRampChange={onColorRampChange}
        onColorScalesChange={onColorScalesChange}
        onColumnsChange={onColumnsChange}
        {...props}
      />
    </GraphicsWindowVisualsContext.Provider>
  );
  return {
    ...utils, setColorRamp, onColorRampChange, setColorScale, onColorScalesChange, setCZMLLayer, setActiveTimeSeries,
    setColumns, onColumnsChange,
  };
}

beforeEach(() => {
  process.env.TETHYS_MEDIA_URL = "/media/";
  mockLayerValues = null;
});

it("draws the bar for a mesh on its default ramp too, over the variable's range, with the time step subtitle", () => {
  const dataset = makeTimeSeriesMesh();
  const variable = dataset.viz.variables[0]; // Mu: 0 .. 10
  renderCard({
    dataset,
    uniqueId: "Mu",
    legendUrls: [variable.timesteps[1].legend],
    subtitle: variable.timesteps[1].time,
    variable,
  });
  expect(screen.getByTestId("gltf-legend")).toBeInTheDocument();
  expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
    "0.00", "2.50", "5.00", "7.50", "10.00",
  ]);
  expect(screen.queryByRole("img", { name: /Legend$/ })).not.toBeInTheDocument(); // not the image written with the files
  expect(screen.getByTestId("legend-subtitle")).toHaveTextContent("UTC");
  expect(rampName()).toBe("Topo Atlas");
});

it("keeps the legend image written with the files for a mesh without a known range on its default ramp", () => {
  const dataset = makeTimeSeriesMesh();
  const variable = { ...dataset.viz.variables[0], min: undefined, max: undefined }; // visualized before min/max
  renderCard({
    dataset,
    uniqueId: "Mu",
    legendUrls: [variable.timesteps[1].legend],
    subtitle: variable.timesteps[1].time,
    variable,
  });
  expect(screen.getByRole("img")).toHaveAttribute("src", "/media/" + variable.timesteps[1].legend);
  expect(screen.queryByTestId("gltf-legend")).not.toBeInTheDocument();
  expect(screen.queryByTestId("legend-scale-name")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Advanced settings" })).not.toBeInTheDocument();
});

it("draws its own legend for the ramp saved on the dataset, over the variable's range", () => {
  const dataset = { ...makeTimeSeriesMesh(), attributes: { color_ramp: "viridis" } };
  const variable = dataset.viz.variables[1]; // Nwt: 1.5 .. 3.5
  renderCard({ dataset, uniqueId: "Nwt", legendUrls: [variable.timesteps[0].legend], variable });
  expect(screen.queryByRole("img", { name: /Legend$/ })).not.toBeInTheDocument(); // no PNG
  expect(screen.getByTestId("gltf-legend")).toBeInTheDocument();
  expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
    "1.50", "2.00", "2.50", "3.00", "3.50",
  ]);
  expect(rampName()).toBe("Viridis");
});

it("points out the value of the cell pinned on the map, on the bar and in words", () => {
  const dataset = { ...makeTimeSeriesMesh(), attributes: { color_ramp: "viridis" } };
  const variable = dataset.viz.variables[1]; // Nwt: 1.5 .. 3.5
  renderCard({ dataset, uniqueId: "Nwt", variable, pinnedCell: { datasetId: dataset.id, cell: 7, value: 2.5 } });
  expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "160"); // half way along the bar
  expect(screen.getByTestId("legend-marked-value")).toHaveTextContent("Selected cell: 2.50");
});

it("points nothing out for a cell pinned on another layer, or one without a value", () => {
  const dataset = { ...makeTimeSeriesMesh(), attributes: { color_ramp: "viridis" } };
  const variable = dataset.viz.variables[1];
  const { unmount } = renderCard({
    dataset, uniqueId: "Nwt", variable, pinnedCell: { datasetId: "another-dataset", cell: 7, value: 2.5 },
  });
  expect(screen.queryByTestId("legend-marked-value")).not.toBeInTheDocument();
  unmount();
  renderCard({ dataset, uniqueId: "Nwt", variable, pinnedCell: { datasetId: dataset.id, cell: 7, value: null } });
  expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument();
  expect(screen.queryByTestId("legend-marked-value")).not.toBeInTheDocument();
});

it("lets the ramp chosen in this session override the saved one, and copes with datasets without a range", () => {
  const dataset = { ...makeStaticMesh(), attributes: { color_ramp: "viridis" } };
  const variable = { ...dataset.viz.variables[0], min: undefined, max: undefined }; // generated before min/max
  renderCard({ dataset, uniqueId: dataset.id, variable, colorRamps: { [dataset.id]: "turbo" } });
  expect(rampName()).toBe("Turbo");
  expect(screen.queryAllByTestId("gltf-legend-tick")).toHaveLength(0);
  expect(screen.getByTestId("gltf-legend-note")).toBeInTheDocument();
});

it("applies a newly chosen ramp right away and saves it on the dataset", async () => {
  const dataset = makeStaticMesh();
  const { setColorRamp, onColorRampChange } = renderCard({
    dataset,
    uniqueId: dataset.id,
    variable: dataset.viz.variables[0],
  });
  await pickRamp("Plasma");
  expect(setColorRamp).toHaveBeenCalledWith(dataset.id, "plasma");
  expect(onColorRampChange).toHaveBeenCalledWith("plasma");
});

describe("value layers (node, outlet and basin output)", () => {
  it("offers the ramp picker with white-blue as the default and draws the legend over the variable's range", async () => {
    const dataset = makeValueLayer(); // Nwt_mm: 0 .. 100 mm
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(rampName()).toBe("White-Blue");
    await userEvent.click(rampButton());
    expect(screen.getByRole("menuitemradio", { name: "White-Blue (default)" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("menuitemradio", { name: "Topo Atlas (default)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Legend$/ })).not.toBeInTheDocument(); // no PNG
    expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
      "0.00", "25.00", "50.00", "75.00", "100.00",
    ]);
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Nwt");
    expect(screen.getByTestId("legend-units")).toHaveTextContent("mm");
  });

  it("draws the legend with the ramp saved on the dataset", () => {
    const dataset = { ...makeValueLayer(), attributes: { color_ramp: "viridis" } };
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(rampName()).toBe("Viridis");
    expect(screen.getByTestId("gltf-legend")).toBeInTheDocument();
  });

  it("applies a newly chosen ramp right away and saves it on the dataset", async () => {
    const dataset = makeValueLayer();
    const { setColorRamp, onColorRampChange } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await pickRamp("Plasma");
    expect(setColorRamp).toHaveBeenCalledWith(dataset.id, "plasma");
    expect(onColorRampChange).toHaveBeenCalledWith("plasma");
  });

  it("names the time of the row shown at the clock time", () => {
    const dataset = makeValueLayer();
    mockLayerValues = makeLayerValues(dataset.id); // rows at 01:00, 02:00 and 03:00
    const { rerender } = renderCard({ dataset, uniqueId: "Nwt_mm", meshClockTime: Date.UTC(2004, 5, 1, 2, 30) });
    expect(screen.getByTestId("legend-subtitle")).toHaveTextContent("2004-06-01 02:00 UTC");
    rerender(
      <GraphicsWindowVisualsContext.Provider value={{ colorRamps: {}, meshClockTime: null }}>
        <LegendCard dataset={dataset} uniqueId="Nwt_mm" />
      </GraphicsWindowVisualsContext.Provider>
    );
    expect(screen.getByTestId("legend-subtitle")).toHaveTextContent("2004-06-01 01:00 UTC"); // the first row
  });

  it("points out the selected feature's value at the time shown, on the bar and in words", () => {
    const dataset = makeValueLayer(); // Nwt_mm: 0 .. 100 mm; node 42 = 0, 50, 100; node 1656 = 100, null, 0
    mockLayerValues = makeLayerValues(dataset.id);
    renderCard({
      dataset, uniqueId: "Nwt_mm", meshClockTime: Date.UTC(2004, 5, 1, 2, 30), selectedCZMLPoint: `point_42 [${dataset.id}]`,
    });
    expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "160"); // half way along the bar
    expect(screen.getByTestId("legend-marked-value")).toHaveTextContent("Selected feature: 50.00 mm");
  });

  it("ticks the values of the layer's other features at the time shown, with or without a selection", () => {
    const dataset = makeValueLayer(); // node 42 = 0, 50, 100; node 1656 = 100, null, 0
    mockLayerValues = makeLayerValues(dataset.id);
    const xs = () => screen.queryAllByTestId("gltf-legend-value-tick").map((el) => el.getAttribute("data-x"));
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt_mm" }); // nothing selected: a tick per node
    expect(xs()).toEqual(["10", "310"]);
    unmount();
    renderCard({
      dataset, uniqueId: "Nwt_mm", meshClockTime: Date.UTC(2004, 5, 1, 3), selectedCZMLPoint: `point_42 [${dataset.id}]`,
    });
    expect(xs()).toEqual(["10"]); // node 1656 at 03:00; node 42 is the marker
    expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "310");
  });

  it("points nothing out without a selected feature of the layer, or where the feature has no value", () => {
    const dataset = makeValueLayer();
    mockLayerValues = makeLayerValues(dataset.id);
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt_mm", selectedCZMLPoint: "point_42 [another-dataset]" });
    expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument();
    expect(screen.queryByTestId("legend-marked-value")).not.toBeInTheDocument();
    unmount();
    renderCard({
      dataset, uniqueId: "Nwt_mm", meshClockTime: Date.UTC(2004, 5, 1, 2), selectedCZMLPoint: `point_1656 [${dataset.id}]`,
    });
    expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument(); // no value at 02:00
  });

  it("ticks the value of a layer's only feature (the basin) and points it out only once it is selected", () => {
    const dataset = makeValueLayer();
    const basin = `polygon [${dataset.id}]`;
    mockLayerValues = { ...makeLayerValues(dataset.id), ids: [basin], values: [[25, 0.004, 100]] };
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(screen.getAllByTestId("gltf-legend-value-tick").map((el) => el.getAttribute("data-x"))).toEqual(["85"]);
    expect(screen.queryByTestId("gltf-legend-marker")).not.toBeInTheDocument();
    expect(screen.queryByTestId("legend-marked-value")).not.toBeInTheDocument();
    unmount();
    const { rerender } = renderCard({ dataset, uniqueId: "Nwt_mm", selectedCZMLPoint: basin });
    expect(screen.getByTestId("gltf-legend-marker")).toHaveAttribute("data-x", "85"); // a quarter along, first row
    expect(screen.queryByTestId("gltf-legend-value-tick")).not.toBeInTheDocument();
    expect(screen.getByTestId("legend-marked-value")).toHaveTextContent("Selected feature: 25.00 mm");
    rerender(
      <GraphicsWindowVisualsContext.Provider
        value={{ colorRamps: {}, meshClockTime: Date.UTC(2004, 5, 1, 2), selectedCZMLPoint: basin }}
      >
        <LegendCard dataset={dataset} uniqueId="Nwt_mm" />
      </GraphicsWindowVisualsContext.Provider>
    );
    expect(screen.getByTestId("legend-marked-value")).toHaveTextContent("Selected feature: 0.0040 mm"); // not "0.00"
  });

  it("writes no time while the values are loading, and labels a variable without a range like the server did", () => {
    const dataset = makeValueLayer();
    renderCard({ dataset, uniqueId: "Srf_mm" }); // every value 0
    expect(screen.queryByTestId("legend-subtitle")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent)).toEqual([
      "0.00", "0.25", "0.50", "0.75", "1.00",
    ]);
  });
});

it("offers no ramp picker for other visualization types", () => {
  const dataset = {
    ...makeStaticMesh(),
    // WMS viz carries one endpoint string as its url, not a list of layer files
    viz: {
      type: "wms",
      url: "http://host/geoserver/wms",
      legend: ["http://host/geoserver/wms?REQUEST=GetLegendGraphic&LAYER=x_y"],
    },
  };
  renderCard({ dataset, uniqueId: dataset.id });
  expect(screen.queryByRole("button", { name: "Change color ramp" })).not.toBeInTheDocument();
  expect(screen.getByRole("img")).toBeInTheDocument();
});

it("collapses and expands its body from the header button", async () => {
  const user = userEvent.setup();
  const mrf = makeMrfDataset();
  renderCard({ dataset: mrf, uniqueId: "MDGW", legendUrls: [mrf.viz.legend[1]] });
  const toggle = screen.getByRole("button", { name: "Basin Averages legend" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(toggle).toHaveAttribute("title", "Collapse legend");
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveAttribute("title", "Expand legend");
  expect(screen.getByTestId("legend-owner")).toHaveTextContent("Basin Averages"); // the header stays
  expect(screen.getByTestId("legend-variable")).toBeInTheDocument(); // the body is collapsed, not removed
});

it("starts collapsed when asked", () => {
  const mrf = makeMrfDataset();
  renderCard({ dataset: mrf, uniqueId: "MDGW", legendUrls: [mrf.viz.legend[1]], defaultOpen: false });
  expect(screen.getByRole("button", { name: "Basin Averages legend" })).toHaveAttribute("aria-expanded", "false");
});

it("copes with a GeoServer legend url that names no layer", () => {
  const dataset = {
    ...makeStaticMesh(),
    viz: { type: "wms", url: "http://host/geoserver/wms", legend: ["http://host/geoserver/wms?REQUEST=GetLegendGraphic"], env_str: { x: "a:1" } },
  };
  renderCard({ dataset, uniqueId: dataset.id });
  expect(screen.getByRole("img")).toHaveAttribute("src", "http://host/geoserver/wms?REQUEST=GetLegendGraphic&ENV=%5Bobject%20Object%5D");
});

describe("legend layout", () => {
  it("writes the realization, dataset, variable, units and time step around a CZML legend", () => {
    const mrf = makeMrfDataset();
    renderCard({ dataset: mrf, uniqueId: "MDGW", legendUrls: [mrf.viz.legend[1]], realizationName: "Run 1" });
    expect(screen.getByTestId("legend-realization")).toHaveTextContent("Run 1");
    expect(screen.getByTestId("legend-owner")).toHaveTextContent("Basin Averages");
    expect(screen.getByTestId("legend-owner")).not.toHaveTextContent("Run 1");
    expect(screen.getByTestId("legend-scale-line")).toHaveStyle({ justifyContent: "center" }); // units alone
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Depth to Groundwater");
    expect(screen.getByTestId("legend-units")).toHaveTextContent("m");
    expect(screen.queryByRole("button", { name: "Change color ramp" })).not.toBeInTheDocument();
  });

  it("falls back to the layer name and header units for CZML output without labels", () => {
    const dataset = {
      ...makeStaticMesh(),
      viz: { type: "czml", url: ["fdb/fc/czml/2d2f4b6f-6e1c-4a9f-8b3b-7e7b8f2d3c4e-Nwt_mm.czml"], legend: ["fdb/fc/czml/x_point_legend.png"] },
    };
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(screen.getByTestId("legend-owner")).toHaveTextContent("Mesh");
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Nwt");
    expect(screen.getByTestId("legend-units")).toHaveTextContent("mm");
  });

  it("orders a glTF legend as dataset, variable, color scale, units, time step", () => {
    const dataset = { ...makeTimeSeriesMesh(), attributes: { color_ramp: "viridis" } };
    const variable = { ...dataset.viz.variables[0], label: "Soil moisture", units: "% saturation" };
    renderCard({ dataset, uniqueId: "Mu", legendUrls: [variable.timesteps[0].legend], subtitle: variable.timesteps[0].time, variable });
    const ids = ["legend-owner", "legend-variable", "gltf-legend", "legend-units", "legend-subtitle"];
    const els = ids.map((id) => screen.getByTestId(id));
    const inOrder = els.slice(1).map((el, i) => Boolean(els[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    expect(inOrder).toEqual([true, true, true, true]);
    expect(screen.queryByTestId("legend-realization")).not.toBeInTheDocument();
    expect(screen.getByTestId("legend-owner")).toHaveTextContent("Time-Integrated Variable Output");
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Soil moisture");
    expect(screen.queryByTestId("gltf-legend-title")).not.toBeInTheDocument();
    expect(screen.getByTestId("legend-units")).toHaveTextContent("% saturation");
    expect(screen.getByTestId("legend-subtitle")).toHaveTextContent("UTC");
  });

  it("writes only the dataset name when the id is not a layer (bare TIN, station data)", () => {
    const mesh = makeStaticMesh();
    const { unmount } = renderCard({ dataset: mesh, uniqueId: mesh.id, variable: mesh.viz.variables[0] });
    expect(screen.getByTestId("legend-owner")).toHaveTextContent("Mesh");
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Elevation");
    unmount();
    renderCard({ dataset: { ...mesh, viz: { ...mesh.viz, type: "czml", variables: undefined } }, uniqueId: mesh.id });
    expect(screen.getByTestId("legend-owner")).toHaveTextContent("Mesh");
    expect(screen.queryByTestId("legend-variable")).not.toBeInTheDocument();
  });
});

describe("picking the variable on the legend", () => {
  it("shows the variable the legend is for in a picker of the layer's variables", () => {
    const dataset = makeValueLayer(); // Nwt_mm and Srf_mm
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(screen.getByLabelText("Variable")).toBeInTheDocument(); // named for screen readers
    expect(screen.queryByText("Variable")).not.toBeInTheDocument(); // without a label written above it
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Nwt");
  });

  it("selects the picked variable on the map and hands it the clock when it varies in time", async () => {
    const dataset = makeValueLayer();
    const { setCZMLLayer, setActiveTimeSeries } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await select(screen.getByLabelText("Variable"), /Srf/, { container: document.body });
    expect(setCZMLLayer).toHaveBeenCalledWith(dataset.id, "Srf_mm");
    expect(setActiveTimeSeries).toHaveBeenCalledWith(
      expect.objectContaining({ datasetId: dataset.id, variableName: "Srf_mm" })
    );
  });

  it("picks a variable of a glTF mesh too", async () => {
    const dataset = makeTimeSeriesMesh(); // Mu and Nwt
    const { setCZMLLayer, setActiveTimeSeries } = renderCard({ dataset, uniqueId: "Mu", variable: dataset.viz.variables[0] });
    await select(screen.getByLabelText("Variable"), /Nwt/, { container: document.body });
    expect(setCZMLLayer).toHaveBeenCalledWith(dataset.id, "Nwt");
    expect(setActiveTimeSeries).toHaveBeenCalledWith(expect.objectContaining({ datasetId: dataset.id, variableName: "Nwt" }));
  });

  it("writes the variable's name without a picker when there is nothing to choose from", () => {
    const base = makeValueLayer();
    const dataset = { ...base, viz: { ...base.viz, variables: [base.viz.variables[0]] } };
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(screen.queryByLabelText("Variable")).not.toBeInTheDocument();
    expect(screen.getByTestId("legend-variable")).toHaveTextContent("Nwt");
  });
});

describe("color scale", () => {
  const tickLabels = () => screen.getAllByTestId("gltf-legend-tick").map((el) => el.textContent);
  const scaleSelect = () => screen.getByLabelText("Scale");

  it("offers the scale, its range and the reversed ramp for a value layer, linear over the data by default", async () => {
    renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" }); // 0 .. 100 mm
    await userEvent.click(rampButton()); // "Reverse" is in the ramp menu
    expect(scaleSelect()).toHaveValue("linear");
    expect(screen.getByLabelText("Min")).toHaveValue("0");
    expect(screen.getByLabelText("Max")).toHaveValue("100");
    expect(screen.getByLabelText("Reverse")).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Reset" })).toBeDisabled();
  });

  it("starts a rate that is never negative on a square root scale", () => {
    const layer = makeValueLayer();
    const [first, ...others] = layer.viz.variables;
    const dataset = { ...layer, viz: { ...layer.viz, variables: [{ ...first, units: "mm/hr" }, ...others] } };
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(scaleSelect()).toHaveValue("sqrt");
  });

  it("applies a newly picked scale right away and saves it with those of the dataset's other variables", async () => {
    const dataset = { ...makeValueLayer(), attributes: { color_scales: { Srf_mm: { type: "sqrt" } } } };
    const { setColorScale, onColorScalesChange } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await userEvent.selectOptions(scaleSelect(), "Log");
    expect(setColorScale).toHaveBeenCalledWith(dataset.id, "Nwt_mm", { type: "log" });
    expect(onColorScalesChange).toHaveBeenCalledWith({ Srf_mm: { type: "sqrt" }, Nwt_mm: { type: "log" } });
  });

  it("draws the legend by the scale of this session, over the one saved on the dataset", () => {
    const dataset = { ...makeValueLayer(), attributes: { color_scales: { Nwt_mm: { type: "sqrt" } } } };
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(tickLabels()).toEqual(["0.00", "6.25", "25.00", "56.25", "100.00"]);
    unmount();
    renderCard({ dataset, uniqueId: "Nwt_mm", colorScales: { [dataset.id]: { Nwt_mm: { type: "linear", max: 40 } } } });
    expect(tickLabels()).toEqual(["0.00", "10.00", "20.00", "30.00", "40.00"]);
    expect(screen.getByLabelText("Max")).toHaveValue("40");
    expect(screen.getByRole("button", { name: "Reset" })).toBeEnabled();
  });

  it("takes a typed minimum and maximum when the input is left or Enter is pressed", async () => {
    const dataset = makeValueLayer();
    const { setColorScale, onColorScalesChange } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await userEvent.clear(screen.getByLabelText("Max"));
    await userEvent.type(screen.getByLabelText("Max"), "40{Enter}");
    expect(setColorScale).toHaveBeenLastCalledWith(dataset.id, "Nwt_mm", { max: 40 });
    expect(onColorScalesChange).toHaveBeenLastCalledWith({ Nwt_mm: { max: 40 } });
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "2.5");
    await userEvent.tab();
    expect(setColorScale).toHaveBeenLastCalledWith(dataset.id, "Nwt_mm", { min: 2.5 });
  });

  it("refuses an end that leaves no range, or is not a number, and says why", async () => {
    const { setColorScale } = renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "100{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Min must be below max.");
    expect(screen.getByLabelText("Min")).toHaveValue("0"); // back to the end in use
    await userEvent.clear(screen.getByLabelText("Max"));
    await userEvent.type(screen.getByLabelText("Max"), "lots{Enter}");
    expect(screen.getByText("Type a number.")).toBeInTheDocument();
    expect(setColorScale).not.toHaveBeenCalled();
  });

  it("gives a typed end back to the data when its input is emptied, and both with Reset", async () => {
    const dataset = makeValueLayer();
    const colorScales = { [dataset.id]: { Nwt_mm: { type: "sqrt", min: 5, max: 40 } } };
    const { setColorScale } = renderCard({ dataset, uniqueId: "Nwt_mm", colorScales });
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.tab();
    expect(setColorScale).toHaveBeenLastCalledWith(dataset.id, "Nwt_mm", { type: "sqrt", max: 40 });
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(setColorScale).toHaveBeenLastCalledWith(dataset.id, "Nwt_mm", { type: "sqrt" });
  });

  it("shows the end in use again, and saves nothing, when an input is emptied or retyped without a change", async () => {
    const dataset = makeValueLayer();
    const colorScales = { [dataset.id]: { Nwt_mm: { max: 40 } } };
    const { setColorScale } = renderCard({ dataset, uniqueId: "Nwt_mm", colorScales });
    await userEvent.clear(screen.getByLabelText("Min")); // the data's end: nothing to give back
    await userEvent.tab();
    expect(screen.getByLabelText("Min")).toHaveValue("0");
    await userEvent.clear(screen.getByLabelText("Max"));
    await userEvent.type(screen.getByLabelText("Max"), "40.0{Enter}");
    expect(screen.getByLabelText("Max")).toHaveValue("40");
    expect(setColorScale).not.toHaveBeenCalled();
  });

  it("does not keep a typed end the picked scale cannot use", async () => {
    const dataset = makeValueLayer();
    mockLayerValues = makeLayerValues(dataset.id, "Nwt_mm"); // smallest value above zero: 50
    const colorScales = { [dataset.id]: { Nwt_mm: { type: "linear", max: 20 } } }; // under the log floor
    const { setColorScale, onColorScalesChange } = renderCard({ dataset, uniqueId: "Nwt_mm", colorScales });
    await userEvent.selectOptions(scaleSelect(), "Log");
    expect(setColorScale).toHaveBeenCalledWith(dataset.id, "Nwt_mm", { type: "log" });
    expect(onColorScalesChange).toHaveBeenCalledWith({ Nwt_mm: { type: "log" } });
  });

  it("drops the message of a refused entry when the range changes", async () => {
    const dataset = makeValueLayer();
    const { rerender } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "100{Enter}");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rerender(
      <GraphicsWindowVisualsContext.Provider value={{ colorScales: { [dataset.id]: { Nwt_mm: { min: 10 } } } }}>
        <LegendCard dataset={dataset} uniqueId="Nwt_mm" />
      </GraphicsWindowVisualsContext.Provider>
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Min")).toHaveValue("10");
  });

  it("reverses the ramp from the switch", async () => {
    const dataset = makeValueLayer();
    const { setColorScale } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await userEvent.click(rampButton());
    await userEvent.click(screen.getByLabelText("Reverse"));
    expect(setColorScale).toHaveBeenCalledWith(dataset.id, "Nwt_mm", { reversed: true });
    expect(rampButton()).toHaveAttribute("aria-expanded", "true"); // the menu stays open, to see the bar turn round
  });

  it("starts a log scale at the smallest value above zero the layer has, with a swatch for zero", () => {
    const dataset = makeValueLayer();
    mockLayerValues = makeLayerValues(dataset.id, "Nwt_mm"); // 0, 50 and 100
    renderCard({ dataset, uniqueId: "Nwt_mm", colorScales: { [dataset.id]: { Nwt_mm: { type: "log" } } } });
    expect(screen.getByLabelText("Min")).toHaveValue("50");
    expect(screen.getByTestId("gltf-legend-zero")).toBeInTheDocument();
  });

  it("does not offer log for a variable with negative values, and refuses a log minimum at zero", async () => {
    const dataset = makeTimeSeriesMesh();
    const negative = { ...dataset.viz.variables[1], min: -1.5 };
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt", variable: negative });
    expect(Array.from(scaleSelect().options).map((option) => option.value)).toEqual(["linear", "sqrt"]);
    unmount();
    const layer = makeValueLayer();
    renderCard({ dataset: layer, uniqueId: "Nwt_mm", colorScales: { [layer.id]: { Nwt_mm: { type: "log" } } } });
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "0{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("A log scale needs a value above zero.");
  });

  it("draws the bar of a mesh on its default ramp by its scale: plain, or with another type and a reversed ramp", () => {
    const dataset = makeTimeSeriesMesh();
    const variable = dataset.viz.variables[1]; // Nwt: 1.5 .. 3.5
    const props = { dataset, uniqueId: "Nwt", legendUrls: [variable.timesteps[0].legend], variable };
    const { unmount } = renderCard(props);
    expect(scaleSelect()).toHaveValue("linear");
    expect(tickLabels()).toEqual(["1.50", "2.00", "2.50", "3.00", "3.50"]);
    const plainStops = screen.getAllByTestId("gltf-legend-stop").map((stop) => stop.getAttribute("stop-color"));
    unmount();
    renderCard({ ...props, colorScales: { [dataset.id]: { Nwt: { type: "sqrt", reversed: true } } } });
    expect(tickLabels()).toEqual(["1.50", "1.63", "2.00", "2.63", "3.50"]);
    expect(screen.getAllByTestId("gltf-legend-stop").map((stop) => stop.getAttribute("stop-color"))).toEqual(
      [...plainStops].reverse()
    );
    expect(screen.queryByRole("img", { name: /Legend$/ })).not.toBeInTheDocument();
  });

  it("drops the message of a refused entry when another variable is shown, with the same end too", async () => {
    const dataset = makeValueLayer();
    const { rerender } = renderCard({ dataset, uniqueId: "Nwt_mm" }); // 0 .. 100
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "lots{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Type a number.");
    rerender(
      <GraphicsWindowVisualsContext.Provider value={{}}>
        <LegendCard dataset={dataset} uniqueId="Srf_mm" />
      </GraphicsWindowVisualsContext.Provider>
    );
    expect(screen.getByLabelText("Min")).toHaveValue("0"); // 0 .. 1: the same minimum
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the message when another scale is picked or the range is reset, though the end stays the same", async () => {
    const dataset = makeValueLayer();
    const card = (colorScales) => (
      <GraphicsWindowVisualsContext.Provider value={{ colorScales }}>
        <LegendCard dataset={dataset} uniqueId="Nwt_mm" />
      </GraphicsWindowVisualsContext.Provider>
    );
    const refuseMin = async () => {
      await userEvent.clear(screen.getByLabelText("Min"));
      await userEvent.type(screen.getByLabelText("Min"), "lots{Enter}");
      expect(screen.getByRole("alert")).toBeInTheDocument();
    };
    const { rerender } = render(card({ [dataset.id]: { Nwt_mm: { max: 50 } } }));
    await refuseMin();
    rerender(card({ [dataset.id]: { Nwt_mm: { max: 50, type: "sqrt" } } })); // the minimum is still 0
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Reset pressed straight from an entry that cannot be used: leaving the input refuses the entry, and the reset
    // drops the message though the minimum is no other than before
    await userEvent.clear(screen.getByLabelText("Min"));
    await userEvent.type(screen.getByLabelText("Min"), "lots");
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByLabelText("Min")).toHaveValue("0");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the message as soon as its input is typed in again", async () => {
    renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    await userEvent.clear(screen.getByLabelText("Max"));
    await userEvent.type(screen.getByLabelText("Max"), "lots{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Type a number.");
    await userEvent.type(screen.getByLabelText("Max"), "5");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("has no scale controls for a variable without a range, or a layer that is not colored in the browser", () => {
    const dataset = makeTimeSeriesMesh();
    const { unmount } = renderCard({ dataset, uniqueId: "Mu", variable: { name: "Mu", label: "Mu" } });
    expect(screen.queryByTestId("legend-scale")).not.toBeInTheDocument();
    unmount();
    renderCard({ dataset: { id: "w1", name: "Raster", viz: { type: "wms", legend: [] } }, uniqueId: "w1" });
    expect(screen.queryByTestId("legend-scale")).not.toBeInTheDocument();
  });
});

describe("advanced settings", () => {
  const toggle = () => screen.getByRole("button", { name: "Advanced settings" });
  const settings = () => screen.getByTestId("legend-advanced-settings");

  it("hold the scale, its range and the 3D columns, closed until they are asked for", async () => {
    renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(toggle()).toHaveAttribute("aria-controls", settings().id);
    expect(toggle()).toHaveClass("text-body"); // written as the card's text, not as a link
    expect(settings()).toHaveClass("collapse");
    expect(settings()).not.toHaveClass("show");
    const inside = within(settings());
    expect(inside.getByLabelText("Scale")).toBeInTheDocument();
    expect(inside.getByLabelText("Min")).toBeInTheDocument();
    expect(inside.getByLabelText("Max")).toBeInTheDocument();
    expect(inside.getByRole("button", { name: "Reset" })).toBeInTheDocument();
    expect(inside.getByLabelText("3D columns")).toBeInTheDocument();
    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(settings()).toHaveClass("show"));
    await userEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("leave the ramp picker with its reversal, the variable and the bar outside", async () => {
    renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    const inside = within(settings());
    await userEvent.click(rampButton());
    expect(rampButton()).toBeInTheDocument();
    expect(inside.queryByRole("button", { name: "Change color ramp" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Reverse")).toBeInTheDocument();
    expect(inside.queryByLabelText("Reverse")).not.toBeInTheDocument();
    expect(inside.queryByLabelText("Variable")).not.toBeInTheDocument();
    expect(inside.queryByTestId("gltf-legend")).not.toBeInTheDocument();
  });

  it("are there for a mesh (its scale) and not for a layer that has neither a scale nor columns", () => {
    const mesh = makeTimeSeriesMesh();
    const { unmount } = renderCard({ dataset: mesh, uniqueId: "Nwt", variable: mesh.viz.variables[1] });
    expect(within(settings()).getByLabelText("Scale")).toBeInTheDocument();
    expect(within(settings()).queryByLabelText("3D columns")).not.toBeInTheDocument();
    unmount();
    renderCard({ dataset: { id: "w1", name: "Raster", viz: { type: "wms", legend: [] } }, uniqueId: "w1" });
    expect(screen.queryByRole("button", { name: "Advanced settings" })).not.toBeInTheDocument();
  });
});

describe("the line under the bar: the units, then what is not the default about the scale", () => {
  const line = () => screen.getByTestId("legend-scale-line").textContent.replace(/\s+/g, " ");

  it("has the units alone on a linear scale over the data, and names a square root scale in lower case", () => {
    const layer = makeValueLayer();
    const { unmount } = renderCard({ dataset: layer, uniqueId: "Nwt_mm" });
    expect(line()).toBe("mm");
    expect(screen.queryByTestId("legend-scale-name")).not.toBeInTheDocument();
    unmount();
    const [first, ...others] = layer.viz.variables;
    const rate = { ...layer, viz: { ...layer.viz, variables: [{ ...first, units: "mm/hr" }, ...others] } };
    renderCard({ dataset: rate, uniqueId: "Nwt_mm" }); // a rate that is never negative starts on a square root scale
    expect(line()).toBe("mm/hr(square root scale)");
  });

  it("follows the scale picked in this session and the one saved on the dataset", () => {
    const layer = makeValueLayer();
    const saved = { ...layer, attributes: { color_scales: { Nwt_mm: { type: "sqrt" } } } };
    const { unmount } = renderCard({ dataset: saved, uniqueId: "Nwt_mm" });
    expect(line()).toBe("mm(square root scale)");
    unmount();
    renderCard({ dataset: saved, uniqueId: "Nwt_mm", colorScales: { [layer.id]: { Nwt_mm: { type: "log" } } } });
    expect(line()).toBe("mm(log scale)");
  });

  it("says that an end of the range was typed in, after the scale if that is named too", () => {
    const layer = makeValueLayer();
    const { unmount } = renderCard({ dataset: layer, uniqueId: "Nwt_mm", colorScales: { [layer.id]: { Nwt_mm: { max: 50 } } } });
    expect(line()).toBe("mm(custom range)");
    unmount();
    renderCard({
      dataset: layer, uniqueId: "Nwt_mm", colorScales: { [layer.id]: { Nwt_mm: { type: "sqrt", min: 10 } } },
    });
    expect(line()).toBe("mm(square root scale, custom range)");
  });

  it("is written without brackets for a variable without units, and left out when there is nothing to say", () => {
    const dataset = makeTimeSeriesMesh();
    const variable = dataset.viz.variables[1]; // Nwt: a range, no units
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt", variable });
    expect(screen.queryByTestId("legend-scale-line")).not.toBeInTheDocument();
    unmount();
    renderCard({ dataset, uniqueId: "Nwt", variable, colorScales: { [dataset.id]: { Nwt: { type: "sqrt" } } } });
    expect(line()).toBe("square root scale");
  });

  it("has only the units, in the middle, for a layer that is not colored in the browser", () => {
    const mrf = makeMrfDataset();
    renderCard({ dataset: mrf, uniqueId: "MDGW", legendUrls: [mrf.viz.legend[1]] });
    expect(line()).toBe("m");
    expect(screen.getByTestId("legend-scale-line")).toHaveStyle({ justifyContent: "center" });
  });

  it("stands at the left with the time shown right under it, both above the advanced settings", () => {
    const dataset = makeValueLayer();
    renderCard({ dataset, uniqueId: "Nwt_mm", subtitle: "2020-01-01T00:00:00Z" });
    const units = screen.getByTestId("legend-scale-line");
    const time = screen.getByTestId("legend-subtitle");
    const advanced = screen.getByRole("button", { name: "Advanced settings" });
    expect(units).toHaveStyle({ justifyContent: "flex-start" });
    expect(screen.getByTestId("gltf-legend").compareDocumentPosition(units) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(units.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(time.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("the ramp picker beside the bar", () => {
  it("opens from its button only, with the ramp in use checked, and closes on a choice", async () => {
    const dataset = { ...makeValueLayer(), attributes: { color_ramp: "viridis" } };
    renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(rampButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("gltf-legend")).not.toContainElement(rampButton()); // the bar itself is no button
    await userEvent.click(rampButton());
    expect(rampButton()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitemradio", { name: "Viridis" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: "Plasma" })).toHaveAttribute("aria-checked", "false");
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Plasma" }));
    expect(rampButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("is worked from the keyboard: the arrows move through the ramps and Enter picks one", async () => {
    const dataset = makeValueLayer();
    const { setColorRamp } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    rampButton().focus();
    expect(rampButton()).toHaveAttribute("aria-haspopup", "menu");
    await userEvent.keyboard("{Enter}"); // opened from the keyboard, the menu takes the focus on its first ramp
    expect(screen.getByRole("menuitemradio", { name: "White-Blue (default)" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitemradio", { name: "Viridis" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(setColorRamp).toHaveBeenCalledWith(dataset.id, "viridis");
    expect(rampButton()).toHaveAttribute("aria-expanded", "false");
  });

  it("does not name the ramp in use on the card: it is the one checked in the menu", () => {
    renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    expect(screen.getByTestId("legend-scale-line")).not.toHaveTextContent("White-Blue");
    expect(screen.getByRole("menuitemradio", { checked: true })).toHaveTextContent("White-Blue (default)");
  });

  it("stands beside the legend image of a mesh without a known range, without a row to reverse it", async () => {
    const dataset = makeTimeSeriesMesh();
    const variable = { ...dataset.viz.variables[0], min: undefined, max: undefined };
    renderCard({ dataset, uniqueId: "Mu", legendUrls: [variable.timesteps[1].legend], variable });
    expect(screen.getByRole("img")).toBeInTheDocument();
    expect(rampButton()).toBeInTheDocument();
    await userEvent.click(rampButton());
    expect(screen.getByRole("menuitemradio", { name: "Topo Atlas (default)" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Reverse")).not.toBeInTheDocument();
  });
});

describe("3D columns of node output", () => {
  it("offers the switch for node and outlet output, not for basin output", () => {
    const { unmount } = renderCard({ dataset: makeValueLayer(), uniqueId: "Nwt_mm" });
    expect(screen.getByLabelText("3D columns")).not.toBeChecked();
    expect(screen.queryByLabelText(/Height scale/)).not.toBeInTheDocument(); // only while the columns are on
    unmount();
    const view = renderCard({ dataset: { ...makeValueLayer(), dataset_type: "TRIBS_OUT_QOUT" }, uniqueId: "Nwt_mm" });
    expect(screen.getByLabelText("3D columns")).not.toBeChecked();
    view.unmount();
    renderCard({ dataset: { ...makeValueLayer(), dataset_type: "TRIBS_OUT_MRF" }, uniqueId: "Nwt_mm" });
    expect(screen.queryByLabelText("3D columns")).not.toBeInTheDocument();
  });

  it("switches the columns on right away and saves it on the dataset", async () => {
    const dataset = makeValueLayer();
    const { setColumns, onColumnsChange } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    await userEvent.click(screen.getByLabelText("3D columns"));
    expect(setColumns).toHaveBeenCalledWith(dataset.id, { enabled: true, scale: 1 });
    expect(onColumnsChange).toHaveBeenCalledWith({ enabled: true, scale: 1 });
  });

  it("shows the setting saved on the dataset, and the one of this session before it", () => {
    const dataset = { ...makeValueLayer(), attributes: { columns_3d: { enabled: true, scale: 2 } } };
    const { unmount } = renderCard({ dataset, uniqueId: "Nwt_mm" });
    expect(screen.getByLabelText("3D columns")).toBeChecked();
    expect(screen.getByLabelText("Height scale: 2×")).toHaveValue("2");
    unmount();
    renderCard({ dataset, uniqueId: "Nwt_mm", columns: { [dataset.id]: { enabled: true, scale: 0.5 } } });
    expect(screen.getByLabelText("Height scale: 0.5×")).toHaveValue("0.5");
  });

  /** A card whose column setting is kept as the app keeps it, so what is saved can be checked. */
  function renderStatefulCard(dataset, initial) {
    const onColumnsChange = jest.fn();
    const Card = () => {
      const [columns, setAll] = useState({ [dataset.id]: initial });
      const setColumns = (id, setting) => setAll((previous) => ({ ...previous, [id]: setting }));
      return (
        <GraphicsWindowVisualsContext.Provider value={{ colorRamps: {}, columns, setColumns }}>
          <LegendCard dataset={dataset} uniqueId="Nwt_mm" onColumnsChange={onColumnsChange} />
        </GraphicsWindowVisualsContext.Provider>
      );
    };
    render(<Card />);
    return { onColumnsChange };
  }

  it("scales the columns while the slider moves and saves the scale once, when it is let go", () => {
    const { onColumnsChange } = renderStatefulCard(makeValueLayer(), { enabled: true, scale: 1 });
    fireEvent.change(screen.getByLabelText(/Height scale/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Height scale/), { target: { value: "3" } });
    expect(screen.getByLabelText("Height scale: 3×")).toBeInTheDocument();
    expect(onColumnsChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(screen.getByLabelText(/Height scale/));
    fireEvent.blur(screen.getByLabelText(/Height scale/));
    expect(onColumnsChange).toHaveBeenCalledTimes(1);
    expect(onColumnsChange).toHaveBeenCalledWith({ enabled: true, scale: 3 });
  });

  it("saves a scale set with the keyboard, and nothing when a key changes nothing", () => {
    const { onColumnsChange } = renderStatefulCard(makeValueLayer(), { enabled: true, scale: 1 });
    const slider = screen.getByLabelText(/Height scale/);
    fireEvent.keyUp(slider, { key: "Tab" });
    expect(onColumnsChange).not.toHaveBeenCalled();
    fireEvent.change(slider, { target: { value: "1.25" } });
    fireEvent.keyUp(slider, { key: "ArrowRight" });
    expect(onColumnsChange).toHaveBeenCalledTimes(1);
    expect(onColumnsChange).toHaveBeenCalledWith({ enabled: true, scale: 1.25 });
  });
});
