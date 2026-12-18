import { detectSrs, mostUsedSrid } from "./detectSrs";

const KNOWN = ["26912", "32632", "4326"];
const WKT_CODES = { "PAYSON WKT": 26912, "UTM 32N WKT": 32632 };
const lookUp = jest.fn();
const resolveWkt = jest.fn();
const probe = (names, texts = {}, tiff = null) => ({ names, texts, tiff });
const geoTiff = (keys) => ({ name: "snow.tif", image: { samplesPerPixel: 1, photometric: 1, geoKeys: keys } });

// Set in each test: jest resets mock implementations before every test
beforeEach(() => {
  lookUp.mockImplementation(async (srid) => (KNOWN.includes(srid) ? { value: srid, label: srid } : null));
  resolveWkt.mockImplementation(async (wkt) => WKT_CODES[wkt] ?? null);
});

describe("detectSrs", () => {
  it("reads the .prj of a shapefile", async () => {
    const files = probe(["payson.shp", "payson.prj"], { "payson.prj": "PAYSON WKT" });

    expect(await detectSrs(files, resolveWkt, lookUp)).toEqual({ srid: "26912", from: "payson.prj" });
  });

  it("reads the keys of a GeoTIFF", async () => {
    const files = probe(["snow.tif"], {}, geoTiff({ 3072: 32632 }));

    expect(await detectSrs(files, resolveWkt, lookUp)).toEqual({ srid: "32632", from: "snow.tif" });
    expect(resolveWkt).not.toHaveBeenCalled();
  });

  it.each([
    ["an EPSG code", "<PAMDataset><SRS>EPSG:4326</SRS></PAMDataset>", "4326"],
    ["WKT", "<PAMDataset><SRS dataAxisToSRSAxisMapping=\"1,2\">UTM 32N WKT</SRS></PAMDataset>", "32632"],
  ])("trusts an .aux.xml naming %s over the GeoTIFF's keys", async (_, aux, srid) => {
    const files = probe(["snow.tif", "snow.tif.aux.xml"], { "snow.tif.aux.xml": aux }, geoTiff({ 3072: 26912 }));

    expect(await detectSrs(files, resolveWkt, lookUp)).toEqual({ srid, from: "snow.tif.aux.xml" });
  });

  it("unescapes the WKT of an .aux.xml", async () => {
    const files = probe(["a.tif.aux.xml"], { "a.tif.aux.xml": "<SRS>PROJCS[&quot;x&quot;]</SRS>" });

    await detectSrs(files, resolveWkt, lookUp);

    expect(resolveWkt).toHaveBeenCalledWith('PROJCS["x"]');
  });

  it("takes the code all .prj files agree on", async () => {
    const files = probe(["a.prj", "b.prj"], { "a.prj": "PAYSON WKT", "b.prj": "PAYSON WKT" });

    expect(await detectSrs(files, resolveWkt, lookUp)).toEqual({ srid: "26912", from: "a.prj" });
  });

  it.each([
    ["no file names one", probe(["salas.lan"])],
    ["no files", probe([])],
    ["the .prj files disagree", probe(["a.prj", "b.prj"], { "a.prj": "PAYSON WKT", "b.prj": "UTM 32N WKT" })],
    ["a .prj names no EPSG code", probe(["c.prj"], { "c.prj": "CUSTOM WKT" })],
    ["a .prj was not read (too large in a zip)", probe(["big.shp", "big.prj"])],
    ["the GeoTIFF's keys spell it out (user-defined)", probe(["snow.tif"], {}, geoTiff({ 3072: 32767 }))],
    ["the code is not in the spatial reference list", probe(["snow.tif"], {}, geoTiff({ 3072: 99999 }))],
  ])("is null when %s", async (_, files) => {
    expect(await detectSrs(files, resolveWkt, lookUp)).toBeNull();
  });

  it("is null when resolving the WKT fails", async () => {
    const failing = jest.fn().mockRejectedValue(new Error("offline"));

    expect(await detectSrs(probe(["a.prj"], { "a.prj": "PAYSON WKT" }), failing, lookUp)).toBeNull();
  });
});

describe("mostUsedSrid", () => {
  it("is the SRID most datasets have", () => {
    expect(mostUsedSrid([{ srid: 4326 }, { srid: "26912" }, { srid: 26912 }, { srid: null }, {}])).toBe("26912");
  });

  it("gives a tie to the SRID met first", () => {
    expect(mostUsedSrid([{ srid: 32632 }, { srid: 26912 }])).toBe("32632");
  });

  it.each([[[]], [undefined], [[{ srid: null }, { srid: "" }]]])("is null when no dataset has one (%p)", (datasets) => {
    expect(mostUsedSrid(datasets)).toBeNull();
  });
});
