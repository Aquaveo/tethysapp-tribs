import { DATASET_TYPE_MAPS } from "constants/projectConstants";

import { detectDatasetType } from "./detectDatasetType";

const ALL_TYPES = Object.keys(DATASET_TYPE_MAPS);
const probe = (names, texts = {}, tiff = null, grids = undefined) => ({ names, texts, tiff, grids });
const grids = (names, float) => ({ names, float });
const MESH = ["salas.nodes", "salas.edges", "salas.tri", "salas.z"];
const SHAPEFILE = ["payson.shp", "payson.shx", "payson.dbf", "payson.prj"];
const HYDROMET_SDF = "2 10\n1 Weather/w1.mdf 34.35 3803086.73 106.69 344471.39 -6 720 13 1569\n";
const RAIN_SDF = "1 7\n1 Rain/r1.mdf 34.35 3803086.73 106.69 344471.39 1569\n";
const rgb = { name: "naip.tif", image: { samplesPerPixel: 4, photometric: 2, geoKeys: {} } };
const band = (sampleFormat) => ({ name: "a.tif", image: { samplesPerPixel: 1, sampleFormat, photometric: 1, geoKeys: {} } });
const FLOAT = band(3);
const INTEGER = band(1);

it.each([
  ["a mesh", probe(MESH), "TRIBS_TIN"],
  ["a mesh with its Voronoi cells", probe([...MESH, "salas_voi"]), "TRIBS_TIN"],
  ["a shapefile", probe(SHAPEFILE), "FEATURES_SHAPEFILE"],
  ["a shapefile with upper case extensions", probe(["P.SHP", "P.SHX", "P.DBF"]), "FEATURES_SHAPEFILE"],
  ["a METIS partition", probe([...SHAPEFILE, "payson.meshb"]), "TRIBS_METIS"],
  ["meteorological stations", probe(["w.sdf", "w1.mdf"], { "w.sdf": HYDROMET_SDF }), "TRIBS_SDF_HYDROMET_STATION"],
  ["rain gauges", probe(["r.sdf"], { "r.sdf": RAIN_SDF }), "TRIBS_SDF_RAIN_GAUGE"],
  ["rain gauge data", probe(["r1.mdf"], { "r1.mdf": "Y M D H R\n2004 6 1 0 0.0\n" }), "TRIBS_MDF_RAIN_GAUGE"],
  [
    "meteorological data",
    probe(["w1.mdf", "w2.mdf"], { "w1.mdf": "Y\tM\tD\tH\tPA\tRH\tR\n", "w2.mdf": "Y M D H PA RH R\n" }),
    "TRIBS_MDF_HYDROMET_STATION",
  ],
  ["a soil table", probe(["soils.sdt"]), "TRIBS_TABLE_SOIL"],
  ["a land use table", probe(["landuse.ldt"]), "TRIBS_TABLE_LANDUSE"],
  ["a node list", probe(["oNodes.dat"], { "oNodes.dat": "1\n0" }), "TRIBS_NODE_LIST"],
  ["a node list (.nol)", probe(["out.nol"], { "out.nol": " 3 \n1\n2\n3\n" }), "TRIBS_NODE_LIST"],
  [
    "grid data with its grids",
    probe(["cf.gdf", "lai_01.asc", "lai_02.asc"], {}, null, grids(["lai_01.asc", "lai_02.asc"], true)),
    "TRIBS_GRID_DATA",
  ],
  ["a float GeoTIFF", probe(["snow.tif"], {}, FLOAT), "RASTER_CONT_GEOTIFF"],
  ["an integer GeoTIFF", probe(["landcover.tif"], {}, INTEGER), "RASTER_DISC_GEOTIFF"],
  ["an integer GeoTIFF with its .aux.xml", probe(["lc.tif", "lc.tif.aux.xml"], {}, INTEGER), "RASTER_DISC_GEOTIFF"],
  [
    "an integer GeoTIFF with its world file, overviews and mask",
    probe(["lc.tif", "lc.tfw", "lc.tif.ovr", "lc.tif.msk"], {}, INTEGER),
    "RASTER_DISC_GEOTIFF",
  ],
  ["a float GeoTIFF series", probe(["a.tif", "b.tif"], {}, FLOAT), "RASTER_CONT_GEOTIFF_TIMESERIES"],
  ["an integer GeoTIFF series", probe(["a.tif", "b.TIFF"], {}, INTEGER), "RASTER_DISC_GEOTIFF_TIMESERIES"],
  ["a float ASCII grid", probe(["salas.iwt"], {}, null, grids(["salas.iwt"], true)), "RASTER_CONT_ASCII"],
  ["an integer ASCII grid", probe(["salas.lan"], {}, null, grids(["salas.lan"], false)), "RASTER_DISC_ASCII"],
  [
    "a float ASCII grid series named .txt",
    probe(["p1.txt", "p2.txt"], {}, null, grids(["p1.txt", "p2.txt"], true)),
    "RASTER_CONT_ASCII_TIMESERIES",
  ],
  [
    "an integer ASCII grid series",
    probe(["s1.asc", "s2.asc"], {}, null, grids(["s1.asc", "s2.asc"], false)),
    "RASTER_DISC_ASCII_TIMESERIES",
  ],
  ["an RGB GeoTIFF", probe(["naip.tif"], {}, rgb), "RASTER_RGB_GEOTIFF"],
  ["an RGB GeoTIFF with its sidecars", probe(["naip.tif", "naip.tif.aux.xml"], {}, rgb), "RASTER_RGB_GEOTIFF"],
])("pre-selects %s", (_, files, type) => {
  expect(detectDatasetType(files, ALL_TYPES)).toBe(type);
});

