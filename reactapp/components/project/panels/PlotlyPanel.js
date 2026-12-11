import PropTypes from "prop-types"
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Spinner from "react-bootstrap/Spinner";
import Plot from "react-plotly.js";
import styled from "styled-components";

import { datasetPropTypes } from "components/tree/propTypes";
import SlideSheet from "components/dialogs/SlideSheet"
import PlotSettingsMenu from "components/project/panels/PlotSettingsMenu";
import { AppContext, GraphicsWindowVisualsContext, SidePanelContext } from "react-tethys/context";
import { PLOT_SHEET_HEIGHT_FRACTION, VARIABLE_SEPARATOR, isSelectionOf, selectionDatasetId } from "constants/PlotConstants";
import { DO_NOT_SET_LAYER } from "constants/GraphicsWindowConstants";
import { useClockTime } from "lib/clockTime";
import { findValueVariable } from "lib/layerValues";
import { variablesPanelId as variablesPanelIdOf } from "lib/sidePanels";
import { isoToUtcMs } from "lib/meshTimeSeries";
import { ROOT_SCALE, rootRange, rootTicks, signedRoot } from "lib/rootAxis";
import { keepSeries, keptSeries, seriesKey } from "lib/seriesCache";
import { isAscending, thinSeries } from "lib/seriesDecimation";
import { onTimeseriesFailure } from "lib/timeseriesFailures";
import { describeLayer, variableTitle, variableLabel, variableUnits } from "lib/outputVariables";

// The plot fills the bottom half of the window (see PLOT_SHEET_STYLE), so the margins are kept tight: the bottom
// one still fits the two-line date ticks and the axis title. There is no plot title: the sheet header names the
// variable and the y axis carries its units. The legend (shown only for several series, see showLegend) runs
// along the bottom edge of the plot area, under the x axis.
const DEFAULT_PLOT_LAYOUT = {
  autosize: true,
  legend: { orientation: "h", yref: "container", yanchor: "bottom", y: 0, x: 0.5, xanchor: "center" },
  margin: { t: 40, r: 20, b: 70, l: 70 },
  yaxis: {
    type: "linear",
    autorange: true,
    automargin: true,
    title: {
      text: "Value",
      font: { size: 16 }
    }
  },
  xaxis: {
    title: { text: "Time", font: { size: 16 }},
    type: "date",
    tickformat: ' %H:%M\n%b %d, %Y',
    automargin: true,
  },
};

// Docked to the bottom of the page: the sheet's top edge sits at the vertical midpoint of the window so the map
// stays visible above it. The bottom margin keeps it clear of the Cesium timeline (the SlideSheet default).
const PLOT_SHEET_MARGIN_BOTTOM = "60px";
const PLOT_SHEET_STYLE = {
  height: `calc(${PLOT_SHEET_HEIGHT_FRACTION * 100}vh - ${PLOT_SHEET_MARGIN_BOTTOM})`,
  marginBottom: PLOT_SHEET_MARGIN_BOTTOM,
};

/** A legend only helps tell several series apart; a single series is already named by the sheet header. */
export const showLegend = (data) => data.length > 1;

/**
 * Titles for a series: the friendly label (the sheet header), its display units, and the two together
 * ("Depth to Groundwater (m)") for the y axis, from what the backend sends with the timeseries, falling back to the
 * layer name (and its header unit token) for older or uncovered variables.
 */
export function seriesTitles(dataset, layerName, plotData = {}) {
  const fallback = describeLayer(dataset, layerName);
  const variable = {
    name: layerName,
    label: plotData.label ?? fallback.label,
    units: plotData.units !== undefined ? plotData.units : fallback.units,
  };
  const label = variableLabel(variable);
  const units = variableUnits(variable);
  const title = variableTitle(variable);
  return { label, units, title, yAxis: title };
}

