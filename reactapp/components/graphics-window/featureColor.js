import { Color } from "cesium";
import { rampColor } from "lib/colorRamps";
import { isZeroOnLog, rampPosition, scalePosition } from "lib/colorScale";

// A feature without a value (as the backend draws features before they are colored)
const NO_VALUE_BYTES = [160, 160, 160];
// A value at or below zero on a log scale, which has no place for it: paler than a feature without a value
export const ZERO_BYTES = [225, 225, 225];
export const ZERO_COLOR_CSS = `rgb(${ZERO_BYTES.join(", ")})`;

/**
 * The Cesium color of a value on a ramp, placed by the layer's color scale (see lib/colorScale; a bare
 * `{ min, max }` is a linear scale): gray when there is no value, pale gray for zero on a log scale.
 */
export function featureColor(rampName, value, scale, alpha = 255) {
  const t = scalePosition(value, scale);
  if (t === null) return Color.fromBytes(...NO_VALUE_BYTES, alpha);
  if (isZeroOnLog(value, scale)) return Color.fromBytes(...ZERO_BYTES, alpha);
  const { r, g, b } = rampColor(rampName, rampPosition(t, scale));
  return Color.fromBytes(r, g, b, alpha);
}