it.each([
  ["no files", probe([])],
  ["a GeoTIFF that could not be read", probe(["snow.tif"])],
  ["a file that is not an ASCII grid", probe(["salas.lan"])],
  ["an RGB GeoTIFF series", probe(["a.tif", "b.tif"], {}, rgb)],
  ["ASCII grids whose values were not read", probe(["p.asc"], {}, null, grids(["p.asc"], null))],
  ["an ASCII grid with another file", probe(["p.asc", "notes.csv"], {}, null, grids(["p.asc"], true))],
  ["a GeoTIFF with an ASCII grid", probe(["a.tif", "p.asc"], {}, FLOAT, grids(["p.asc"], true))],
  ["a conversion file", probe(["w.mdi"])],
  ["stations with another field count", probe(["w.sdf"], { "w.sdf": "1 8\n1 a 1 2 3 4 5 6\n" })],
  ["two station files", probe(["a.sdf", "b.sdf"], { "a.sdf": HYDROMET_SDF, "b.sdf": HYDROMET_SDF })],
  ["rain and meteorological data together", probe(["r.mdf", "w.mdf"], { "r.mdf": "Y M D H R", "w.mdf": "Y M D H PA" })],
  ["a data file that was not read", probe(["big.mdf"])],
  ["a data file with something else", probe(["r.mdf", "notes.csv"], { "r.mdf": "Y M D H R" })],
  ["part of a mesh", probe(["salas.nodes", "salas.edges", "salas.tri"])],
  ["part of a shapefile", probe(["payson.shp", "payson.dbf"])],
  ["both reclassification tables", probe(["a.sdt", "b.ldt"])],
  ["a node list that does not start with its count", probe(["n.dat"], { "n.dat": "a b c\n" })],
  ["a node list with other files", probe(["n.dat", "x.asc"], { "n.dat": "1\n0" })],
  ["a mesh and a shapefile together", probe([...MESH, ...SHAPEFILE])],
])("leaves the type alone for %s", (_, files) => {
  expect(detectDatasetType(files, ALL_TYPES)).toBeNull();
});

it("leaves the type alone when the dialog does not offer the type that fits", () => {
  expect(detectDatasetType(probe(MESH), ["FEATURES_SHAPEFILE", "TRIBS_METIS"])).toBeNull();
  expect(detectDatasetType(probe(SHAPEFILE), ["FEATURES_SHAPEFILE", "TRIBS_METIS"])).toBe("FEATURES_SHAPEFILE");
});
