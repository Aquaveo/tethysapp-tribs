import { readTiffHeader, tiffEpsg } from "./tiffHeader";

const SHORT = 3;
const LONG = 4;

/**
 * The bytes of a TIFF with one image directory holding `entries` ([tag, type, values]), at `ifdOffset`. Values
 * that don't fit in an entry follow the directory, as a writer puts them.
 */
function makeTiff({ entries, littleEndian = true, big = false, ifdOffset = big ? 16 : 8 }) {
  const valueSize = big ? 8 : 4;
  const countSize = big ? 8 : 2;
  const entrySize = big ? 20 : 12;
  const typeSize = { [SHORT]: 2, [LONG]: 4 };
  const directoryEnd = ifdOffset + countSize + entries.length * entrySize + valueSize;
  const extraSize = entries.reduce(
    (sum, [, type, values]) => sum + (typeSize[type] * values.length > valueSize ? typeSize[type] * values.length : 0), 0
  );
  const buffer = new ArrayBuffer(directoryEnd + extraSize);
  const view = new DataView(buffer);
  const put = (offset, value, size) => {
    if (size === 2) view.setUint16(offset, value, littleEndian);
    else if (size === 4) view.setUint32(offset, value, littleEndian);
    // eslint-disable-next-line no-undef
    else view.setBigUint64(offset, BigInt(value), littleEndian);
  };
  view.setUint8(0, littleEndian ? 0x49 : 0x4d);
  view.setUint8(1, littleEndian ? 0x49 : 0x4d);
  put(2, big ? 43 : 42, 2);
  if (big) {
    put(4, 8, 2);
    put(8, ifdOffset, 8);
  } else {
    put(4, ifdOffset, 4);
  }
  put(ifdOffset, entries.length, countSize);
  let extra = directoryEnd;
  entries.forEach(([tag, type, values], i) => {
    const at = ifdOffset + countSize + i * entrySize;
    put(at, tag, 2);
    put(at + 2, type, 2);
    put(at + 4, values.length, valueSize);
    const size = typeSize[type];
    let valuesAt = at + 4 + valueSize;
    if (size * values.length > valueSize) {
      put(valuesAt, extra, valueSize);
      valuesAt = extra;
      extra += size * values.length;
    }
    values.forEach((value, j) => put(valuesAt + j * size, value, size));
  });
  return new Blob([buffer]);
}

// A GeoKeyDirectory: version 1.1.0, then [key, location, count, value] per key
const geoKeys = (...keys) => [1, 1, 0, keys.length, ...keys.flatMap(([key, value]) => [key, 0, 1, value])];
const SINGLE_BAND_UTM = [
  [262, SHORT, [1]],
  [277, SHORT, [1]],
  [34735, SHORT, geoKeys([1024, 1], [3072, 32632])],
];

it.each([
  ["little-endian", { littleEndian: true }],
  ["big-endian", { littleEndian: false }],
  ["BigTIFF", { big: true }],
  ["a directory after the pixels", { ifdOffset: 5000 }],
])("reads the samples, the photometric and the spatial reference of a %s TIFF", async (_, layout) => {
  const image = await readTiffHeader(makeTiff({ entries: SINGLE_BAND_UTM, ...layout }));

  expect(image).toEqual({ samplesPerPixel: 1, sampleFormat: 1, photometric: 1, geoKeys: { 3072: 32632 } });
  expect(tiffEpsg(image)).toBe(32632);
});

it.each([
  ["floating point", [3], 3],
  ["signed integer", [2], 2],
])("reads the sample format of %s pixels", async (_, format, sampleFormat) => {
  const image = await readTiffHeader(makeTiff({ entries: [...SINGLE_BAND_UTM, [339, SHORT, format]] }));
  expect(image.sampleFormat).toBe(sampleFormat);
});

