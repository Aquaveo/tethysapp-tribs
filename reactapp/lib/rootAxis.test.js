import { fromRoot, rootRange, rootTicks, signedRoot } from "lib/rootAxis";

describe("signedRoot", () => {
  it("is the square root of a value at or above zero", () => {
    expect(signedRoot(0)).toBe(0);
    expect(signedRoot(6.25)).toBe(2.5);
  });

  it("keeps the sign of a value below zero", () => {
    expect(signedRoot(-4)).toBe(-2);
  });

  it("is null for what is not a number, so the line has a gap there", () => {
    expect(signedRoot(null)).toBeNull();
    expect(signedRoot(undefined)).toBeNull();
    expect(signedRoot(NaN)).toBeNull();
    expect(signedRoot(Infinity)).toBeNull();
    expect(signedRoot("4")).toBeNull();
  });

  it("is undone by fromRoot, on both sides of zero", () => {
    [0, 0.3, 7, 403968, -0.3, -12].forEach((value) => {
      expect(fromRoot(signedRoot(value))).toBeCloseTo(value, 9);
    });
  });
});

describe("rootRange", () => {
  it("is the lowest and the highest root of the values, whatever is not a number left out", () => {
    expect(rootRange([4, null, 0.25, 9, NaN])).toEqual([0.5, 3]);
    expect(rootRange([-4, 1])).toEqual([-2, 1]);
    expect(rootRange(Float64Array.from([16, 1]))).toEqual([1, 4]);
  });

  it("is null without a number", () => {
    expect(rootRange([])).toBeNull();
    expect(rootRange([null, NaN])).toBeNull();
    expect(rootRange(undefined)).toBeNull();
  });
});

describe("rootTicks", () => {
  it("spaces the ticks evenly along the axis and labels them with the values they stand for", () => {
    // an axis from 0 to the root of 7 mm/hr
    expect(rootTicks(0, Math.sqrt(7))).toEqual({
      tickvals: [0, 0.5, 1, 1.5, 2, 2.5],
      ticktext: ["0", "0.25", "1", "2.25", "4", "6.25"],
    });
    // and to the root of 700 m³/s
    expect(rootTicks(0, Math.sqrt(700)).ticktext).toEqual(["0", "25", "100", "225", "400", "625"]);
  });

  it("takes about as many ticks as asked for", () => {
    expect(rootTicks(0, Math.sqrt(7), 3).ticktext).toEqual(["0", "1", "4"]);
    expect(rootTicks(0, Math.sqrt(7), 6).tickvals).toHaveLength(6);
    expect(rootTicks(0, Math.sqrt(7), 11).tickvals).toHaveLength(14); // every 0.2
  });

  it("labels the ticks below zero with their values below zero", () => {
    expect(rootTicks(-2, 2)).toEqual({
      tickvals: [-2, -1, 0, 1, 2],
      ticktext: ["-4", "-1", "0", "1", "4"],
    });
  });

  it("still has ticks, told apart by their labels, on an axis zoomed far in", () => {
    const { tickvals, ticktext } = rootTicks(1.5, 1.6);
    expect(tickvals.length).toBeGreaterThanOrEqual(5);
    expect(tickvals.every((root) => root >= 1.5 - 1e-9 && root <= 1.6 + 1e-9)).toBe(true);
    expect(ticktext).toEqual(["2.25", "2.31", "2.372", "2.434", "2.496", "2.56"]);
    expect(new Set(ticktext).size).toBe(ticktext.length);
  });

  it("gives the labels as many digits as tell the ticks apart, far into a zoom on large values", () => {
    // roots 20 to 20.01: the values are 0.08 apart at 400, where four digits would print 400.2 twice
    expect(rootTicks(20, 20.01).ticktext).toEqual(["400", "400.08", "400.16", "400.24", "400.32", "400.4"]);
    const { ticktext } = rootTicks(635.5, 635.5001);
    expect(new Set(ticktext).size).toBe(ticktext.length);
  });

  it("does not let rounding move a tick off a round value", () => {
    expect(rootTicks(0, 0.5).ticktext).toEqual(["0", "0.01", "0.04", "0.09", "0.16", "0.25"]);
  });

  it("has no ticks for a range that is not one", () => {
    const none = { tickvals: [], ticktext: [] };
    expect(rootTicks(2, 2)).toEqual(none);
    expect(rootTicks(3, 1)).toEqual(none);
    expect(rootTicks(NaN, 1)).toEqual(none);
    expect(rootTicks(0, Infinity)).toEqual(none);
  });
});
