import { fireEvent, render, screen } from "@testing-library/react";

import AddGenericDatasetModal from "./AddGenericDatasetModal";
import AddGISModal from "./AddGISModal";
import AddMeshModal from "./AddMeshModal";
import AddRasterModal from "./AddRasterModal";
import AddTabularModal from "./AddTabularModal";

// The type a Model Control + button asks for is selected when its Add dialog opens.
const MODALS = [
  ["AddTabularModal", AddTabularModal, "Select Tabular Dataset Type", "TRIBS_NODE_LIST"],
  ["AddRasterModal", AddRasterModal, "Select Raster Type", "RASTER_CONT_ASCII"],
  ["AddGISModal", AddGISModal, "Select GIS Type", "TRIBS_SDF_HYDROMET_STATION"],
  ["AddMeshModal", AddMeshModal, "Select Mesh Type", "TRIBS_TIN"],
  ["AddGenericDatasetModal", AddGenericDatasetModal, "Select Dataset Type", "TRIBS_NODE_LIST"],
];

describe.each(MODALS)("%s", (_name, Modal, typeLabel, type) => {
  it("Selects the default type when it opens", () => {
    const { rerender } = render(<Modal show={false} defaultType={type} />);
    rerender(<Modal show defaultType={type} />);

    expect(screen.getByLabelText(typeLabel)).toHaveValue(type);
  });

  it("Leaves the type to pick without a default", () => {
    render(<Modal show />);

    expect(screen.getByLabelText(typeLabel)).toHaveValue("");
  });

  it("Keeps the type picked while open when the default changes", () => {
    const { rerender } = render(<Modal show />);
    fireEvent.change(screen.getByLabelText(typeLabel), { target: { value: type } });
    rerender(<Modal show defaultType={undefined} />);
    rerender(<Modal show defaultType="CSV_FILE" />);

    expect(screen.getByLabelText(typeLabel)).toHaveValue(type);
  });

  it("Drops the default when opened again without one", () => {
    const { rerender } = render(<Modal show defaultType={type} />);
    rerender(<Modal show={false} />);
    rerender(<Modal show />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText(typeLabel)).toHaveValue("");
  });
});