it("tells an RGB image from its samples and photometric", async () => {
  const image = await readTiffHeader(makeTiff({ entries: [[262, SHORT, [2]], [277, SHORT, [4]]] }));
  expect(image).toEqual({ samplesPerPixel: 4, sampleFormat: 1, photometric: 2, geoKeys: {} });
});

it.each([
  // a custom projection on NAD83: 4269 is only its datum
  ["a user-defined projection", geoKeys([3072, 32767], [2048, 4269]), null],
  ["a projected one, with its datum", geoKeys([3072, 26912], [2048, 4269]), 26912],
  ["a geographic one only", geoKeys([2048, 4326]), 4326],
  ["a user-defined one only", geoKeys([3072, 32767]), null],
  ["an undefined one", geoKeys([3072, 0]), null],
])("names the EPSG code of %s", async (_, directory, epsg) => {
  const image = await readTiffHeader(makeTiff({ entries: [[34735, SHORT, directory]] }));
  expect(tiffEpsg(image)).toBe(epsg);
});

it("names no EPSG code without geo keys", async () => {
  expect(tiffEpsg(await readTiffHeader(makeTiff({ entries: [[277, SHORT, [1]]] })))).toBeNull();
  expect(tiffEpsg(null)).toBeNull();
});

it.each([
  ["a text file", new Blob(["ncols 10\nnrows 10\n"])],
  ["an empty file", new Blob([])],
  ["a header without its directory", new Blob([new Uint8Array([0x49, 0x49, 42, 0, 0, 1, 0, 0])])],
  ["a version that is not TIFF", new Blob([new Uint8Array([0x49, 0x49, 41, 0, 8, 0, 0, 0])])],
])("is null for %s", async (_, blob) => {
  expect(await readTiffHeader(blob)).toBeNull();
});

/** A little-endian classic TIFF whose directory (at 8) claims `count` entries and holds `entries` raw. */
function rawTiff(count, entries = [], size = 0) {
  const view = new DataView(new ArrayBuffer(Math.max(size, 10 + entries.length * 12)));
  view.setUint16(0, 0x4949);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, count, true);
  entries.forEach(([tag, type, n, value], i) => {
    view.setUint16(10 + i * 12, tag, true);
    view.setUint16(12 + i * 12, type, true);
    view.setUint32(14 + i * 12, n, true);
    view.setUint32(18 + i * 12, value, true);
  });
  return new Blob([view.buffer]);
}

it.each([
  ["a directory of more entries than any image has", rawTiff(1001, [], 20000)],
  ["a directory cut short", rawTiff(5, [[277, SHORT, 1, 3]])],
])("is null for %s", async (_, blob) => {
  expect(await readTiffHeader(blob)).toBeNull();
});

it.each([
  ["values past the end of the file", [[34735, SHORT, 12, 10000]]],
  ["more values than any of its tags has", [[277, SHORT, 0x10000, 64]]],
])("skips a tag whose entry claims %s", async (_, entries) => {
  expect(await readTiffHeader(rawTiff(entries.length, entries, 200)))
    .toEqual({ samplesPerPixel: 1, sampleFormat: 1, photometric: null, geoKeys: {} });
});

it("reads the keys a GeoKeyDirectory has when it claims more", async () => {
  const directory = [1, 1, 0, 5, 3072, 0, 1, 32632];
  const image = await readTiffHeader(makeTiff({ entries: [[34735, SHORT, directory]] }));
  expect(image.geoKeys).toEqual({ 3072: 32632 });
});

it("is null for a BigTIFF whose directory is beyond any file", async () => {
  const view = new DataView(new ArrayBuffer(16));
  view.setUint16(0, 0x4949);
  view.setUint16(2, 43, true);
  view.setUint16(4, 8, true);
  // eslint-disable-next-line no-undef
  view.setBigUint64(8, BigInt(2) ** BigInt(60), true);
  expect(await readTiffHeader(new Blob([view.buffer]))).toBeNull();
});
