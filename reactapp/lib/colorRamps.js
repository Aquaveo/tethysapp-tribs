/**
 * Color ramps a user can pick for glTF mesh datasets.
 *
 * The meshes written by tribs-adapter (tRIBSMeshViz.to_gltf) store each cell's value already normalized to 0..1
 * as its texture coordinate (v; 0 = the variable's minimum, 1 = its maximum) and carry one baked color ramp
 * texture. The default ramp here is that baked texture. Every other ramp is sampled in the browser from a small
 * texture built with d3-scale-chromatic (see GltfLayers getRampShader), so switching ramps never touches the files.
 * The shader also places the values on the ramp by the layer's color scale (see lib/colorScale).
 *
 * Pure module: no cesium import, so it is cheap to test.
 */
// Imported from the d3 sub-packages (dependencies of the declared "d3" package) rather than the "d3" umbrella,
// whose d3-delaunay dependency is not transformed by jest.
import {
  interpolateBlues,
  interpolateBrBG,
  interpolateCividis,
  interpolateGreens,
  interpolateInferno,
  interpolateMagma,
  interpolatePlasma,
  interpolateRdYlBu,
  interpolateSpectral,
  interpolateTurbo,
  interpolateViridis,
  interpolateYlGnBu,
} from "d3-scale-chromatic";
import { rgb } from "d3-color";
import { interpolateRgb, piecewise } from "d3-interpolate";

import { hasValues } from "lib/layerValues";

/**
 * The ramp baked into the glTF files (templates/color_ramps/TopoAtlasShader.png). A mesh on it with a plain color
 * scale is drawn with the baked texture; with any other scale (see lib/colorScale) it is sampled in the browser
 * like every other ramp, from the colors below. Its legend is drawn from those colors either way, when the range
 * of the variable is known (else the legend image written with the files is shown).
 */
export const DEFAULT_RAMP = "topo_atlas";
// The baked ramp from its minimum to its maximum color: 33 evenly spaced rows of the image
const TOPO_ATLAS_COLORS = [
  "#2731c0", "#2d3eb7", "#344bae", "#3a58a5", "#41659c", "#477393", "#4e808a", "#548d81",
  "#5b9a78", "#62a76f", "#6aae6a", "#75af69", "#7fb069", "#8ab068", "#95b167", "#a0b167",
  "#aab266", "#a8aa61", "#a29f5b", "#9c9354", "#95884e", "#8f7c47", "#887140", "#82653a",
  "#7b5a33", "#754e2d", "#805c3f", "#95775f", "#aa927e", "#bfac9e", "#d4c7bd", "#e8e2dd",
  "#fdfdfd",
];
/**
 * The default ramp of value layers (node, outlet and basin output, see lib/layerValues.js): the white to blue the
 * server used to bake into them. They are colored in the browser, so the baked glTF ramp is not offered for them.
 */
export const DEFAULT_VALUE_RAMP = "white_blue";
export const RAMP_TEXTURE_WIDTH = 256;
export const LEGEND_TICK_COUNT = 5;

/** Ordered as shown in the ramp menu. Interpolators map t in 0..1 (min..max) to a CSS color string. */
export const COLOR_RAMPS = [
  { name: DEFAULT_RAMP, label: "Topo Atlas", interpolator: piecewise(interpolateRgb, TOPO_ATLAS_COLORS) },
  { name: DEFAULT_VALUE_RAMP, label: "White-Blue", interpolator: interpolateRgb("white", "blue") },
  { name: "viridis", label: "Viridis", interpolator: interpolateViridis },
  { name: "plasma", label: "Plasma", interpolator: interpolatePlasma },
  { name: "inferno", label: "Inferno", interpolator: interpolateInferno },
  { name: "magma", label: "Magma", interpolator: interpolateMagma },
  { name: "cividis", label: "Cividis", interpolator: interpolateCividis },
  { name: "turbo", label: "Turbo", interpolator: interpolateTurbo },
  { name: "ylgnbu", label: "Yellow-Green-Blue", interpolator: interpolateYlGnBu },
  // Diverging ramps are reversed so blue is low and red is high, as users expect for hydrologic variables.
  { name: "rdylbu", label: "Blue-Yellow-Red", interpolator: (t) => interpolateRdYlBu(1 - t) },
  { name: "spectral", label: "Spectral", interpolator: (t) => interpolateSpectral(1 - t) },
  { name: "blues", label: "Blues", interpolator: interpolateBlues },
  { name: "greens", label: "Greens", interpolator: interpolateGreens },
  { name: "terrain", label: "Terrain (Brown-Green)", interpolator: interpolateBrBG },
];

