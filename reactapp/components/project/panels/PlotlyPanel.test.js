/* eslint-disable react/prop-types -- the Plot mock below just echoes its props */
import userEvent from "@testing-library/user-event";
import { act, render, screen } from "@testing-library/react";

import { mockBackend, mockBackendAfterEach } from "config/tests/mocks/backend";
import { makeMrfDataset, makeValueLayer } from "config/tests/mocks/meshMock";
import { setClockTime } from "lib/clockTime";
import { AppContext, GraphicsWindowVisualsContext, SidePanelContext } from "react-tethys/context";
import newUUID from "lib/uuid";
import { timeseriesRequestFailed } from "lib/timeseriesFailures";
import PlotlyPanel, {
  TIME_BAR_COLOR, TIMESERIES_TIMEOUT_MS, WEBGL_MIN_POINTS, plotAreaLeft, plotTimeBar, plotTimes, reframedLayout,
  seriesTitles, showLegend, traceType,
} from "./PlotlyPanel";

// A plotted graph div as Plotly leaves it: the plot area starts 85px in (a long y-axis title, say)
const FAKE_GRAPH_DIV = { _fullLayout: { _size: { l: 85 } } };

let mockLastData = null; // the traces the plot was last given
let mockLastLayout = null; // the layout object the plot was last given (Plotly writes a zoom into it)

