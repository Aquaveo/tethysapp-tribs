// Builds a small binary glTF (.glb) the way the backend writes mesh files: indices, positions, texture coordinates
// and (optionally) the cell ID of each vertex in one binary chunk, each in its own buffer view.

const pad4 = (bytes) => {
  const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  padded.set(bytes);
  return padded;
};

/**
 * A .glb ArrayBuffer of the given triangles. `positions` and `texcoords` are flat arrays, `indices` triples;
 * `cellIds` (one per vertex) is written as the `_CELL_ID` attribute when given.
 */
export function makeGlb({ positions, indices, texcoords, cellIds, positionStride, jsonOverrides = {} }) {
  const parts = [
    new Uint8Array(Uint32Array.from(indices).buffer),
    new Uint8Array(Float32Array.from(positions).buffer),
    new Uint8Array(Float32Array.from(texcoords).buffer),
    ...(cellIds ? [new Uint8Array(Float32Array.from(cellIds).buffer)] : []),
  ];
  const offsets = [];
  let length = 0;
  parts.forEach((part) => { offsets.push(length); length += Math.ceil(part.length / 4) * 4; });
  const bin = new Uint8Array(length);
  parts.forEach((part, i) => bin.set(part, offsets[i]));
  const json = {
    asset: { version: "2.0" },
    meshes: [{
      primitives: [{
        attributes: { POSITION: 1, TEXCOORD_0: 2, ...(cellIds ? { _CELL_ID: 3 } : {}) }, indices: 0, mode: 4,
      }],
    }],
    bufferViews: parts.map((part, i) => ({
      buffer: 0, byteOffset: offsets[i], byteLength: part.length, ...(i === 1 && positionStride ? { byteStride: positionStride } : {}),
    })),
    accessors: [
      { bufferView: 0, componentType: 5125, type: "SCALAR", count: indices.length },
      { bufferView: 1, componentType: 5126, type: "VEC3", count: positions.length / (positionStride ? positionStride / 4 : 3) },
      { bufferView: 2, componentType: 5126, type: "VEC2", count: texcoords.length / 2 },
      ...(cellIds ? [{ bufferView: 3, componentType: 5126, type: "SCALAR", count: cellIds.length }] : []),
    ],
    ...jsonOverrides,
  };
  const jsonBytes = pad4(Uint8Array.from(JSON.stringify(json), (char) => char.charCodeAt(0)));
  for (let i = jsonBytes.length - 1; i >= 0 && jsonBytes[i] === 0; i--) jsonBytes[i] = 0x20; // pad with spaces
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  view.setUint32(20 + jsonBytes.length, bin.length, true);
  view.setUint32(24 + jsonBytes.length, 0x004e4942, true);
  out.set(bin, 28 + jsonBytes.length);
  return out.buffer;
}

// Two square cells side by side in the x-z plane (y up), each a fan of two triangles with its own four vertices:
// cell 0 covers x 0..1, cell 1 covers x 1..2; both cover z 0..1. Cell 0 has the normalized value 0.25, cell 1 none.
export const TWO_CELLS = {
  positions: [
    0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, // cell 0
    1, 0, 0, 2, 0, 0, 2, 0, 1, 1, 0, 1, // cell 1
  ],
  indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
  texcoords: [0, 0.25, 0, 0.25, 0, 0.25, 0, 0.25, 1, 1, 1, 1, 1, 1, 1, 1],
};

// The node IDs of the two cells of TWO_CELLS, one per vertex: cell 0 is node 17, cell 1 node 42.
export const TWO_CELL_IDS = [17, 17, 17, 17, 42, 42, 42, 42];
