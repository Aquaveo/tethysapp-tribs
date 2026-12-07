import {
  SERIES_CACHE_MS, clearSeriesCache, keepSeries, keptSeries, keptSeriesCount, seriesKey,
} from "lib/seriesCache";

const NOW = Date.UTC(2026, 11, 7, 12);
const outlet = { x: [0, 1], y: [2, 3], name: "Qstrm", point_id: "Outlet" };
const basin = { x: [0, 1], y: [0.1, 0.2], name: "MAP" };

afterEach(() => clearSeriesCache());

describe("seriesKey", () => {
  it("tells datasets, variables and points apart", () => {
    const keys = [
      seriesKey("a", "Qstrm", "Outlet"),
      seriesKey("b", "Qstrm", "Outlet"),
      seriesKey("a", "Hlev", "Outlet"),
      seriesKey("a", "Qstrm", "72"),
      seriesKey("a", "Qstrm"),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("is the same for a point given as a number or as text, and for a basin given with or without its null", () => {
    expect(seriesKey("a", "Nwt_mm", 72)).toBe(seriesKey("a", "Nwt_mm", "72"));
    expect(seriesKey("a", "MAP", null)).toBe(seriesKey("a", "MAP"));
    expect(seriesKey("a", "MAP", undefined)).toBe(seriesKey("a", "MAP"));
  });
});

describe("the kept series", () => {
  it("is given back as it was kept, under its own key only", () => {
    keepSeries(seriesKey("a", "Qstrm", "Outlet"), outlet, NOW);
    keepSeries(seriesKey("a", "MAP"), basin, NOW);
    expect(keptSeries(seriesKey("a", "Qstrm", "Outlet"), NOW)).toBe(outlet);
    expect(keptSeries(seriesKey("a", "MAP"), NOW)).toBe(basin);
    expect(keptSeries(seriesKey("a", "Qstrm", "72"), NOW)).toBeNull();
  });

  it("is kept until its time is up, counted from when it arrived", () => {
    const key = seriesKey("a", "Qstrm", "Outlet");
    keepSeries(key, outlet, NOW);
    expect(keptSeries(key, NOW + SERIES_CACHE_MS - 1)).toBe(outlet);
    expect(keptSeries(key, NOW + SERIES_CACHE_MS)).toBeNull();
    expect(keptSeries(key, NOW + 1)).toBeNull(); // dropped, not hidden
  });

  it("is replaced by a newer one under the same key, which starts its time again", () => {
    const key = seriesKey("a", "MAP");
    const newer = { ...basin, y: [5, 6] };
    keepSeries(key, basin, NOW);
    keepSeries(key, newer, NOW + SERIES_CACHE_MS - 1);
    expect(keptSeries(key, NOW + SERIES_CACHE_MS)).toBe(newer);
  });

  it("is dropped when its time is up even if it is never asked for again, so memory is given back", () => {
    keepSeries(seriesKey("a", "Qstrm", "Outlet"), outlet, NOW);
    keepSeries(seriesKey("a", "MAP"), basin, NOW + 60000);
    expect(keptSeriesCount()).toBe(2);
    keptSeries(seriesKey("another", "MAP"), NOW + SERIES_CACHE_MS); // any use of the cache
    expect(keptSeriesCount()).toBe(1);
    keepSeries(seriesKey("b", "MAP"), basin, NOW + 60000 + SERIES_CACHE_MS);
    expect(keptSeriesCount()).toBe(1); // the one just kept
  });

  it("keeps every series, however many", () => {
    for (let point = 0; point < 500; point++) keepSeries(seriesKey("a", "Nwt_mm", point), outlet, NOW);
    expect(keptSeriesCount()).toBe(500);
    expect(keptSeries(seriesKey("a", "Nwt_mm", 0), NOW + 1)).toBe(outlet);
  });
});
