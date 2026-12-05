import { isAscending, thinSeries } from "./seriesDecimation";

/** A series of `count` samples one time unit apart, with the values `valueAt` gives. */
function makeSeries(count, valueAt) {
  const times = Float64Array.from({ length: count }, (_, i) => i);
  const values = Array.from({ length: count }, (_, i) => valueAt(i));
  return { times, values };
}

const whole = (times, columns) => ({ from: times[0], to: times[times.length - 1], columns });

describe("isAscending", () => {
  it("tells times that never go back from times that do", () => {
    expect(isAscending([1, 2, 2, 3])).toBe(true);
    expect(isAscending(new Float64Array([1, 3, 2]))).toBe(false);
    expect(isAscending([])).toBe(true);
  });
});

describe("thinSeries", () => {
  it("gives back a series that fits the plot as it is", () => {
    const { times, values } = makeSeries(20, (i) => i % 3);
    const drawn = thinSeries(times, values, whole(times, 10));
    expect(drawn.thinned).toBe(false);
    expect(drawn.x).toBe(times); // the same arrays: nothing for the plot to redo
    expect(drawn.y).toBe(values);
  });

  it("draws every sample of a series whose last samples share a time", () => {
    const drawn = thinSeries([0, 1, 2, 2], [5, 6, 7, 8], { from: 0, to: 2, columns: 10 });
    expect(Array.from(drawn.x)).toEqual([0, 1, 2, 2]);
    expect(drawn.y).toEqual([5, 6, 7, 8]);
  });

  it("draws every sample of a series whose samples all share a time", () => {
    expect(thinSeries([3, 3, 3], [5, 6, 7], { from: 3, to: 3, columns: 10 }).y).toEqual([5, 6, 7]);
  });

  it("gives back nothing for a series without samples", () => {
    expect(thinSeries(new Float64Array(0), [], { from: 0, to: 10, columns: 10 })).toMatchObject({ y: [], thinned: false });
  });

  it("draws a long series with at most two samples per column, and its two ends", () => {
    const { times, values } = makeSeries(10000, (i) => Math.sin(i / 50));
    const drawn = thinSeries(times, values, whole(times, 100));
    expect(drawn.thinned).toBe(true);
    expect(drawn.x.length).toBeLessThanOrEqual(2 * 100 + 2);
    expect(drawn.x.length).toBe(drawn.y.length);
    expect([drawn.x[0], drawn.x[drawn.x.length - 1]]).toEqual([0, 9999]);
  });

  it("keeps every peak and trough: the lowest and the highest sample of each column", () => {
    // flat at 1, with one spike up and one dip down, each a single sample wide
    const { times, values } = makeSeries(10000, (i) => (i === 1234 ? 500 : i === 8765 ? -500 : 1));
    const drawn = thinSeries(times, values, whole(times, 100));
    const at = (time) => drawn.y[Array.from(drawn.x).indexOf(time)];
    expect(at(1234)).toBe(500);
    expect(at(8765)).toBe(-500);
    expect(Math.max(...drawn.y)).toBe(500);
    expect(Math.min(...drawn.y)).toBe(-500);
  });

  it("draws only samples of the series, in time order", () => {
    const { times, values } = makeSeries(5000, (i) => (i * 7919) % 101);
    const drawn = thinSeries(times, values, whole(times, 50));
    expect(isAscending(drawn.x)).toBe(true);
    expect(new Set(drawn.x).size).toBe(drawn.x.length); // no sample twice
    Array.from(drawn.x).forEach((time, i) => expect(drawn.y[i]).toBe(values[time]));
  });

  it("keeps a gap in the series as a break in the line", () => {
    const { times, values } = makeSeries(10000, (i) => (i >= 4000 && i < 4010 ? null : 1));
    const drawn = thinSeries(times, values, whole(times, 100));
    const gapAt = drawn.y.indexOf(null);
    expect(drawn.x[gapAt]).toBe(4000); // the first sample of the gap
    expect(drawn.y.filter((value) => value === null)).toHaveLength(1);
  });

  it("draws a column that is all gap as a gap", () => {
    const { times, values } = makeSeries(10000, (i) => (i >= 2000 && i < 6000 ? null : 1));
    const drawn = thinSeries(times, values, whole(times, 100));
    const gaps = Array.from(drawn.x).filter((time, i) => drawn.y[i] === null);
    expect(gaps.length).toBeGreaterThan(30); // one per column of the gap
    expect(gaps.every((time) => time >= 2000 && time < 6000)).toBe(true);
  });

  it("draws the samples of the time range asked for, with the one before and the one after", () => {
    const { times, values } = makeSeries(10000, (i) => i);
    const drawn = thinSeries(times, values, { from: 5000.5, to: 5003.5, columns: 100 });
    expect(drawn.thinned).toBe(false);
    expect(Array.from(drawn.x)).toEqual([5000, 5001, 5002, 5003, 5004]);
    expect(drawn.y).toEqual([5000, 5001, 5002, 5003, 5004]);
  });

  it("thins a long time range of a series like the whole of it", () => {
    const { times, values } = makeSeries(100000, (i) => (i === 40500 ? 99 : 0));
    const drawn = thinSeries(times, values, { from: 40000, to: 60000, columns: 100 });
    expect(drawn.thinned).toBe(true);
    expect(drawn.x.length).toBeLessThanOrEqual(2 * 100 + 2);
    expect([drawn.x[0], drawn.x[drawn.x.length - 1]]).toEqual([39999, 60000]);
    expect(Math.max(...drawn.y)).toBe(99);
  });

  it("stops at the ends of the series for a time range that runs past them", () => {
    const { times, values } = makeSeries(100, (i) => i);
    expect(thinSeries(times, values, { from: -500, to: 500, columns: 100 }).x).toBe(times);
    expect(thinSeries(times, values, { from: 200, to: 300, columns: 100 }).y).toEqual([99]); // the sample before it
  });

  it("puts every sample in a column when the times are uneven", () => {
    // a burst of samples at the very end of the range, where a column edge is rounded
    const times = Float64Array.from({ length: 3000 }, (_, i) => (i < 2000 ? i : 2000 + (i - 2000) / 1e6));
    const values = Array.from({ length: 3000 }, (_, i) => (i === 2999 ? 7 : i === 2500 ? 9 : 0));
    const drawn = thinSeries(times, values, whole(times, 100));
    expect(Math.max(...drawn.y)).toBe(9);
    expect(drawn.y[drawn.y.length - 1]).toBe(7);
  });
});
