import { serialized_project } from "config/tests/mocks/projectContext";
import { filterDatasets, shownLinkedDatasets, uploadTypeForField } from "./DatasetCreation";
import * as ProjectConstants from "constants/projectConstants";

describe("filterDatasets", () => {
  it("lists the time-dynamic spatial output with the other realization output", () => {
    const timeDynamic = {
      ...serialized_project.datasets.find((dataset) => dataset.dataset_type === "TRIBS_OUT_TIME_INTEGRATED"),
      id: "5d0c3f0e-6a3b-4a0e-9d57-0c1f5f1c2b7a",
      name: "Time-Dynamic Variable Output",
      dataset_type: "TRIBS_OUT_TIME_DYNAMIC",
    };
    expect(ProjectConstants.DATASET_TYPE_MAPS.TRIBS_OUT_TIME_DYNAMIC).toBe(ProjectConstants.DATASET_GROUPS.OUTPUT);
    expect(ProjectConstants.isHiddenDatasetType("TRIBS_OUT_TIME_DYNAMIC")).toBe(false);
    // Output datasets travel in the same group as the time-integrated output, which the realization tree lists
    const other = filterDatasets([...serialized_project.datasets, timeDynamic], ProjectConstants.DATASET_GROUPS.OTHER);
    const names = other.map((dataset) => dataset.name);
    expect(names).toContain("Time-Dynamic Variable Output");
    expect(names).toContain("Time-Integrated Variable Output");
  });

  it("should create a new mesh for MESH datasets", () => {
    const datasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.MESH).datasets;
    expect(datasets).toHaveLength(1);

    const meshDataset = datasets[0];
    expect(meshDataset).toHaveProperty('id');
    expect(meshDataset).toHaveProperty('name');
    expect(meshDataset.name).toEqual("TIN");
  });

  it("return an empty array for MESH datasets if datasets doesn't have any matches", () => {
    const nonMeshDatasets = serialized_project.datasets.filter(
      (dataset) => 
        ProjectConstants.DATASET_TYPE_MAPS[dataset.dataset_type] !== ProjectConstants.DATASET_GROUPS.MESH
    );
    const datasets = filterDatasets(nonMeshDatasets, ProjectConstants.DATASET_GROUPS.MESH);
    expect(datasets).toStrictEqual({"datasets": [], "name": "Mesh Data"});
  });

  it("should create a new mesh for GIS datasets", () => {
    const datasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.GIS);
    expect(datasets).toHaveLength(2);

    const gisDataset = datasets[0];
    expect(gisDataset).toHaveProperty("id");
    expect(gisDataset).toHaveProperty("name");
    expect(gisDataset.name).toEqual("GIS Dataset");
  });

  it("return an empty array for GIS datasets if datasets doesn't have any matches", () => {
    const nonMeshDatasets = serialized_project.datasets.filter(
      (dataset) => 
        ProjectConstants.DATASET_TYPE_MAPS[dataset.dataset_type] !== ProjectConstants.DATASET_GROUPS.GIS
    );
    const datasets = filterDatasets(nonMeshDatasets, ProjectConstants.DATASET_GROUPS.GIS);
    expect(datasets).toStrictEqual([]);
  });

  it("should create a new mesh for RASTER datasets", () => {
    const datasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.RASTER);
    expect(datasets).toHaveLength(4);

    const rasterDataset = datasets[0];
    expect(rasterDataset).toHaveProperty('id');
    expect(rasterDataset).toHaveProperty('name');
    expect(rasterDataset.name).toEqual("Groundwater Grid");
  });

  it("return an empty array for RASTER datasets if datasets doesn't have any matches", () => {
    const nonMeshDatasets = serialized_project.datasets.filter(
      (dataset) => 
        ProjectConstants.DATASET_TYPE_MAPS[dataset.dataset_type] !== ProjectConstants.DATASET_GROUPS.RASTER
    );
    const datasets = filterDatasets(nonMeshDatasets, ProjectConstants.DATASET_GROUPS.RASTER);
    expect(datasets).toStrictEqual([]);
  });

  it("should create a new mesh for Tabular datasets", () => {
    const datasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.TABULAR);
    expect(datasets).toHaveLength(5);

    const tabularDataset = datasets[0];
    expect(tabularDataset).toHaveProperty('id');
    expect(tabularDataset).toHaveProperty('name');
    expect(tabularDataset.name).toEqual("Interior Node Output List");
  });

  it("return an empty array for TABULAR datasets if datasets doesn't have any matches", () => {
    const nonMeshDatasets = serialized_project.datasets.filter(
      (dataset) => 
        ProjectConstants.DATASET_TYPE_MAPS[dataset.dataset_type] !== ProjectConstants.DATASET_GROUPS.TABULAR
    );
    const datasets = filterDatasets(nonMeshDatasets, ProjectConstants.DATASET_GROUPS.TABULAR);
    expect(datasets).toStrictEqual([]);
  });

  it("Should return only OTHER group datasets", () => {
    // The OTHER group is currently set to be Output data or any dataset that doesn't have a dataset_type.
    const datasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.OTHER);
    expect(datasets).toHaveLength(4);

    const otherDataset = datasets[0];
    expect(otherDataset).toHaveProperty("id");
    expect(otherDataset).toHaveProperty("dataset_type");
    expect(otherDataset.dataset_type).toBe("TRIBS_OUT_MRF");
  });

  it("leaves a realization's output mesh out of every group, the mesh group included", () => {
    const withOutputMesh = [
      ...serialized_project.datasets,
      { id: "output-mesh", name: "Output Mesh", dataset_type: "TRIBS_OUTPUT_MESH" },
    ];
    for (const group of Object.values(ProjectConstants.DATASET_GROUPS)) {
      const grouped = [filterDatasets(withOutputMesh, group)].flat();
      const ids = grouped.flatMap((entry) => [entry, ...(entry.datasets ?? [])]).map((entry) => entry.id);
      expect(ids).not.toContain("output-mesh");
    }
  });

  it("leaves hidden dataset types out of every group", () => {
    const hidden = ["TRIBS_OUT_CNTRL", "TRIBS_OUT_RFT"];
    const inProject = serialized_project.datasets.map((dataset) => dataset.dataset_type);
    expect(inProject).toEqual(expect.arrayContaining(hidden)); // the project does have them
    for (const group of Object.values(ProjectConstants.DATASET_GROUPS)) {
      const grouped = [filterDatasets(serialized_project.datasets, group)].flat();
      const types = grouped.flatMap((entry) => [entry, ...(entry.datasets ?? [])]).map((entry) => entry.dataset_type);
      expect(types).not.toEqual(expect.arrayContaining([hidden[0]]));
      expect(types).not.toEqual(expect.arrayContaining([hidden[1]]));
    }
  });
});

