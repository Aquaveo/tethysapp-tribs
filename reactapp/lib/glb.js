// Reads the geometry of a binary glTF (.glb) mesh file: just what is needed to tell which cell of a mesh is under
// the mouse, its ID and what value it has (see lib/meshCells.js). No Cesium in here.

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const BIN_CHUNK = 0x004e4942; // "BIN\0"
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;

const COMPONENT_ARRAYS = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const TYPE_SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3 };

/**
 * The text of the JSON chunk, one character per byte. Only the layout of the buffers is read from it, which is
 * plain ASCII; a name with other characters in it would come out garbled but is never used.
 */
function bytesToText(bytes) {
  const STEP = 8192;
  let text = "";
  for (let i = 0; i < bytes.length; i += STEP) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + STEP));
  }
  return text;
}

/** The JSON document and the binary chunk of a .glb file. */
function readChunks(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (arrayBuffer.byteLength < HEADER_BYTES || view.getUint32(0, true) !== GLB_MAGIC) {
    throw new Error("Not a binary glTF file");
  }
  let json = null;
  let binOffset = null;
  let offset = HEADER_BYTES;
  while (offset + CHUNK_HEADER_BYTES <= arrayBuffer.byteLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + CHUNK_HEADER_BYTES;
    if (type === JSON_CHUNK) {
      json = JSON.parse(bytesToText(new Uint8Array(arrayBuffer, start, length)));
    } else if (type === BIN_CHUNK && binOffset === null) {
      binOffset = start;
    }
    offset = start + length;
  }
  if (json === null || binOffset === null) throw new Error("The glTF file has no geometry");
  return { json, binOffset };
}

/** The values of an accessor as a typed array of its own (tightly packed, whatever the stride in the file). */
function readAccessor(arrayBuffer, json, binOffset, index, wantedType) {
  const accessor = json.accessors?.[index];
  const bufferView = json.bufferViews?.[accessor?.bufferView];
  const ArrayType = COMPONENT_ARRAYS[accessor?.componentType];
  const size = TYPE_SIZES[accessor?.type];
  if (!bufferView || !ArrayType || !size || accessor.type !== wantedType) {
    throw new Error("The glTF file stores its geometry in a way this reader does not know");
  }
  const start = binOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const elementBytes = size * ArrayType.BYTES_PER_ELEMENT;
  const stride = bufferView.byteStride ?? elementBytes;
  if (accessor.count > 0 && start + (accessor.count - 1) * stride + elementBytes > arrayBuffer.byteLength) {
    throw new Error("The glTF file is cut short");
  }
  if (stride === elementBytes) {
    // a copy, so the result is aligned and does not keep the whole file in memory
    return new ArrayType(arrayBuffer.slice(start, start + accessor.count * elementBytes));
  }
  const values = new ArrayType(accessor.count * size);
  const view = new DataView(arrayBuffer);
  const read = ArrayType === Float32Array ? "getFloat32" : ArrayType === Uint32Array ? "getUint32"
    : ArrayType === Uint16Array ? "getUint16" : "getUint8";
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < size; c++) {
      values[i * size + c] = view[read](start + i * stride + c * ArrayType.BYTES_PER_ELEMENT, true);
    }
  }
  return values;
}

/**
 * The triangles of the first mesh of a .glb file: `positions` (x, y, z per vertex, in the file's own frame),
 * `indices` (three vertices per triangle), `texcoords` (u, v per vertex) and `cellIds` (the node ID of the cell of
 * each vertex, from the `_CELL_ID` attribute the backend writes; null for a file written without it). With
 * `valuesOnly` just the `texcoords`, for a file whose triangles are already known. Throws when the file is not a
 * .glb, is cut short, or does not hold an indexed triangle mesh with texture coordinates.
 */
export function parseGlb(arrayBuffer, { valuesOnly = false } = {}) {
  const { json, binOffset } = readChunks(arrayBuffer);
  const primitive = json.meshes?.[0]?.primitives?.[0];
  const attributes = primitive?.attributes ?? {};
  if (primitive?.indices === undefined || attributes.POSITION === undefined || attributes.TEXCOORD_0 === undefined
      || (primitive.mode ?? 4) !== 4) {
    throw new Error("The glTF file does not hold an indexed triangle mesh with texture coordinates");
  }
  const texcoords = readAccessor(arrayBuffer, json, binOffset, attributes.TEXCOORD_0, "VEC2");
  if (valuesOnly) return { texcoords };
  const positions = readAccessor(arrayBuffer, json, binOffset, attributes.POSITION, "VEC3");
  const read = readAccessor(arrayBuffer, json, binOffset, primitive.indices, "SCALAR");
  const indices = read instanceof Uint32Array ? read : Uint32Array.from(read);
  const cellIds = attributes._CELL_ID === undefined
    ? null
    : readAccessor(arrayBuffer, json, binOffset, attributes._CELL_ID, "SCALAR");
  return { positions, indices, texcoords, cellIds };
}
