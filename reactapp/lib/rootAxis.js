// A square root scale for the value axis of a plot. Plotly has linear and log axes only, so a series is drawn at
// the root of its values on a linear axis (signedRoot), whose ticks are then labelled with the values they stand
// for (rootTicks). The ticks are evenly spaced along the axis, at round roots: 0, 0.5, 1, 1.5... are labelled
// 0, 0.25, 1, 2.25...
//
// The root is the signed one, so a series with values below zero keeps its shape: -4 is drawn at -2.
//
// Pure module: no React or Plotly import.

/** The square root scale among the scales of a plot's value axis (the others are Plotly's own axis types). */
export const ROOT_SCALE = "sqrt";

/** Where a value is drawn on a square root axis: its root, with the sign of the value. Not a number: null (a gap). */
export function signedRoot(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value < 0 ? -Math.sqrt(-value) : Math.sqrt(value);
}

/** The value drawn at a place on a square root axis: the inverse of signedRoot. */
export function fromRoot(root) {
  return root < 0 ? -(root * root) : root * root;
}

/** The lowest and the highest place on a square root axis of a list of values, or null when none is a number. */
export function rootRange(values) {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < (values?.length ?? 0); i++) {
    const root = signedRoot(values[i]);
    if (root !== null) {
      if (root < low) low = root;
      if (root > high) high = root;
    }
  }
  return low <= high ? [low, high] : null;
}

/** The round number (1, 2 or 5 times a power of ten) nearest to a step. */
function roundStep(step) {
  const power = 10 ** Math.floor(Math.log10(step));
  const share = step / power;
  if (share < 1.5) return power;
  if (share < 3.5) return 2 * power;
  if (share < 7.5) return 5 * power;
  return 10 * power;
}

const MIN_LABEL_DIGITS = 4;
const MAX_LABEL_DIGITS = 12;

/**
 * How many significant digits the labels of ticks at these values take: four, or as many as tell the two closest
 * ticks apart (far into a zoom the values differ late: 400.16 and 400.24).
 */
function labelDigits(values) {
  let gap = Infinity;
  let largest = 0;
  values.forEach((value, i) => {
    largest = Math.max(largest, Math.abs(value));
    if (i > 0) gap = Math.min(gap, Math.abs(value - values[i - 1]));
  });
  if (!Number.isFinite(gap) || gap <= 0 || largest <= 0) return MIN_LABEL_DIGITS;
  const digits = Math.ceil(Math.log10(largest / gap)) + 1;
  return Math.min(MAX_LABEL_DIGITS, Math.max(MIN_LABEL_DIGITS, digits));
}

/**
 * The ticks of a square root axis that shows the places `low` to `high` (roots, as Plotly reports the range of
 * the axis): about `count` of them, evenly spaced at round roots, as Plotly takes them:
 *
 *   { tickvals: [places on the axis], ticktext: [the values there] }
 *
 * No ticks for a range that is not one.
 */
export function rootTicks(low, high, count = 6) {
  if (!Number.isFinite(low) || !Number.isFinite(high) || high <= low) return { tickvals: [], ticktext: [] };
  const step = roundStep((high - low) / Math.max(1, count - 1));
  const tickvals = [];
  // counted in steps, so the places do not drift by rounding
  for (let i = Math.ceil(low / step - 1e-9); i <= Math.floor(high / step + 1e-9); i++) {
    tickvals.push(i === 0 ? 0 : i * step);
  }
  const values = tickvals.map(fromRoot);
  const digits = labelDigits(values);
  return { tickvals, ticktext: values.map((value) => String(Number(value.toPrecision(digits)))) };
}
