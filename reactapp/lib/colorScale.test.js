import {
  LINEAR,
  LOG,
  SQRT,
  allowsLog,
  changedSetting,
  colorScaleSettings,
  defaultScaleType,
  isPlainScale,
  isZeroOnLog,
  rampPosition,
  resolveColorScale,
  scalePosition,
  scaleTicks,
  scaleTypesFor,
  scaleValue,
  smallestPositive,
} from "./colorScale";

const RAIN = { name: "Rain_mm_hr", units: "mm/hr", min: 0, max: 100 };
const DEPTH = { name: "Nwt_mm", units: "mm", min: -50, max: 50 };

/** A dataset whose saved scale of `variable` is `setting`. */
const datasetWith = (variable, setting) => ({ id: "d1", attributes: { color_scales: { [variable.name]: setting } } });
const scaleOf = (variable, setting, smallest) => resolveColorScale(datasetWith(variable, setting), variable, {}, smallest);

describe("defaultScaleType", () => {
  it("is square root for a rate that is never negative, and linear for everything else", () => {
    expect(defaultScaleType(RAIN)).toBe(SQRT);
    expect(defaultScaleType({ ...RAIN, min: -1 })).toBe(LINEAR);
    expect(defaultScaleType(DEPTH)).toBe(LINEAR);
    expect(defaultScaleType({ name: "x" })).toBe(LINEAR);
  });
});

describe("scaleTypesFor", () => {
  it("offers log only for a range without negative values", () => {
    expect(scaleTypesFor(RAIN).map((type) => type.value)).toEqual([LINEAR, SQRT, LOG]);
    expect(scaleTypesFor(DEPTH).map((type) => type.value)).toEqual([LINEAR, SQRT]);
    expect(allowsLog({ min: 0, max: 0 })).toBe(false);
  });
});

describe("resolveColorScale", () => {
  it("gives a variable its default scale over its own range", () => {
    expect(resolveColorScale({ id: "d1" }, RAIN, {})).toMatchObject({
      type: SQRT, min: 0, max: 100, reversed: false, minEdited: false, maxEdited: false, zeroColor: false,
    });
  });

  it("takes the scale picked in this session over the saved one", () => {
    const dataset = datasetWith(RAIN, { type: LINEAR });
    const picked = { d1: { [RAIN.name]: { type: LOG, reversed: true } } };
    expect(resolveColorScale(dataset, RAIN, {})).toMatchObject({ type: LINEAR, reversed: false });
    expect(resolveColorScale(dataset, RAIN, picked)).toMatchObject({ type: LOG, reversed: true });
  });

  it("uses a typed minimum and maximum", () => {
    expect(scaleOf(DEPTH, { min: -10, max: 20 })).toMatchObject({ min: -10, max: 20, minEdited: true, maxEdited: true });
    expect(scaleOf(DEPTH, { min: 60, max: 80 })).toMatchObject({ min: 60, max: 80 }); // may lie outside the data
  });

  it("keeps the data's end for a typed one that leaves no range", () => {
    expect(scaleOf(DEPTH, { min: 20, max: 10 })).toMatchObject({ min: -50, max: 50, minEdited: false, maxEdited: false });
    expect(scaleOf(DEPTH, { min: 50 })).toMatchObject({ min: -50, minEdited: false });
    expect(scaleOf(DEPTH, { max: -50 })).toMatchObject({ max: 50, maxEdited: false });
    expect(scaleOf(DEPTH, { min: "a", max: null })).toMatchObject({ min: -50, max: 50 });
  });

  it("falls back to the default for a type the variable cannot have", () => {
    expect(scaleOf(DEPTH, { type: LOG }).type).toBe(LINEAR);
    expect(scaleOf(RAIN, { type: "cubic" }).type).toBe(SQRT);
  });

  it("starts a log scale at the layer's smallest positive value, else three decades under the maximum", () => {
    expect(scaleOf(RAIN, { type: LOG }, 0.5)).toMatchObject({ min: 0.5, max: 100, zeroColor: true });
    expect(scaleOf(RAIN, { type: LOG })).toMatchObject({ min: 0.1, max: 100, zeroColor: true });
  });

  it("starts a log scale at a typed minimum above zero, and at the data's when that is above zero", () => {
    expect(scaleOf(RAIN, { type: LOG, min: 2 }, 0.5)).toMatchObject({ min: 2, minEdited: true });
    expect(scaleOf(RAIN, { type: LOG, min: 0 }, 0.5)).toMatchObject({ min: 0.5, minEdited: false });
    expect(scaleOf({ ...RAIN, min: 4 }, { type: LOG })).toMatchObject({ min: 4, zeroColor: false });
  });

  it("labels a single value as min..min + 1", () => {
    expect(scaleOf({ name: "x", min: 3, max: 3 }, {})).toMatchObject({ min: 3, max: 4 });
  });

  it("has no range for a variable without one", () => {
    const scale = scaleOf({ name: "x" }, { type: SQRT, reversed: true });
    expect(scale).toMatchObject({ type: LINEAR, min: undefined, max: undefined, reversed: true });
    expect(scaleTicks(scale)).toEqual([]);
    expect(scalePosition(5, scale)).toBe(0);
  });
});

