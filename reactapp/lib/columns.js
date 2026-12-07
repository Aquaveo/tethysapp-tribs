// Sizes and settings of the 3D columns of node output and outlet hydrographs: a column at each output node whose
// height (and color) follow the selected variable at the clock time. See components/graphics-window/NodeColumns.js.
//
// Nothing in here depends on Cesium or React.
import { hasValues } from "lib/layerValues";

const EARTH_RADIUS_M = 6371008.8;
const RADIANS = Math.PI / 180;

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;
export const SCALE_STEP = 0.25;
export const DEFAULT_COLUMNS = Object.freeze({ enabled: false, scale: 1 });

// Column radius: a share of the spread of the nodes, within limits, and never so wide that neighbors merge
const RADIUS_SHARE = 0.01;
const MIN_RADIUS_M = 15;
const MAX_RADIUS_M = 500;
const SPACING_SHARE = 0.45;
const SMALLEST_RADIUS_M = 2;
// Height of a column at the variable's maximum (at scale 1): a share of the spread of the nodes, within limits
const HEIGHT_SHARE = 0.15;
const MIN_FULL_HEIGHT_M = 100;
const MAX_FULL_HEIGHT_M = 5000;
// A node at the minimum (or without a value) keeps a stub, so it can still be seen and clicked
const STUB_SHARE = 0.02;
const MIN_STUB_M = 1;
// A layer's only node (the outlet of a hydrograph) has no spread to size its column by: this share of the diagonal
// of the layer's extent (the mesh) stands in for it
const EXTENT_SHARE = 0.5;

// Output at nodes: node dynamic output and outlet (and interior node) hydrographs
const COLUMN_DATASET_TYPES = ["TRIBS_OUT_PIXEL", "TRIBS_OUT_QOUT"];

/** Whether a dataset can be drawn as columns: node dynamic output or outlet hydrographs written as a value layer. */
export function supportsColumns(dataset) {
  return COLUMN_DATASET_TYPES.includes(dataset?.dataset_type) && hasValues(dataset);
}

/** Distance in meters between two `[longitude, latitude]` points in degrees (good for the size of a basin). */
export function distanceMeters([lon1, lat1], [lon2, lat2]) {
  const x = (lon2 - lon1) * RADIANS * Math.cos(((lat1 + lat2) / 2) * RADIANS);
  const y = (lat2 - lat1) * RADIANS;
  return Math.hypot(x, y) * EARTH_RADIUS_M;
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The diagonal in meters of an extent `[west, south, east, north]` in degrees; 0 for anything else. */
function extentDiagonal(extent) {
  if (!Array.isArray(extent) || extent.length !== 4 || !extent.every(Number.isFinite)) return 0;
  return distanceMeters([extent[0], extent[1]], [extent[2], extent[3]]);
}

/**
 * The size of the columns of a layer from where its nodes are (`[[longitude, latitude], ...]` in degrees):
 * `{ radius, fullHeight }` in meters. `fullHeight` is the height of a column at the variable's maximum at scale 1.
 * `extent` is the extent of the layer (`[west, south, east, north]` in degrees), if it is known: it sizes the
 * column of a layer's only node, which has no spread of its own.
 */
export function columnSizes(points, extent = null) {
  const valid = (points ?? []).filter(
    (point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])
  );
  let spread = 0;
  let spacing = Infinity;
  if (valid.length > 1) {
    const lons = valid.map((point) => point[0]);
    const lats = valid.map((point) => point[1]);
    spread = distanceMeters(
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)]
    );
    for (let i = 0; i < valid.length; i++) {
      for (let j = i + 1; j < valid.length; j++) {
        const distance = distanceMeters(valid[i], valid[j]);
        if (distance > 0) spacing = Math.min(spacing, distance);
      }
    }
  } else {
    spread = extentDiagonal(extent) * EXTENT_SHARE;
  }
  const radius = Math.max(
    SMALLEST_RADIUS_M,
    Math.min(clamp(spread * RADIUS_SHARE, MIN_RADIUS_M, MAX_RADIUS_M), spacing * SPACING_SHARE)
  );
  const fullHeight = clamp(spread * HEIGHT_SHARE, MIN_FULL_HEIGHT_M, MAX_FULL_HEIGHT_M);
  return { radius, fullHeight };
}

/** A height scale within the range of the slider; anything that is not a number is 1. */
export function clampScale(scale) {
  return Number.isFinite(scale) ? clamp(scale, MIN_SCALE, MAX_SCALE) : DEFAULT_COLUMNS.scale;
}

/**
 * Height in meters of a column: `t` is where the node's value sits on the variable's color scale (0..1, see
 * lib/colorScale scalePosition), null for a node without a value. Never lower than the stub.
 */
export function columnHeight(t, fullHeight, scale = 1) {
  const stub = Math.max(MIN_STUB_M, fullHeight * STUB_SHARE);
  if (t === null || t === undefined || !Number.isFinite(t)) return stub;
  return Math.max(stub, clamp(t, 0, 1) * fullHeight * clampScale(scale));
}

/**
 * The column setting of a dataset, `{ enabled, scale }`: the one made in this session (GraphicsWindowVisualsContext
 * columns) wins over the one saved on the dataset (attributes.columns_3d), which wins over off at scale 1.
 */
export function resolveColumns(dataset, sessionColumns) {
  const setting = sessionColumns?.[dataset?.id] ?? dataset?.attributes?.columns_3d;
  if (!setting || typeof setting !== "object") return DEFAULT_COLUMNS;
  return { enabled: setting.enabled === true, scale: clampScale(setting.scale) };
}
