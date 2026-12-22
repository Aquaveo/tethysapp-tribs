import { PHOTOMETRIC_RGB, SAMPLE_FORMAT_FLOAT } from "./tiffHeader";
import { extensionOf } from "./probeFiles";

const MESH_EXTENSIONS = [".nodes", ".edges", ".tri", ".z"];
const SHAPEFILE_EXTENSIONS = [".shp", ".shx", ".dbf"];
const GEOTIFF_EXTENSIONS = [".tif", ".tiff"];
// Files that go with any data and say nothing of its type
const SIDECAR_EXTENSIONS = [".prj", ".aux.xml", ".xml", ".txt", ".md", ".tfw", ".tifw", ".ovr", ".msk"];
// The raster types by format, then by whether the values are floating point, then by whether there are several files
const RASTER_TYPES = {
  geotiff: {
    true: { false: "RASTER_CONT_GEOTIFF", true: "RASTER_CONT_GEOTIFF_TIMESERIES" },
    false: { false: "RASTER_DISC_GEOTIFF", true: "RASTER_DISC_GEOTIFF_TIMESERIES" },
  },
  ascii: {
    true: { false: "RASTER_CONT_ASCII", true: "RASTER_CONT_ASCII_TIMESERIES" },
    false: { false: "RASTER_DISC_ASCII", true: "RASTER_DISC_ASCII_TIMESERIES" },
  },
};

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
  // Single-band GeoTIFFs only, or ESRI ASCII grids only: one is a raster, more a series. Floating point values are
  // taken for continuous and integers for discrete (a guess: integer elevations or rainfall are continuous too).
  ({ byExtension, dataNames, tiff, grids }) => {
    const series = dataNames.length > 1;
    const tiffs = GEOTIFF_EXTENSIONS.flatMap(byExtension);
    if (tiffs.length && tiffs.length === dataNames.length) {
      if (!tiff || tiff.image.samplesPerPixel !== 1) {
        return null;
      }
      return RASTER_TYPES.geotiff[tiff.image.sampleFormat === SAMPLE_FORMAT_FLOAT][series];
    }
    if (grids.names.length && grids.names.length === dataNames.length && grids.float !== null) {
      return RASTER_TYPES.ascii[grids.float][series];
    }
    return null;
  },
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
 * (no type fits, more than one does, or the one that fits is another dialog's).
 *
 * @param {{names: string[], texts: Object<string, string>, tiff: object|null, grids: object}} probe - see
 *   probeFiles.
 * @param {string[]} allowedTypes - the types the dialog offers.
 * @returns {string|null}
 */
export function detectDatasetType(probe, allowedTypes) {
  const names = probe?.names ?? [];
  if (names.length === 0) {
    return null;
  }
  const extensions = new Set(names.map(extensionOf));
  const grids = probe.grids ?? { names: [], float: null };
  const stems = new Map();
  for (const name of names) {
    const key = stem(name);
    stems.set(key, (stems.get(key) ?? new Set()).add(extensionOf(name)));
  }
  const evidence = {
    names,
    // An ESRI ASCII grid is data whatever its extension (rainfall grids are often .txt)
    dataNames: names.filter((name) => !SIDECAR_EXTENSIONS.includes(extensionOf(name)) || grids.names.includes(name)),
    grids,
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
