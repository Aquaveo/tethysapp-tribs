import { Cartesian3, Cartographic, Ellipsoid, Ray } from "cesium";

import { meshPointsToWorld, meshToWorldMatrix, rayInMeshFrame, worldToMeshMatrix } from "./meshFrame";

const ORIGIN = [-106.5842, 34.3097, 1960];

describe("meshFrame", () => {
  it("puts the mesh file's origin at the dataset's origin on the globe", () => {
    const [world] = meshPointsToWorld([[0, 0, 0]], meshToWorldMatrix(ORIGIN));
    expect(Cartesian3.distance(world, Cartesian3.fromDegrees(...ORIGIN))).toBeLessThan(1e-6);
  });

  it("reads the file's first coordinate as height, the second as east and the third as north", () => {
    // as the backend writes them (tRIBSMeshViz._to_nue): elevation, easting, northing
    const [up, east, north] = meshPointsToWorld([[100, 0, 0], [0, 1000, 0], [0, 0, 1000]], meshToWorldMatrix(ORIGIN))
      .map((point) => Cartographic.fromCartesian(point));
    const origin = Cartographic.fromDegrees(...ORIGIN);
    expect(up.height).toBeCloseTo(2060, 3);
    expect(east.longitude).toBeGreaterThan(origin.longitude);
    expect(east.latitude).toBeCloseTo(origin.latitude, 5);
    expect(north.latitude).toBeGreaterThan(origin.latitude);
    expect(north.longitude).toBeCloseTo(origin.longitude, 5);
  });

  it("raises points above the surface they lie on", () => {
    const [raised] = meshPointsToWorld([[0, 0, 0]], meshToWorldMatrix(ORIGIN), 5);
    expect(Cartographic.fromCartesian(raised).height).toBeCloseTo(1965, 3);
  });

  it("brings a ray on the globe into the frame of the mesh file, keeping distances", () => {
    const target = Cartesian3.fromDegrees(...ORIGIN);
    const up = Ellipsoid.WGS84.geodeticSurfaceNormal(target, new Cartesian3());
    const above = Cartesian3.add(target, Cartesian3.multiplyByScalar(up, 500, new Cartesian3()), new Cartesian3());
    const ray = new Ray(above, Cartesian3.negate(up, new Cartesian3())); // straight down onto the origin
    const { origin, direction } = rayInMeshFrame(ray, worldToMeshMatrix(ORIGIN));
    expect(origin[0]).toBeCloseTo(500, 5);
    expect(origin[1]).toBeCloseTo(0, 5);
    expect(origin[2]).toBeCloseTo(0, 5);
    expect(direction[0]).toBeCloseTo(-1, 9);
    expect(Math.hypot(...direction)).toBeCloseTo(1, 9);
  });
});
