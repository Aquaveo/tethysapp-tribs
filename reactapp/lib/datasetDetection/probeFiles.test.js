import { gridHasDecimals, probeFiles } from "./probeFiles";
import { readTiffHeader } from "./tiffHeader";
import { listZip } from "./zipListing";

jest.mock("./tiffHeader", () => ({ ...jest.requireActual("./tiffHeader"), readTiffHeader: jest.fn() }));
jest.mock("./zipListing", () => ({ ...jest.requireActual("./zipListing"), listZip: jest.fn() }));

const file = (name, text = "") => new File([text], name);
const NO_GRIDS = { names: [], float: null };
const grid = (values) => `ncols 3\nnrows 2\nxllcorner 0\nyllcorner 0\ncellsize 30\nNODATA_value -9999\n${values}\n`;
const IMAGE = { samplesPerPixel: 1, photometric: 1, geoKeys: { 3072: 26912 } };

it("names every file and reads the first bytes of those that tell something", async () => {
  readTiffHeader.mockResolvedValue(IMAGE);
  const probe = await probeFiles([
    file("snow.tif"), file("snow.tif.aux.xml", "<SRS>EPSG:32632</SRS>"), file("payson.prj", "PROJCS[]"),
    file("w.sdf", "1 10\n"), file("w.MDF", "Y M D H R\n" + "2004 6 1 0 0\n".repeat(200)), file("data.csv", "a,b"),
  ]);

  expect(probe.names).toEqual(["data.csv", "payson.prj", "snow.tif", "snow.tif.aux.xml", "w.MDF", "w.sdf"]);
  expect(probe.texts).toEqual({
    "payson.prj": "PROJCS[]", "snow.tif.aux.xml": "<SRS>EPSG:32632</SRS>", "w.sdf": "1 10\n",
    "w.MDF": expect.stringMatching(/^Y M D H R\n/),
  });
  expect(probe.texts["w.MDF"]).toHaveLength(1024); // only the start of a data file
  expect(probe.tiff).toEqual({ name: "snow.tif", image: IMAGE });
});

it("names the files of a zip and keeps the text it read", async () => {
  listZip.mockResolvedValue({
    names: ["payson/payson.shp", "payson/payson.prj", "payson/payson.dbf"],
    texts: { "payson/payson.prj": "PROJCS[]" },
  });

  const probe = await probeFiles([file("payson.zip")]);

  expect(probe).toEqual({
    names: ["payson.shp", "payson.prj", "payson.dbf"], texts: { "payson.prj": "PROJCS[]" }, tiff: null, grids: NO_GRIDS,
  });
  const { readText } = listZip.mock.calls[0][1];
  expect([readText("a/x.prj"), readText("a/x.shp")]).toEqual([true, false]);
});

it("keeps only the name of a file it cannot read", async () => {
  listZip.mockResolvedValue(null);
  readTiffHeader.mockResolvedValue(null);

  expect(await probeFiles([file("broken.zip"), file("bad.tif")]))
    .toEqual({ names: ["bad.tif"], texts: {}, tiff: null, grids: NO_GRIDS });
});

describe("ESRI ASCII grids", () => {
  it("names the grids, whatever their extension, and finds integer values", async () => {
    const probe = await probeFiles([file("salas.lan", grid("1 2 3\n4 5 -9999")), file("p1.txt", grid("0 0 0\n0 0 0"))]);

    expect(probe.grids).toEqual({ names: ["p1.txt", "salas.lan"], float: false });
  });

  it("takes a series for floating point once one of its first grids has a decimal", async () => {
    const probe = await probeFiles([file("p1.txt", grid("0 0 0\n0 0 0")), file("p2.txt", grid("0 0.5 0\n0 0 0"))]);

    expect(probe.grids).toEqual({ names: ["p1.txt", "p2.txt"], float: true });
  });

  it("looks past the no-data rows a clipped grid starts with, to its middle", async () => {
    const nodataRows = "-9999 ".repeat(20000);
    const dem = file("dem.asc", grid(`${nodataRows}\n${nodataRows}\n1520.25 1521.5 1519.75\n${nodataRows}`));

    expect((await probeFiles([dem])).grids).toEqual({ names: ["dem.asc"], float: true });
  });

  it("leaves the kind unknown for a grid with no value but no-data ones", async () => {
    const probe = await probeFiles([file("empty.asc", grid("-9999 -9999 -9999\n-9999 -9999 -9999"))]);

    expect(probe.grids).toEqual({ names: ["empty.asc"], float: null });
  });

  it("does not take a value cut at the end of a grid's sample for a decimal", async () => {
    // 64 KB of integers, then 12.5, cut to "12." by the sample's end
    const values = "1 ".repeat(32767);
    const probe = await probeFiles([file("lc.asc", `${grid("")}${values.slice(0, 65536 - grid("").length - 2)}2.5 3`)]);

    expect(probe.grids.float).toBe(false);
  });

  it("stops reading values once a grid has a decimal", async () => {
    const readText = jest.spyOn(File.prototype, "slice");
    await probeFiles([file("p1.txt", grid("0.5 0 0")), file("p2.txt", grid("0 0 0"))]);

    // the header of each, and the values of the first only
    expect(readText).toHaveBeenCalledTimes(3);
    readText.mockRestore();
  });

  it("does not take for grids files that don't start with ncols, or that are of a known type", async () => {
    const probe = await probeFiles([file("notes.csv", "a,b\n1.5,2"), file("n.dat", grid("1 2 3"))]);

    expect(probe.grids).toEqual(NO_GRIDS);
  });
});

describe("gridHasDecimals", () => {
  it.each([
    ["integers", "ncols 2\nNODATA_value -9999\n1 2\n-9999 4\n", {}, false],
    ["a decimal point", "ncols 2\ncellsize 30.5\n1 2.5\n", {}, true],
    ["an exponent", "ncols 2\n1 2E-3\n", {}, true],
    ["a header decimal only", "ncols 2\nxllcorner 330744.91\ncellsize 30.5\n1 2\n", {}, false],
    ["the cut value of a sample cut short", "ncols 2\n1 2\n3 4.", { cutEnd: true }, false],
    ["the cut first value of a sample from the middle", ".5 2\n3 4\n", { cutStart: true }, false],
    ["values beside the no-data ones", "ncols 2\n-9999.0 -9999\n12.5 3\n", { nodata: "-9999" }, true],
    ["no value but no-data ones", "ncols 2\n-9999 -9999\n-9999 -9999\n", { nodata: "-9999" }, null],
  ])("tells %s", (_, text, options, decimals) => {
    expect(gridHasDecimals(text, options)).toBe(decimals);
  });
});
