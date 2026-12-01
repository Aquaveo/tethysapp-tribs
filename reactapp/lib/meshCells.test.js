import { TWO_CELLS } from "config/tests/mocks/glbMock";
import { buildCells, cellOutline, cellValue, intersectRay } from "./meshCells";

const positions = Float32Array.from(TWO_CELLS.positions);
const indices = Uint32Array.from(TWO_CELLS.indices);
const texcoords = Float32Array.from(TWO_CELLS.texcoords);

describe("buildCells", () => {
  it("groups the vertices joined by triangles into cells", () => {
    const cells = buildCells(indices, 8);
    expect(cells.count).toBe(2);
    expect(Array.from(cells.cellOfVertex)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    expect(Array.from(cells.firstVertex)).toEqual([0, 4]);
  });

  it("counts a vertex no triangle uses as a cell of its own without failing", () => {
    expect(buildCells(Uint32Array.from([0, 1, 2]), 4).count).toBe(2);
  });
});

describe("intersectRay", () => {
  it("finds the triangle straight below a point above the mesh", () => {
    expect(intersectRay(positions, indices, [0.75, 10, 0.25], [0, -1, 0])).toEqual({ triangle: 0, distance: 10 });
    expect(intersectRay(positions, indices, [1.5, 10, 0.75], [0, -2, 0])).toEqual({ triangle: 3, distance: 5 });
  });

  it("hits the mesh from below as well, and through a tilted ray", () => {
    expect(intersectRay(positions, indices, [0.25, -4, 0.75], [0, 1, 0]).triangle).toBe(1);
    const tilted = intersectRay(positions, indices, [-1.5, 2, 0.5], [1, -1, 0]); // reaches the mesh at x = 0.5
    expect(tilted.triangle).toBe(0);
    expect(tilted.distance).toBeCloseTo(2);
  });

  it("misses beside the mesh, behind the ray's origin and along the mesh's plane", () => {
    expect(intersectRay(positions, indices, [5, 10, 0.5], [0, -1, 0])).toBeNull();
    expect(intersectRay(positions, indices, [0.5, 10, 0.5], [0, 1, 0])).toBeNull();
    expect(intersectRay(positions, indices, [-1, 0, 0.5], [1, 0, 0])).toBeNull();
  });

  it("takes the nearest of the triangles a ray passes through", () => {
    const stacked = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 1, 5, 0, 0, 5, 1]);
    const hit = intersectRay(stacked, Uint32Array.from([0, 1, 2, 3, 4, 5]), [0.2, 10, 0.2], [0, -1, 0]);
    expect(hit).toEqual({ triangle: 1, distance: 5 });
  });
});

describe("cellValue", () => {
  it("scales the cell's normalized value to the variable's range", () => {
    expect(cellValue(texcoords, 0, 100, 300)).toBe(150);
    expect(cellValue(texcoords, 0, 7, 7)).toBe(7); // a variable that is the same everywhere
  });

  it("has no value for a cell marked as empty, an unknown range or a vertex outside the mesh", () => {
    expect(cellValue(texcoords, 4, 100, 300)).toBeNull();
    expect(cellValue(texcoords, 0, null, 300)).toBeNull();
    expect(cellValue(texcoords, 0, undefined, undefined)).toBeNull();
    expect(cellValue(texcoords, 99, 100, 300)).toBeNull();
  });
});

describe("cellOutline", () => {
  it("walks the outer edges of a cell and closes the ring", () => {
    const { cellOfVertex } = buildCells(indices, 8);
    const ring = cellOutline(positions, indices, cellOfVertex, 1);
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    expect(new Set(ring.map((p) => p.join(",")))).toEqual(new Set(["1,0,0", "2,0,0", "2,0,1", "1,0,1"]));
  });

  it("is empty for a cell that does not exist", () => {
    const { cellOfVertex } = buildCells(indices, 8);
    expect(cellOutline(positions, indices, cellOfVertex, 7)).toEqual([]);
  });
});
