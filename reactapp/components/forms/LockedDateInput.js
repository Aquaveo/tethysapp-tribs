import { useState } from "react";
import PropTypes from "prop-types";
import { Alert, Button, Col, Row } from "react-bootstrap";
import { useController } from "react-hook-form";
import { BsLockFill, BsUnlockFill, BsX } from "react-icons/bs";

import DateInput from "components/forms/DateInput";
import { inputPropTypes } from "components/forms/propTypes";

// A date that is read-only until the user unlocks it, past a warning. Once unlocked it can be changed or cleared.
// The lock at the right of the field shows the state and toggles it.
const LockedDateInput = ({ warning, ...props }) => {
  const [unlocked, setUnlocked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const { field } = useController({ name: props.name });
  const label = typeof props.label === "string" ? props.label : "date";
  const lockTitle = unlocked ? `Lock ${label}` : `Unlock ${label}`;

  const toggleLock = () => {
    if (unlocked) {
      setUnlocked(false);
    } else {
      // Unlocking goes through the warning; a second click on the lock takes the warning away again
      setConfirming(!confirming);
    }
  };

  // Boxes joined to the right end of the field, like the unit boxes of the number fields
  const boxClass = "input-group-text rounded-0 border-start-0 px-2";
  const buttons = (
    <>
      {unlocked && (
        <button
          type="button"
          className={boxClass}
          title={`Clear ${label}`}
          aria-label={`Clear ${label}`}
          disabled={!field.value}
          onClick={() => field.onChange(null)}
        >
          <BsX size="1.3em" />
        </button>
      )}
      <button
        type="button"
        className={`${boxClass} rounded-end ${unlocked ? "text-warning" : ""}`}
        title={lockTitle}
        aria-label={lockTitle}
        aria-pressed={unlocked}
        onClick={toggleLock}
      >
        {unlocked ? <BsUnlockFill /> : <BsLockFill />}
      </button>
    </>
  );

  return (
    <>
      <DateInput {...props} readOnly={!unlocked} addon={buttons} className="form-control rounded-0 rounded-start" />
      {confirming && (
        <Row className="mb-2">
          <Col sm={{ span: 9, offset: 3 }}>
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
          </Col>
        </Row>
      )}
    </>
  );
};

LockedDateInput.propTypes = {
  ...inputPropTypes,
  tooltip: PropTypes.string,
  warning: PropTypes.string.isRequired,
};

export default LockedDateInput;