/** An axis back on autorange: without the range a zoom or pan left on it (Plotly writes it into the layout). */
function autorangedAxis(axis = {}) {
  // eslint-disable-next-line no-unused-vars
  const { range, ...rest } = axis;
  return { ...rest, autorange: true };
}

/** The layout with both axes framing the whole series again. */
export function reframedLayout(layout) {
  return { ...layout, xaxis: autorangedAxis(layout.xaxis), yaxis: autorangedAxis(layout.yaxis) };
}

const DEFAULT_PLOT_CONFIG = { responsive: true, displayModeBar: true };

// Plotly pads the first toolbar group by 8px and each button by 4px before its icon.
const MODEBAR_ICON_INSET_PX = 12;

/**
 * The left edge of the plot area (where the y axis is drawn) inside a plotted graph div, in px, or null before
 * the first draw. Read from `_fullLayout._size`, the computed size Plotly itself lays the axes out with: it
 * already includes automargin growth for long tick labels and titles.
 */
export function plotAreaLeft(graphDiv) {
  const left = graphDiv?._fullLayout?._size?.l;
  return typeof left === "number" && Number.isFinite(left) ? left : null;
}

const StyledPlot = styled(Plot)`
  height: 100%;
  .active {
    display: unset;
  };
  /* Plotly anchors its toolbar to the top-right corner; it sits at the top-left here, its first icon aligned
     with the y-axis line (--plot-left, set after each draw from Plotly's computed left margin, so long axis
     labels never run into it) and its tooltips opening to the right so the first ones are not cut off by the
     sheet's edge. The selectors repeat Plotly's own (".js-plotly-plot .plotly ...") so they outrank the rules it
     injects. */
  &.js-plotly-plot .plotly .modebar {
    left: calc(var(--plot-left, ${MODEBAR_ICON_INSET_PX}px) - ${MODEBAR_ICON_INSET_PX}px);
    right: auto;
    width: max-content; /* keep one row: anchored left, it would otherwise shrink-wrap and stack its groups */
  }
  &.js-plotly-plot .plotly .modebar [data-title]:before,
  &.js-plotly-plot .plotly .modebar [data-title]:after {
    right: auto;
    left: 50%;
  }
  &.js-plotly-plot .plotly .modebar [data-title]:before {
    margin-right: 0;
    margin-left: -6px;
  }
  &.js-plotly-plot .plotly .modebar [data-title]:after {
    margin-right: 0;
    margin-left: -18px;
  }
`;

// I'm going to keep this here for now in case we ever get the dynamic date/hour switching working
// eslint-disable-next-line no-unused-vars
function hoursFromDates(startDate, endDate) {
  const timeDifference = new Date(endDate).getTime() - startDate.getTime();
  const hoursDifference = timeDifference / (60 * 60 * 1000);
  return hoursDifference;
}

const MS_PER_HOUR = 60 * 60 * 1000;
// The color of the current-time marker on the timeline (graphics-window/timeline.css)
export const TIME_BAR_COLOR = "#ffc107";
const TIME_BAR_LINE = { color: TIME_BAR_COLOR, width: 3 };

/** The run's start on the map's clock, which reads the run's dates as UTC: the start date's own date and time. */
const runStartOnClock = (startDate) => Date.UTC(
  startDate.getFullYear(), startDate.getMonth(), startDate.getDate(),
  startDate.getHours(), startDate.getMinutes(), startDate.getSeconds()
);

/**
 * The x values of a series on the plot's date axis, from its times in hours since the start of the run: numbers of
 * milliseconds, which Plotly shows as UTC, counted from the run's start as the map's clock reads it. So the axis
 * shows the run's own dates and times, an hour of the run is an hour on the axis all year (model time has no
 * daylight saving), and no date is formatted per point: a long series has hundreds of thousands of them.
 */
export function plotTimes(startDate, hours) {
  const start = runStartOnClock(startDate);
  const times = new Float64Array(hours.length);
  for (let i = 0; i < hours.length; i++) {
    times[i] = start + hours[i] * MS_PER_HOUR;
  }
  return times;
}

