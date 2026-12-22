import Form from "react-bootstrap/Form";
import PropTypes from "prop-types";

import DetectionHint from "./DetectionHint";
import SpatialDropdown from "./SpatialDropdown";

/**
 * The spatial reference field of an add-dataset dialog, with a line saying where a value it did not get from the user
 * came from: read from one of the files, or suggested from the project's other datasets. The user can pick another
 * spatial reference or clear it (onChange gets "").
 */
function SrsField({ srid, source = null, from = null, onChange }) {
  let hint = null;
  if (source === "detected") {
    hint = from ? `Detected from file (${from})` : "Detected from the files";
  } else if (source === "suggested") {
    hint = "Suggested: most used in this project. Not read from the file.";
  }
  return (
    <Form.Group className="mb-3" controlId="spatial-reference-system-control">
      <Form.Label>Spatial Reference System</Form.Label>
      <SpatialDropdown onSelect={(option) => onChange(option?.value ?? "")} select={srid} isClearable />
      {hint && <DetectionHint testId="srs-source">{hint}</DetectionHint>}
    </Form.Group>
  );
}

SrsField.propTypes = {
  srid: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  source: PropTypes.oneOf([null, "user", "detected", "suggested"]),
  from: PropTypes.string,
  onChange: PropTypes.func.isRequired,
};

export default SrsField;
