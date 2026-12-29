import { useState } from "react";
import PropTypes from "prop-types";
import { Alert, Button, Col, Row } from "react-bootstrap";
import { useController } from "react-hook-form";

import DateInput from "components/forms/DateInput";
import { inputPropTypes } from "components/forms/propTypes";

// A date that is read-only until the user unlocks it, past a warning. Once unlocked it can be changed or cleared.
const LockedDateInput = ({ warning, ...props }) => {
  const [unlocked, setUnlocked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { field } = useController({ name: props.name });
  const label = typeof props.label === "string" ? props.label : "date";

  return (
    <>
      <DateInput {...props} readOnly={!unlocked} />
      <Row className="mb-2">
        <Col sm={{ span: 9, offset: 3 }}>
          {!unlocked && !confirming && (
            <Button variant="outline-secondary" size="sm" onClick={() => setConfirming(true)}>
              Unlock {label}
            </Button>
          )}
          {confirming && (
            <Alert variant="warning" className="mb-0">
              <p className="mb-2">{warning}</p>
              <Button
                variant="warning"
                size="sm"
                className="me-2"
                onClick={() => {
                  setUnlocked(true);
                  setConfirming(false);
                }}
              >
                Unlock anyway
              </Button>
              <Button variant="outline-secondary" size="sm" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </Alert>
          )}
          {unlocked && (
            <>
              <Button
                variant="outline-secondary"
                size="sm"
                className="me-2"
                disabled={!field.value}
                onClick={() => field.onChange(null)}
              >
                Clear {label}
              </Button>
              <Button variant="outline-secondary" size="sm" onClick={() => setUnlocked(false)}>
                Lock {label}
              </Button>
            </>
          )}
        </Col>
      </Row>
    </>
  );
};

LockedDateInput.propTypes = {
  ...inputPropTypes,
  tooltip: PropTypes.string,
  warning: PropTypes.string.isRequired,
};

export default LockedDateInput;