// The line is an SVG trace ("scatter") whatever its length. The WebGL trace ("scattergl") draws a long series
// faster, but from 100,000 points on Plotly looks up the point under the mouse in an index (@plotly/point-cluster)
// that took 45 to 75 s per lookup on the 403,968 points of the Cedar Flats outlet: the page hung on the first
// hover and after every zoom.
const TRACE_TYPE = "scatter";

// The plot is given a long series thinned to its width (see lib/seriesDecimation). The width counts in steps, so
// that the series is not thinned and drawn again for every pixel the sheet is resized by, and before the first
// draw has measured the plot a common width stands in.
const PLOT_WIDTH_STEP_PX = 200;
const DEFAULT_PLOT_WIDTH_PX = 1000;

/** The pixel columns to thin a series to, for a plot area `width` px wide (null before the first draw). */
export const plotColumns = (width) =>
  Math.ceil((Number.isFinite(width) && width > 0 ? width : DEFAULT_PLOT_WIDTH_PX) / PLOT_WIDTH_STEP_PX) * PLOT_WIDTH_STEP_PX;

/**
 * The time range a plotted graph div shows, as [from, to] in the ms of the series' x values, or null when the
 * x axis frames the whole series (autorange) or nothing is plotted. Plotly keeps the range of a date axis as text;
 * `r2l` is its own conversion to the numbers the data is in.
 */
export function plotTimeRange(graphDiv) {
  const axis = graphDiv?._fullLayout?.xaxis;
  if (!axis || axis.autorange || !Array.isArray(axis.range) || typeof axis.r2l !== "function") return null;
  const from = axis.r2l(axis.range[0]);
  const to = axis.r2l(axis.range[1]);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return [Math.min(from, to), Math.max(from, to)];
}

/**
 * What to draw of a series ({ times, values, ascending }) on a plot `columns` pixel columns wide that shows
 * `timeRange` (null: the whole series). A range is drawn with as much again on each side, so that the line is
 * there while the plot is dragged to pan; Plotly reports the new range, and the series is thinned again, when
 * the drag ends.
 */
export function seriesToDraw(series, timeRange, columns) {
  const { times, values } = series;
  if (!series.ascending || times.length === 0) return { x: times, y: values }; // no range to search in
  if (timeRange === null) {
    return thinSeries(times, values, { from: times[0], to: times[times.length - 1], columns });
  }
  const span = timeRange[1] - timeRange[0];
  return thinSeries(times, values, { from: timeRange[0] - span, to: timeRange[1] + span, columns: 3 * columns });
}

const sameRange = (a, b) => a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);

/**
 * What the y axis of a plotted graph div shows, as [low, high] in the numbers of the axis (for a square root
 * scale: roots, see lib/rootAxis), or null before the first draw.
 */
export function plotValueRange(graphDiv) {
  const range = graphDiv?._fullLayout?.yaxis?.range;
  if (!Array.isArray(range) || !Number.isFinite(range[0]) || !Number.isFinite(range[1])) return null;
  return [Math.min(range[0], range[1]), Math.max(range[0], range[1])];
}

// On a square root scale the series is drawn at its roots (see lib/rootAxis): the hover label tells the value
// itself, written as Plotly writes a point by default, to six digits
const ROOT_HOVER = "(%{x}, %{customdata:.6~r})<extra></extra>";
// The ticks of a square root scale: about this many in what the axis shows
const ROOT_TICKS = 6;

const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((item, i) => item === b[i]);

/** The y axis of a layout without the ticks of a square root scale, for Plotly to pick its own again. */
function withoutRootTicks(axis = {}) {
  // eslint-disable-next-line no-unused-vars
  const { tickmode, tickvals, ticktext, ...rest } = axis;
  return rest;
}