jest.mock("react-plotly.js", () => function PlotMock(props) {
  const React = require("react");
  // eslint-disable-next-line no-undef
  mockLastLayout = props.layout;
  // eslint-disable-next-line no-undef
  mockLastData = props.data;
  React.useEffect(() => {
    props.onInitialized?.({}, FAKE_GRAPH_DIV);
    props.onAfterPlot?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once, like Plotly's first draw
  return (
  <div
    data-testid="plot"
    data-plot-left={props.style?.["--plot-left"] ?? ""}
    data-title={String(props.layout?.title)}
    data-showlegend={String(props.layout?.showlegend)}
    data-legend-orientation={props.layout?.legend?.orientation}
    data-ytype={props.layout?.yaxis?.type}
    data-yaxis={props.layout?.yaxis?.title?.text}
    data-xaxis={props.layout?.xaxis?.title?.text}
    data-autosize={String(props.layout?.autosize)}
    data-trace={props.data?.[0]?.name ?? ""}
    data-mode={props.data?.[0]?.mode ?? ""}
    data-y={JSON.stringify(props.data?.[0]?.y ?? null)}
  />
  );
});

afterEach(() => {
  mockBackendAfterEach();
  act(() => setClockTime(null));
});

async function renderPanel(dataset, layerName, selectedCZMLPoint, { otherPanels = [] } = {}) {
  const { server, backend } = await mockBackend();
  const panelId = `plotly-panel-${dataset.id}`;
  const sidePanels = { hideSidePanel: jest.fn(), showPanel: jest.fn(), visibleSidePanel: [panelId, ...otherPanels] };
  const setSelectedCZMLPoint = jest.fn();
  const startDates = [new Date(Date.UTC(2004, 5, 1))];
  // The panel with the given shown variables ({ dataset id: layer name }), selection and dataset
  const panel = (visibleCZMLObject, selection, panelDataset = dataset) => (
    <AppContext.Provider value={{ backend, csrf: "12345" }}>
      <GraphicsWindowVisualsContext.Provider
        value={{ visibleCZMLObject, selectedCZMLPoint: selection, setSelectedCZMLPoint, startDates }}
      >
        <SidePanelContext.Provider value={sidePanels}>
          <PlotlyPanel dataset={panelDataset} panelId={panelId} realizationIndex={0} />
        </SidePanelContext.Provider>
      </GraphicsWindowVisualsContext.Provider>
    </AppContext.Provider>
  );
  const { rerender } = render(panel({ [dataset.id]: layerName }, selectedCZMLPoint));
  const rerenderWith = (...args) => rerender(panel(...args));
  return { server, backend, sidePanels, setSelectedCZMLPoint, rerenderWith };
}

/** The time series requests the server has received, as { type, payload }. */
const timeseriesRequests = (server) => server.messages
  .map((message) => JSON.parse(message))
  .filter((message) => message.action.type.includes("TIMESERIES"))
  .map((message) => ({ type: message.action.type, payload: message.payload }));

describe("seriesTitles", () => {
  it("prefers the label and units sent with the series, then the dataset's variables, then the layer name", () => {
    const mrf = makeMrfDataset();
    expect(seriesTitles(mrf, "MDGW")).toEqual({
      label: "Depth to Groundwater", units: "m", title: "Depth to Groundwater (m)", yAxis: "Depth to Groundwater (m)",
    });
    expect(seriesTitles(mrf, "MDGW", { label: "Groundwater depth", units: "mm" }).title).toBe("Groundwater depth (mm)");
    expect(seriesTitles({ id: "x", viz: { type: "czml", url: [] } }, "Nwt_mm")).toEqual({
      label: "Nwt", units: "mm", title: "Nwt (mm)", yAxis: "Nwt (mm)",
    });
    // No units anywhere: the y-axis title is just the label
    expect(seriesTitles({ id: "x", viz: { type: "czml", url: [] } }, "Hsrf")).toEqual({
      label: "Hsrf", units: null, title: "Hsrf", yAxis: "Hsrf",
    });
    expect(seriesTitles({ id: "x", viz: { type: "czml", url: [] } }, "Hsrf", { label: "Hsrf", units: "m³/s" }).yAxis).toBe("Hsrf (m³/s)");
  });
});

describe("PlotlyPanel", () => {
  it("docks to the bottom half of the window, with a plot that fills it", async () => {
    const mrf = makeMrfDataset();
    await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("offcanvas-bottom");
    expect(dialog.style.height).toBe("calc(50vh - 60px)");
    expect(dialog.style.marginBottom).toBe("60px");
    expect(screen.getByTestId("plot")).toHaveAttribute("data-autosize", "true");
  });

  it("requests the raw layer name and titles the plot with the friendly label and units", async () => {
    const mrf = makeMrfDataset();
    const { server } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await expect(server).toReceiveMessage(
      expect.stringContaining(`"type":"DATASET_GET_MRF_OR_RFT_TIMESERIES"},"payload":{"id":"${mrf.id}","variable":"MDGW"}`)
    );
    expect(screen.getByText("Depth to Groundwater Plot")).toBeInTheDocument(); // the units are on the y axis
    const plot = screen.getByTestId("plot");
    expect(plot).toHaveAttribute("data-title", "undefined"); // no plot title: the header and y axis already name it
    expect(plot).toHaveAttribute("data-yaxis", "Depth to Groundwater (m)");
    expect(plot).toHaveAttribute("data-xaxis", "Time");
  });

  it("plots the series the backend sends, in its display units, named after the label", async () => {
    const mrf = makeMrfDataset();
    const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await server.nextMessage;
    await act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
        payload: { x: [1, 2], y: [1.9, 2.0], name: "MDGW", label: "Depth to Groundwater", units: "m" },
      }));
    });
    const plot = screen.getByTestId("plot");
    expect(plot).toHaveAttribute("data-trace", "Depth to Groundwater");
    expect(plot).toHaveAttribute("data-y", "[1.9,2]");
    expect(plot).toHaveAttribute("data-mode", "lines"); // the line only, no markers
    expect(plot).toHaveAttribute("data-yaxis", "Depth to Groundwater (m)");
    expect(plot).toHaveAttribute("data-title", "undefined");
    expect(plot).toHaveAttribute("data-showlegend", "false"); // one series: the header names it
    expect(plot).toHaveAttribute("data-legend-orientation", "h"); // several series would list them under the plot
  });

  it("changes the y-axis scale from the settings menu in the header", async () => {
    const user = userEvent.setup();
    const mrf = makeMrfDataset();
    await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    expect(screen.getByTestId("plot")).toHaveAttribute("data-ytype", "linear");
    const header = screen.getByTestId("slide-sheet-actions");
    await user.click(screen.getByRole("button", { name: "Plot settings" }));
    expect(header).toContainElement(screen.getByRole("button", { name: "Plot settings" }));
    await user.click(screen.getByText("Y Axis Scale: Linear"));
    await user.click(screen.getByRole("menuitemradio", { name: "Log" }));
    expect(screen.getByTestId("plot")).toHaveAttribute("data-ytype", "log");
    await user.click(screen.getByRole("button", { name: "Plot settings" }));
    expect(screen.getByText("Y Axis Scale: Log")).toBeInTheDocument();
  });

  it("opens the dataset's Variables panel from the settings menu", async () => {
    const user = userEvent.setup();
    const mrf = makeMrfDataset();
    const { sidePanels } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await user.click(screen.getByRole("button", { name: "Plot settings" }));
    await user.click(screen.getByRole("button", { name: "Open Variables Panel" }));
    expect(sidePanels.showPanel).toHaveBeenCalledWith(`slide-panel-${mrf.id}`);
    expect(sidePanels.hideSidePanel).not.toHaveBeenCalled();
  });

  it("closes the dataset's Variables panel from the settings menu when it is open", async () => {
    const user = userEvent.setup();
    const mrf = makeMrfDataset();
    const { sidePanels } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`, { otherPanels: [`slide-panel-${mrf.id}`] });
    await user.click(screen.getByRole("button", { name: "Plot settings" }));
    await user.click(screen.getByRole("button", { name: "Close Variables Panel" }));
    expect(sidePanels.hideSidePanel).toHaveBeenCalledWith(`slide-panel-${mrf.id}`);
    expect(sidePanels.showPanel).not.toHaveBeenCalled();
  });

  it("hides itself and clears the selected feature when closed", async () => {
    const user = userEvent.setup();
    const mrf = makeMrfDataset();
    const { sidePanels, setSelectedCZMLPoint } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(sidePanels.hideSidePanel).toHaveBeenCalledWith(`plotly-panel-${mrf.id}`);
    expect(setSelectedCZMLPoint).toHaveBeenCalledWith(null);
    expect(screen.getByRole("dialog")).toHaveAttribute("data-plot-sheet");
  });

  it("leaves another dataset's selected feature alone when closed", async () => {
    const user = userEvent.setup();
    const mrf = makeMrfDataset();
    const { setSelectedCZMLPoint } = await renderPanel(mrf, "MDGW", "point_3 [some-other-dataset]");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(setSelectedCZMLPoint).not.toHaveBeenCalled();
  });

  it("aligns the toolbar with the y axis by publishing the plot area's left edge after each draw", async () => {
    const mrf = makeMrfDataset();
    await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    expect(screen.getByTestId("plot")).toHaveAttribute("data-plot-left", "85px");
  });

  it("reads the plot area's left edge from a plotted graph div, and nothing from an unplotted one", () => {
    expect(plotAreaLeft(FAKE_GRAPH_DIV)).toBe(85);
    expect(plotAreaLeft({})).toBeNull();
    expect(plotAreaLeft(null)).toBeNull();
    expect(plotAreaLeft({ _fullLayout: { _size: { l: NaN } } })).toBeNull();
  });

  it("shows a legend only when there are several series", () => {
    expect(showLegend([])).toBe(false);
    expect(showLegend([{ name: "a" }])).toBe(false);
    expect(showLegend([{ name: "a" }, { name: "b" }])).toBe(true);
  });

  it("puts both axes back on autorange, without the range of a zoom", () => {
    const layout = { autosize: true, xaxis: { type: "date", range: ["a", "b"], autorange: false }, yaxis: { type: "log", range: [0, 1], autorange: false } };
    expect(reframedLayout(layout)).toEqual({ autosize: true, xaxis: { type: "date", autorange: true }, yaxis: { type: "log", autorange: true } });
  });

  it("frames the whole series of a newly selected variable, and keeps a zoom for another feature of the same one", async () => {
    const mrf = makeMrfDataset();
    const { server, backend } = await mockBackend();
    const panelId = `plotly-panel-${mrf.id}`;
    const tree = (layerName, selected) => (
      <AppContext.Provider value={{ backend, csrf: "12345" }}>
        <GraphicsWindowVisualsContext.Provider
          value={{ visibleCZMLObject: { [mrf.id]: layerName }, selectedCZMLPoint: selected, setSelectedCZMLPoint: jest.fn(), startDates: [new Date(Date.UTC(2004, 5, 1))] }}
        >
          <SidePanelContext.Provider value={{ hideSidePanel: jest.fn(), showPanel: jest.fn(), visibleSidePanel: [panelId] }}>
            <PlotlyPanel dataset={mrf} panelId={panelId} realizationIndex={0} />
          </SidePanelContext.Provider>
        </GraphicsWindowVisualsContext.Provider>
      </AppContext.Provider>
    );
    const send = (payload) => act(async () => {
      server.send(JSON.stringify({ action: { id: newUUID(), type: backend.actions.DATASET_GET_PIXEL_TIMESERIES }, payload }));
    });
    const zoom = () => { // as Plotly leaves the layout after the user zooms
      Object.assign(mockLastLayout.xaxis, { range: ["2004-06-02", "2004-06-03"], autorange: false });
      Object.assign(mockLastLayout.yaxis, { range: [1, 2], autorange: false });
    };
    const { rerender } = render(tree("MDGW", `point_1 [${mrf.id}]`));
    await send({ x: [1, 2], y: [1, 2], name: "MDGW", point_id: "1" });
    zoom();

    rerender(tree("MDGW", `point_2 [${mrf.id}]`));
    await send({ x: [1, 2], y: [3, 4], name: "MDGW", point_id: "2" });
    expect(mockLastLayout.xaxis.range).toEqual(["2004-06-02", "2004-06-03"]); // same variable: the zoom stays

    rerender(tree("MSM", `point_2 [${mrf.id}]`));
    await send({ x: [1, 2], y: [30, 40], name: "MSM", point_id: "2" });
    expect(mockLastLayout.xaxis).toMatchObject({ autorange: true, type: "date" });
    expect(mockLastLayout.xaxis.range).toBeUndefined();
    expect(mockLastLayout.yaxis).toMatchObject({ autorange: true, type: "linear" });
    expect(mockLastLayout.yaxis.range).toBeUndefined();
  });

  describe("the time shown on the map", () => {
    const variable = { start: "2004-06-01T01:00:00Z", step_hours: 1 }; // the first row of the values, at hour 1 of the run
    const startDate = new Date(2004, 5, 1);
    const bar = (clockMs, overrides = {}) => plotTimeBar({ clockMs, variable, hours: [1, 2, 3], startDate, ...overrides });

    it("is a vertical line over the whole plot at the clock time, placed by hours since the run start", () => {
      expect(bar(Date.UTC(2004, 5, 1, 2, 30))).toMatchObject({
        type: "line", xref: "x", yref: "paper", y0: 0, y1: 1,
        x0: Date.UTC(2004, 5, 1, 2, 30), x1: Date.UTC(2004, 5, 1, 2, 30), // like the series' own x values
      });
    });

    it("is drawn in the color of the timeline's marker", () => {
      expect(bar(Date.UTC(2004, 5, 1, 2)).line.color).toBe(TIME_BAR_COLOR);
      expect(TIME_BAR_COLOR).toBe("#ffc107");
    });

    it("waits on the first and the last time of the series when the clock is outside it", () => {
      // another layer may drive the clock from an earlier time; the map shows the first row there
      expect(bar(Date.UTC(2004, 5, 1, 0, 3)).x0).toBe(Date.UTC(2004, 5, 1, 1));
      expect(bar(Date.UTC(2004, 5, 1, 3)).x0).toBe(Date.UTC(2004, 5, 1, 3));
      expect(bar(Date.UTC(2004, 5, 1, 3, 40)).x0).toBe(Date.UTC(2004, 5, 1, 3)); // the clock runs a step past the last row
      expect(bar(Date.UTC(2004, 5, 2)).x0).toBe(Date.UTC(2004, 5, 1, 3));
    });

    it("is placed from the run's start date for a layer without a value variable", () => {
      expect(bar(Date.UTC(2004, 5, 1, 2, 30), { variable: null }).x0).toBe(Date.UTC(2004, 5, 1, 2, 30));
    });

    it("is not shown without a clock time or a series", () => {
      expect(bar(null)).toBeNull();
      expect(bar(Date.UTC(2004, 5, 1, 2), { hours: null })).toBeNull();
      expect(bar(Date.UTC(2004, 5, 1, 2), { hours: [] })).toBeNull();
    });

    it("is drawn on the plot of a value layer and follows the clock", async () => {
      const layer = makeValueLayer();
      const { server, backend } = await renderPanel(layer, "Nwt_mm", `point_42 [${layer.id}]`);
      await server.nextMessage;
      act(() => setClockTime(Date.UTC(2004, 5, 1, 2)));
      expect(mockLastLayout.shapes).toEqual([]); // nothing plotted yet
      await act(async () => {
        server.send(JSON.stringify({
          action: { id: newUUID(), type: backend.actions.DATASET_GET_PIXEL_TIMESERIES },
          payload: { x: [1, 2, 3], y: [0, 50, 100], name: "Nwt_mm", point_id: "42" },
        }));
      });
      expect(mockLastLayout.shapes).toHaveLength(1);
      expect(mockLastLayout.shapes[0].x0).toBe(mockLastData[0].x[1]); // on the series' point of hour 2
      act(() => setClockTime(Date.UTC(2004, 5, 1, 3)));
      expect(mockLastLayout.shapes[0].x0).toBe(mockLastData[0].x[2]);
      act(() => setClockTime(null)); // no layer drives the clock
      expect(mockLastLayout.shapes).toEqual([]);
    });
  });

  it("ignores a series read from another dataset", async () => {
    const mrf = makeMrfDataset();
    const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await server.nextMessage;
    await act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
        payload: { x: [1, 2], y: [5, 6], dataset_id: "another-dataset", name: "MDGW", label: "Other", units: "m" },
      }));
    });
    expect(screen.getByTestId("plot")).toHaveAttribute("data-y", "null");
  });

  it("ignores a series of a variable that is no longer the selected one", async () => {
    const mrf = makeMrfDataset();
    const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
    await server.nextMessage;
    await act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
        payload: { x: [1, 2], y: [5, 6], dataset_id: mrf.id, name: "MAP", label: "Mean Areal Precipitation", units: "mm/hr" },
      }));
    });
    const plot = screen.getByTestId("plot");
    expect(plot).toHaveAttribute("data-y", "null");
    expect(plot).toHaveAttribute("data-yaxis", "Depth to Groundwater (m)");
  });

  it("ignores a series of a point that is no longer the selected one", async () => {
    const pixel = { ...makeMrfDataset(), dataset_type: "TRIBS_OUT_PIXEL", viz: { type: "czml", url: ["fdb/fc/czml/x-Nwt_mm.czml"] } };
    const { server, backend } = await renderPanel(pixel, "Nwt_mm", `point_72 [${pixel.id}]`);
    await server.nextMessage;
    const send = (pointId, y) => act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_PIXEL_TIMESERIES },
        payload: { x: [0, 1], y, dataset_id: pixel.id, point_id: pointId, name: "Nwt_mm", label: "Nwt", units: "mm" },
      }));
    });
    await send("15", [1, 2]);
    expect(screen.getByTestId("plot")).toHaveAttribute("data-y", "null");
    await send("72", [0, 18.3]);
    expect(screen.getByTestId("plot")).toHaveAttribute("data-y", "[0,18.3]");
  });

  it("gives a series to the plot sheet of its dataset, whichever sheet was rendered last", async () => {
    const first = makeMrfDataset();
    const second = { ...makeMrfDataset(), id: newUUID() };
    const { server, backend } = await mockBackend();
    const sidePanels = {
      hideSidePanel: jest.fn(),
      showPanel: jest.fn(),
      visibleSidePanel: [`plotly-panel-${first.id}`, `plotly-panel-${second.id}`],
    };
    render(
      <AppContext.Provider value={{ backend, csrf: "12345" }}>
        <GraphicsWindowVisualsContext.Provider
          value={{
            visibleCZMLObject: { [first.id]: "MDGW", [second.id]: "MDGW" },
            selectedCZMLPoint: `polygon_1 [${first.id}]`,
            setSelectedCZMLPoint: jest.fn(),
            startDates: [new Date(Date.UTC(2004, 5, 1))],
          }}
        >
          <SidePanelContext.Provider value={sidePanels}>
            <PlotlyPanel dataset={first} panelId={`plotly-panel-${first.id}`} realizationIndex={0} />
            <PlotlyPanel dataset={second} panelId={`plotly-panel-${second.id}`} realizationIndex={0} />
          </SidePanelContext.Provider>
        </GraphicsWindowVisualsContext.Provider>
      </AppContext.Provider>
    );
    await server.nextMessage;
    await act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
        payload: { x: [1, 2], y: [1.9, 2.0], dataset_id: first.id, name: "MDGW", label: "Depth to Groundwater", units: "m" },
      }));
    });
    const [firstPlot, secondPlot] = screen.getAllByTestId("plot");
    expect(firstPlot).toHaveAttribute("data-y", "[1.9,2]");
    expect(secondPlot).toHaveAttribute("data-y", "null");
  });

  it("keeps the layer-name titles for a series from an older backend", async () => {
    const pixel = { ...makeMrfDataset(), dataset_type: "TRIBS_OUT_PIXEL", viz: { type: "czml", url: ["fdb/fc/czml/x-Nwt_mm.czml"] } };
    const { server, backend } = await renderPanel(pixel, "Nwt_mm", `point_72 [${pixel.id}]`);
    await expect(server).toReceiveMessage(expect.stringContaining('"point_id":"72","variable":"Nwt_mm"'));
    await act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_PIXEL_TIMESERIES },
        payload: { x: [0, 1], y: [0, 18.3] },
      }));
    });
    expect(screen.getByText("Nwt Plot")).toBeInTheDocument();
    const plot = screen.getByTestId("plot");
    expect(plot).toHaveAttribute("data-title", "undefined");
    expect(plot).toHaveAttribute("data-yaxis", "Nwt (mm)");
    expect(plot).toHaveAttribute("data-trace", "Nwt");
  });
  describe("the x values of a series", () => {
    const startDate = new Date(2004, 5, 1, 6); // 06:00 on the run's own clock

    it("are milliseconds on the plot's date axis, counted in run hours from the run's start", () => {
      expect(Array.from(plotTimes(startDate, [0, 0.0625, 18, 24]))).toEqual([
        Date.UTC(2004, 5, 1, 6), Date.UTC(2004, 5, 1, 6, 3, 45), Date.UTC(2004, 5, 2, 0), Date.UTC(2004, 5, 2, 6),
      ]);
    });

    it("keep the times of the hour after midnight, which some browsers write as 24:03:45, no time to Plotly", () => {
      const afterMidnight = plotTimes(startDate, [18, 18.0625, 18.5]); // 00:00:00, 00:03:45, 00:30:00
      expect(Array.from(afterMidnight).every(Number.isFinite)).toBe(true);
      expect(afterMidnight[1] - afterMidnight[0]).toBe(225000);
    });

    it("advance an hour for every hour of the run, across a daylight saving change too", () => {
      const march = plotTimes(new Date(2021, 2, 13), [0, 24, 48]); // the US changed clocks on March 14, 2021
      expect([march[1] - march[0], march[2] - march[1]]).toEqual([86400000, 86400000]);
    });

    it("are given to the plot as numbers", async () => {
      const mrf = makeMrfDataset();
      const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      await act(async () => {
        server.send(JSON.stringify({
          action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
          payload: { x: [1, 2], y: [1.9, 2.0], dataset_id: mrf.id, name: "MDGW" },
        }));
      });
      // the test's run starts at 2004-06-01T00:00Z, read on the clock of the machine the test runs on
      const runStart = new Date(Date.UTC(2004, 5, 1));
      expect(Array.from(mockLastData[0].x)).toEqual(Array.from(plotTimes(runStart, [1, 2])));
      expect(mockLastData[0].x[1] - mockLastData[0].x[0]).toBe(3600000);
    });
  });

  describe("a long series", () => {
    it("is drawn with WebGL, a short one as SVG", () => {
      expect(traceType(WEBGL_MIN_POINTS)).toBe("scatter");
      expect(traceType(WEBGL_MIN_POINTS + 1)).toBe("scattergl");
      expect(WEBGL_MIN_POINTS).toBe(20000);
    });

    it("gets a WebGL trace on the plot", async () => {
      const mrf = makeMrfDataset();
      const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      const hours = Array.from({ length: WEBGL_MIN_POINTS + 1 }, (_, i) => i);
      await act(async () => {
        server.send(JSON.stringify({
          action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES },
          payload: { x: hours, y: hours, dataset_id: mrf.id, name: "MDGW" },
        }));
      });
      expect(mockLastData[0].type).toBe("scattergl");
      expect(mockLastData[0].x).toHaveLength(WEBGL_MIN_POINTS + 1);
    });
  });

  describe("while the series is on its way", () => {
    const sendSeries = (server, backend, payload) => act(async () => {
      server.send(JSON.stringify({
        action: { id: newUUID(), type: backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES }, payload,
      }));
    });
    const failed = (dataset, variable) => ({
      action: { id: newUUID(), type: "DATASET_GET_MRF_OR_RFT_TIMESERIES" }, payload: { id: dataset.id, variable },
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it("shows a spinner over the plot from the request to the reply", async () => {
      const mrf = makeMrfDataset();
      const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      expect(screen.getByRole("status")).toHaveTextContent("Loading the series");
      await sendSeries(server, backend, { x: [1, 2], y: [1.9, 2.0], dataset_id: mrf.id, name: "MDGW" });
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByTestId("plot")).toHaveAttribute("data-y", "[1.9,2]");
    });

    it("shows no spinner when there is nothing to ask for", async () => {
      const mrf = makeMrfDataset();
      await renderPanel(mrf, "MDGW", null);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("keeps the spinner for a reply that a newer request has overtaken", async () => {
      const mrf = makeMrfDataset();
      const { server, backend } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      await sendSeries(server, backend, { x: [1, 2], y: [5, 6], dataset_id: mrf.id, name: "MAP" });
      expect(screen.getByRole("status")).toBeInTheDocument();
    });

    it("stops waiting when the backend could not serve the request", async () => {
      const mrf = makeMrfDataset();
      const { server } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      act(() => timeseriesRequestFailed(failed(mrf, "MAP"))); // an earlier request: the reply for MDGW is still due
      expect(screen.getByRole("status")).toBeInTheDocument();
      act(() => timeseriesRequestFailed({ action: { type: "DATASET_DELETE" }, payload: { id: mrf.id } }));
      expect(screen.getByRole("status")).toBeInTheDocument();
      act(() => timeseriesRequestFailed(failed(mrf, "MDGW")));
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("stops waiting for a reply that does not come", async () => {
      const mrf = makeMrfDataset();
      const selection = `polygon_1 [${mrf.id}]`;
      const { server, rerenderWith } = await renderPanel(mrf, "MDGW", selection);
      await server.nextMessage;
      jest.useFakeTimers();
      rerenderWith({ [mrf.id]: "MAP" }, selection); // a new request, whose wait is on the fake timers
      act(() => jest.advanceTimersByTime(TIMESERIES_TIMEOUT_MS - 1));
      expect(screen.getByRole("status")).toBeInTheDocument();
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });

  describe("asking for the series", () => {
    it("asks again when the dataset's variable or its selected feature changes", async () => {
      const layer = makeValueLayer();
      const { server, rerenderWith } = await renderPanel(layer, "Nwt_mm", `point_42 [${layer.id}]`);
      await server.nextMessage;
      rerenderWith({ [layer.id]: "Nf_mm" }, `point_42 [${layer.id}]`);
      await expect(server).toReceiveMessage(expect.stringContaining('"point_id":"42","variable":"Nf_mm"'));
      rerenderWith({ [layer.id]: "Nf_mm" }, `point_1656 [${layer.id}]`);
      await expect(server).toReceiveMessage(expect.stringContaining('"point_id":"1656","variable":"Nf_mm"'));
      expect(timeseriesRequests(server).map(({ payload }) => [payload.point_id, payload.variable])).toEqual([
        ["42", "Nwt_mm"], ["42", "Nf_mm"], ["1656", "Nf_mm"],
      ]);
    });

    it("does not ask again when another dataset's layer changes or the dataset is updated", async () => {
      const layer = makeValueLayer();
      const selection = `point_42 [${layer.id}]`;
      const { server, rerenderWith } = await renderPanel(layer, "Nwt_mm", selection);
      await server.nextMessage;
      rerenderWith({ [layer.id]: "Nwt_mm", "another-dataset": "MAP" }, selection); // another layer is shown
      rerenderWith({ [layer.id]: "Nwt_mm", "another-dataset": "MDGW" }, selection, { ...layer, name: "Renamed" });
      // a request that does follow marks the end of what was sent
      rerenderWith({ [layer.id]: "Nf_mm", "another-dataset": "MDGW" }, selection, { ...layer, name: "Renamed" });
      await expect(server).toReceiveMessage(expect.stringContaining('"variable":"Nf_mm"'));
      expect(timeseriesRequests(server).map(({ payload }) => payload.variable)).toEqual(["Nwt_mm", "Nf_mm"]);
    });

    it("stops waiting when the feature is no longer selected", async () => {
      const mrf = makeMrfDataset();
      const { server, rerenderWith } = await renderPanel(mrf, "MDGW", `polygon_1 [${mrf.id}]`);
      await server.nextMessage;
      expect(screen.getByRole("status")).toBeInTheDocument();
      rerenderWith({ [mrf.id]: "MDGW" }, null);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
  });
});
