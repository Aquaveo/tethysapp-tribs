import { Color } from "cesium";
import { rampColor } from "lib/colorRamps";
import { normalize } from "lib/layerValues";

// A feature without a value (as the backend draws features before they are colored)
const NO_VALUE_BYTES = [160, 160, 160];

/** The Cesium color of a value on a ramp; gray when there is no value. */
export function featureColor(rampName, value, variable, alpha = 255) {
  const t = normalize(value, variable?.min, variable?.max);
  if (t === null) return Color.fromBytes(...NO_VALUE_BYTES, alpha);
  const { r, g, b } = rampColor(rampName, t);
  return Color.fromBytes(r, g, b, alpha);
}