// How long the sheet shows that it is waiting for a series before it gives up (the backend answers a request it
// cannot serve with an error; this is for a reply that never comes, such as after a dropped connection).
export const TIMESERIES_TIMEOUT_MS = 60000;
// The spinner is shown once a series has been waited for this long: a reply that comes sooner draws without it
export const SPINNER_DELAY_MS = 300;

// The plot and, while a series is on its way, the spinner laid over it
const PLOT_AREA_STYLE = { position: "relative", width: "100%", height: "100%" };
const LOADING_OVERLAY_STYLE = {
  position: "absolute", inset: 0, zIndex: 1, display: "flex", alignItems: "center", justifyContent: "center",
  background: "rgba(255, 255, 255, 0.6)",
};

/**
 * The time of the map's clock as a vertical line across the plot (a Plotly layout shape), or null when there is
 * no clock time (no layer drives the clock) or no series.
 *
 * The line is placed by hours since the start of the run, the unit the series arrives in. For a value layer the
 * first row of the variable's values is at `variable.start` on the clock and at `hours[0]` in the series, which
 * ties the two time axes together without assuming how the browser reads the run's start date. Other layers fall
 * back on that start date.
 *
 * Before the first time of the series and after the last the line waits on that time, as the map shows the first
 * and the last row there (the clock may start earlier when another layer drives it, and runs one step past the
 * last row).
 */
export function plotTimeBar({ clockMs, variable, hours, startDate }) {
  if (clockMs === null || clockMs === undefined || !hours?.length || !startDate) return null;
  const firstRowMs = isoToUtcMs(variable?.start ?? null);
  const hoursNow = firstRowMs !== null
    ? hours[0] + (clockMs - firstRowMs) / MS_PER_HOUR
    : (clockMs - runStartOnClock(startDate)) / MS_PER_HOUR;
  const shown = Math.min(Math.max(hoursNow, hours[0]), hours[hours.length - 1]);
  const x = runStartOnClock(startDate) + shown * MS_PER_HOUR; // as the series' own x values (see plotTimes)
  return { type: "line", xref: "x", yref: "paper", x0: x, x1: x, y0: 0, y1: 1, line: TIME_BAR_LINE };
}

// The backend keeps one handler per action (Backend.on replaces it) and every CZML dataset has a plot sheet, so the
// sheets share one handler that passes a series on to the sheet of the dataset it was read from. A reply without
// a dataset id (an older backend) goes to the sheet that was rendered last, which is the one that asked.
const timeseriesHandlers = new Map(); // dataset id -> handler of that dataset's plot sheet
let lastTimeseriesHandler = null;

function dispatchTimeseries(plotData) {
  const handler =
    plotData?.dataset_id !== undefined ? timeseriesHandlers.get(plotData.dataset_id) : lastTimeseriesHandler;
  handler?.(plotData);
}

/** The id of the selected point ("72" for "point_72 [<dataset id>]"), as it is sent with a pixel series request. */
const selectedPointId = (selection) => selection?.split(" [")[0].split(VARIABLE_SEPARATOR)[1];

/**
 * The sheet header: the series label and the point it is for ("Streamflow at Outlet", "Soil Moisture at node 1148",
 * node IDs as tRIBS numbers them), or "<label> Plot" for a basin series, "Empty Plot" with no layer shown.
 */
export function plotSheetTitle(label, selection) {
  if (!label) {
    return "Empty Plot";
  }
  const pointId = selection?.startsWith("point") ? selectedPointId(selection) : undefined;
  if (pointId === "Outlet") {
    return `${label} at Outlet`;
  }
  return pointId ? `${label} at node ${pointId}` : `${label} Plot`;
}