describe("isPlainScale", () => {
  it("tells linear over the data range, not reversed, from every other scale", () => {
    expect(isPlainScale(scaleOf(DEPTH, {}))).toBe(true);
    expect(isPlainScale(scaleOf(DEPTH, { reversed: true }))).toBe(false);
    expect(isPlainScale(scaleOf(DEPTH, { type: SQRT }))).toBe(false);
    expect(isPlainScale(scaleOf(DEPTH, { max: 10 }))).toBe(false);
  });
});

describe("scalePosition", () => {
  it("has no place for a missing value", () => {
    const scale = scaleOf(DEPTH, {});
    expect(scalePosition(null, scale)).toBeNull();
    expect(scalePosition(undefined, scale)).toBeNull();
    expect(scalePosition(NaN, scale)).toBeNull();
  });

  it("places values evenly on a linear scale, and clamps those outside the range", () => {
    const scale = scaleOf(DEPTH, { min: 0, max: 40 });
    expect(scalePosition(10, scale)).toBeCloseTo(0.25);
    expect(scalePosition(-5, scale)).toBe(0);
    expect(scalePosition(45, scale)).toBe(1);
  });

  it("spreads small values on a square root scale", () => {
    const scale = scaleOf(RAIN, { type: SQRT });
    expect(scalePosition(1, scale)).toBeCloseTo(0.1);
    expect(scalePosition(25, scale)).toBeCloseTo(0.5);
    expect(scalePosition(100, scale)).toBe(1);
  });

  it("places values by their order of magnitude on a log scale", () => {
    const scale = scaleOf(RAIN, { type: LOG, min: 1 });
    expect(scalePosition(10, scale)).toBeCloseTo(0.5);
    expect(scalePosition(0.5, scale)).toBe(0);
    expect(scalePosition(1000, scale)).toBe(1);
  });

  it("gives a value at or below zero on a log scale the color of zero", () => {
    const log = scaleOf(RAIN, { type: LOG });
    expect(isZeroOnLog(0, log)).toBe(true);
    expect(isZeroOnLog(0.01, log)).toBe(false);
    expect(isZeroOnLog(null, log)).toBe(false);
    expect(isZeroOnLog(0, scaleOf(RAIN, {}))).toBe(false);
    expect(scalePosition(0, log)).toBe(0);
  });
});

describe("rampPosition", () => {
  it("runs the ramp backwards on a reversed scale", () => {
    expect(rampPosition(0.25, { reversed: true })).toBe(0.75);
    expect(rampPosition(0.25, { reversed: false })).toBe(0.25);
  });
});

describe("scaleValue and scaleTicks", () => {
  it.each([
    ["linear", { type: LINEAR }],
    ["square root", { type: SQRT }],
    ["log", { type: LOG, min: 0.5 }],
  ])("gives the value at a place on a %s scale", (_, setting) => {
    const scale = scaleOf(RAIN, setting);
    [0, 0.1, 0.5, 0.9, 1].forEach((t) => {
      expect(scalePosition(scaleValue(t, scale), scale)).toBeCloseTo(t);
    });
  });

  it("labels a legend from the minimum to the maximum", () => {
    expect(scaleTicks(scaleOf(RAIN, { type: LINEAR }))).toEqual([0, 25, 50, 75, 100]);
    expect(scaleTicks(scaleOf(RAIN, { type: SQRT }))).toEqual([0, 6.25, 25, 56.25, 100]);
    const log = scaleTicks(scaleOf(RAIN, { type: LOG, min: 0.01 }));
    [0.01, 0.1, 1, 10, 100].forEach((value, i) => expect(log[i]).toBeCloseTo(value));
  });
});

describe("smallestPositive", () => {
  it("finds the smallest value above zero of a values file", () => {
    expect(smallestPositive({ values: [[0, 3, null], [0.2, -1, 7]] })).toBe(0.2);
    expect(smallestPositive({ values: [[0, null]] })).toBeNull();
    expect(smallestPositive(null)).toBeNull();
  });
});

describe("settings", () => {
  it("lists a dataset's settings, those of this session over the saved ones", () => {
    const dataset = { id: "d1", attributes: { color_scales: { a: { type: LOG }, b: { type: SQRT } } } };
    expect(colorScaleSettings(dataset, { d1: { b: { type: LINEAR } } })).toEqual({ a: { type: LOG }, b: { type: LINEAR } });
  });

  it("drops an end that is no longer typed from a changed setting", () => {
    expect(changedSetting({ type: LOG, min: 1, max: 5 }, { min: null, reversed: true })).toEqual({
      type: LOG, max: 5, reversed: true,
    });
  });
});
