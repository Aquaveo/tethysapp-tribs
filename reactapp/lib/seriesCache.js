// The time series the plots have received, kept for a while: going back to a feature or a variable that was plotted
// draws it at once instead of asking the server again.
//
// A series is kept for SERIES_CACHE_MS from when it arrived, and nothing else limits what is kept: every series
// past its time is dropped each time the cache is used. A series of output that was run again under the same
// dataset stays the old one until its time is up, or the page is loaded again.
//
// Pure module: no React import.

export const SERIES_CACHE_MS = 15 * 60 * 1000;

const kept = new Map(); // key -> { series, at }

/** What a series is kept under: its dataset, its variable and its point (none for the series of a basin). */
export function seriesKey(datasetId, variable, pointId = null) {
  return JSON.stringify([datasetId, variable, pointId === null || pointId === undefined ? null : String(pointId)]);
}

function dropExpired(now) {
  kept.forEach((entry, key) => {
    if (now - entry.at >= SERIES_CACHE_MS) kept.delete(key);
  });
}

/** Keep a series (the reply of the backend, as it came) under a key, from `now` on. */
export function keepSeries(key, series, now = Date.now()) {
  dropExpired(now);
  kept.set(key, { series, at: now });
}

/** The series kept under a key, or null when there is none or its time is up. */
export function keptSeries(key, now = Date.now()) {
  dropExpired(now);
  return kept.get(key)?.series ?? null;
}

/** How many series are kept (those past their time included until the cache is next used). */
export function keptSeriesCount() {
  return kept.size;
}

/** Forget every series (for tests). */
export function clearSeriesCache() {
  kept.clear();
}
