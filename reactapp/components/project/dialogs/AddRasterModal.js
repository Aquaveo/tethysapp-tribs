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
const RASTER_TYPES = Object.keys(DATASET_TYPE_MAPS).filter((type) => DATASET_TYPE_MAPS[type] === DATASET_GROUPS.RASTER);

const AddRasterModal = ({ onSubmit, onClose, show = false, defaultType, suggestedSrid }) => {
  const [rasterName, setRasterName] = useState("");
  // The type and spatial reference the chosen files tell, unless the user (or a Model Control + button) set them
  const detection = useDatasetFileDetection({
    show, requestedType: defaultType, allowedTypes: RASTER_TYPES, suggestedSrid,
  });
  const { type: rasterType, srid: spatial } = detection;

  const nameInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const resetFields = () => {
    setRasterName("");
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
    if (!rasterName) {
      setRasterName(fileName);
    }

    // Set focus to name field
    nameInputRef.current.focus();
    setFormValidated(false);
  };

  const handleRasterTypeChange = (event) => {
    event.preventDefault();
    detection.onTypeChosen(event.target.value);
  }

  const handleSubmit = (event) => {
    const files = fileInputRef.current.files
    onSubmit({
      name: rasterName,
      data: event.target.result,
      files: files,
      type: rasterType,
      srid: spatial,
    });

    // Close dialog
    handleClose();
  };

  const handleNameChange = (evt, setFormValidated) => {
    setRasterName(evt.target.value);
    setFormValidated(true);
  };

  return (
    <FormModal
      title="Add Raster"
      submitButtonTitle="Add"
      show={show}
      onClose={handleClose}
      onReset={resetFields}
      onSubmit={handleSubmit}
    >
      {([formValidated, setFormValidated]) => (
        <>
          <Form.Group className="mb-3" controlId="add-raster-file-control">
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
          <Form.Group className="mb-3" controlId="add-raster-name-control">
            <Form.Label>Name</Form.Label>
            <Form.Control
              type="text"
              onChange={(event) => handleNameChange(event, setFormValidated)}
              value={rasterName}
              ref={nameInputRef}
              required
              isInvalid={formValidated && !rasterName}
            />
            {formValidated && !rasterName && (
              <Form.Control.Feedback type="invalid">
                Please provide a name for the Raster.
              </Form.Control.Feedback>
            )}
          </Form.Group>
          <Form.Group className="mb-3" controlId="select-raster-type-control">
            <Form.Label>Select Raster Type</Form.Label>
            <Form.Control
              as="select"
              value={rasterType}
              aria-describedby={detection.typeSource === "detected" ? "select-raster-type-control-source" : undefined}
              onChange={handleRasterTypeChange}
              required
              isInvalid={formValidated && !rasterType}
            >
              <option value="">Select a Raster Type</option>
              {RASTER_TYPES.map((type) => (
                <option key={type} value={type}>{DATASET_TYPE_TO_NORMALIZED_STRING[type]}</option>
              ))}
            </Form.Control>
            {formValidated && !rasterType && (
              <Form.Control.Feedback type="invalid">
                Please provide a type for the Raster.
              </Form.Control.Feedback>
            )}
            {detection.typeSource === "detected" && (
              <DetectionHint testId="type-source" id="select-raster-type-control-source">Detected from the files</DetectionHint>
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

AddRasterModal.propTypes = {
  defaultType: PropTypes.string,
  suggestedSrid: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onSubmit: PropTypes.func,
  onClose: PropTypes.func,
  show: PropTypes.bool,
};

export default AddRasterModal;
