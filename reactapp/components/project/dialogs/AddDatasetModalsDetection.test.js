import userEvent from "@testing-library/user-event";
import { render, screen, waitFor } from "@testing-library/react";
import { AppContext } from "react-tethys/context";

import AddGenericDatasetModal from "./AddGenericDatasetModal";
import AddGISModal from "./AddGISModal";
import AddMeshModal from "./AddMeshModal";
import AddRasterModal from "./AddRasterModal";
import AddTabularModal from "./AddTabularModal";

// The dialogs fill in the type and spatial reference the chosen files tell: the files are read for real, and only
// the server is stubbed (the .prj lookup and the spatial reference list).
const PRJ = 'PROJCS["UTM Zone 12, Northern Hemisphere",GEOGCS["NAD83"]]';
const backend = { resolve_srs: jest.fn() };
const file = (name, text = "") => new File([text], name);
const SHAPEFILE = () => [file("payson.shp"), file("payson.shx"), file("payson.dbf"), file("payson.prj", PRJ)];
const MESH = () => ["nodes", "edges", "tri", "z"].map((extension) => file(`salas.${extension}`));
const DETECTED_PRJ = "Detected from file (payson.prj)";
const SUGGESTED = "Suggested: most used in this project. Not read from the file.";
const DETECTED_TYPE = "Detected from the files";

beforeEach(() => {
  backend.resolve_srs.mockImplementation(async (wkt) => (wkt === PRJ ? 26912 : null));
  global.fetch = jest.fn(async (url) => {
    const params = new URL(url, "http://localhost").searchParams;
    const id = params.get("id");
    let results = id ? [{ id, text: `${id} name` }] : [];
    if (params.get("q")) {
      results = [{ id: "4326", text: "4326 WGS 84" }];
    }
    return { ok: true, json: async () => ({ results }) };
  });
});

afterEach(() => {
  delete global.fetch;
});

const renderModal = (Modal, props = {}) => render(
  <AppContext.Provider value={{ backend }}>
    <Modal show onSubmit={jest.fn()} onClose={jest.fn()} {...props} />
  </AppContext.Provider>
);

const chooseFiles = (files) => userEvent.setup().upload(screen.getByLabelText(/File/), files);

describe.each([
  ["AddGISModal", AddGISModal, "Select GIS Type", SHAPEFILE, "FEATURES_SHAPEFILE", DETECTED_PRJ],
  ["AddGenericDatasetModal", AddGenericDatasetModal, "Select Dataset Type", SHAPEFILE, "FEATURES_SHAPEFILE", DETECTED_PRJ],
  ["AddMeshModal", AddMeshModal, "Select Mesh Type", MESH, "TRIBS_TIN", SUGGESTED],
  [
    "AddRasterModal", AddRasterModal, "Select Raster Type",
    () => [
      file("salas.asc", "ncols 2\nnrows 1\nxllcorner 0\nyllcorner 0\ncellsize 30\nNODATA_value -9999\n1520.5 -9999\n"),
      file("salas.asc.aux.xml", "<PAMDataset><SRS>EPSG:32632</SRS></PAMDataset>"),
    ],
    "RASTER_CONT_ASCII", "Detected from file (salas.asc.aux.xml)",
  ],
])("%s", (_name, Modal, typeLabel, files, type, hint) => {
  it("fills in what the chosen files tell", async () => {
    renderModal(Modal, { suggestedSrid: "32612" });

    await chooseFiles(files());

    await waitFor(() => expect(screen.getByLabelText(typeLabel)).toHaveValue(type));
    expect(screen.getByTestId("type-source")).toHaveTextContent(DETECTED_TYPE);
    expect(await screen.findByTestId("srs-source")).toHaveTextContent(hint);
  });
});

it("submits the detected type and spatial reference", async () => {
  const onSubmit = jest.fn();
  renderModal(AddGISModal, { onSubmit });
  await chooseFiles(SHAPEFILE());
  await screen.findByText(DETECTED_PRJ);

  await userEvent.setup().click(screen.getByRole("button", { name: /Add/ }));

  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ name: "payson.shp", type: "FEATURES_SHAPEFILE", srid: "26912" })
  ));
});

