// How the values of a layer are placed on its color ramp: the color scale picked in the layer's legend.
//
// A scale has a type (linear, square root or log), a range (the variable's own, or a minimum and maximum typed
// in the legend; values outside it take the color of its ends) and may run the ramp backwards. It is kept per
// dataset and variable: the choice made in this session (GraphicsWindowVisualsContext colorScales) wins over the
// one saved on the dataset (attributes.color_scales, `{ [variable name]: { type, min, max, reversed } }`), which
// wins over the variable's default.
//
// Value layers (lib/layerValues) are colored with it in the browser, and glTF meshes in their shader
// (components/graphics-window/GltfLayers), so a change never touches the files.
//
// Pure module: no cesium or React import.

export const LINEAR = "linear";
export const SQRT = "sqrt";
export const LOG = "log";

export const SCALE_TYPES = [
  { value: LINEAR, label: "Linear" },
  { value: SQRT, label: "Square root" },
  { value: LOG, label: "Log" },
];

// The color of a value at or below zero on a log scale, which has no place for it: a pale gray, paler than the
// gray of a feature without a value
export const ZERO_BYTES = [225, 225, 225];
export const ZERO_COLOR_CSS = `rgb(${ZERO_BYTES.join(", ")})`;

// Without a typed minimum a log scale starts this far below its maximum (unless the layer tells its smallest
// positive value, see smallestPositive)
const LOG_DECADES = 1000;

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

/** Whether the variable is a rate in mm/hr (rainfall, evaporation...): mostly zero or small, with short peaks. */
function isRate(variable) {
  return /mm\s*\/\s*h/i.test(variable?.units ?? "");
}

/**
 * The scale a variable is drawn with until one is picked: square root for rates that are never negative, whose
 * few peaks would otherwise leave every other hour at the color of zero, and linear for everything else.
 */
export function defaultScaleType(variable) {
  return isRate(variable) && isNumber(variable?.min) && variable.min >= 0 ? SQRT : LINEAR;
}

/** Whether a variable can be drawn on a log scale: its range has no negative values, and some above zero. */
export function allowsLog(variable) {
  return isNumber(variable?.min) && isNumber(variable?.max) && variable.min >= 0 && variable.max > 0;
}

/** The scale types offered for a variable (options for a select input). */
export function scaleTypesFor(variable) {
  return SCALE_TYPES.filter((type) => type.value !== LOG || allowsLog(variable));
}

/** The scale setting of a variable as picked or saved (not checked): `{ type, min, max, reversed }` or `{}`. */
export function colorScaleSetting(dataset, variableName, colorScales) {
  return (
    colorScales?.[dataset?.id]?.[variableName] ??
    dataset?.attributes?.color_scales?.[variableName] ??
    {}
  );
}

/** Every scale setting of a dataset, by variable name: those of this session over the saved ones. */
export function colorScaleSettings(dataset, colorScales) {
  return { ...dataset?.attributes?.color_scales, ...colorScales?.[dataset?.id] };
}

const smallestPositives = new WeakMap();

/** The smallest value above zero in a parsed values file (see lib/layerValues), or null. Found once per file. */
export function smallestPositive(values) {
  if (!values?.values) return null;
  if (!smallestPositives.has(values)) {
    let smallest = Infinity;
    values.values.forEach((row) => {
      row?.forEach((value) => {
        if (value > 0 && value < smallest) smallest = value;
      });
    });
    smallestPositives.set(values, Number.isFinite(smallest) ? smallest : null);
  }
  return smallestPositives.get(values);
}

/**
 * The scale a variable of a dataset is drawn with:
 *
 *   { type, min, max, reversed, dataMin, dataMax, minEdited, maxEdited, zeroColor }
 *
 * `min`..`max` is the range the ramp runs over. A typed minimum or maximum is used when it leaves a range (min
 * below max, and for log both above zero); otherwise that end is the variable's own. The log scale has no
 * place for zero, so without a typed minimum it starts at `smallestPositiveValue` (the smallest value above zero
 * the layer has, when it is known) or three decades under the maximum, and values at or below zero get a color of
 * their own (`zeroColor`: whether the variable can have such values). A type the variable cannot have (log with
 * negative values, or an unknown one) falls back to the variable's default.
 *
 * A variable without a known range (output visualized before ranges were recorded) has `min` and `max` undefined.
 */
