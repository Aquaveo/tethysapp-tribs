import Form from "react-bootstrap/Form";
import PropTypes from "prop-types";

// Dark goldenrod: the hint stands out, and still reads on white (5.2:1)
const HINT_STYLE = { color: "#946200", fontWeight: 500 };

/**
 * The line under an add-dataset dialog's field saying where a value the user did not pick came from.
 */
function DetectionHint({ children, testId, id }) {
  return <Form.Text id={id} style={HINT_STYLE} data-testid={testId}>{children}</Form.Text>;
}

DetectionHint.propTypes = {
  children: PropTypes.node.isRequired,
  testId: PropTypes.string.isRequired,
  // For the field's aria-describedby, so a screen reader reads the hint with the field
  id: PropTypes.string,
};

export default DetectionHint;
