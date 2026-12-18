import { act, renderHook, waitFor } from "@testing-library/react";
import { AppContext } from "react-tethys/context";

import { detectSrs } from "lib/datasetDetection/detectSrs";
import { probeFiles } from "lib/datasetDetection/probeFiles";

import useDatasetFileDetection from "./useDatasetFileDetection";

jest.mock("lib/datasetDetection/probeFiles", () => ({
  ...jest.requireActual("lib/datasetDetection/probeFiles"),
  probeFiles: jest.fn(),
}));
jest.mock("lib/datasetDetection/detectSrs", () => ({
  ...jest.requireActual("lib/datasetDetection/detectSrs"),
  detectSrs: jest.fn(),
}));

const GIS_TYPES = ["FEATURES_SHAPEFILE", "TRIBS_METIS"];
const ALL_TYPES = [...GIS_TYPES, "TRIBS_TIN", "TRIBS_TABLE_SOIL"];
const SHAPEFILE = ["payson.shp", "payson.shx", "payson.dbf", "payson.prj"];
const PAYSON_SRS = { srid: "26912", from: "payson.prj" };
const backend = { resolve_srs: jest.fn() };

// The probe of files named `names` (the hook only passes the files through to probeFiles)
const files = (...names) => names.map((name) => new File([""], name));

beforeEach(() => {
  probeFiles.mockImplementation(async (chosen) => ({ names: chosen.map((file) => file.name), texts: {}, tiff: null }));
  detectSrs.mockImplementation(async (probe) => (probe.names.includes("payson.prj") ? PAYSON_SRS : null));
});

const renderDialog = (props) => renderHook((p) => useDatasetFileDetection(p), {
  initialProps: { show: true, allowedTypes: GIS_TYPES, ...props },
  wrapper: ({ children }) => <AppContext.Provider value={{ backend }}>{children}</AppContext.Provider>,
});

const choose = async (result, chosen) => {
  await act(() => result.current.onFilesSelected(chosen));
};

it("fills in the type and spatial reference the files tell", async () => {
  const { result } = renderDialog();

  await choose(result, files(...SHAPEFILE));

  expect(result.current).toMatchObject({
    type: "FEATURES_SHAPEFILE", typeSource: "detected", srid: "26912", sridSource: "detected", sridFrom: "payson.prj",
  });
});

it("reads a .prj through the backend", async () => {
  const { result } = renderDialog();
  await choose(result, files(...SHAPEFILE));

  const resolveWkt = detectSrs.mock.calls[0][1];
  backend.resolve_srs.mockResolvedValue(26912);
  expect(await resolveWkt("PROJCS[]")).toBe(26912);
  expect(backend.resolve_srs).toHaveBeenCalledWith("PROJCS[]");
});

it("starts with the requested type, and keeps it whatever the files are", async () => {
  const { result } = renderDialog({ requestedType: "TRIBS_METIS" });
  expect(result.current).toMatchObject({ type: "TRIBS_METIS", typeSource: "requested" });

  await choose(result, files(...SHAPEFILE));

  expect(result.current).toMatchObject({ type: "TRIBS_METIS", typeSource: "requested", srid: "26912" });
});

it("keeps what the user picked", async () => {
  const { result } = renderDialog();
  act(() => {
    result.current.onTypeChosen("TRIBS_METIS");
    result.current.onSridChosen("4326");
  });

  await choose(result, files(...SHAPEFILE));

  expect(result.current).toMatchObject({
    type: "TRIBS_METIS", typeSource: "user", srid: "4326", sridSource: "user", sridFrom: null,
  });
});

it("keeps what the user picked while the files were being read", async () => {
  let finish;
  probeFiles.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ names: SHAPEFILE, texts: {}, tiff: null });
  }));
  const { result } = renderDialog();
  let pending;
  act(() => {
    pending = result.current.onFilesSelected(files(...SHAPEFILE));
  });

  act(() => {
    result.current.onTypeChosen("TRIBS_METIS");
    result.current.onSridChosen("4326");
  });
  await act(async () => {
    finish();
    await pending;
  });

  expect(result.current).toMatchObject({ type: "TRIBS_METIS", typeSource: "user", srid: "4326", sridSource: "user" });
});

it("ignores a requested type the dialog does not offer, and detects one", async () => {
  const { result } = renderDialog({ requestedType: "RASTER_CONT_ASCII" });
  expect(result.current).toMatchObject({ type: "", typeSource: null });

  await choose(result, files(...SHAPEFILE));

  expect(result.current).toMatchObject({ type: "FEATURES_SHAPEFILE", typeSource: "detected" });
});

it("detects again when other files are chosen, clearing what the first files told", async () => {
  const { result } = renderDialog();
  await choose(result, files(...SHAPEFILE));

  await choose(result, files("notes.csv"));

  expect(result.current).toMatchObject({ type: "", typeSource: null, srid: "", sridSource: null });
});

