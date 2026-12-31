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
const DATASET_TYPES = Object.keys(DATASET_TYPE_MAPS).filter((type) => DATASET_TYPE_MAPS[type] !== DATASET_GROUPS.OUTPUT);

const AddGenericDatasetModal = ({ onSubmit, onClose, show = false, defaultType, suggestedSrid }) => {
  const [datasetName, setDatasetName] = useState("");
  // The type and spatial reference the chosen files tell, unless the user (or a Model Control + button) set them
  const detection = useDatasetFileDetection({
    show, requestedType: defaultType, allowedTypes: DATASET_TYPES, suggestedSrid,
  });
  const { type: datasetType, srid: spatial } = detection;

  const nameInputRef = useRef();
  const fileInputRef = useRef();

  const resetFields = () => {
    setDatasetName("");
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
    if (!datasetName) {
      setDatasetName(fileName);
    }

    // Set focus to name field
    nameInputRef.current.focus();
    setFormValidated(false);
  };

  const handleDatasetTypeChange = (event) => {
    event.preventDefault();
    detection.onTypeChosen(event.target.value);
  }

  const handleSubmit = (event) => {
    const files = fileInputRef.current.files
    onSubmit({
      name: datasetName,
      data: event.target.result,
      files: files,
      type: datasetType,
      srid: spatial,
    });

    // Close dialog
    handleClose();
  };

  const handleNameChange = (evt, setFormValidated) => {
    setDatasetName(evt.target.value);
    setFormValidated(true);
  };

  return (
    <FormModal
      title="Add Dataset"
      submitButtonTitle="Add"
      show={show}
      onClose={handleClose}
      onReset={resetFields}
      onSubmit={handleSubmit}
    >
      {([formValidated, setFormValidated]) => (
        <>
          <Form.Group className="mb-3" controlId="add-dataset-file-control">
            <Form.Label>File</Form.Label>
            <Form.Control
              type="file"
              // accept=".stl,.gdf"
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
          <Form.Group className="mb-3" controlId="add-dataset-name-control">
            <Form.Label>Name</Form.Label>
            <Form.Control
              type="text"
              onChange={(evt) => handleNameChange(evt, setFormValidated)}
              value={datasetName}
              ref={nameInputRef}
              required
              isInvalid={formValidated && !datasetName}
            />
            {formValidated && !datasetName && (
              <Form.Control.Feedback type="invalid">
                Please provide a name for the Dataset.
              </Form.Control.Feedback>
            )}
          </Form.Group>
          <Form.Group className="mb-3" controlId="select-dataset-type-control">
            <Form.Label>Select Dataset Type</Form.Label>
            <Form.Control
              as="select"
              value={datasetType}
              aria-describedby={detection.typeSource === "detected" ? "select-dataset-type-control-source" : undefined}
              onChange={handleDatasetTypeChange}
              required
              isInvalid={formValidated && !datasetType}
            >
              <option value="">Select a Dataset Type</option>
              {DATASET_TYPES.map((type) => (
                <option key={type} value={type}>{DATASET_TYPE_TO_NORMALIZED_STRING[type]}</option>
              ))}
            </Form.Control>
            {formValidated && !datasetType && (
              <Form.Control.Feedback type="invalid">
                Please provide a type for the Dataset.
              </Form.Control.Feedback>
            )}
            {detection.typeSource === "detected" && (
              <DetectionHint testId="type-source" id="select-dataset-type-control-source">Detected from the files</DetectionHint>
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

AddGenericDatasetModal.propTypes = {
  defaultType: PropTypes.string,
  suggestedSrid: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onSubmit: PropTypes.func,
  onClose: PropTypes.func,
  show: PropTypes.bool,
};

export default AddGenericDatasetModal;