describe("shownLinkedDatasets", () => {
  const datasets = [
    { id: "mrf", dataset_type: "TRIBS_OUT_MRF" },
    { id: "cntrl", dataset_type: "TRIBS_OUT_CNTRL" },
    { id: "rft", dataset_type: "TRIBS_OUT_RFT" },
    { id: "mesh", dataset_type: "TRIBS_OUTPUT_MESH" },
  ];
  const linked = (...ids) => ({ linked_datasets: ids.map((id) => ({ id, name: id })) });

  it("leaves out the linked datasets of hidden types, across realizations", () => {
    const shown = shownLinkedDatasets([linked("mrf", "cntrl", "mesh"), linked("rft"), linked()], datasets);
    expect(shown).toEqual([{ id: "mrf", name: "mrf" }]);
  });

  it("keeps a linked dataset the project has not received yet", () => {
    expect(shownLinkedDatasets([linked("new")], datasets)).toEqual([{ id: "new", name: "new" }]);
  });

  it("copes with a realization that has no linked datasets", () => {
    expect(shownLinkedDatasets([{}, undefined], datasets)).toEqual([]);
  });
});

describe("createNewRaster", () => {
  it("should create new raster datasets with correct properties", () => {
    const rasterDatasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.RASTER);

    rasterDatasets.forEach(rasterDataset => {
      expect(rasterDataset).toHaveProperty("id");
      expect(rasterDataset).toHaveProperty("name");
      expect(rasterDataset).toHaveProperty("file");
      expect(rasterDataset).toHaveProperty("_data");
      expect(rasterDataset).toHaveProperty("_status");
      expect(rasterDataset).toHaveProperty("viz");
    });
  });
});

describe("createNewTabular", () => {
  it("should create new tabular datasets with correct properties", () => {
    const tabularDatasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.TABULAR);

    tabularDatasets.forEach(tabularDataset => {
      expect(tabularDataset).toHaveProperty('id');
      expect(tabularDataset).toHaveProperty('name');
      expect(tabularDataset).toHaveProperty('file');
      expect(tabularDataset).toHaveProperty('_data');
      expect(tabularDataset).toHaveProperty('_status');
    });
  });
});

describe("createNewGis", () => {
  it("should create new gis datasets with correct properties", () => {
    const gisDatasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.GIS);

    gisDatasets.forEach(gisDataset => {
      expect(gisDataset).toHaveProperty("id");
      expect(gisDataset).toHaveProperty("name");
      expect(gisDataset).toHaveProperty("file");
      expect(gisDataset).toHaveProperty("_data");
      expect(gisDataset).toHaveProperty("_status");
      expect(gisDataset).toHaveProperty("viz");
    });
  });
});

describe("createNewMesh", () => {
  it("should create new mesh datasets with correct properties", () => {
    const meshDatasets = filterDatasets(serialized_project.datasets, ProjectConstants.DATASET_GROUPS.MESH);

    meshDatasets.datasets.forEach(meshDataset => {
      expect(meshDataset).toHaveProperty("id");
      expect(meshDataset).toHaveProperty("name");
      expect(meshDataset).toHaveProperty("datasets");
      expect(meshDataset).toHaveProperty("viz")

      meshDataset.datasets.forEach(dataset => {
        expect(dataset).toHaveProperty("id")
        expect(dataset).toHaveProperty("name")
      })
    });
  });
});

describe("uploadTypeForField", () => {
  const field = (key) => `input_file.files_and_pathnames.some_group.${key}.resource_id`;

  it.each([
    ["a field of one type, in a list", field("NODEOUTPUTLIST"), "TRIBS_NODE_LIST"],
    ["a field of one type, on its own", field("SOILTABLENAME"), "TRIBS_TABLE_SOIL"],
    ["a field of several types", field("SOILMAPNAME"), undefined],
    ["a field with no type rule", field("NOT_A_KEY"), undefined],
    ["a field of one type that no Add dialog lists", field("RESTARTFILE"), undefined],
    ["no field (an Add from the project tree)", null, undefined],
  ])("%s", (_case, location, expected) => {
    expect(uploadTypeForField(location)).toBe(expected);
  });
});

it("Preselects only types an Add dialog lists", () => {
  const preselected = Object.keys(ProjectConstants.RESTRICTED_DATASET_TYPES)
    .map((key) => uploadTypeForField(`input_file.group.${key}.resource_id`))
    .filter((type) => type !== undefined);

  expect(preselected).toContain("TRIBS_NODE_LIST");
  expect(preselected.filter((type) => !(type in ProjectConstants.DATASET_TYPE_MAPS))).toEqual([]);
});
