// Where a glTF mesh sits on the globe. Cesium draws the file's coordinates through the model matrix of the layer
// (a north-up-east frame at the dataset's origin, see GltfLayers) after turning the glTF axes (y up, z forward)
// into its own (z up, x forward). The same two steps are done here, so a ray on the map can be compared with the
// triangles as the file stores them (see lib/meshCells.js).

import { Axis, Cartesian3, Ellipsoid, Matrix4, Transforms } from "cesium";

/** The matrix that takes a point of the mesh file to the globe (earth-fixed coordinates). */
export function meshToWorldMatrix(origin) {
  const modelMatrix = Transforms.northUpEastToFixedFrame(Cartesian3.fromDegrees(...origin));
  const axes = Matrix4.multiplyTransformation(Axis.Y_UP_TO_Z_UP, Axis.Z_UP_TO_X_UP, new Matrix4());
  return Matrix4.multiplyTransformation(modelMatrix, axes, new Matrix4());
}

/** The inverse of meshToWorldMatrix: from the globe to the mesh file. */
export function worldToMeshMatrix(origin) {
  return Matrix4.inverseTransformation(meshToWorldMatrix(origin), new Matrix4());
}

const toArray = (cartesian) => [cartesian.x, cartesian.y, cartesian.z];

/** A ray on the globe as `{ origin, direction }` arrays in the frame of the mesh file. Lengths are kept. */
export function rayInMeshFrame(ray, worldToMesh) {
  return {
    origin: toArray(Matrix4.multiplyByPoint(worldToMesh, ray.origin, new Cartesian3())),
    direction: toArray(Matrix4.multiplyByPointAsVector(worldToMesh, ray.direction, new Cartesian3())),
  };
}

/** Points of the mesh file ([x, y, z]) on the globe, raised `lift` meters above the surface they lie on. */
export function meshPointsToWorld(points, meshToWorld, lift = 0) {
  return points.map(([x, y, z]) => {
    const world = Matrix4.multiplyByPoint(meshToWorld, new Cartesian3(x, y, z), new Cartesian3());
    if (lift === 0) return world;
    const up = Ellipsoid.WGS84.geodeticSurfaceNormal(world, new Cartesian3());
    return Cartesian3.add(world, Cartesian3.multiplyByScalar(up, lift, up), world);
  });
}
