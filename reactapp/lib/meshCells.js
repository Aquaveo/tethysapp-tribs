// Which cell of a mesh a ray hits, and the value drawn on it. The backend writes the mesh of spatial output as
// triangles grouped in cells (Voronoi cells): the triangles of a cell share vertices with each other and with no
// other cell, and every vertex of a cell carries the cell's value as its texture coordinate (see cellValue).
// Everything is in the mesh file's own frame; no Cesium in here.

/**
 * Group the vertices of a mesh into cells: sets of vertices joined by triangles. Returns `cellOfVertex` (the cell
 * number of each vertex), `firstVertex` (one vertex of each cell, to read its value from) and `count`.
 */
export function buildCells(indices, vertexCount) {
  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (vertex) => {
    let root = vertex;
    while (parent[root] !== root) {
      parent[root] = parent[parent[root]];
      root = parent[root];
    }
    return root;
  };
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const root = find(indices[i]);
    parent[find(indices[i + 1])] = root;
    parent[find(indices[i + 2])] = root;
  }
  const cellOfRoot = new Map();
  const cellOfVertex = new Int32Array(vertexCount);
  const firstVertex = [];
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const root = find(vertex);
    if (!cellOfRoot.has(root)) {
      cellOfRoot.set(root, firstVertex.length);
      firstVertex.push(vertex);
    }
    cellOfVertex[vertex] = cellOfRoot.get(root);
  }
  return { cellOfVertex, firstVertex: Int32Array.from(firstVertex), count: firstVertex.length };
}

const EPSILON = 1e-9;

/**
 * The nearest triangle a ray hits, from either side: `{ triangle, distance }` (the triangle's number and the
 * distance along the ray, in units of the direction's length), or null when the ray misses the mesh.
 */
export function intersectRay(positions, indices, origin, direction) {
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = direction;
  let best = null;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
    const e1x = positions[b] - ax, e1y = positions[b + 1] - ay, e1z = positions[b + 2] - az;
    const e2x = positions[c] - ax, e2y = positions[c + 1] - ay, e2z = positions[c + 2] - az;
    // Möller-Trumbore
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < EPSILON) continue; // the ray runs along the triangle
    const inv = 1 / det;
    const tx = ox - ax, ty = oy - ay, tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (distance > EPSILON && (best === null || distance < best.distance)) {
      best = { triangle: i / 3, distance };
    }
  }
  return best;
}

/**
 * The value drawn on a cell, in the units of `min` and `max` (the range the variable's colors are scaled to). The
 * v texture coordinate of the cell's vertices is its value normalized to that range; u = 1 marks a cell without a
 * value. Null for such a cell, and when the range is not known.
 */
export function cellValue(texcoords, vertex, min, max) {
  const u = texcoords[vertex * 2];
  const v = texcoords[vertex * 2 + 1];
  if (u === undefined || v === undefined || u > 0.5) return null;
  if (typeof min !== "number" || typeof max !== "number") return null;
  return min + v * (max - min);
}

/**
 * The outline of a cell as a closed ring of points ([x, y, z], the first repeated at the end): the edges that
 * belong to only one of the cell's triangles, in order. Empty when the cell has no triangles.
 */
export function cellOutline(positions, indices, cellOfVertex, cell) {
  const next = new Map(); // boundary edges, start vertex -> end vertex
  const seen = new Map(); // undirected edge -> its directed form, removed once a second triangle uses it
  for (let i = 0; i + 2 < indices.length; i += 3) {
    if (cellOfVertex[indices[i]] !== cell) continue;
    for (let k = 0; k < 3; k++) {
      const from = indices[i + k];
      const to = indices[i + ((k + 1) % 3)];
      const key = from < to ? `${from}-${to}` : `${to}-${from}`;
      if (seen.has(key)) {
        seen.delete(key);
      } else {
        seen.set(key, [from, to]);
      }
    }
  }
  seen.forEach(([from, to]) => next.set(from, to));
  if (next.size === 0) return [];
  const point = (vertex) => [positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]];
  const start = next.keys().next().value;
  const ring = [point(start)];
  let vertex = next.get(start);
  for (let steps = 0; vertex !== undefined && vertex !== start && steps < next.size; steps++) {
    ring.push(point(vertex));
    vertex = next.get(vertex);
  }
  ring.push(point(start));
  return ring;
}
