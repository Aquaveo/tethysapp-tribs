import { TWO_CELLS, makeGlb } from "config/tests/mocks/glbMock";
import { clearMeshes, loadMesh } from "./meshData";

const respondWith = (buffer, ok = true, status = 200) => ({ ok, status, arrayBuffer: () => Promise.resolve(buffer) });

describe("loadMesh", () => {
  beforeEach(() => {
    clearMeshes();
    global.fetch = jest.fn(() => Promise.resolve(respondWith(makeGlb(TWO_CELLS))));
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    console.error.mockRestore();
    delete global.fetch;
  });

  it("reads the triangles, cells and values of a mesh file", async () => {
    const mesh = await loadMesh("ds", "/media/a.glb");
    expect(mesh.cells.count).toBe(2);
    expect(mesh.indices).toHaveLength(12);
    expect(mesh.texcoords[1]).toBeCloseTo(0.25);
    expect(global.fetch).toHaveBeenCalledWith("/media/a.glb");
  });

  it("fetches a file once however often it is asked for", async () => {
    await loadMesh("ds", "/media/a.glb");
    await loadMesh("ds", "/media/a.glb");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the triangles of a dataset from its first file and takes only the values from the next", async () => {
    const first = await loadMesh("ds", "/media/a.glb");
    const other = makeGlb({ ...TWO_CELLS, texcoords: TWO_CELLS.texcoords.map((x, i) => (i === 1 ? 0.75 : x)) });
    global.fetch.mockResolvedValueOnce(respondWith(other));
    const second = await loadMesh("ds", "/media/b.glb");
    expect(second.positions).toBe(first.positions);
    expect(second.cells).toBe(first.cells);
    expect(second.texcoords[1]).toBeCloseTo(0.75);
  });

  it("does not let the files of one dataset push out those of another", async () => {
    // every layer on the map is read in turn at each look under the mouse
    const urls = ["a", "b", "c", "d", "e", "f"].map((name) => [`ds-${name}`, `/media/${name}.glb`]);
    for (const [id, url] of urls) await loadMesh(id, url);
    for (const [id, url] of urls) await loadMesh(id, url);
    expect(global.fetch).toHaveBeenCalledTimes(urls.length);
  });

  it("forgets the oldest files of a dataset that has shown many", async () => {
    for (const name of ["1", "2", "3", "4"]) await loadMesh("ds", `/media/${name}.glb`);
    await loadMesh("ds", "/media/4.glb");
    expect(global.fetch).toHaveBeenCalledTimes(4);
    await loadMesh("ds", "/media/1.glb");
    expect(global.fetch).toHaveBeenCalledTimes(5);
  });

  it("reads a file anew when its values do not fit the triangles known for the dataset", async () => {
    await loadMesh("ds", "/media/a.glb");
    const oneCell = {
      positions: TWO_CELLS.positions.slice(0, 12), indices: TWO_CELLS.indices.slice(0, 6), texcoords: TWO_CELLS.texcoords.slice(0, 8),
    };
    global.fetch.mockResolvedValueOnce(respondWith(makeGlb(oneCell)));
    const regenerated = await loadMesh("ds", "/media/b.glb");
    expect(regenerated.cells.count).toBe(1);
    expect(regenerated.positions).toHaveLength(12);
  });

  it("rejects and reports once when the file cannot be fetched, without asking again", async () => {
    global.fetch.mockResolvedValue(respondWith(null, false, 404));
    await expect(loadMesh("ds", "/media/missing.glb")).rejects.toThrow("HTTP 404");
    await expect(loadMesh("ds", "/media/missing.glb")).rejects.toThrow("HTTP 404");
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("rejects when what comes back is not a mesh file", async () => {
    global.fetch.mockResolvedValue(respondWith(new ArrayBuffer(64)));
    await expect(loadMesh("ds", "/media/bad.glb")).rejects.toThrow("Not a binary glTF");
  });
});
