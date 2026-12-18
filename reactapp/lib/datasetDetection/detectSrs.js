import { fetchSpatialReference } from "lib/spatialReference";

import { extensionOf } from "./probeFiles";
import { tiffEpsg } from "./tiffHeader";

const XML_ENTITIES = { "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">", "&amp;": "&" };
const unescapeXml = (text) => text.replace(/&(quot|apos|lt|gt|amp);/g, (entity) => XML_ENTITIES[entity]);

// "EPSG:32632" as a whole (GDAL writes an SRS that way when it has only the code)
const EPSG_CODE = /^\s*EPSG:(\d+)\s*$/i;

/** The spatial reference an .aux.xml names: `{ epsg }` or `{ wkt }`, or null when it names none. */
const auxSrs = (text) => {
  const match = /<SRS[^>]*>([\s\S]*?)<\/SRS>/.exec(text ?? "");
  const srs = match ? unescapeXml(match[1]).trim() : "";
  if (!srs) {
    return null;
  }
  const code = EPSG_CODE.exec(srs);
  return code ? { epsg: code[1] } : { wkt: srs };
};

/**
 * Where the spatial reference of the chosen files is spelled out, in the order they are trusted: the .aux.xml of a
 * raster (GDAL writes what it read), the GeoTIFF's own keys, then the .prj files. Only the first source that has one
 * is used. `{ from, epsg }` or `{ from, wkt }` for each file of that source.
 */
const sources = (probe) => {
  const byExtension = (extension) => probe.names.filter((name) => extensionOf(name) === extension);
  const aux = byExtension(".aux.xml")
    .map((name) => ({ from: name, ...auxSrs(probe.texts[name]) }))
    .filter((source) => source.epsg || source.wkt);
  if (aux.length) {
    return aux;
  }
  const tiffCode = probe.tiff ? tiffEpsg(probe.tiff.image) : null;
  if (tiffCode) {
    return [{ from: probe.tiff.name, epsg: String(tiffCode) }];
  }
  return byExtension(".prj")
    .filter((name) => probe.texts[name]?.trim())
    .map((name) => ({ from: name, wkt: probe.texts[name] }));
};

/**
 * The spatial reference the chosen files spell out: `{ srid, from }`, from naming the file it was read from, or
 * null. Null too when the files of the source disagree, when a .prj names no EPSG code, or when the spatial
 * reference list does not have the code (it could not be selected).
 *
 * @param {{names: string[], texts: Object<string, string>, tiff: object|null}} probe - see probeFiles.
 * @param {function(string): Promise<string|number|null>} resolveWkt - the EPSG code of a WKT string, or null.
 * @param {function(string): Promise<object|null>} [lookUp] - the spatial reference list's entry for a code.
 * @returns {Promise<{srid: string, from: string}|null>}
 */
export async function detectSrs(probe, resolveWkt, lookUp = fetchSpatialReference) {
  if (!probe?.names?.length) {
    return null;
  }
  const found = sources(probe);
  if (!found.length) {
    return null;
  }
  const codes = await Promise.all(found.map(async (source) => {
    const code = source.epsg ?? await resolveWkt(source.wkt).catch(() => null);
    return code === null || code === undefined ? null : String(code);
  }));
  const [first] = codes;
  if (!first || codes.some((code) => code !== first)) {
    return null;
  }
  return (await lookUp(first)) ? { srid: first, from: found[0].from } : null;
}

/**
 * The SRID most of the project's datasets have, as a string, or null when none has one. A tie goes to the SRID met
 * first.
 *
 * @param {Array<{srid?: string|number|null}>} datasets
 * @returns {string|null}
 */
export function mostUsedSrid(datasets) {
  const counts = new Map();
  for (const { srid } of datasets ?? []) {
    if (srid !== null && srid !== undefined && String(srid) !== "") {
      counts.set(String(srid), (counts.get(String(srid)) ?? 0) + 1);
    }
  }
  let best = null;
  for (const [srid, count] of counts) {
    if (best === null || count > counts.get(best)) {
      best = srid;
    }
  }
  return best;
}