export function resolveColorScale(dataset, variable, colorScales, smallestPositiveValue = null) {
  const setting = colorScaleSetting(dataset, variable?.name, colorScales);
  const dataMin = isNumber(variable?.min) ? variable.min : undefined;
  const dataMax = isNumber(variable?.max) ? variable.max : undefined;
  const known = dataMin !== undefined && dataMax !== undefined;
  const offered = scaleTypesFor(variable).some((type) => type.value === setting.type);
  const type = known && offered ? setting.type : defaultScaleType(variable);
  const reversed = setting.reversed === true;
  if (!known) {
    return { type: LINEAR, min: undefined, max: undefined, reversed, dataMin, dataMax, minEdited: false, maxEdited: false, zeroColor: false };
  }

  // The data range, with the low end a log scale can have
  let low = dataMin;
  if (type === LOG) {
    const floor = isNumber(smallestPositiveValue) && smallestPositiveValue > 0 ? smallestPositiveValue : dataMax / LOG_DECADES;
    low = dataMin > 0 ? dataMin : Math.min(floor, dataMax);
  }
  const high = dataMax > low ? dataMax : low + 1; // a single value is labelled min..min + 1, as the legends do

  // The typed ends that can be used: both when they leave a range, one when it does with the data's other end
  const typed = (value) => (isNumber(value) && (type !== LOG || value > 0) ? value : null);
  let typedMin = typed(setting.min);
  let typedMax = typed(setting.max);
  if (typedMin !== null && typedMax !== null) {
    if (typedMin >= typedMax) typedMin = typedMax = null;
  } else if (typedMin !== null && typedMin >= high) {
    typedMin = null;
  } else if (typedMax !== null && typedMax <= low) {
    typedMax = null;
  }
  const min = typedMin ?? low;
  const max = typedMax ?? high;
  const minEdited = typedMin !== null;
  const maxEdited = typedMax !== null;
  return { type, min, max, reversed, dataMin, dataMax, minEdited, maxEdited, zeroColor: type === LOG && dataMin <= 0 };
}

/**
 * Whether the scale draws a layer as it is drawn without one: linear over the variable's own range, ramp not
 * reversed. A glTF mesh then keeps the colors and the legend written with its files.
 */
export function isPlainScale(scale) {
  return scale.type === LINEAR && !scale.reversed && !scale.minEdited && !scale.maxEdited;
}

/** Whether a value has no place on the scale and gets the color of zero: a value at or below zero on a log scale. */
export function isZeroOnLog(value, scale) {
  return scale?.type === LOG && isNumber(value) && value <= 0;
}

/**
 * Where a value sits on the scale, from 0 (its minimum) to 1 (its maximum), clamped; null for a missing value. A
 * scale without a range puts every value at the low end. On a log scale a value at or below zero is at the low
 * end too: ask isZeroOnLog to give it its own color.
 */
export function scalePosition(value, scale) {
  if (!isNumber(value)) return null;
  const { type, min, max } = scale ?? {};
  if (!isNumber(min) || !isNumber(max) || max <= min) return 0;
  if (type === LOG) {
    if (value <= min) return 0;
    return clamp01(Math.log(value / min) / Math.log(max / min));
  }
  const t = clamp01((value - min) / (max - min));
  return type === SQRT ? Math.sqrt(t) : t;
}

/** Where on the ramp (0..1) a place on the scale takes its color: the other way round on a reversed ramp. */
export function rampPosition(t, scale) {
  return scale?.reversed ? 1 - t : t;
}

/** The value at a place (0..1) on the scale: the inverse of scalePosition, for labelling a legend. */
export function scaleValue(t, scale) {
  const { type, min, max } = scale;
  if (type === LOG) return min * (max / min) ** t;
  if (type === SQRT) return min + t * t * (max - min);
  return min + t * (max - min);
}

/** The values to label a legend bar with: those at `count` evenly spaced places, ends included; [] with no range. */
export function scaleTicks(scale, count = 5) {
  if (!isNumber(scale?.min) || !isNumber(scale?.max)) return [];
  return Array.from({ length: count }, (_, i) => scaleValue(i / (count - 1), scale));
}

/**
 * The setting to keep for a change made in the legend: the current one with `change` over it, without the ends
 * that are not typed (null) so they follow the data.
 */
export function changedSetting(setting, change) {
  const next = { ...setting, ...change };
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== null && value !== undefined));
}
