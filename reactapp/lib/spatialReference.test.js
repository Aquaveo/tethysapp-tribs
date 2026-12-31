import { fetchSpatialReference } from "./spatialReference";

const respond = (body, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });

beforeEach(() => {
  process.env.TETHYS_APP_ROOT_URL = "/apps/tribs/";
});

it("looks up an SRID by its id and names it as the dropdown does", async () => {
  global.fetch = jest.fn(() => respond({ results: [{ id: "26912", text: "26912 NAD83 / UTM zone 12N" }] }));

  expect(await fetchSpatialReference(26912)).toEqual({
    value: "26912", label: "26912 NAD83 / UTM zone 12N (26912)",
  });
  expect(global.fetch).toHaveBeenCalledWith("/apps/tribs/rest/spatial-reference/query/?id=26912");
});

it.each([
  ["an unknown SRID", () => respond({ results: [] })],
  ["a failed request", () => respond({}, false)],
  ["a network error", () => Promise.reject(new Error("offline"))],
])("is null for %s", async (_, answer) => {
  global.fetch = jest.fn(answer);
  expect(await fetchSpatialReference("26912")).toBeNull();
});

it.each(["", null, "26912 OR 1=1", "EPSG:26912", "-1", "2.5"])(
  "never sends anything but digits (%p): the lookup puts the SRID into SQL",
  async (srid) => {
    global.fetch = jest.fn();
    expect(await fetchSpatialReference(srid)).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  }
);