/** The ramp with the given name; unknown or missing names (e.g. a ramp removed later) fall back to the default. */
export function findRamp(name) {
  return COLOR_RAMPS.find((ramp) => ramp.name === name) ?? COLOR_RAMPS[0];
}

export function isDefaultRamp(name) {
  return findRamp(name).name === DEFAULT_RAMP;
}

/** The ramp a dataset is drawn with until one is picked: white to blue for value layers, else the baked ramp. */
export function defaultRampFor(dataset) {
  return hasValues(dataset) ? DEFAULT_VALUE_RAMP : DEFAULT_RAMP;
}

/** The ramps a dataset can be drawn with, its default first: each kind of layer has its own default ramp only. */
export function rampsFor(dataset) {
  const defaultName = defaultRampFor(dataset);
  const others = COLOR_RAMPS.filter((ramp) => ramp.name !== DEFAULT_RAMP && ramp.name !== DEFAULT_VALUE_RAMP);
  return [COLOR_RAMPS.find((ramp) => ramp.name === defaultName), ...others];
}

/**
 * Options for the ramp menu: the ramps of the dataset (see rampsFor), the dataset's default one marked as such in
 * its label.
 */
export function rampOptions(dataset) {
  const defaultName = defaultRampFor(dataset);
  return rampsFor(dataset).map(({ name, label }) => ({
    value: name, label: name === defaultName ? `${label} (default)` : label,
  }));
}

/**
 * The ramp a dataset should be drawn with: the unsaved selection made in this session (GraphicsWindowVisualsContext
 * colorRamps) wins over the ramp saved on the dataset (attributes.color_ramp), which wins over the dataset's
 * default. A name that is not one of the dataset's ramps (removed later, or of the other kind of layer) falls back
 * to the default too.
 */
export function resolveRampName(dataset, colorRamps) {
  const name = colorRamps?.[dataset?.id] ?? dataset?.attributes?.color_ramp;
  const ramps = rampsFor(dataset);
  return (ramps.find((ramp) => ramp.name === name) ?? ramps[0]).name;
}

/** The color `{ r, g, b }` (0..255) of a ramp at t in 0..1 (min..max). */
export function rampColor(name, t) {
  const ramp = findRamp(name);
  const { r, g, b } = rgb(ramp.interpolator(Math.min(1, Math.max(0, t))));
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b) };
}

const texelCache = new Map();

/**
 * RGBA bytes of a ``width`` x 1 texture of the ramp: texel i is the ramp color at i / (width - 1), so sampling at
 * u = v (the cell's normalized value) gives its color. Cached per ramp.
 */
export function rampTexels(name, width = RAMP_TEXTURE_WIDTH) {
  const ramp = findRamp(name);
  const key = `${ramp.name}:${width}`;
  if (!texelCache.has(key)) {
    const texels = new Uint8Array(width * 4);
    for (let i = 0; i < width; i++) {
      const color = rgb(ramp.interpolator(i / (width - 1)));
      texels.set([color.r, color.g, color.b, 255], i * 4);
    }
    texelCache.set(key, texels);
  }
  return texelCache.get(key);
}

/**
 * Gradient stops ``[{offset: 0..1, color}]`` for drawing the ramp as a legend bar or swatch (CSS/SVG), from its
 * minimum to its maximum color, or the other way round when `reversed`.
 */
export function rampStops(name, count = 32, reversed = false) {
  const ramp = findRamp(name);
  return Array.from({ length: count }, (_, i) => {
    const offset = i / (count - 1);
    return { offset, color: rgb(ramp.interpolator(reversed ? 1 - offset : offset)).formatRgb() };
  });
}

/**
 * Evenly spaced legend tick values from min to max, like the server-drawn legend (tRIBSMeshViz._generate_legend),
 * which labels a zero range as min..min + 1.
 */
export function legendTicks(min, max, count = LEGEND_TICK_COUNT) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  const high = max > min ? max : min + 1;
  return Array.from({ length: count }, (_, i) => min + ((high - min) * i) / (count - 1));
}
