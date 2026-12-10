import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import { useCesium } from "resium";
import {
  Cartesian2, Color, Entity, Material, PolylineCollection, ScreenSpaceEventHandler, ScreenSpaceEventType,
} from "cesium";

import { datasetPropTypes } from "components/tree/propTypes";
import { GraphicsWindowVisualsContext, ProjectContext } from "react-tethys/context";
import { formatValue } from "lib/formatValue";
import { loadMesh } from "lib/meshData";
import { cellOutline, cellValue, intersectRay } from "lib/meshCells";
import { meshPointsToWorld, meshToWorldMatrix, rayInMeshFrame, worldToMeshMatrix } from "lib/meshFrame";
import { findVariable, getVariables } from "lib/meshTimeSeries";
import { variableLabel, variableUnits } from "lib/outputVariables";
import { desiredGltfUrl } from "./GltfLayers";

// The least time between two looks under the mouse while it moves
export const HOVER_INTERVAL_MS = 60;
const OUTLINE_COLOR = "#ffc107"; // the gold of the timeline marker, the plot's time bar and the legend marker
const OUTLINE_LIFT_METERS = 1; // above the mesh, so the outline is not buried in the surface it lies on

const frames = new Map(); // origin -> the matrices between the globe and the mesh file

function frameOf(origin) {
  const key = origin.join(",");
  if (!frames.has(key)) {
    frames.set(key, { meshToWorld: meshToWorldMatrix(origin), worldToMesh: worldToMeshMatrix(origin) });
  }
  return frames.get(key);
}

/**
 * The glTF mesh layers that are on the map and can be read: for each, the dataset, the variable shown (whose range
 * turns a cell's color back into a value), the file of the time step shown and where the mesh sits on the globe.
 */
export function shownLayers(datasets, shownIds, visibleCZMLObject, meshClockTime) {
  return (datasets ?? []).flatMap((dataset) => {
    if (!shownIds?.includes(dataset.id) || !Array.isArray(dataset.viz?.origin)) return [];
    const variable = findVariable(dataset, visibleCZMLObject?.[dataset.id]) ?? getVariables(dataset)?.[0];
    const url = desiredGltfUrl(dataset, visibleCZMLObject, meshClockTime);
    if (!variable || !url) return [];
    return [{ dataset, variable, url, ...frameOf(dataset.viz.origin) }];
  });
}

/**
 * The cell the ray hits first among the layers: `{ dataset, variable, cell, cellId, value, distance }`, or null
 * when it hits none. `cell` is the cell's number in the mesh file and `cellId` the node ID of the cell (null for a
 * file written without IDs); `value` is null for a cell without one. A layer whose file cannot be read is passed
 * over (the loader reports it).
 */
export async function probeLayers(ray, layers, mediaUrl) {
  let best = null;
  for (const layer of layers) {
    let mesh;
    try {
      mesh = await loadMesh(layer.dataset.id, mediaUrl + layer.url);
    } catch {
      continue; // reported by loadMesh; the other layers can still be read
    }
    const local = rayInMeshFrame(ray, layer.worldToMesh);
    const hit = intersectRay(mesh.positions, mesh.indices, local.origin, local.direction);
    if (hit && (best === null || hit.distance < best.distance)) {
      const vertex = mesh.indices[hit.triangle * 3];
      const cell = mesh.cells.cellOfVertex[vertex];
      best = {
        dataset: layer.dataset,
        variable: layer.variable,
        cell,
        cellId: mesh.cellIds ? mesh.cellIds[vertex] : null,
        value: cellValue(mesh.texcoords, mesh.cells.firstVertex[cell], layer.variable.min, layer.variable.max),
        url: layer.url,
        distance: hit.distance,
      };
    }
  }
  return best;
}

// The value of a pinned cell while the file it is read from is on its way, and when that file cannot be read
export const PENDING = undefined;
export const UNAVAILABLE = "unavailable";

/** "12.30 mm", "12.30" without units, "No value" for an empty cell; "…" and "Not available" for the two above. */
export function valueText(value, variable) {
  if (value === PENDING) return "…";
  if (value === UNAVAILABLE) return "Not available";
  if (value === null) return "No value";
  const units = variableUnits(variable);
  return units ? `${formatValue(value)} ${units}` : formatValue(value);
}

const boxStyle = {
  position: "absolute",
  background: "rgba(33, 37, 41, 0.92)",
  color: "#fff",
  borderRadius: "4px",
  padding: "4px 8px",
  fontSize: "0.85rem",
  lineHeight: 1.3,
  zIndex: 5,
};

/**
 * Reads the value of the cell under the mouse on glTF mesh layers (the TIN and the spatial output drawn on it).
 * Moving over a cell shows its value next to the pointer; a click pins the cell: it is outlined, its value stays
 * on the map and follows the time shown, and the legend marks it. A click off the meshes, Escape, or hiding the
 * layer lets the cell go. Must be rendered inside a resium <Viewer>.
 */
