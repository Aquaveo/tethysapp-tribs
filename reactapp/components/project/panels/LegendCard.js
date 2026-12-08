import PropTypes from "prop-types";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import Button from "react-bootstrap/Button";
import Collapse from "react-bootstrap/Collapse";
import Form from "react-bootstrap/Form";
import { BsChevronDown, BsChevronRight } from "react-icons/bs";
import Select from "react-select";

import MinimalButton from "components/buttons/MinimalButton";
import GltfLegend from "components/project/panels/GltfLegend";
import RampPicker from "components/project/panels/RampPicker";
import { getLayerItems } from "components/project/panels/VariablesPanel";
import { datasetPropTypes } from "components/tree/propTypes";
import { DATASET_VIZ_TYPES } from "constants/GraphicsWindowConstants";
import { GraphicsWindowVisualsContext } from "react-tethys/context";
import useLayerValues from "hooks/useLayerValues";
import { isDefaultRamp, rampOptions, resolveRampName } from "lib/colorRamps";
import {
  LINEAR, LOG, SCALE_TYPES, changedSetting, colorScaleSetting, colorScaleSettings, resolveColorScale, scaleTypesFor,
  smallestPositive,
} from "lib/colorScale";
import { MAX_SCALE, MIN_SCALE, resolveColumns, SCALE_STEP, supportsColumns } from "lib/columns";
import { formatValue } from "lib/formatValue";
import { featureValue, findValueVariable, hasValues, rowIndexForTime, rowTime } from "lib/layerValues";
import { formatTimestepTime, isTimeDynamic, makeActiveTimeSeries } from "lib/meshTimeSeries";
import { describeLayer, groupByTier, isLayerOf, variableLabel, variableUnits } from "lib/outputVariables";

/** The caret of the variable select: the one the ramp picker's button has (see RampPicker). */
const VariableCaret = () => (
  <span aria-hidden style={{ display: "inline-flex", padding: "0 0.4rem" }}><BsChevronDown size="0.8em" /></span>
);

// The variable select, small: the text of the card's other small print, in a control without spare room. Its menu
// is portaled to the body (the side panel would clip it), over the panels.
const COMPACT_SELECT = {
  control: (base) => ({ ...base, minHeight: "1.75rem", fontSize: "0.85em" }),
  valueContainer: (base) => ({ ...base, padding: "0 0.4rem" }),
  input: (base) => ({ ...base, margin: 0, padding: 0 }),
  menuPortal: (base) => ({ ...base, zIndex: 2000, fontSize: "0.85em" }),
  option: (base) => ({ ...base, padding: "0.25rem 0.5rem" }),
};

/** An end of the color range as its input shows it: no more digits than tell it apart. */
const rangeText = (value) => String(Number(value.toPrecision(6)));

/**
 * An end (the minimum or the maximum) of a layer's color range, typed in. The number is taken when the input is
 * left or Enter is pressed: `onCommit(number)`, or `onCommit(null)` for an emptied input, which gives a typed end
 * back to the data. `check(number)` returns what is wrong with a number that cannot be used; it is then written under
 * the input, which goes back to the end in use.
 */
