/**
 * Bytes `start` to `end` of a file (or any Blob) as an ArrayBuffer, without reading the rest of it. Past its end
 * the buffer is shorter.
 */
export function readBlob(blob, start, end) {
  const slice = blob.slice(start, end);
  if (typeof slice.arrayBuffer === "function") {
    return slice.arrayBuffer();
  }
  // Blobs without arrayBuffer (older browsers, jsdom)
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(slice);
  });
}

/** The first `length` bytes of a file as text (UTF-8, a broken last character replaced). */
export function readBlobText(blob, length) {
  const slice = blob.slice(0, length);
  if (typeof slice.text === "function") {
    return slice.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(slice);
  });
}
