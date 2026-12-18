import { readBlob } from "./readBlob";

// The tags read from the first image of a TIFF
const PHOTOMETRIC = 262;
const SAMPLES_PER_PIXEL = 277;
const SAMPLE_FORMAT = 339;
const GEO_KEY_DIRECTORY = 34735;
// The GeoTIFF keys of the spatial reference
export const PROJECTED_CRS_KEY = 3072;
export const GEOGRAPHIC_CRS_KEY = 2048;
const CRS_KEYS = [PROJECTED_CRS_KEY, GEOGRAPHIC_CRS_KEY];
// A key value that names no EPSG code: undefined, and user-defined (the CRS is spelled out in other keys)
const NOT_AN_EPSG_CODE = [0, 32767];
// Photometric interpretation of RGB pixels
export const PHOTOMETRIC_RGB = 2;
// Sample format of floating point pixels (1 and 2 are unsigned and signed integers, 1 when the tag is absent)
export const SAMPLE_FORMAT_FLOAT = 3;

// The byte size of each TIFF field type
const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };
// A directory larger than this is not read (a real first IFD has a few dozen entries)
const MAX_ENTRIES = 1000;

/** Reads unsigned integers of a buffer in the byte order of its TIFF. */
class Reader {
  constructor(buffer, littleEndian) {
    this.view = new DataView(buffer);
    this.littleEndian = littleEndian;
  }

  uint(offset, size) {
    switch (size) {
      case 1: return this.view.getUint8(offset);
      case 2: return this.view.getUint16(offset, this.littleEndian);
      case 4: return this.view.getUint32(offset, this.littleEndian);
      case 8: return Number(this.view.getBigUint64(offset, this.littleEndian));
      default: throw new Error(`No integer of ${size} bytes`);
    }
  }
}

/**
 * The image description a dataset type and spatial reference can be told from, read from the header and the
 * first image directory of a TIFF only (the pixels are never read): `{ samplesPerPixel, sampleFormat, photometric,
 * geoKeys }`, with geoKeys holding the GeoTIFF keys of the spatial reference it has (`{ 3072: 26912 }`). Classic
 * TIFF and BigTIFF, in either byte order.
 *
 * @param {Blob} blob - the file.
 * @returns {Promise<object|null>} null when the file is not a TIFF or cannot be read.
 */
export async function readTiffHeader(blob) {
  try {
    const header = await readBlob(blob, 0, 16);
    if (header.byteLength < 8) {
      return null;
    }
    const bytes = new Uint8Array(header);
    const order = String.fromCharCode(bytes[0], bytes[1]);
    if (order !== "II" && order !== "MM") {
      return null;
    }
    const head = new Reader(header, order === "II");
    const version = head.uint(2, 2);
    if (version !== 42 && version !== 43) {
      return null;
    }
    const big = version === 43;
    if (big && header.byteLength < 16) {
      return null;
    }
    const layout = big
      ? { countSize: 8, entrySize: 20, valueSize: 8, ifdOffset: head.uint(8, 8) }
      : { countSize: 2, entrySize: 12, valueSize: 4, ifdOffset: head.uint(4, 4) };
    return await readFirstImage(blob, head.littleEndian, layout);
  } catch {
    return null;
  }
}

async function readFirstImage(blob, littleEndian, { countSize, entrySize, valueSize, ifdOffset }) {
  const countBuffer = await readBlob(blob, ifdOffset, ifdOffset + countSize);
  if (countBuffer.byteLength < countSize) {
    return null;
  }
  const count = new Reader(countBuffer, littleEndian).uint(0, countSize);
  if (count > MAX_ENTRIES) {
    return null;
  }
  const entriesStart = ifdOffset + countSize;
  const entries = await readBlob(blob, entriesStart, entriesStart + count * entrySize);
  if (entries.byteLength < count * entrySize) {
    return null;
  }
  const reader = new Reader(entries, littleEndian);

  // The values of a tag: in the entry when they fit, at an offset in the file otherwise
  const values = async (at) => {
    const type = reader.uint(at + 2, 2);
    const size = TYPE_SIZES[type];
    const n = reader.uint(at + 4, valueSize);
    if (!size || size > 4 || n > 0xffff) {
      return null; // only the integer types these tags use
    }
    let source = reader;
    let start = at + 4 + valueSize;
    if (size * n > valueSize) {
      const offset = reader.uint(start, valueSize);
      const buffer = await readBlob(blob, offset, offset + size * n);
      if (buffer.byteLength < size * n) {
        return null;
      }
      source = new Reader(buffer, littleEndian);
      start = 0;
    }
    return Array.from({ length: n }, (_, i) => source.uint(start + i * size, size));
  };

  const image = { samplesPerPixel: 1, sampleFormat: 1, photometric: null, geoKeys: {} };
  for (let i = 0; i < count; i += 1) {
    const at = i * entrySize;
    const tag = reader.uint(at, 2);
    if (tag === SAMPLES_PER_PIXEL) {
      image.samplesPerPixel = (await values(at))?.[0] ?? image.samplesPerPixel;
    } else if (tag === SAMPLE_FORMAT) {
      image.sampleFormat = (await values(at))?.[0] ?? image.sampleFormat;
    } else if (tag === PHOTOMETRIC) {
      image.photometric = (await values(at))?.[0] ?? null;
    } else if (tag === GEO_KEY_DIRECTORY) {
      image.geoKeys = crsKeys(await values(at));
    }
  }
  return image;
}

/** The spatial reference keys of a GeoKeyDirectory whose value is in the directory itself. */
function crsKeys(directory) {
  const keys = {};
  if (!directory || directory.length < 4) {
    return keys;
  }
  const numberOfKeys = directory[3];
  for (let k = 0; k < numberOfKeys; k += 1) {
    const [id, location, , value] = directory.slice(4 + k * 4, 8 + k * 4);
    if (CRS_KEYS.includes(id) && location === 0) {
      keys[id] = value;
    }
  }
  return keys;
}

/**
 * The EPSG code a TIFF's header names, or null. A projected raster is named by its projected key alone: when that
 * key is user-defined, the geographic key holds only the datum the custom projection is built on, not the raster's
 * spatial reference.
 */
export function tiffEpsg(image) {
  const keys = image?.geoKeys ?? {};
  const value = keys[PROJECTED_CRS_KEY] ?? keys[GEOGRAPHIC_CRS_KEY];
  return value === undefined || NOT_AN_EPSG_CODE.includes(value) ? null : value;
}
