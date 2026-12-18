// zip.js is loaded when the first zip is chosen, not with the page
let zipJs = null;
const loadZipJs = async () => {
  if (!zipJs) {
    zipJs = await import("@zip.js/zip.js");
    // Small reads in the page's own thread: a worker would cost more than the read
    zipJs.configure({ useWebWorkers: false });
  }
  return zipJs;
};

// The text entries larger than this are not read (a .prj or the first line of a station file is far smaller)
export const MAX_TEXT_BYTES = 16 * 1024;

/**
 * The files in a zip, read from its directory: `{ names, texts }`. `names` are the paths of its files (no folders,
 * nor the __MACOSX folder a Mac adds); `texts` holds the text of the files `readText(name)` asks for and that are
 * no larger than `maxTextBytes`. Nothing else in the zip is read.
 *
 * @param {Blob} blob - the zip.
 * @param {{readText?: function(string): boolean, maxTextBytes?: number}} [options]
 * @returns {Promise<{names: string[], texts: Object<string, string>}|null>} null when it is not a readable zip.
 */
export async function listZip(blob, { readText = () => false, maxTextBytes = MAX_TEXT_BYTES } = {}) {
  let reader;
  try {
    const { BlobReader, TextWriter, ZipReader } = await loadZipJs();
    reader = new ZipReader(new BlobReader(blob));
    const entries = (await reader.getEntries()).filter(
      (entry) => !entry.directory && !entry.filename.split("/").includes("__MACOSX")
    );
    const texts = {};
    for (const entry of entries) {
      if (readText(entry.filename) && entry.uncompressedSize <= maxTextBytes) {
        texts[entry.filename] = await entry.getData(new TextWriter());
      }
    }
    return { names: entries.map((entry) => entry.filename), texts };
  } catch {
    return null;
  } finally {
    await reader?.close().catch(() => {});
  }
}