const RangeInput = ({ id, label, value, typed, check, onCommit }) => {
  const [text, setText] = useState(rangeText(value));
  const [error, setError] = useState(null);
  // The end changes from outside too: a typed end that was taken, or the smallest value of a layer that has loaded.
  // (Another variable, another scale and a reset give the input a new key, which starts it afresh: the end may be
  // the same number then, and a message about the entry before must not stay.)
  useEffect(() => {
    setText(rangeText(value));
    setError(null);
  }, [value]);

  const commit = () => {
    const trimmed = text.trim();
    const number = Number(trimmed);
    const problem = trimmed === "" ? null : Number.isFinite(number) ? check(number) : "Type a number.";
    setError(problem);
    // The input shows the end in use again, whatever was typed: a taken number comes back as the new end
    setText(rangeText(value));
    if (problem) return;
    if (trimmed === "") {
      if (typed) onCommit(null);
    } else if (number !== value) {
      onCommit(number);
    }
  };

  return (
    <div style={{ flex: 1 }}>
      <label htmlFor={id} style={{ fontSize: "0.85em" }}>{label}</label>
      <Form.Control
        id={id}
        size="sm"
        type="text"
        inputMode="decimal"
        value={text}
        isInvalid={Boolean(error)}
        onChange={(event) => {
          setText(event.target.value);
          setError(null); // it was about the entry before this one
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
      {error && (
        <div role="alert" style={{ fontSize: "0.8em", color: "#dc3545" }}>{error}</div>
      )}
    </div>
  );
};

RangeInput.propTypes = {
  id: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  value: PropTypes.number.isRequired, // the end in use
  typed: PropTypes.bool.isRequired, // whether it was typed in (else it is the data's)
  check: PropTypes.func.isRequired,
  onCommit: PropTypes.func.isRequired,
};

/**
 * One layer's legend in the global Legends panel: a collapsible card headed by the realization (if any) and the
 * dataset name, with the variable, the color scale (a browser-drawn bar for glTF meshes and value layers, or the
 * legend images written with the files), the units and the time step underneath.
 *
 * A glTF mesh or value layer has the picker of its color ramp (see RampPicker) as a small button at the right of
 * the bar, and its color scale (see lib/colorScale) per variable: the ramp is reversed from the picker's menu,
 * the scale in use is named under the bar (in brackets after the units), and its type and the ends of the range are
 * set under "Advanced settings", which is closed until it is asked for. The 3D columns of node and outlet
 * output are set there too.
 */
const LegendCard = ({
  dataset,
  uniqueId,
  legendUrls,
  subtitle,
  variable,
  realizationName,
  onColorRampChange,
  onColorScalesChange,
  onColumnsChange,
  defaultOpen = true,
}) => {
  const TETHYS_MEDIA_URL = process.env.TETHYS_MEDIA_URL;
  const {
    colorRamps, setColorRamp, colorScales, setColorScale, meshClockTime, selectedCZMLPoint, setCZMLLayer, setActiveTimeSeries, pinnedCell,
    columns, setColumns,
  } = useContext(GraphicsWindowVisualsContext);
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = `legend-card-body-${useId().replace(/:/g, "")}`;
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedId = `${bodyId}-advanced`;
  const [resets, setResets] = useState(0); // counted up by Reset, to start the range inputs afresh

  // glTF meshes and value layers (node, outlet and basin output, see lib/layerValues) are colored in the browser
  // with a user-selected ramp (see lib/colorRamps), and their legend is drawn from the variable's range.
  const isGltf = dataset?.viz?.type === DATASET_VIZ_TYPES.GLTF;
  const isValueLayer = hasValues(dataset);
  const picksRamp = isGltf || isValueLayer;
  const rampName = picksRamp ? resolveRampName(dataset, colorRamps) : null;
  const options = useMemo(() => (picksRamp ? rampOptions(dataset) : []), [picksRamp, dataset]);

  // A value layer shows, of the selected variable, the row of the last time at or before the clock time: the
  // legend names the time of that row.
  const valueVariable = isValueLayer ? findValueVariable(dataset, uniqueId) : null;
  const layerValues = useLayerValues(valueVariable ? TETHYS_MEDIA_URL + valueVariable.values : null);
  const valueRow = layerValues ? rowIndexForTime(layerValues, meshClockTime) : null;
  const valueTime = layerValues ? rowTime(layerValues, valueRow) : null;
  // The value pointed out on the legend: that of the selected feature in the row shown.
  const markedFeature = selectedCZMLPoint;
  // On a glTF mesh it is the value of the cell pinned on the map (see CellProbe), which has no feature id.
  const pinnedCellValue = isGltf && pinnedCell?.datasetId === dataset.id && typeof pinnedCell.value === "number"
    ? pinnedCell.value
    : null;
  const markedValue = layerValues ? featureValue(layerValues, markedFeature, valueRow) : pinnedCellValue;
  // Every other feature of the layer (nodes, outlets, or the basin while it is not selected) gets a tick at its
  // value, so the legend shows where they all are in the range at the time shown.
  const otherValues = layerValues
    ? layerValues.ids
      .filter((id) => id !== markedFeature)
      .map((id) => featureValue(layerValues, id, valueRow))
      .filter((value) => value !== null)
    : [];

  // The variables of the layer can be picked here as in the dataset's Variables panel: priority variables first,
  // the secondary ones of a tiered output in a group of their own.
  const variableOptions = useMemo(() => {
    const toOption = (item) => ({ value: item.key, label: item.label, item });
    const { primary, more } = groupByTier(getLayerItems(dataset));
    const options = primary.map(toOption);
    return more.length > 0
      ? [{ label: "Variables", options }, { label: "More variables", options: more.map(toOption) }]
      : options;
  }, [dataset]);
  const flatVariableOptions = variableOptions.flatMap((option) => option.options ?? [option]);
  const selectedVariableOption = flatVariableOptions.find((option) => option.value === uniqueId);
  const picksVariable = flatVariableOptions.length > 1 && Boolean(selectedVariableOption);

  const handleVariableChange = ({ item }) => {
    setCZMLLayer?.(dataset.id, item.key);
    if (item.variable && isTimeDynamic(item.variable)) {
      // The most recently selected time series variable drives the Cesium clock (as in the Variables panel)
      setActiveTimeSeries?.(makeActiveTimeSeries(dataset, item.variable));
    }
  };

  const handleRampChange = (name) => {
    setColorRamp?.(dataset.id, name); // applied to the mesh right away
    onColorRampChange?.(name); // saved on the dataset
  };

  // Node and outlet output can stand its values up as 3D columns (see components/graphics-window/NodeColumns)
  const hasColumns = supportsColumns(dataset);
  const columnSetting = resolveColumns(dataset, columns);

  // Applied to the map right away; saved on the dataset unless told not to (while the slider is dragged)
  const changeColumns = (change, { save = true } = {}) => {
    const setting = { ...columnSetting, ...change };
    setColumns?.(dataset.id, setting);
    if (save) {
      savedScaleRef.current = setting.scale;
      onColumnsChange?.(setting);
    }
  };

  // The slider moves the columns as it is dragged; its scale is saved once, when it is let go (or left), and only
  // if it is not the scale already saved.
  const savedScaleRef = useRef(columnSetting.scale);
  const saveScale = () => {
    if (columnSetting.scale === savedScaleRef.current) return;
    savedScaleRef.current = columnSetting.scale;
    onColumnsChange?.(columnSetting);
  };

  // legendUrls (e.g. the legend of the current time step of a glTF mesh variable) overrides the lookup by name
  const all_legend_urls = dataset.viz?.legend ?? [];
  let legend_urls = legendUrls ?? (
    all_legend_urls.length > 1
      ? all_legend_urls.filter((legend_url) => legend_url.includes(uniqueId))
      : all_legend_urls
  );

  if (
    dataset?.viz?.type === DATASET_VIZ_TYPES.CZML ||
    dataset?.viz?.type === DATASET_VIZ_TYPES.GLTF
  ) {
    legend_urls = legend_urls.map((url) => TETHYS_MEDIA_URL + url);
  }

  // The variable the legend is for: the one given, else the dataset layer named by uniqueId (a layer name for
  // CZML output and glTF mesh output, but the dataset id for station data and bare TIN meshes).
  const legendVariable = variable ?? (isLayerOf(dataset, uniqueId) ? describeLayer(dataset, uniqueId) : null);
  let variableName = legendVariable ? variableLabel(legendVariable) : null;
  if (dataset?.viz?.type === DATASET_VIZ_TYPES.WMS_COMPOUND && uniqueId) {
    variableName = uniqueId.split('_').slice(1).join("");
  }
  const unitsText = legendVariable ? variableUnits(legendVariable) : null;

  // The color scale of the variable (see lib/colorScale): the legend of a value layer, and of a glTF mesh whose
  // range is known, is the bar drawn from it. A mesh without a range (output visualized before ranges were
  // recorded) keeps the legend image written with its files while it is on its default ramp: its bar would have no
  // labels.
  const scale = useMemo(
    () => resolveColorScale(dataset, picksRamp ? legendVariable : null, colorScales, smallestPositive(layerValues)),
    [dataset, picksRamp, legendVariable, colorScales, layerValues]
  );
  const hasScale = picksRamp && scale.min !== undefined;
  const drawsOwnLegend = isValueLayer || (isGltf && (hasScale || !isDefaultRamp(rampName)));
  const scaleTypes = hasScale ? scaleTypesFor(legendVariable) : [];
  const scaleName = SCALE_TYPES.find((type) => type.value === scale.type)?.label ?? scale.type;
  // What the line under the bar says of the scale: its type unless it is linear, and that an end of the range was
  // typed in
  const scaleNotes = hasScale ? [
    scale.type !== LINEAR && `${scaleName.toLowerCase()} scale`,
    (scale.minEdited || scale.maxEdited) && "custom range",
  ].filter(Boolean) : [];
  // The range inputs start afresh (their text, and the message of a refused entry) for another variable, another
  // scale and a reset
  const rangeKey = `${legendVariable?.name}:${scale.type}:${resets}`;

  // Applied to the map right away, and saved on the dataset with the scales of its other variables
  const changeScale = (change) => {
    const name = legendVariable.name;
    const setting = changedSetting(colorScaleSetting(dataset, name, colorScales), change);
    // An end the scale cannot use (it leaves no range, or is not above zero on a log scale) is not kept: it
    // would come back, unseen, with a later change
    const used = resolveColorScale(
      dataset, legendVariable, { [dataset.id]: { [name]: setting } }, smallestPositive(layerValues)
    );
    if (!used.minEdited) delete setting.min;
    if (!used.maxEdited) delete setting.max;
    setColorScale?.(dataset.id, name, setting);
    onColorScalesChange?.({ ...colorScaleSettings(dataset, colorScales), [name]: setting });
  };
  const aboveZero = (value) => (scale.type === LOG && value <= 0 ? "A log scale needs a value above zero." : null);
  const checkMin = (value) => aboveZero(value) ?? (value < scale.max ? null : "Min must be below max.");
  const checkMax = (value) => aboveZero(value) ?? (value > scale.min ? null : "Max must be above min.");
  const shownTime = subtitle ?? valueTime;
  const subtitleText = shownTime ? formatTimestepTime(shownTime) ?? shownTime : null;

  return (
    <div data-testid="legend-card" style={{ borderBottom: "1px solid #dee2e6", padding: "0.5rem 0" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "0.25rem" }}>
        <MinimalButton
          size="sm"
          title={open ? "Collapse legend" : "Expand legend"}
          aria-label={`${dataset.name} legend`}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          {open ? <BsChevronDown /> : <BsChevronRight />}
        </MinimalButton>
        <div style={{ flex: 1 }}>
          {realizationName && (
            <div data-testid="legend-realization" style={{ fontSize: "0.85em", color: "#555" }}>
              {realizationName}
            </div>
          )}
          <div data-testid="legend-owner" style={{ fontSize: "0.9em", fontWeight: 600 }}>
            {dataset.name}
          </div>
        </div>
      </div>
      <Collapse in={open}>
        <div id={bodyId}>
          <div style={{ paddingLeft: "1.75rem" }}>
            {picksVariable && (
              <div className="mb-2" data-testid="legend-variable">
                <Select
                  inputId={`legend-variable-${dataset.id}`}
                  aria-label="Variable"
                  options={variableOptions}
                  // shown as the legend names the variable; its units are written under the color scale
                  value={{ ...selectedVariableOption, label: variableName ?? selectedVariableOption.label }}
                  onChange={handleVariableChange}
                  menuPortalTarget={typeof document === "undefined" ? null : document.body}
                  components={{ DropdownIndicator: VariableCaret, IndicatorSeparator: null }}
                  styles={COMPACT_SELECT}
                />
              </div>
            )}
            {!picksVariable && variableName && (
              <div data-testid="legend-variable" style={{ fontSize: "0.95em", marginBottom: "0.25rem" }}>
                {variableName}
              </div>
            )}
            {/* The bar (or the legend image), with the picker of its ramp at its right */}
            <div style={{ display: "flex", alignItems: "flex-start", gap: "0.25rem" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {drawsOwnLegend && (
                  <GltfLegend
                    rampName={rampName}
                    scale={scale}
                    variableName={legendVariable?.name}
                    marker={markedValue ?? undefined}
                    ticks={otherValues}
                  />
                )}
                {!drawsOwnLegend && legend_urls.map((legend_url, i) => {
                  let final_url = legend_url;
                  if (legend_url.includes("geoserver/wms")) {
                    const layerName = legend_url.split("LAYER=")[1]?.replace(`${dataset.id}_`, "");
                    let env_str = dataset.viz?.env_str ? dataset.viz?.env_str : null;
                    if (layerName && env_str?.[layerName]) {
                      env_str = encodeURIComponent(env_str?.[layerName]);
                      final_url = `${final_url}&ENV=${env_str}`
                    } else if (env_str) {
                      env_str = encodeURIComponent(env_str);
                      final_url = `${final_url}&ENV=${env_str}`
                    }
                  }

                  return (
                    <img
                      key={`${uniqueId}-${i}`}
                      alt={`${uniqueId} Legend`}
                      src={`${final_url}`}
                      style={{ maxWidth: "100%" }}
                    />
                  );
                })}
                {/* Under the bar, at the left: the units, with what is not the default about the scale after them */}
                {/* in brackets. A layer without a color scale has its units in the middle. */}
                {(scaleNotes.length > 0 || unitsText) && (
                  <div
                    data-testid="legend-scale-line"
                    style={{
                      display: "flex", justifyContent: hasScale ? "flex-start" : "center", gap: "0.3em",
                      fontSize: "0.85em", color: "#555",
                    }}
                  >
                    {unitsText && <span data-testid="legend-units">{unitsText}</span>}
                    {scaleNotes.length > 0 && (
                      <span data-testid="legend-scale-name">
                        {unitsText ? `(${scaleNotes.join(", ")})` : scaleNotes.join(", ")}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {picksRamp && (
                <div style={{ flex: "none", height: "1.6rem", marginTop: "0.2rem" }}>
                  <RampPicker
                    id={`color-ramp-${dataset.id}`}
                    options={options}
                    value={rampName}
                    onChange={handleRampChange}
                    reversed={scale.reversed}
                    onReversedChange={hasScale ? (reversed) => changeScale({ reversed }) : undefined}
                  />
                </div>
              )}
            </div>
            {subtitleText && (
              <div data-testid="legend-subtitle" style={{ fontSize: "0.85em", color: "#555" }}>
                {subtitleText} UTC
              </div>
            )}
            {markedValue !== null && (
              <div data-testid="legend-marked-value" style={{ fontSize: "0.85em", marginTop: "0.25rem" }}>
                {isGltf ? "Selected cell" : "Selected feature"}: {formatValue(markedValue)}
                {unitsText ? ` ${unitsText}` : ""}
              </div>
            )}
            {(hasScale || hasColumns) && (
              <div className="mt-2">
                <Button
                  variant="link"
                  size="sm"
                  className="p-0 text-body" // the text color of the card, not the green of a link
                  aria-expanded={advancedOpen}
                  aria-controls={advancedId}
                  onClick={() => setAdvancedOpen(!advancedOpen)}
                  style={{ fontSize: "0.85em", textDecoration: "none" }}
                >
                  {advancedOpen ? <BsChevronDown aria-hidden /> : <BsChevronRight aria-hidden />} Advanced settings
                </Button>
                <Collapse in={advancedOpen}>
                  <div id={advancedId} data-testid="legend-advanced-settings">
                    {hasScale && (
                      <div className="mt-1" data-testid="legend-scale">
                        <label htmlFor={`color-scale-${dataset.id}`} style={{ fontSize: "0.85em" }}>Scale</label>
                        <Form.Select
                          id={`color-scale-${dataset.id}`}
                          size="sm"
                          value={scale.type}
                          onChange={(event) => changeScale({ type: event.target.value })}
                        >
                          {scaleTypes.map(({ value, label }) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </Form.Select>
                        <div className="mt-1" style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
                          <RangeInput
                            key={`min:${rangeKey}`}
                            id={`color-scale-min-${dataset.id}`}
                            label="Min"
                            value={scale.min}
                            typed={scale.minEdited}
                            check={checkMin}
                            onCommit={(min) => changeScale({ min })}
                          />
                          <RangeInput
                            key={`max:${rangeKey}`}
                            id={`color-scale-max-${dataset.id}`}
                            label="Max"
                            value={scale.max}
                            typed={scale.maxEdited}
                            check={checkMax}
                            onCommit={(max) => changeScale({ max })}
                          />
                          <Button
                            size="sm"
                            variant="outline-secondary"
                            title="Use the range of the data"
                            disabled={!scale.minEdited && !scale.maxEdited}
                            onClick={() => {
                              setResets((count) => count + 1);
                              changeScale({ min: null, max: null });
                            }}
                            style={{ marginTop: "1.45rem" }}
                          >
                            Reset
                          </Button>
                        </div>
                      </div>
                    )}
                    {hasColumns && (
                      <div className="mt-2" data-testid="legend-columns">
                        <Form.Check
                          type="switch"
                          id={`columns-${dataset.id}`}
                          label="3D columns"
                          checked={columnSetting.enabled}
                          onChange={(event) => changeColumns({ enabled: event.target.checked })}
                          style={{ fontSize: "0.85em" }}
                        />
                        {columnSetting.enabled && (
                          <>
                            <label htmlFor={`columns-scale-${dataset.id}`} style={{ fontSize: "0.85em" }}>
                              Height scale: {columnSetting.scale}×
                            </label>
                            <Form.Range
                              id={`columns-scale-${dataset.id}`}
                              min={MIN_SCALE}
                              max={MAX_SCALE}
                              step={SCALE_STEP}
                              value={columnSetting.scale}
                              // the columns follow the slider; the scale is saved when it is let go
                              onChange={(event) => changeColumns({ scale: Number(event.target.value) }, { save: false })}
                              onPointerUp={saveScale}
                              onPointerCancel={saveScale}
                              onKeyUp={saveScale}
                              onBlur={saveScale}
                            />
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </Collapse>
              </div>
            )}
          </div>
        </div>
      </Collapse>
    </div>
  );
};

LegendCard.propTypes = {
  dataset: datasetPropTypes.isRequired,
  uniqueId: PropTypes.string, // the layer / variable name the legend is for (the dataset id for single-layer data)
  legendUrls: PropTypes.arrayOf(PropTypes.string),
  subtitle: PropTypes.string, // ISO time of the glTF time step shown
  realizationName: PropTypes.string, // written on its own line above the dataset name, for realization output
  // glTF meshes: the variable shown (for its label, units and min/max) and the callback that saves a chosen ramp
  variable: PropTypes.shape({
    name: PropTypes.string,
    label: PropTypes.string,
    units: PropTypes.string,
    min: PropTypes.number,
    max: PropTypes.number,
  }),
  onColorRampChange: PropTypes.func,
  // saves the color scales of the dataset's variables: ({ [variable name]: { type, min, max, reversed } }) => {}
  onColorScalesChange: PropTypes.func,
  onColumnsChange: PropTypes.func, // saves the 3D column setting of node and outlet output: ({ enabled, scale }) => {}
  defaultOpen: PropTypes.bool,
};

export default LegendCard;
