// Loads the mesh files of glTF layers for reading cell values (see lib/meshCells.js). Cesium has already fetched
// the file it draws, so this comes from the browser's cache; it is read again because Cesium does not hand out
// the geometry it uploaded.

import { parseGlb } from "lib/glb";
import { buildCells } from "lib/meshCells";

// The triangles, cells and cell IDs of a dataset: the same in every one of its files (each variable and time step
// only changes the values), so they are kept from the first file read.
const geometryByDataset = new Map();
// The most recently read files of each dataset. A failed one stays here too, so a file that cannot be read is
// asked for (and reported) once, not on every move of the mouse. Kept per dataset, so that reading several layers
// in turn (every layer on the map is looked at under the mouse) never pushes out the file of another.
const loadsByDataset = new Map();
const MAX_LOADS_PER_DATASET = 3;

async function load(datasetId, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load the mesh file ${url} (HTTP ${response.status})`);
  const buffer = await response.arrayBuffer();
  let geometry = geometryByDataset.get(datasetId);
  if (geometry) {
    // only the values are read from a later file, as long as they fit the triangles already known
    const { texcoords } = parseGlb(buffer, { valuesOnly: true });
    if (texcoords.length / 2 === geometry.positions.length / 3) return { ...geometry, texcoords };
  }
  const parsed = parseGlb(buffer);
  geometry = {
    positions: parsed.positions,
    indices: parsed.indices,
    cells: buildCells(parsed.indices, parsed.positions.length / 3),
    cellIds: parsed.cellIds,
  };
  geometryByDataset.set(datasetId, geometry);
  return { ...geometry, texcoords: parsed.texcoords };
}

/**
 * The mesh of a dataset with the values of one of its files: `{ positions, indices, cells, cellIds, texcoords }`
 * (`cellIds` is null for a file written without them, see lib/glb). Rejects when the file cannot be fetched or
 * read; the reason is written to the console once.
 */
export function loadMesh(datasetId, url) {
  if (!loadsByDataset.has(datasetId)) loadsByDataset.set(datasetId, new Map());
  const loads = loadsByDataset.get(datasetId);
  const known = loads.get(url);
  if (known) {
    loads.delete(url); // most recently used last
    loads.set(url, known);
    return known;
  }
  const promise = load(datasetId, url);
  promise.catch((error) => console.error(`Cell values are not available for dataset ${datasetId}:`, error));
  loads.set(url, promise);
  while (loads.size > MAX_LOADS_PER_DATASET) loads.delete(loads.keys().next().value);
  return promise;
}

/** Forget every mesh read so far (for tests). */
export function clearMeshes() {
  geometryByDataset.clear();
  loadsByDataset.clear();
}