it("drops the result of files chosen before the last ones", async () => {
  let finishFirst;
  probeFiles.mockImplementationOnce(() => new Promise((resolve) => {
    finishFirst = () => resolve({ names: SHAPEFILE, texts: {}, tiff: null });
  }));
  const { result } = renderDialog({ allowedTypes: ALL_TYPES });

  let first;
  act(() => {
    first = result.current.onFilesSelected(files(...SHAPEFILE));
  });
  await choose(result, files("salas.nodes", "salas.edges", "salas.tri", "salas.z"));
  await act(async () => {
    finishFirst();
    await first;
  });

  expect(result.current).toMatchObject({ type: "TRIBS_TIN", typeSource: "detected", srid: "", sridSource: null });
});

describe("the project's usual spatial reference", () => {
  it("is suggested for files that name none", async () => {
    const { result } = renderDialog({ allowedTypes: ALL_TYPES, suggestedSrid: 32612 });

    await choose(result, files("salas.nodes", "salas.edges", "salas.tri", "salas.z"));

    expect(result.current).toMatchObject({ type: "TRIBS_TIN", srid: "32612", sridSource: "suggested" });
  });

  it("gives way to the spatial reference the files name", async () => {
    const { result } = renderDialog({ suggestedSrid: 32612 });

    await choose(result, files(...SHAPEFILE));

    expect(result.current).toMatchObject({ srid: "26912", sridSource: "detected" });
  });

  it("is not suggested for a type placed nowhere on the map", async () => {
    const { result } = renderDialog({ allowedTypes: ALL_TYPES, suggestedSrid: 32612 });

    await choose(result, files("soils.sdt"));

    expect(result.current).toMatchObject({ type: "TRIBS_TABLE_SOIL", srid: "", sridSource: null });
  });

  it("is dropped when the user picks a type placed nowhere on the map", async () => {
    const { result } = renderDialog({ allowedTypes: ALL_TYPES, suggestedSrid: 32612 });
    await choose(result, files("notes.csv"));
    expect(result.current).toMatchObject({ srid: "32612", sridSource: "suggested" });

    act(() => result.current.onTypeChosen("TRIBS_TABLE_SOIL"));

    expect(result.current).toMatchObject({ srid: "", sridSource: null });
  });

  it("is kept when the user picks a spatial type", async () => {
    const { result } = renderDialog({ allowedTypes: ALL_TYPES, suggestedSrid: 32612 });
    await choose(result, files("notes.csv"));

    act(() => result.current.onTypeChosen("TRIBS_TIN"));

    expect(result.current).toMatchObject({ srid: "32612", sridSource: "suggested" });
  });

  it("is not suggested, nor any read, in a dialog without a spatial reference", async () => {
    const { result } = renderDialog({ detectSrid: false, suggestedSrid: 32612 });

    await choose(result, files(...SHAPEFILE));

    expect(result.current).toMatchObject({ type: "FEATURES_SHAPEFILE", srid: "", sridSource: null });
    expect(detectSrs).not.toHaveBeenCalled();
  });
});

it("leaves the fields to the user when the files cannot be read", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  probeFiles.mockRejectedValue(new Error("unreadable"));
  const { result } = renderDialog({ suggestedSrid: 32612 });

  await choose(result, files(...SHAPEFILE));

  expect(result.current).toMatchObject({ type: "", srid: "32612", sridSource: "suggested" });
  expect(console.warn).toHaveBeenCalled();
  console.warn.mockRestore();
});

it("clears the fields on reset, and drops detection still running", async () => {
  let finish;
  probeFiles.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ names: SHAPEFILE, texts: {}, tiff: null });
  }));
  const { result } = renderDialog();
  let pending;
  act(() => {
    pending = result.current.onFilesSelected(files(...SHAPEFILE));
  });

  act(() => result.current.reset());
  await act(async () => {
    finish();
    await pending;
  });

  expect(result.current).toMatchObject({ type: "", typeSource: null, srid: "", sridSource: null });
});

describe("opening the dialog", () => {
  it("sets the requested type each time it opens, and not while it is open", async () => {
    const { result, rerender } = renderDialog({ show: false, requestedType: "TRIBS_METIS" });
    expect(result.current.type).toBe("");

    rerender({ show: true, allowedTypes: GIS_TYPES, requestedType: "TRIBS_METIS" });
    expect(result.current).toMatchObject({ type: "TRIBS_METIS", typeSource: "requested" });

    act(() => result.current.onTypeChosen("FEATURES_SHAPEFILE"));
    rerender({ show: true, allowedTypes: GIS_TYPES, requestedType: "TRIBS_METIS" });
    expect(result.current.type).toBe("FEATURES_SHAPEFILE");

    rerender({ show: false, allowedTypes: GIS_TYPES });
    rerender({ show: true, allowedTypes: GIS_TYPES });
    await waitFor(() => expect(result.current).toMatchObject({ type: "", typeSource: null }));
  });
});