const PlotlyPanel = ({
  placement = "bottom",
  layout,
  config,
  panelId,
  dataset,
  realizationIndex,
  style,
  ...props
}) => {
  const { backend } = useContext(AppContext);
  const { hideSidePanel, visibleSidePanel, showPanel } = useContext(SidePanelContext);
  const { visibleCZMLObject, selectedCZMLPoint, setSelectedCZMLPoint, startDates } = useContext(GraphicsWindowVisualsContext);
  const handleClose = () => {
    hideSidePanel(panelId);
    if (isSelectionOf(selectedCZMLPoint, dataset.id)) {
      setSelectedCZMLPoint?.(null); // the globe's selection follows (see graphics-window/SelectionFocus)
    }
  }
  // The series on the plot, whole: { times, values, ascending, name }. What the plot is given of it depends on
  // the time range and the width of the plot (see seriesToDraw).
  const [series, setSeries] = useState(null);
  const [timeRange, setTimeRange] = useState(null); // the time range the plot shows; null: the whole series
  const [columns, setColumns] = useState(plotColumns(null));
  const plottedVariableRef = useRef(null); // the variable of the series on the plot
  const [seriesHours, setSeriesHours] = useState(null); // the times of the series, in hours since the run start
  const [loading, setLoading] = useState(false); // a series was asked for a while ago and has not arrived
  const loadingTimeoutRef = useRef(null);
  const spinnerDelayRef = useRef(null);
  const stopLoading = useCallback(() => {
    clearTimeout(loadingTimeoutRef.current);
    clearTimeout(spinnerDelayRef.current);
    loadingTimeoutRef.current = null;
    spinnerDelayRef.current = null;
    setLoading(false);
  }, []);
  // A spinner already shown for an earlier request stays; otherwise it waits out the delay of this one
  const startLoading = useCallback(() => {
    clearTimeout(loadingTimeoutRef.current);
    clearTimeout(spinnerDelayRef.current);
    loadingTimeoutRef.current = setTimeout(stopLoading, TIMESERIES_TIMEOUT_MS);
    spinnerDelayRef.current = setTimeout(() => setLoading(true), SPINNER_DELAY_MS);
  }, [stopLoading]);
  useEffect(() => () => {
    clearTimeout(loadingTimeoutRef.current);
    clearTimeout(spinnerDelayRef.current);
  }, []);
  const [plotLayout, setPlotLayout] = useState(layout);
  // The scale of the y axis, as picked in the settings menu: one of Plotly's axis types, or the square root
  // scale, which is drawn on a linear axis (see lib/rootAxis)
  const [yAxisScale, setYAxisScale] = useState(layout.yaxis?.type ?? "linear");
  const [valueRange, setValueRange] = useState(null); // what the y axis shows; null until a draw has told

  // Keep the toolbar aligned with the y axis: after each draw, publish the plot area's left edge as a CSS
  // variable on the graph div (see StyledPlot). Same value -> no re-render, so the draw/measure cycle settles.
  const graphDivRef = useRef(null);
  const [plotLeft, setPlotLeft] = useState(null);
  const handleInitialized = useCallback((figure, graphDiv) => {
    graphDivRef.current = graphDiv;
  }, []);
  // After each draw and each zoom, pan or reset: how wide the plot is and what time range it shows, which decide
  // what is drawn of a long series. The same values -> no re-render, as for the left edge.
  const handleAfterPlot = useCallback(() => {
    const graphDiv = graphDivRef.current;
    setPlotLeft(plotAreaLeft(graphDiv));
    setColumns(plotColumns(graphDiv?._fullLayout?._size?.w));
    const shownRange = plotTimeRange(graphDiv);
    setTimeRange((previous) => (sameRange(previous, shownRange) ? previous : shownRange));
    const shownValues = plotValueRange(graphDiv);
    setValueRange((previous) => (sameRange(previous, shownValues) ? previous : shownValues));
  }, []);
  // A zoom, pan or reset, or another tool picked in the plot's toolbar (box zoom, pan...). The tool is kept in
  // the layout: the plot is drawn again for every move of the time bar and after every pan, and a layout without
  // the tool puts Plotly back on its default one, box zoom.
  const handleRelayout = useCallback((change) => {
    const tool = change?.dragmode;
    if (tool !== undefined) {
      setPlotLayout((prevData) => (prevData.dragmode === tool ? prevData : { ...prevData, dragmode: tool }));
    }
    handleAfterPlot();
  }, [handleAfterPlot]);
  // eslint-disable-next-line no-unused-vars
  const [plotConfig, setPlotConfig] = useState(config);

  // What this sheet plots: the selected feature when it is one of this dataset, and the dataset's shown variable.
  // The series is asked for when one of the two changes, not when another dataset's layer or selection does, and
  // only if it is not one that was received a short while ago (see lib/seriesCache).
  const selection = selectionDatasetId(selectedCZMLPoint) === dataset.id ? selectedCZMLPoint : null;
  const variableName = visibleCZMLObject?.[dataset.id];
  const datasetRef = useRef(dataset); // for the titles, which must not ask for the series again
  datasetRef.current = dataset;
  const showSeriesRef = useRef(null); // puts a series on the plot, as of the last render (see showSeries)
  const datasetId = dataset.id;

  useEffect(() => {
    const isPoint = selection?.includes("point");
    const isPolygon = selection?.includes("polygon");
    if (!variableName || variableName === DO_NOT_SET_LAYER || !(isPoint || isPolygon)) {
      stopLoading(); // nothing to wait for (any more)
      return;
    }
    const pointId = isPoint ? selectedPointId(selection) : null;
    const kept = keptSeries(seriesKey(datasetId, variableName, pointId));
    if (kept) {
      stopLoading(); // of a request this selection has overtaken
    } else if (isPoint) {
      backend.do(
        backend.actions.DATASET_GET_PIXEL_TIMESERIES,
        {id: datasetId, point_id: pointId, variable: variableName}
      );
      startLoading();
    } else {
      backend.do(
        backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES,
        {id: datasetId, variable: variableName}
      );
      startLoading();
    }
    const titles = seriesTitles(datasetRef.current, variableName);
    setPlotLayout((prevData) => ({
      ...prevData,
      yaxis: {
        ...prevData.yaxis,
        title: {
          ...prevData.yaxis.title,
          text: titles.yAxis,
        },
      },
    }));
    if (kept) {
      showSeriesRef.current(kept);
    }
  }, [backend, datasetId, selection, variableName, startLoading, stopLoading]);

  // The series arrives with its values already in display units and how to label it (label, units); older
  // backends send only x and y, in which case the titles derived from the layer name stay.
  const handleTimeseries = (plotData) => {
    // The reply says what it answers (variable and, for a pixel series, point): it is kept under that, whether or
    // not it is still the one waited for. An older backend sends neither, and its reply is not kept.
    if (plotData.name !== undefined) {
      keepSeries(seriesKey(dataset.id, plotData.name, plotData.point_id), plotData);
    }
    // Drop a reply that a newer request has overtaken; one from an older backend is plotted as before.
    const overtaken =
      (plotData.name !== undefined && plotData.name !== visibleCZMLObject?.[dataset.id]) ||
      (plotData.point_id !== undefined && String(plotData.point_id) !== selectedPointId(selectedCZMLPoint));
    if (overtaken) {
      return; // still waiting for the reply to the newer request
    }
    stopLoading();
    showSeries(plotData);
  };

  /** Put a series (a reply of the backend, just received or kept from before) on the plot. */
  const showSeries = (plotData) => {
    const startDate = startDates[realizationIndex];
    const layerName = plotData.name ?? visibleCZMLObject?.[dataset.id];
    const titles = seriesTitles(dataset, layerName, plotData);
    setSeriesHours(plotData.x);
    const times = plotTimes(startDate, plotData.x);
    setSeries({ times, values: plotData.y, ascending: isAscending(times), name: titles.label });
    // Another variable has another range: frame its whole series, whatever zoom was left from the previous one.
    // Another feature of the same variable keeps the zoom, so features can be compared over the same window.
    const reframe = plottedVariableRef.current !== null && plottedVariableRef.current !== layerName;
    plottedVariableRef.current = layerName;
    const retitle = plotData.label !== undefined || plotData.units !== undefined;
    if (reframe || retitle) {
      setPlotLayout((prevData) => {
        const next = reframe ? reframedLayout(prevData) : prevData;
        if (!retitle) return next;
        return { ...next, yaxis: { ...next.yaxis, title: { ...next.yaxis.title, text: titles.yAxis } } };
      });
    }
  };

  showSeriesRef.current = showSeries; // for the effect above, which must not run again for every render

  // The backend could not serve a request (its error is shown as a toast): stop waiting, unless it was a request
  // that a newer one has overtaken.
  const handleTimeseriesFailure = (request) => {
    const current =
      request?.variable === variableName &&
      (request?.point_id === undefined || String(request.point_id) === selectedPointId(selection));
    if (current) {
      stopLoading();
    }
  };

  // Registered after every render so the handlers see the current selection and start dates.
  useEffect(() => {
    const endFailureHandling = onTimeseriesFailure(dataset.id, handleTimeseriesFailure);
    timeseriesHandlers.set(dataset.id, handleTimeseries);
    lastTimeseriesHandler = handleTimeseries;
    backend.on(backend.actions.DATASET_GET_PIXEL_TIMESERIES, dispatchTimeseries);
    backend.on(backend.actions.DATASET_GET_MRF_OR_RFT_TIMESERIES, dispatchTimeseries);
    return () => {
      endFailureHandling();
      if (timeseriesHandlers.get(dataset.id) === handleTimeseries) {
        timeseriesHandlers.delete(dataset.id);
      }
      if (lastTimeseriesHandler === handleTimeseries) {
        lastTimeseriesHandler = null;
      }
    };
  });

  // Another scale puts the values elsewhere on the axis: the y axis frames the series again (the time range the
  // plot shows stays), and is told its range anew by the next draw. The scale in use, picked again, changes nothing.
  const handleYAxisScaleChange = (scale) => {
    if (scale === yAxisScale) return;
    setYAxisScale(scale);
    setValueRange(null);
    setPlotLayout((prevData) => ({
      ...prevData,
      yaxis: { ...withoutRootTicks(autorangedAxis(prevData.yaxis)), type: scale === ROOT_SCALE ? "linear" : scale },
    }));
  };

  const variablesPanelId = variablesPanelIdOf(dataset.id);
  const variablesPanelOpen = visibleSidePanel.includes(variablesPanelId);
  const handleToggleVariablesPanel = () => {
    if (variablesPanelOpen) {
      hideSidePanel(variablesPanelId);
    } else {
      showPanel(variablesPanelId);
    }
  };

  // The trace is only made anew when what it draws changes: the plot is rendered again for every move of the
  // time bar, and must find the same data then.
  const plotData = useMemo(() => {
    if (series === null) return [];
    const { x, y } = seriesToDraw(series, timeRange, columns);
    const trace = {
      x,
      y,
      name: series.name,
      type: TRACE_TYPE,
      mode: "lines", // no markers: an hourly series is thousands of them, hiding the line
      line: { color: "red" },
    };
    if (yAxisScale !== ROOT_SCALE) return [trace];
    // On a square root scale the line is drawn at the roots of the values, which the hover label still tells
    const roots = Array.from(y ?? [], (value) => signedRoot(value));
    return [{ ...trace, y: roots, customdata: y, hovertemplate: ROOT_HOVER }];
  }, [series, timeRange, columns, yAxisScale]);

  // The ticks of a square root scale are labelled here, with the values at the roots the axis shows: the range
  // the last draw reported, and before a draw that of the series. They are kept in the layout's own y axis, as
  // Plotly writes a zoom into that object and must find it again at the next draw.
  const rootAxisRange = yAxisScale === ROOT_SCALE ? valueRange ?? rootRange(plotData[0]?.customdata) : null;
  const rootLow = rootAxisRange?.[0] ?? null;
  const rootHigh = rootAxisRange?.[1] ?? null;
  useEffect(() => {
    if (rootLow === null || rootHigh === null) return;
    // As far again beyond each end, at the same spacing: the ticks are there while the plot is dragged to pan
    // (Plotly reports the new range, and the ticks are made anew, when the drag ends)
    const span = rootHigh - rootLow;
    const ticks = rootTicks(rootLow - span, rootHigh + span, 3 * ROOT_TICKS - 2);
    setPlotLayout((prevData) => (
      sameList(prevData.yaxis?.tickvals, ticks.tickvals)
        ? prevData
        : { ...prevData, yaxis: { ...prevData.yaxis, tickmode: "array", ...ticks } }
    ));
  }, [rootLow, rootHigh]);

  // The time shown on the map, as a line on the plot. Only an open sheet follows the clock.
  const shown = visibleSidePanel.includes(panelId);
  const clockMs = useClockTime(shown && series !== null);
  const timeBar = plotTimeBar({
    clockMs,
    variable: findValueVariable(dataset, visibleCZMLObject?.[dataset.id]),
    hours: seriesHours,
    startDate: startDates?.[realizationIndex],
  });
  const layerShown = visibleCZMLObject?.[dataset.id];
  const title = plotSheetTitle(
    layerShown && layerShown !== DO_NOT_SET_LAYER ? seriesTitles(dataset, layerShown).label : null, selection
  );

  return (
    <SlideSheet
      title={title}
      actions={
        <PlotSettingsMenu
          yAxisScale={yAxisScale}
          onYAxisScaleChange={handleYAxisScaleChange}
          variablesPanelOpen={variablesPanelOpen}
          onToggleVariablesPanel={handleToggleVariablesPanel}
        />
      }
      show={shown}
      placement={placement}
      onClose={handleClose}
      style={{ ...PLOT_SHEET_STYLE, ...style }}
      data-plot-sheet="" // lets graphics-window/SelectionFocus measure what the sheet covers
      {...props}
    >
      <div style={PLOT_AREA_STYLE}>
        {loading && (
          <div style={LOADING_OVERLAY_STYLE} data-testid="plot-loading">
            <Spinner animation="border" role="status">
              <span className="visually-hidden">Loading the series…</span>
            </Spinner>
          </div>
        )}
        <StyledPlot
          data={plotData}
          layout={{ ...plotLayout, showlegend: showLegend(plotData), shapes: timeBar ? [timeBar] : [] }}
          config={plotConfig}
          // react-plotly's default style is an inline-block div with no width, which Plotly sizes to its 700px
          // default; an explicit full-size block (plus the resize handler) makes the plot track the sheet.
          style={{ position: "relative", width: "100%", height: "100%", "--plot-left": plotLeft === null ? undefined : `${plotLeft}px` }}
          useResizeHandler
          onInitialized={handleInitialized}
          onAfterPlot={handleAfterPlot}
          onRelayout={handleRelayout}
        />
      </div>
    </SlideSheet>
  );
};

PlotlyPanel.propTypes = {
  placement: PropTypes.oneOf(["start", "end", "top", "bottom"]),
  panelId: PropTypes.string.isRequired,
  realizationIndex: PropTypes.number.isRequired,
  dataset: datasetPropTypes.isRequired,

  // Trust me these are as precise as it can be without taking days off your life
  layout: PropTypes.object,
  config: PropTypes.object,
  style: PropTypes.object, // merged over the bottom-half docking style
};

PlotlyPanel.defaultProps = {
  placement: "bottom",
  layout: DEFAULT_PLOT_LAYOUT,
  config: DEFAULT_PLOT_CONFIG,
}

export default PlotlyPanel;
