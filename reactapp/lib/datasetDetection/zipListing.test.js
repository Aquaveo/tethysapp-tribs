import { listZip } from "./zipListing";

// zip.js needs web streams that jsdom lacks (with Node's, its reads never end in jsdom), so the tests give
// listZip a fake zip of these entries. Its reading of real zips is checked in Node and in the browser.
let mockEntries = [];
const mockRead = jest.fn();
const mockClose = jest.fn();

jest.mock("@zip.js/zip.js", () => ({
  configure: () => {},
  BlobReader: class {
    constructor(blob) {
      this.blob = blob;
    }
  },
  TextWriter: class {},
  ZipReader: class {
    constructor(reader) {
      this.reader = reader;
    }

    async getEntries() {
      if (this.reader.blob.size === 0) {
        throw new Error("End of central directory not found");
      }
      return mockEntries.map(({ filename, text, directory = false }) => ({
        filename,
        directory,
        uncompressedSize: text?.length ?? 0,
        getData: async () => {
          mockRead(filename);
          return text;
        },
      }));
    }

    async close() {
      mockClose();
    }
  },
}));

const ZIP = new Blob(["zip"]);
const PRJ = 'PROJCS["NAD_1983_UTM_Zone_12N",GEOGCS["GCS_North_American_1983"]]';

beforeEach(() => {
  mockRead.mockReset();
  mockClose.mockReset();
});

it("lists the files of a zip, without its folders or a Mac's __MACOSX, and reads those asked for", async () => {
  mockEntries = [
    { filename: "payson/", directory: true },
    { filename: "payson/payson.shp", text: "shp" },
    { filename: "payson/payson.prj", text: PRJ },
    { filename: "__MACOSX/payson/._payson.prj", text: "resource fork" },
  ];

  const listing = await listZip(ZIP, { readText: (name) => name.endsWith(".prj") });

  expect(listing).toEqual({ names: ["payson/payson.shp", "payson/payson.prj"], texts: { "payson/payson.prj": PRJ } });
  expect(mockRead.mock.calls).toEqual([["payson/payson.prj"]]);
  expect(mockClose).toHaveBeenCalled();
});

it("never reads a text file larger than the limit", async () => {
  mockEntries = [{ filename: "rain.mdf", text: "Y M D H R\n".repeat(100) }, { filename: "a.prj", text: PRJ }];

  const listing = await listZip(ZIP, { readText: () => true, maxTextBytes: 200 });

  expect(listing.names).toEqual(["rain.mdf", "a.prj"]);
  expect(Object.keys(listing.texts)).toEqual(["a.prj"]);
  expect(mockRead.mock.calls).toEqual([["a.prj"]]);
});

it("reads no file unless asked", async () => {
  mockEntries = [{ filename: "a.prj", text: PRJ }];
  expect((await listZip(ZIP)).texts).toEqual({});
  expect(mockRead).not.toHaveBeenCalled();
});

it("is null for a file that is not a zip", async () => {
  expect(await listZip(new Blob([]))).toBeNull();
  expect(mockClose).toHaveBeenCalled();
});
