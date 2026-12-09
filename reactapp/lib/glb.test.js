import { TWO_CELLS, TWO_CELL_IDS, makeGlb } from "config/tests/mocks/glbMock";
import { parseGlb } from "./glb";

describe("parseGlb", () => {
  it("reads the positions, triangles and texture coordinates of a mesh file", () => {
    const mesh = parseGlb(makeGlb(TWO_CELLS));
    expect(Array.from(mesh.positions)).toEqual(TWO_CELLS.positions);
    expect(Array.from(mesh.indices)).toEqual(TWO_CELLS.indices);
    expect(Array.from(mesh.texcoords)).toEqual(TWO_CELLS.texcoords);
    expect(mesh.indices).toBeInstanceOf(Uint32Array);
    expect(mesh.cellIds).toBeNull(); // a file written before the backend wrote cell IDs
  });

  it("reads the node ID of each vertex's cell", () => {
    const mesh = parseGlb(makeGlb({ ...TWO_CELLS, cellIds: TWO_CELL_IDS }));
    expect(Array.from(mesh.cellIds)).toEqual(TWO_CELL_IDS);
    expect(Array.from(mesh.texcoords)).toEqual(TWO_CELLS.texcoords);
    expect(Object.keys(parseGlb(makeGlb({ ...TWO_CELLS, cellIds: TWO_CELL_IDS }), { valuesOnly: true }))).toEqual(["texcoords"]);
  });

  it("refuses a file that is not a binary glTF", () => {
    expect(() => parseGlb(Uint8Array.from("<html>Not found</html>", (c) => c.charCodeAt(0)).buffer)).toThrow("Not a binary glTF");
    expect(() => parseGlb(new ArrayBuffer(4))).toThrow("Not a binary glTF");
  });

  it("reads only the values when asked to", () => {
    const mesh = parseGlb(makeGlb(TWO_CELLS), { valuesOnly: true });
    expect(Object.keys(mesh)).toEqual(["texcoords"]);
    expect(Array.from(mesh.texcoords)).toEqual(TWO_CELLS.texcoords);
  });

  it("reads values that are spread out in the file (a byte stride)", () => {
    // each position followed by four unused bytes: 16 bytes per vertex instead of 12
    const spread = TWO_CELLS.positions.flatMap((x, i) => (i % 3 === 2 ? [x, 99] : [x]));
    const glb = makeGlb({ ...TWO_CELLS, positions: spread, positionStride: 16 });
    expect(Array.from(parseGlb(glb).positions)).toEqual(TWO_CELLS.positions);
  });

  it("refuses a file that is cut short, rather than reading part of it", () => {
    const whole = makeGlb(TWO_CELLS);
    expect(() => parseGlb(whole.slice(0, whole.byteLength - 16))).toThrow("cut short");
  });

  it("refuses a mesh without texture coordinates, which holds no values", () => {
    const glb = makeGlb({
      ...TWO_CELLS,
      jsonOverrides: { meshes: [{ primitives: [{ attributes: { POSITION: 1 }, indices: 0 }] }] },
    });
    expect(() => parseGlb(glb)).toThrow("indexed triangle mesh with texture coordinates");
  });
});
