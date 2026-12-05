// A long time series drawn with fewer points. A multi-year outlet series has hundreds of thousands of samples,
// far more than the plot has pixels across, and Plotly goes through every point it is given on each draw and on
// each mouse move. The plot gets the samples that decide what the line looks like at its current zoom: per pixel
// column of the time range, the lowest and the highest one. Peaks and troughs stay exact, and every point on the
// plot is a sample of the series, so hover reads true values.

/** Whether `times` never goes back: what the search for a time range relies on. */
export function isAscending(times) {
  for (let i = 1; i < times.length; i++) {
    if (times[i] < times[i - 1]) return false;
  }
  return true;
}

/** The first index whose time is at or after `time` (the length when there is none). */
function firstAtOrAfter(times, time) {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

const isGap = (value) => value === null || value === undefined || Number.isNaN(value);

/**
 * The samples of a series to draw for the time range `from`..`to` on a plot `columns` pixel columns wide.
 *
 * The range is taken with the sample before and after it, so the line runs to the edges of the plot. When that
 * is no more than two samples per column they are all returned. Otherwise each column of the range gives its
 * lowest and its highest sample and its first gap (a null value, which breaks the line), in time order, and the
 * first and the last sample of the range are always kept.
 *
 * @param {Float64Array|number[]} times - x values, ascending (see isAscending).
 * @param {Array<number|null>} values - y values, one per time; null where the series has no number.
 * @param {{from: number, to: number, columns: number}} range - the time range and the width to draw it on.
 * @returns {{x: Float64Array|number[], y: Array<number|null>, thinned: boolean}}
 */
export function thinSeries(times, values, { from, to, columns }) {
  const count = times.length;
  if (count === 0) return { x: times, y: values, thinned: false };
  const first = Math.max(firstAtOrAfter(times, from) - 1, 0);
  let last = Math.min(firstAtOrAfter(times, to), count - 1);
  // samples may share a time: those at the time the range ends on all belong to it
  while (last < count - 1 && times[last + 1] === times[last]) last += 1;
  if (last < first) return { x: times.slice(0, 0), y: [], thinned: false };
  const inRange = last - first + 1;
  const whole = first === 0 && last === count - 1;
  if (inRange <= 2 * columns) {
    return whole
      ? { x: times, y: values, thinned: false }
      : { x: times.slice(first, last + 1), y: values.slice(first, last + 1), thinned: false };
  }

  const start = times[first];
  const columnWidth = (times[last] - start) / columns;
  const kept = [first];
  const keep = (index) => {
    if (index > kept[kept.length - 1]) kept.push(index);
  };
  let index = first;
  for (let column = 0; column < columns && index <= last; column++) {
    // the last column takes what is left, so a rounding of its edge cannot leave samples out
    const columnEnd = column === columns - 1 ? Infinity : start + (column + 1) * columnWidth;
    let lowest = -1;
    let highest = -1;
    let gap = -1;
    for (; index <= last && times[index] < columnEnd; index++) {
      const value = values[index];
      if (isGap(value)) {
        if (gap === -1) gap = index;
      } else {
        if (lowest === -1 || value < values[lowest]) lowest = index;
        if (highest === -1 || value > values[highest]) highest = index;
      }
    }
    // up to three samples of the column, in time order
    const ofColumn = [lowest, highest, gap].filter((i) => i !== -1).sort((a, b) => a - b);
    ofColumn.forEach(keep);
  }
  keep(last);

  const x = new Float64Array(kept.length);
  const y = new Array(kept.length);
  for (let i = 0; i < kept.length; i++) {
    x[i] = times[kept[i]];
    y[i] = values[kept[i]];
  }
  return { x, y, thinned: true };
}
