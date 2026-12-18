import { readBlobText } from "./readBlob";
import { readTiffHeader } from "./tiffHeader";
import { listZip, MAX_TEXT_BYTES } from "./zipListing";

// The files whose first bytes tell their type or spatial reference, and how many bytes are read of each
const TEXT_BYTES = {
  ".prj": MAX_TEXT_BYTES,
  ".aux.xml": MAX_TEXT_BYTES,
  ".sdf": 4096,
  ".mdf": 1024,
  ".dat": 256,
  ".nol": 256,
};

/** The extension of a file name, lower case, with ".aux.xml" as one ("payson.PRJ" -> ".prj"). */
export const extensionOf = (name) => {
  const lower = name.toLowerCase();
  if (lower.endsWith(".aux.xml")) {
    return ".aux.xml";
  }
  const dot = lower.lastIndexOf(".");
  return dot > 0 ? lower.slice(dot) : "";
};

export const baseName = (path) => path.split("/").pop();

const textBytes = (name) => TEXT_BYTES[extensionOf(name)];

/**
 * What the chosen files say of their type and spatial reference, read once per choice:
 * `{ names, texts, tiff }`.
 * - names: the names of the files, those inside a chosen zip included (without their folders).
 * - texts: the first bytes of the files that tell something (see TEXT_BYTES) by name; of a file in a zip only when
 *   it is small (see listZip).
 * - tiff: `{ name, image }` of the first GeoTIFF chosen (see readTiffHeader); not read inside zips.
 * A file that cannot be read adds its name and nothing else.
 *
 * @param {File[]} files
 */
export async function probeFiles(files) {
  const probe = { names: [], texts: {}, tiff: null };
  const addText = (name, text) => {
    if (typeof text === "string" && !(name in probe.texts)) {
      probe.texts[name] = text.slice(0, textBytes(name));
    }
  };
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  for (const file of sorted) {
    const extension = extensionOf(file.name);
    if (extension === ".zip") {
      const listing = await listZip(file, { readText: (path) => textBytes(path) !== undefined });
      for (const path of listing?.names ?? []) {
        probe.names.push(baseName(path));
        addText(baseName(path), listing.texts[path]);
      }
      continue;
    }
    probe.names.push(file.name);
    try {
      if (textBytes(file.name) !== undefined) {
        addText(file.name, await readBlobText(file, textBytes(file.name)));
      } else if ((extension === ".tif" || extension === ".tiff") && !probe.tiff) {
        const image = await readTiffHeader(file);
        probe.tiff = image ? { name: file.name, image } : null;
      }
    } catch {
      // nothing more is known of it
    }
  }
  return probe;
}
