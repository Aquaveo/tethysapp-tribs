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
const GIS_TYPES = Object.keys(DATASET_TYPE_MAPS).filter((type) => DATASET_TYPE_MAPS[type] === DATASET_GROUPS.GIS);

const AddGISModal = ({ onSubmit, onClose, show = false, defaultType, suggestedSrid }) => {
  const [gisName, setGISName] = useState("");
  // The type and spatial reference the chosen files tell, unless the user (or a Model Control + button) set them
  const detection = useDatasetFileDetection({
    show, requestedType: defaultType, allowedTypes: GIS_TYPES, suggestedSrid,
  });
  const { type: gisType, srid: spatial } = detection;

  const nameInputRef = useRef();
  const fileInputRef = useRef();

  const resetFields = () => {
    setGISName("");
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
    if (!gisName) {
      setGISName(fileName);
    }

    // Set focus to name field
    nameInputRef.current.focus();
    setFormValidated(false);
  };

  const handleGISTypeChange = (event) => {
    event.preventDefault();
    detection.onTypeChosen(event.target.value);
  }

  const handleSubmit = (event) => {
    const files = fileInputRef.current.files
    onSubmit({
      name: gisName,
      data: event.target.result,
      files: files,
      type: gisType,
      srid: spatial,
    });

    // Close dialog
    handleClose();
  };

  const handleNameChange = (evt, setFormValidated) => {
    setGISName(evt.target.value);
    setFormValidated(true);
  };

  return (
    <FormModal
      title="Add GIS"
      submitButtonTitle="Add"
      show={show}
      onClose={handleClose}
      onReset={resetFields}
      onSubmit={handleSubmit}
    >
      {([formValidated, setFormValidated]) => (
        <>
          <Form.Group className="mb-3" controlId="add-gis-file-control">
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
          <Form.Group className="mb-3" controlId="add-gis-name-control">
            <Form.Label>Name</Form.Label>
            <Form.Control
              type="text"
              onChange={(evt) => handleNameChange(evt, setFormValidated)}
              value={gisName}
              ref={nameInputRef}
              required
              isInvalid={formValidated && !gisName}
            />
            {formValidated && !gisName && (
              <Form.Control.Feedback type="invalid">
                Please provide a name for the GIS Dataset.
              </Form.Control.Feedback>
            )}
          </Form.Group>
          <Form.Group className="mb-3" controlId="select-gis-type-control">
            <Form.Label>Select GIS Type</Form.Label>
            <Form.Control
              as="select"
              value={gisType}
              aria-describedby={detection.typeSource === "detected" ? "select-gis-type-control-source" : undefined}
              onChange={handleGISTypeChange}
              required
              isInvalid={formValidated && !gisType}
            >
              <option value="">Select a GIS Type</option>
              {GIS_TYPES.map((type) => (
                <option key={type} value={type}>{DATASET_TYPE_TO_NORMALIZED_STRING[type]}</option>
              ))}
            </Form.Control>
            {formValidated && !gisType && (
              <Form.Control.Feedback type="invalid">
                Please provide a type for the GIS Dataset.
              </Form.Control.Feedback>
            )}
            {detection.typeSource === "detected" && (
              <DetectionHint testId="type-source" id="select-gis-type-control-source">Detected from the files</DetectionHint>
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

AddGISModal.propTypes = {
  defaultType: PropTypes.string,
  suggestedSrid: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onSubmit: PropTypes.func,
  onClose: PropTypes.func,
  show: PropTypes.bool,
};

export default AddGISModal;