it("fills in the type of tabular files, without a spatial reference", async () => {
  renderModal(AddTabularModal);

  await chooseFiles([file("soils.sdt")]);

  await waitFor(() => expect(screen.getByLabelText("Select Tabular Dataset Type")).toHaveValue("TRIBS_TABLE_SOIL"));
  expect(screen.getByTestId("type-source")).toHaveTextContent(DETECTED_TYPE);
  expect(backend.resolve_srs).not.toHaveBeenCalled();
});

it("says a detected type in dark goldenrod, and drops the hint when the user picks another", async () => {
  const user = userEvent.setup();
  renderModal(AddGISModal);
  await chooseFiles(SHAPEFILE());
  const hint = await screen.findByTestId("type-source");
  expect(hint).toHaveStyle({ color: "#946200" });
  expect(screen.getByLabelText("Select GIS Type")).toHaveAccessibleDescription(DETECTED_TYPE);

  await user.selectOptions(screen.getByLabelText("Select GIS Type"), "TRIBS_METIS");

  expect(screen.queryByTestId("type-source")).toBeNull();
});

it("drops the type hint when the user goes back to no type", async () => {
  const user = userEvent.setup();
  renderModal(AddGISModal);
  await chooseFiles(SHAPEFILE());
  await screen.findByTestId("type-source");

  await user.selectOptions(screen.getByLabelText("Select GIS Type"), "");

  expect(screen.queryByTestId("type-source")).toBeNull();
});

it("says nothing under a requested type the files agree with", async () => {
  renderModal(AddGISModal, { defaultType: "FEATURES_SHAPEFILE" });

  await chooseFiles(SHAPEFILE());

  await screen.findByText(DETECTED_PRJ);
  expect(screen.getByLabelText("Select GIS Type")).toHaveValue("FEATURES_SHAPEFILE");
  expect(screen.queryByTestId("type-source")).toBeNull();
});

it("keeps the type a Model Control + button asked for", async () => {
  renderModal(AddGISModal, { defaultType: "TRIBS_METIS" });

  await chooseFiles(SHAPEFILE());

  await screen.findByText(DETECTED_PRJ);
  expect(screen.getByLabelText("Select GIS Type")).toHaveValue("TRIBS_METIS");
  expect(screen.queryByTestId("type-source")).toBeNull();
});

it("keeps the type the user picked before choosing files", async () => {
  const user = userEvent.setup();
  renderModal(AddGISModal);
  await user.selectOptions(screen.getByLabelText("Select GIS Type"), "TRIBS_METIS");

  await chooseFiles(SHAPEFILE());

  await screen.findByText(DETECTED_PRJ);
  expect(screen.getByLabelText("Select GIS Type")).toHaveValue("TRIBS_METIS");
  expect(screen.queryByTestId("type-source")).toBeNull();
});

describe("a detected spatial reference", () => {
  const detect = async (onSubmit) => {
    renderModal(AddGISModal, { onSubmit });
    await chooseFiles(SHAPEFILE());
    await screen.findByText("26912 name (26912)");
    return screen.getAllByRole("combobox").find((element) => element.tagName === "INPUT");
  };
  const submitted = async (onSubmit) => {
    await userEvent.setup().click(screen.getByRole("button", { name: /Add/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls[0][0];
  };

  it("is said in dark goldenrod", async () => {
    await detect(jest.fn());

    expect(screen.getByTestId("srs-source")).toHaveStyle({ color: "#946200" });
  });

  it("can be replaced by another", async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    const input = await detect(onSubmit);

    await user.type(input, "WGS");
    await user.click(await screen.findByText("4326 WGS 84 (4326)", {}, { timeout: 3000 }));

    expect(screen.queryByTestId("srs-source")).toBeNull();
    expect((await submitted(onSubmit)).srid).toBe("4326");
  });

  it("can be cleared with Backspace", async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    const input = await detect(onSubmit);

    await user.click(input);
    await user.keyboard("{Backspace}");

    expect(screen.queryByText("26912 name (26912)")).toBeNull();
    expect(screen.queryByTestId("srs-source")).toBeNull();
    expect((await submitted(onSubmit)).srid).toBe("");
  });
});