const CellProbe = ({ datasets }) => {
  const TETHYS_MEDIA_URL = process.env.TETHYS_MEDIA_URL;
  const { viewer } = useCesium();
  const {
    visibleObjects, visibleCZMLObject, meshClockTime, pinnedCell, setPinnedCell,
  } = useContext(GraphicsWindowVisualsContext);
  const { projectId } = useContext(ProjectContext);
  const [hover, setHover] = useState(null);

  const shownIds = visibleObjects?.[projectId];
  const layers = useMemo(
    () => shownLayers(datasets, shownIds, visibleCZMLObject, meshClockTime),
    [datasets, shownIds, visibleCZMLObject, meshClockTime]
  );
  const layersRef = useRef(layers);
  layersRef.current = layers;
  // What is drawn on the map's meshes: another variable, time step or set of layers changes what is under the pointer
  const layersKey = layers.map((layer) => `${layer.dataset.id}|${layer.variable.name}|${layer.url}`).join("\n");
  const lookAgainRef = useRef(null); // set by the mouse effect: look once more where the pointer rests

  // Mouse: look under the pointer as it moves (one look at a time, the latest position next), pin on click.
  useEffect(() => {
    const canvas = viewer?.scene?.canvas;
    if (!canvas) return undefined;
    const handler = new ScreenSpaceEventHandler(canvas);
    let disposed = false;
    let busy = false;
    let queued = null;
    let timer = null;

    // A feature drawn over the mesh (a node, an outlet) is what the pointer is on, not the cell under it
    const overFeature = (position) => viewer.scene.pick(position)?.id instanceof Entity;
    // async, so that whatever goes wrong in a look is a rejection and never leaves the mouse deaf
    const probe = async (position) => {
      const ray = layersRef.current.length > 0 ? viewer.camera.getPickRay(position) : null;
      return ray ? probeLayers(ray, layersRef.current, TETHYS_MEDIA_URL) : null;
    };
    let resting = null; // where the pointer is, while it is over the map

    const look = (position) => {
      busy = true;
      probe(position)
        .then((hit) => {
          if (disposed || resting === null) return; // the pointer left the map while this look was under way
          setHover(hit && !overFeature(position)
            ? {
              x: position.x,
              y: position.y,
              cellId: hit.cellId,
              label: variableLabel(hit.variable),
              text: valueText(hit.value, hit.variable),
            }
            : null);
        })
        .catch((error) => console.error("Could not read the cell under the pointer", error))
        .finally(() => {
          if (disposed) return;
          timer = setTimeout(() => {
            busy = false;
            if (queued) {
              const next = queued;
              queued = null;
              look(next);
            }
          }, HOVER_INTERVAL_MS);
        });
    };

    const lookAt = (position) => {
      if (busy) {
        queued = position;
      } else {
        look(position);
      }
    };
    handler.setInputAction((movement) => {
      resting = Cartesian2.clone(movement.endPosition);
      lookAt(resting);
    }, ScreenSpaceEventType.MOUSE_MOVE);
    lookAgainRef.current = () => {
      if (resting) lookAt(resting);
    };

    handler.setInputAction((click) => {
      const position = Cartesian2.clone(click.position);
      if (overFeature(position)) return; // Cesium selects the feature; the pinned cell stays
      probe(position)
        .then((hit) => {
          if (disposed) return;
          setPinnedCell?.(hit
            ? { datasetId: hit.dataset.id, cell: hit.cell, cellId: hit.cellId, value: hit.value, url: hit.url }
            : null);
        })
        .catch((error) => console.error("Could not read the clicked cell", error));
    }, ScreenSpaceEventType.LEFT_CLICK);

    const handleLeave = () => {
      resting = null;
      queued = null;
      setHover(null);
    };
    const handleKey = (event) => {
      // Escape typed into a field or an open menu closes that, not the cell
      const typing = event.target?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']");
      if (event.key === "Escape" && !event.defaultPrevented && !typing) setPinnedCell?.(null);
    };
    canvas.addEventListener("mouseleave", handleLeave);
    document.addEventListener("keydown", handleKey);
    return () => {
      disposed = true;
      lookAgainRef.current = null;
      clearTimeout(timer);
      canvas.removeEventListener("mouseleave", handleLeave);
      document.removeEventListener("keydown", handleKey);
      if (!handler.isDestroyed()) handler.destroy();
    };
  }, [viewer, setPinnedCell, TETHYS_MEDIA_URL]);

  // The pointer may rest on a cell while the map changes under it (the clock plays, a variable is picked, a layer
  // is hidden): the value next to it is read again.
  useEffect(() => {
    lookAgainRef.current?.();
  }, [layersKey]);

  const pinnedLayer = pinnedCell ? layers.find((layer) => layer.dataset.id === pinnedCell.datasetId) ?? null : null;
  const pinnedDatasetId = pinnedCell?.datasetId ?? null;
  const pinnedCellNumber = pinnedCell?.cell ?? null;
  const pinnedLayerRef = useRef(pinnedLayer);
  pinnedLayerRef.current = pinnedLayer;

  // A pinned cell goes with its layer: hidden or deleted, there is nothing left to point at.
  useEffect(() => {
    if (pinnedCell && !pinnedLayer) setPinnedCell?.(null);
  }, [pinnedCell, pinnedLayer, setPinnedCell]);

  // The pinned cell's value follows the file shown: another time step or another variable.
  const pinnedUrl = pinnedLayer?.url ?? null;
  const pinnedVariable = pinnedLayer?.variable ?? null;
  useEffect(() => {
    if (pinnedDatasetId === null || pinnedUrl === null || pinnedVariable === null) return undefined;
    let stale = false;
    // The value of the pinned cell in the file shown, unless another cell was pinned meanwhile
    const update = (value) => setPinnedCell?.((current) => {
      const same = current && current.datasetId === pinnedDatasetId && current.cell === pinnedCellNumber;
      return same && (current.value !== value || current.url !== pinnedUrl) ? { ...current, value, url: pinnedUrl } : current;
    });
    // A value read from another file (the variable or time step shown before) is not shown under this one
    setPinnedCell?.((current) => (
      current && current.datasetId === pinnedDatasetId && current.cell === pinnedCellNumber && current.url !== pinnedUrl
        ? { ...current, value: PENDING }
        : current
    ));
    loadMesh(pinnedDatasetId, TETHYS_MEDIA_URL + pinnedUrl).then(
      (mesh) => {
        if (stale) return;
        update(cellValue(mesh.texcoords, mesh.cells.firstVertex[pinnedCellNumber], pinnedVariable.min, pinnedVariable.max));
      },
      () => {
        // the file cannot be read (reported by loadMesh): say so, which is not the same as an empty cell
        if (!stale) update(UNAVAILABLE);
      }
    );
    return () => { stale = true; };
  }, [pinnedDatasetId, pinnedCellNumber, pinnedUrl, pinnedVariable, setPinnedCell, TETHYS_MEDIA_URL]);

  // The outline of the pinned cell, drawn on the map.
  const pinnedOnMap = pinnedLayer !== null;
  useEffect(() => {
    const primitives = viewer?.scene?.primitives;
    const layer = pinnedLayerRef.current;
    if (!primitives || !pinnedOnMap || !layer || pinnedCellNumber === null) return undefined;
    let lines = null;
    let stale = false;
    loadMesh(layer.dataset.id, TETHYS_MEDIA_URL + layer.url).then(
      (mesh) => {
        if (stale) return;
        const ring = cellOutline(mesh.positions, mesh.indices, mesh.cells.cellOfVertex, pinnedCellNumber);
        if (ring.length < 2) return;
        lines = primitives.add(new PolylineCollection());
        lines.add({
          positions: meshPointsToWorld(ring, layer.meshToWorld, OUTLINE_LIFT_METERS),
          width: 3,
          material: Material.fromType("Color", { color: Color.fromCssColorString(OUTLINE_COLOR) }),
        });
      },
      () => {} // the file cannot be read (reported by loadMesh): the cell is pinned without an outline
    );
    return () => {
      stale = true;
      if (lines && !primitives.isDestroyed()) primitives.remove(lines);
    };
  }, [viewer, pinnedOnMap, pinnedDatasetId, pinnedCellNumber, TETHYS_MEDIA_URL]);

  const container = viewer?.container;
  if (!container) return null;
  return createPortal(
    <>
      {hover && (
        <div
          data-testid="cell-probe-tooltip"
          style={{ ...boxStyle, left: hover.x + 14, top: hover.y + 14, pointerEvents: "none", whiteSpace: "nowrap" }}
        >
          {Number.isFinite(hover.cellId) && <>Cell {hover.cellId} &middot; </>}
          {hover.label}: <strong>{hover.text}</strong>
        </div>
      )}
      {pinnedCell && pinnedLayer && (
        <div
          data-testid="cell-probe-pinned"
          // top center, under the map toolbar: the project tree and the legends cover the top corners
          style={{ ...boxStyle, left: "50%", top: 64, transform: "translateX(-50%)", borderLeft: `4px solid ${OUTLINE_COLOR}` }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <span>
              Selected cell{Number.isFinite(pinnedCell.cellId) ? ` ${pinnedCell.cellId}` : ""} &middot; {pinnedLayer.dataset.name}
            </span>
            <button
              type="button"
              aria-label="Clear selected cell"
              title="Clear selected cell"
              onClick={() => setPinnedCell?.(null)}
              style={{ marginLeft: "auto", background: "none", border: "none", color: "#fff", padding: 0, lineHeight: 1 }}
            >
              &times;
            </button>
          </div>
          <div>
            {variableLabel(pinnedLayer.variable)}: <strong>{valueText(pinnedCell.url === pinnedLayer.url ? pinnedCell.value : PENDING, pinnedLayer.variable)}</strong>
          </div>
        </div>
      )}
    </>,
    container
  );
};

CellProbe.propTypes = {
  datasets: PropTypes.arrayOf(datasetPropTypes),
};

export default CellProbe;
