import { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useCesium } from "resium";
import {
  Cartesian3,
  Cartographic,
  CylinderGeometry,
  GeometryInstance,
  JulianDate,
  Material,
  MaterialAppearance,
  Math as CesiumMath,
  Matrix4,
  Primitive,
  SceneMode,
  Transforms,
  sampleTerrainMostDetailed,
} from "cesium";

import { featureColor } from "components/graphics-window/featureColor";
import { columnHeight, columnSizes } from "lib/columns";
import { isZeroOnLog, scalePosition } from "lib/colorScale";

/** The nodes of a loaded value layer: `{ entity, cartographic }` of each point that has a position. */
export function layerNodes(dataSource) {
  const time = JulianDate.now();
  return dataSource.entities.values.flatMap((entity) => {
    const position = entity.point ? entity.position?.getValue(time) : null;
    const cartographic = position ? Cartographic.fromCartesian(position) : null;
    return cartographic ? [{ entity, cartographic }] : [];
  });
}

/**
 * Height of the terrain at each node (meters above the ellipsoid). A globe without terrain is at 0. If the terrain
 * cannot be read, the heights are those of the terrain tiles on screen (0 where there are none), and it is logged.
 */
export async function groundHeights(scene, cartographics) {
  const provider = scene.terrainProvider;
  if (!provider?.availability) return cartographics.map(() => 0); // the smooth ellipsoid
  try {
    const sampled = await sampleTerrainMostDetailed(provider, cartographics.map((c) => c.clone()));
    return sampled.map((c) => (Number.isFinite(c.height) ? c.height : 0));
  } catch (error) {
    console.error("Could not read the terrain under the node columns; they may float or sink.", error);
    return cartographics.map((c) => scene.globe?.getHeight?.(c) ?? 0);
  }
}

/** The model matrix of a column: a unit cylinder made `radius` wide and `height` tall, standing on `base`. */
export function columnMatrix(cartographic, base, radius, height) {
  const center = Cartesian3.fromRadians(cartographic.longitude, cartographic.latitude, base + height / 2);
  const frame = Transforms.eastNorthUpToFixedFrame(center);
  return Matrix4.multiplyByScale(frame, new Cartesian3(radius, radius, height), frame);
}

function makeColumn(entity) {
  return new Primitive({
    geometryInstances: new GeometryInstance({
      geometry: new CylinderGeometry({ length: 1, topRadius: 1, bottomRadius: 1 }),
      id: entity, // a click on the column selects the node: the column is picked as the node's entity
    }),
    appearance: new MaterialAppearance({
      material: Material.fromType("Color", { color: featureColor(null, null, null) }),
      translucent: false,
      closed: true,
    }),
    asynchronous: false,
    show: false, // until it has its size (see the effect that sizes the columns)
  });
}

const is3D = (scene) => scene?.mode === SceneMode.SCENE3D;

/**
 * The 3D columns of a node output or outlet hydrograph layer: at each node a column whose height and color follow
 * the node's value in the row shown, on the layer's color ramp. The columns stand on the terrain. They are
 * primitives the browser builds once and then only moves and recolors, as an entity with a changing height is
 * rebuilt at every frame. They are drawn in the 3D view only (a primitive cannot be placed with a matrix in the 2D
 * and Columbus views).
 */
const NodeColumns = ({ dataSource, values, row, rampName, colorScale, scale, extent, show }) => {
  const { scene } = useCesium();
  // Read when the columns are built: a dataset that is saved comes back with a new (equal) extent, which must not
  // build them again
  const extentRef = useRef(extent);
  extentRef.current = extent;
  const [columns, setColumns] = useState(null);
  const [in3D, setIn3D] = useState(() => is3D(scene));
  // Counted up when the globe gets another terrain, so the columns are stood on it again
  const [terrainVersion, setTerrainVersion] = useState(0);
  // The primitives on the map, for the listener below
  const primitivesRef = useRef([]);

  useEffect(() => {
    if (!scene) return undefined;
    setIn3D(is3D(scene));
    const leave3D = () => {
      // Hidden here and now, not at the next render: Cesium stops drawing altogether when it meets a shown
      // primitive with a matrix outside the 3D view
      primitivesRef.current.forEach((primitive) => {
        primitive.show = false;
      });
      setIn3D(false);
    };
    const removers = [
      scene.morphStart?.addEventListener(leave3D),
      scene.morphComplete?.addEventListener(() => setIn3D(is3D(scene))),
      scene.terrainProviderChanged?.addEventListener(() => setTerrainVersion((version) => version + 1)),
    ];
    return () => removers.forEach((remove) => remove?.());
  }, [scene]);

  // One primitive per node, added once the height of the ground under the nodes is known
  useEffect(() => {
    if (!scene || !dataSource) return undefined;
    let current = true;
    const added = [];
    primitivesRef.current = added;
    const nodes = layerNodes(dataSource);
    groundHeights(scene, nodes.map((node) => node.cartographic)).then((bases) => {
      if (!current) return;
      const built = nodes.map((node, i) => {
        const primitive = makeColumn(node.entity);
        scene.primitives.add(primitive);
        added.push(primitive); // each as it is added, so none is left on the map if a later one fails
        return { ...node, base: bases[i], primitive };
      });
      const points = nodes.map(({ cartographic }) => [
        CesiumMath.toDegrees(cartographic.longitude),
        CesiumMath.toDegrees(cartographic.latitude),
      ]);
      setColumns({ nodes: built, ...columnSizes(points, extentRef.current) });
    }).catch((error) => {
      console.error("Could not draw the 3D columns of a node output layer.", error);
    });
    return () => {
      current = false;
      if (!scene.isDestroyed?.()) {
        added.forEach((primitive) => scene.primitives.remove(primitive));
      }
      added.length = 0;
      setColumns(null);
    };
  }, [scene, dataSource, terrainVersion]);

  // Size and color each column for the row shown
  useEffect(() => {
    if (!columns) return;
    const visible = show && in3D;
    columns.nodes.forEach(({ entity, cartographic, base, primitive }) => {
      const index = values?.ids?.indexOf(entity.id) ?? -1;
      const value = index < 0 ? null : values.values[index]?.[row] ?? null;
      // as high as the value is far up the color scale; zero on a log scale has no place on it, and keeps a stub
      const position = isZeroOnLog(value, colorScale) ? null : scalePosition(value, colorScale);
      const height = columnHeight(position, columns.fullHeight, scale);
      primitive.modelMatrix = columnMatrix(cartographic, base, columns.radius, height);
      primitive.appearance.material.uniforms.color = featureColor(rampName, value, colorScale);
      primitive.show = visible;
    });
    scene?.requestRender?.();
  }, [columns, values, row, rampName, colorScale, scale, show, in3D, scene]);

  return null;
};

NodeColumns.propTypes = {
  dataSource: PropTypes.object.isRequired, // the loaded CZML document of the layer
  values: PropTypes.object, // the values file of the variable shown; null while there is none
  row: PropTypes.number, // the row of the values file shown
  rampName: PropTypes.string,
  // the color scale of the variable shown (see lib/colorScale): colors the columns and sets their heights
  colorScale: PropTypes.shape({ type: PropTypes.string, min: PropTypes.number, max: PropTypes.number }),
  scale: PropTypes.number, // the height scale of the layer (see lib/columns)
  extent: PropTypes.arrayOf(PropTypes.number), // of the layer, [west, south, east, north]: sizes a lone node's column
  show: PropTypes.bool,
};

export default NodeColumns;
