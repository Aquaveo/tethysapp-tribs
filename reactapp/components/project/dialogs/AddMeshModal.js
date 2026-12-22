import Form from "react-bootstrap/Form";
import PropTypes from "prop-types";
import { useRef, useState } from "react";

import FormModal from "components/dialogs/FormModal";
import { DATASET_GROUPS, DATASET_TYPE_MAPS, DATASET_TYPE_TO_NORMALIZED_STRING } from "constants/projectConstants";
import SrsField from "../forms/SrsField";
import useDatasetFileDetection from "hooks/useDatasetFileDetection";
import DetectionHint from "../forms/DetectionHint";
import removeZipExtension from "lib/removeZipExt";

// The types this dialog offers
const MESH_TYPES = Object.keys(DATASET_TYPE_MAPS).filter((type) => DATASET_TYPE_MAPS[type] === DATASET_GROUPS.MESH);

const AddMeshModal = ({ onSubmit, onClose, show = false, defaultType, suggestedSrid }) => {
  const [meshName, setMeshName] = useState("");
  // The type and spatial reference the chosen files tell, unless the user (or a Model Control + button) set them
  const detection = useDatasetFileDetection({
    show, requestedType: defaultType, allowedTypes: MESH_TYPES, suggestedSrid,
  });
  const { type: meshType, srid: spatial } = detection;

  const nameInputRef = useRef();
  const fileInputRef = useRef();

  const resetFields = () => {
    setMeshName("");
    detection.reset();
  };

  const handleClose = () => {
    onClose && onClose();
  };

  const handleFileChange = (event, setFormValidated) => {
    detection.onFilesSelected(event.target.files);

    // Derive default geom name from file name
    let fileName = removeZipExtension(event.target.files[0].name);

    // Only overwrite if no value provided yet
    if (!meshName) {
      setMeshName(fileName);
    }

    // Set focus to name field
    nameInputRef.current.focus();
    setFormValidated(false);
  };

  const handleMeshTypeChange = (event) => {
    event.preventDefault();
    detection.onTypeChosen(event.target.value);
  }

  const handleSubmit = (event) => {
    const files = fileInputRef.current.files;
    onSubmit({
      name: meshName,
      data: event.target.result,
      files: files,
      type: meshType,
      srid: spatial,
    });

    // Close dialog
    handleClose();
  };

  const handleNameChange = (evt, setFormValidated) => {
    setMeshName(evt.target.value);
    setFormValidated(true);
  };

  return (
    <FormModal
      title="Add Mesh"
      submitButtonTitle="Add"
      show={show}
      onClose={handleClose}
      onReset={resetFields}
      onSubmit={handleSubmit}
    >
      {([formValidated, setFormValidated]) => (
        <>
          <Form.Group className="mb-3" controlId="add-mesh-file-control">
            <Form.Label>File</Form.Label>
            <Form.Control
              type="file"
              ref={fileInputRef}
              onChange={(event) => handleFileChange(event, setFormValidated)}
              multiple
              isInvalid={formValidated && !fileInputRef.current?.files.length}
            />
            {formValidated && !fileInputRef.current?.files.length && (
              <Form.Control.Feedback type="invalid">
                Please select a valid geometry file (.stl, .gdf).
              </Form.Control.Feedback>
            )}
          </Form.Group>
          <Form.Group className="mb-3" controlId="add-mesh-name-control">
            <Form.Label>Name</Form.Label>
            <Form.Control
              type="text"
              onChange={(evt) => handleNameChange(evt, setFormValidated)}
              value={meshName}
              ref={nameInputRef}
              required
              isInvalid={formValidated && !meshName}
            />
            {formValidated && !meshName && (
              <Form.Control.Feedback type="invalid">
                Please provide a name for the Mesh.
              </Form.Control.Feedback>
            )}
          </Form.Group>
          <Form.Group className="mb-3" controlId="select-mesh-type-control">
            <Form.Label>Select Mesh Type</Form.Label>
            <Form.Control
              as="select"
              value={meshType}
              aria-describedby={detection.typeSource === "detected" ? "select-mesh-type-control-source" : undefined}
              onChange={handleMeshTypeChange}
              required
              isInvalid={formValidated && !meshType}
            >
              <option value="">Select a Mesh Type</option>
              {MESH_TYPES.map((type) => (
                <option key={type} value={type}>{DATASET_TYPE_TO_NORMALIZED_STRING[type]}</option>
              ))}
            </Form.Control>
            {formValidated && !meshType && (
              <Form.Control.Feedback type="invalid">
                Please provide a type for the Mesh.
              </Form.Control.Feedback>
            )}
            {detection.typeSource === "detected" && (
              <DetectionHint testId="type-source" id="select-mesh-type-control-source">Detected from the files</DetectionHint>
            )}
          </Form.Group>
          <SrsField
            srid={spatial}
            source={detection.sridSource}
            from={detection.sridFrom}
            onChange={detection.onSridChosen}
          />
        </>
      )}
    </FormModal>
  );
};

AddMeshModal.propTypes = {
  defaultType: PropTypes.string,
  suggestedSrid: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onSubmit: PropTypes.func,
  onClose: PropTypes.func,
  show: PropTypes.bool,
};

export default AddMeshModal;
