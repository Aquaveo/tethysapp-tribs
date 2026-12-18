import { probeFiles } from "./probeFiles";
import { readTiffHeader } from "./tiffHeader";
import { listZip } from "./zipListing";

jest.mock("./tiffHeader", () => ({ ...jest.requireActual("./tiffHeader"), readTiffHeader: jest.fn() }));
jest.mock("./zipListing", () => ({ ...jest.requireActual("./zipListing"), listZip: jest.fn() }));

const file = (name, text = "") => new File([text], name);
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

  expect(probe).toEqual({ names: ["payson.shp", "payson.prj", "payson.dbf"], texts: { "payson.prj": "PROJCS[]" }, tiff: null });
  const { readText } = listZip.mock.calls[0][1];
  expect([readText("a/x.prj"), readText("a/x.shp")]).toEqual([true, false]);
});

it("keeps only the name of a file it cannot read", async () => {
  listZip.mockResolvedValue(null);
  readTiffHeader.mockResolvedValue(null);

  expect(await probeFiles([file("broken.zip"), file("bad.tif")])).toEqual({ names: ["bad.tif"], texts: {}, tiff: null });
});
