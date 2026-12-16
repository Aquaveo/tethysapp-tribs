import {
  clampScale, columnHeight, columnSizes, DEFAULT_COLUMNS, distanceMeters, resolveColumns, supportsColumns,
} from "lib/columns";
import { makeMrfDataset, makeValueLayer } from "config/tests/mocks/meshMock";

describe("supportsColumns", () => {
  it("is true for node dynamic output and outlet hydrographs written as a value layer", () => {
    expect(supportsColumns(makeValueLayer())).toBe(true);
    expect(supportsColumns({ ...makeValueLayer(), dataset_type: "TRIBS_OUT_QOUT" })).toBe(true);
  });

  it("is false for basin output and for node output without values files", () => {
    expect(supportsColumns({ ...makeValueLayer(), dataset_type: "TRIBS_OUT_MRF" })).toBe(false);
    expect(supportsColumns({ ...makeMrfDataset(), dataset_type: "TRIBS_OUT_PIXEL" })).toBe(false);
    expect(supportsColumns(undefined)).toBe(false);
  });
});

describe("distanceMeters", () => {
  it("measures a hundredth of a degree of latitude as about 1.1 km", () => {
    expect(distanceMeters([-106.5, 34.3], [-106.5, 34.31])).toBeCloseTo(1111.95, 1);
  });

  it("shortens longitude by the cosine of the latitude", () => {
    expect(distanceMeters([-106.5, 60], [-106.49, 60])).toBeCloseTo(1111.95 / 2, 0);
  });
});

describe("columnSizes", () => {
  it("takes a share of the spread of the nodes", () => {
    // 0.1 degrees of latitude apart: 11.1 km
    const { radius, fullHeight } = columnSizes([[-106.5, 34.3], [-106.5, 34.4]]);
    expect(radius).toBeCloseTo(111.2, 1);
    expect(fullHeight).toBeCloseTo(1667.9, 1);
  });

  it("sizes the column of a layer's only node from the extent of the layer", () => {
    // an outlet in a basin 0.1 degrees of latitude long: half its 11.1 km diagonal stands in for the spread
    const { radius, fullHeight } = columnSizes([[-106.5, 34.3]], [-106.5, 34.3, -106.5, 34.4]);
    expect(radius).toBeCloseTo(55.6, 1);
    expect(fullHeight).toBeCloseTo(834.0, 1);
  });

  it("sizes two nodes or more from their own spread, whatever the extent of the layer", () => {
    // two nodes 111 m apart in a basin 11.1 km long: as small as they were before the extent was known
    const close = [[-106.5, 34.3], [-106.5, 34.301]];
    expect(columnSizes(close, [-106.5, 34.3, -106.5, 34.4])).toEqual(columnSizes(close));
    const apart = [[-106.5, 34.3], [-106.5, 34.4]];
    expect(columnSizes(apart, [-107, 34, -106, 35])).toEqual(columnSizes(apart));
  });

  it("gives a layer's only node the smallest column when the extent is not one", () => {
    const smallest = columnSizes([[-106.5, 34.3]]);
    expect(smallest).toEqual({ radius: 15, fullHeight: 100 });
    expect(columnSizes([[-106.5, 34.3]], [-106.5, 34.3, null, 34.4])).toEqual(smallest);
    expect(columnSizes([[-106.5, 34.3]], [-180, -90, 180])).toEqual(smallest);
    expect(columnSizes([[-106.5, 34.3]], "everywhere")).toEqual(smallest);
  });

  it("keeps neighboring columns apart", () => {
    // two nodes 40 m apart and one 11 km away
    const { radius } = columnSizes([[-106.5, 34.3], [-106.5, 34.30036], [-106.5, 34.4]]);
    expect(radius).toBeCloseTo(40.03 * 0.45, 1);
  });

  it("uses the smallest sizes for a single node, nodes at one place and no nodes", () => {
    const smallest = { radius: 15, fullHeight: 100 };
    expect(columnSizes([[-106.5, 34.3]])).toEqual(smallest);
    expect(columnSizes([[-106.5, 34.3], [-106.5, 34.3]])).toEqual(smallest);
    expect(columnSizes([])).toEqual(smallest);
    expect(columnSizes(undefined)).toEqual(smallest);
  });

  it("stays within its limits for nodes far apart", () => {
    expect(columnSizes([[-120, 30], [-100, 45]])).toEqual({ radius: 500, fullHeight: 5000 });
  });

  it("ignores points without coordinates", () => {
    expect(columnSizes([[-106.5, 34.3], [NaN, 34.4], null])).toEqual({ radius: 15, fullHeight: 100 });
  });
});

describe("columnHeight", () => {
  it("is the share of the full height at the value, times the scale", () => {
    expect(columnHeight(0.5, 1000)).toBe(500);
    expect(columnHeight(0.5, 1000, 2)).toBe(1000);
    expect(columnHeight(1, 1000, 0.25)).toBe(250);
  });

  it("leaves a stub at the minimum and for a node without a value", () => {
    expect(columnHeight(0, 1000)).toBe(20);
    expect(columnHeight(null, 1000)).toBe(20);
    expect(columnHeight(undefined, 1000, 4)).toBe(20);
    expect(columnHeight(0, 10)).toBe(1);
  });

  it("clamps the value and the scale", () => {
    expect(columnHeight(3, 1000)).toBe(1000);
    expect(columnHeight(1, 1000, 100)).toBe(4000);
  });
});

describe("clampScale", () => {
  it("keeps the scale in the slider's range and reads anything else as 1", () => {
    expect(clampScale(2)).toBe(2);
    expect(clampScale(0)).toBe(0.25);
    expect(clampScale(9)).toBe(4);
    expect(clampScale("2")).toBe(1);
    expect(clampScale(undefined)).toBe(1);
  });
});

describe("resolveColumns", () => {
  const dataset = makeValueLayer();

  it("is off at scale 1 until set", () => {
    expect(resolveColumns(dataset, {})).toEqual(DEFAULT_COLUMNS);
    expect(resolveColumns(undefined, undefined)).toEqual(DEFAULT_COLUMNS);
  });

  it("reads the setting saved on the dataset", () => {
    const saved = { ...dataset, attributes: { columns_3d: { enabled: true, scale: 2 } } };
    expect(resolveColumns(saved, {})).toEqual({ enabled: true, scale: 2 });
  });

  it("prefers the setting of this session", () => {
    const saved = { ...dataset, attributes: { columns_3d: { enabled: true, scale: 2 } } };
    expect(resolveColumns(saved, { [dataset.id]: { enabled: false, scale: 3 } })).toEqual({ enabled: false, scale: 3 });
  });

  it("repairs a damaged setting", () => {
    const saved = { ...dataset, attributes: { columns_3d: { enabled: "yes", scale: 50 } } };
    expect(resolveColumns(saved, {})).toEqual({ enabled: false, scale: 4 });
    expect(resolveColumns({ ...dataset, attributes: { columns_3d: "on" } }, {})).toEqual(DEFAULT_COLUMNS);
  });
});
