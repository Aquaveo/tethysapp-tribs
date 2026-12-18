import { PHOTOMETRIC_RGB } from "./tiffHeader";
import { extensionOf } from "./probeFiles";

const MESH_EXTENSIONS = [".nodes", ".edges", ".tri", ".z"];
const SHAPEFILE_EXTENSIONS = [".shp", ".shx", ".dbf"];
const GEOTIFF_EXTENSIONS = [".tif", ".tiff"];
// Files that go with any data and say nothing of its type
const SIDECAR_EXTENSIONS = [".prj", ".aux.xml", ".xml", ".txt", ".md"];

const stem = (name) => name.slice(0, name.length - extensionOf(name).length);
const firstLine = (text) => text?.split(/\r?\n/).find((line) => line.trim() !== "") ?? null;
const fields = (line) => line?.trim().split(/\s+/) ?? [];

// Each rule names the one type its evidence fits, or null. The rows of the table in OP #25131's plan.
const RULES = [
  // A tRIBS mesh: X.nodes, X.edges, X.tri and X.z
  ({ stems }) => (
    [...stems.values()].some((exts) => MESH_EXTENSIONS.every((ext) => exts.has(ext))) ? "TRIBS_TIN" : null
  ),
  // A shapefile, or a METIS partition (a shapefile with its .meshb)
  ({ has }) => {
    if (!SHAPEFILE_EXTENSIONS.every(has)) {
      return null;
    }
    return has(".meshb") ? "TRIBS_METIS" : "FEATURES_SHAPEFILE";
  },
  // A station file: the station lines of a meteorological one have 10 fields, those of a rain gauge one 7
  ({ byExtension, texts }) => {
    const sdf = byExtension(".sdf");
    if (sdf.length !== 1) {
      return null;
    }
    const lines = (texts[sdf[0]] ?? "").split(/\r?\n/).filter((line) => line.trim() !== "");
    const count = fields(lines[1]).length;
    return { 10: "TRIBS_SDF_HYDROMET_STATION", 7: "TRIBS_SDF_RAIN_GAUGE" }[count] ?? null;
  },
  // Only data files: rainfall alone (Y M D H R) or meteorological variables
  ({ names, byExtension, texts }) => {
    const mdf = byExtension(".mdf");
    if (mdf.length === 0 || mdf.length !== names.length) {
      return null;
    }
    const headers = mdf.map((name) => fields(firstLine(texts[name])).join(" "));
    if (headers.every((header) => header === "Y M D H R")) {
      return "TRIBS_MDF_RAIN_GAUGE";
    }
    const meteorological = headers.every((header) => header.startsWith("Y M D H ") && header !== "Y M D H R");
    return meteorological ? "TRIBS_MDF_HYDROMET_STATION" : null;
  },
  // A soil or a land use reclassification table
  ({ has }) => {
    if (has(".sdt") === has(".ldt")) {
      return null;
    }
    return has(".sdt") ? "TRIBS_TABLE_SOIL" : "TRIBS_TABLE_LANDUSE";
  },
  // A node list alone: its first line is the number of nodes
  ({ names, texts }) => {
    if (names.length !== 1 || ![".dat", ".nol"].includes(extensionOf(names[0]))) {
      return null;
    }
    return /^\s*\d+\s*$/.test(firstLine(texts[names[0]]) ?? "") ? "TRIBS_NODE_LIST" : null;
  },
  // A grid data file, with the grids it names
  ({ has }) => (has(".gdf") ? "TRIBS_GRID_DATA" : null),
  // One RGB GeoTIFF (photographs: three or more samples of red, green and blue)
  ({ byExtension, tiff, dataNames }) => {
    const tiffs = GEOTIFF_EXTENSIONS.flatMap(byExtension);
    if (tiffs.length !== 1 || dataNames.length !== 1 || !tiff) {
      return null;
    }
    const { samplesPerPixel, photometric } = tiff.image;
    return samplesPerPixel >= 3 && photometric === PHOTOMETRIC_RGB ? "RASTER_RGB_GEOTIFF" : null;
  },
];

/**
 * The dataset type the chosen files are, when exactly one type fits and the dialog offers it; null otherwise
 * (no type fits, more than one does, or the one that fits is another dialog's). Continuous and discrete rasters
 * cannot be told apart from their files, so a single-band raster or a raster series is never given a type.
 *
 * @param {{names: string[], texts: Object<string, string>, tiff: object|null}} probe - see probeFiles.
 * @param {string[]} allowedTypes - the types the dialog offers.
 * @returns {string|null}
 */
export function detectDatasetType(probe, allowedTypes) {
  const names = probe?.names ?? [];
  if (names.length === 0) {
    return null;
  }
  const extensions = new Set(names.map(extensionOf));
  const stems = new Map();
  for (const name of names) {
    const key = stem(name);
    stems.set(key, (stems.get(key) ?? new Set()).add(extensionOf(name)));
  }
  const evidence = {
    names,
    dataNames: names.filter((name) => !SIDECAR_EXTENSIONS.includes(extensionOf(name))),
    stems,
    texts: probe.texts ?? {},
    tiff: probe.tiff,
    has: (extension) => extensions.has(extension),
    byExtension: (extension) => names.filter((name) => extensionOf(name) === extension),
  };
  const fits = new Set(RULES.map((rule) => rule(evidence)).filter(Boolean));
  if (fits.size !== 1) {
    return null;
  }
  const [type] = fits;
  return allowedTypes.includes(type) ? type : null;
}
