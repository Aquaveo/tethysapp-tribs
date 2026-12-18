import { readBlobText } from "./readBlob";
import { readTiffHeader } from "./tiffHeader";
import { listZip, MAX_TEXT_BYTES } from "./zipListing";

// The files whose first bytes tell their type or spatial reference, and how many bytes are read of each
const TEXT_BYTES = {
  ".prj": MAX_TEXT_BYTES,
  ".aux.xml": MAX_TEXT_BYTES,
  ".sdf": 4096,
  ".mdf": 1024,
  ".dat": 256,
  ".nol": 256,
};

// Extensions of files that are never an ESRI ASCII grid (any other file may be one, whatever its extension:
// tRIBS names grids .lan, .soi, .iwt, .txt and more)
const NOT_GRID_EXTENSIONS = new Set([
  ".prj", ".aux.xml", ".xml", ".sdf", ".mdf", ".mdi", ".dat", ".nol", ".gdf", ".sdt", ".ldt", ".tif", ".tiff", ".zip",
  ".shp", ".shx", ".dbf", ".cpg", ".sbn", ".sbx", ".meshb", ".nodes", ".edges", ".tri", ".z", ".in", ".md",
]);
// An ESRI ASCII grid starts with its column count
const GRID_HEADER = /^\s*ncols\s+\d+/i;
const GRID_HEADER_BYTES = 256;
// The values of the first grids are sampled for decimals: these many grids, this much of each
const GRID_SAMPLES = 10;
const GRID_SAMPLE_BYTES = 64 * 1024;
// A choice of more files than this is not checked for grids
const MAX_GRID_CHECKS = 1000;

/**
 * Whether the values of a sample of an ESRI ASCII grid hold a decimal (a point or an exponent). Header lines (a
 * keyword, then its value) are skipped, and so is the last value of a sample that may cut it short.
 */
export function gridHasDecimals(text, cutShort = false) {
  const values = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*[a-z]/i.test(line))
    .flatMap((line) => line.trim().split(/\s+/))
    .filter(Boolean);
  if (cutShort) {
    values.pop();
  }
  return values.some((value) => /[.e]/i.test(value));
}

/** The extension of a file name, lower case, with ".aux.xml" as one ("payson.PRJ" -> ".prj"). */
export const extensionOf = (name) => {
  const lower = name.toLowerCase();
  if (lower.endsWith(".aux.xml")) {
    return ".aux.xml";
  }
  const dot = lower.lastIndexOf(".");
  return dot > 0 ? lower.slice(dot) : "";
};

export const baseName = (path) => path.split("/").pop();

const textBytes = (name) => TEXT_BYTES[extensionOf(name)];

/**
 * What the chosen files say of their type and spatial reference, read once per choice:
 * `{ names, texts, tiff, grids }`.
 * - names: the names of the files, those inside a chosen zip included (without their folders).
 * - texts: the first bytes of the files that tell something (see TEXT_BYTES) by name; of a file in a zip only when
 *   it is small (see listZip).
 * - tiff: `{ name, image }` of the first GeoTIFF chosen (see readTiffHeader); not read inside zips.
 * - grids: `{ names, float }`: the names of the files that are ESRI ASCII grids, and whether the first grids'
 *   values hold a decimal (true as soon as one does; null when no values were read). Not read inside zips.
 * A file that cannot be read adds its name and nothing else.
 *
 * @param {File[]} files
 */
export async function probeFiles(files) {
  const probe = { names: [], texts: {}, tiff: null, grids: { names: [], float: null } };
  const checkGrid = async (file) => {
    if (!GRID_HEADER.test(await readBlobText(file, GRID_HEADER_BYTES))) {
      return;
    }
    probe.grids.names.push(file.name);
    if (probe.grids.names.length <= GRID_SAMPLES && probe.grids.float !== true) {
      const decimals = gridHasDecimals(await readBlobText(file, GRID_SAMPLE_BYTES), file.size > GRID_SAMPLE_BYTES);
      probe.grids.float = decimals || (probe.grids.float ?? false);
    }
  };
  const checkGrids = files.length <= MAX_GRID_CHECKS;
  const addText = (name, text) => {
    if (typeof text === "string" && !(name in probe.texts)) {
      probe.texts[name] = text.slice(0, textBytes(name));
    }
  };
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  for (const file of sorted) {
    const extension = extensionOf(file.name);
    if (extension === ".zip") {
      const listing = await listZip(file, { readText: (path) => textBytes(path) !== undefined });
      for (const path of listing?.names ?? []) {
        probe.names.push(baseName(path));
        addText(baseName(path), listing.texts[path]);
      }
      continue;
    }
    probe.names.push(file.name);
    try {
      if (textBytes(file.name) !== undefined) {
        addText(file.name, await readBlobText(file, textBytes(file.name)));
      } else if ((extension === ".tif" || extension === ".tiff") && !probe.tiff) {
        const image = await readTiffHeader(file);
        probe.tiff = image ? { name: file.name, image } : null;
      } else if (checkGrids && !NOT_GRID_EXTENSIONS.has(extension)) {
        await checkGrid(file);
      }
    } catch {
      // nothing more is known of it
    }
  }
  return probe;
}
