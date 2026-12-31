import { useContext, useEffect } from "react";
import PropTypes from "prop-types";
import Form from "react-bootstrap/Form";
import { useController } from "react-hook-form";
import { Row, Col } from "react-bootstrap";
import Select from "react-select";

import { inputPropTypes } from "components/forms/propTypes";
import ToolTip from "components/buttons/ToolTips";
import { ProjectObjectContext } from "react-tethys/context";

const SelectInput = ({ label, size = "sm", tooltip = "", options, ...props }) => {
  const inputId = props.id || props.name

  const { field, fieldState } = useController({ name: props.name });
  const { onChange: setFieldValue } = field;

  const {
    dataObject,
    setDataObject,
    projectObjectLocation,
    setProjectObjectLocation
  } = useContext(ProjectObjectContext);

  useEffect(() => {
    // This is only used with the FileSelect component: select the dataset uploaded with its + button.
    if (props.name !== projectObjectLocation || !dataObject) {
      return;
    }
    // Until the server has made the dataset it has no id, and one whose visualization failed never gets one.
    const [actionId, arrived] = Object.entries(dataObject).find(
      ([, data]) => data.objectLocation === projectObjectLocation && data.id
    ) ?? [];
    if (arrived) {
      setFieldValue(arrived.id);
      setProjectObjectLocation(null);
      // Used: a later upload to this field must not find it again
      setDataObject((prev) => {
        const { [actionId]: _used, ...rest } = prev;
        return rest;
      });
    }
  }, [dataObject, setDataObject, projectObjectLocation, props.name, setFieldValue, setProjectObjectLocation]);

  const handleChange = (selectedOption) => {
    setFieldValue(selectedOption.value);
  };

  // A field with no value (null from the server) shows the empty option, if there is one. The value is never
  // undefined: react-select would then show the option picked last, whatever the form holds.
  const selectedOption = options?.find((option) => option.value === (field.value ?? "")) ?? null;

  return (
    <Form.Group as={Row} controlId={inputId} className="mb-2">
      <Col
        sm={3}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "end",
          paddingRight: "unset"
        }}
      >
        <Form.Label style={{ marginBottom: "unset" }}>
          {label}
        </Form.Label>
        {tooltip && <ToolTip message={tooltip} keyName={props.id || props.name} />}
      </Col>
      <Col sm={9} data-testid={label}>
        <Select
          id={inputId}
          aria-label={label}
          {...field}
          {...props}
          options={options}
          value={selectedOption}
          size={size}
          isSearchable
          onChange={handleChange}
          isDisabled={props.readOnly}
          styles={{
            control: (styles, { isDisabled }) => ({
              ...styles,
              borderColor: isDisabled ? "rgb(206, 212, 218)" : "hsl(0, 0%, 80%)",
            }),
            valueContainer: (styles, { isDisabled }) => ({
              ...styles,
              backgroundColor: isDisabled ? "#e9ecef" : "default",
            }),
            singleValue: (styles, { isDisabled }) => ({
              ...styles,
              color: isDisabled ? "#212529" : "default",
            }),
            multiValue: (styles, { isDisabled }) => ({
              ...styles,
              color: isDisabled ? "#212529" : "default",
            }),
            indicatorsContainer: (styles, { isDisabled }) => ({
              ...styles,
              backgroundColor: isDisabled ? "#e9ecef" : "default",
            }),
            dropdownIndicator: (styles, { isDisabled }) => ({
              ...styles,
              color: isDisabled ? "#212529" : "default",
            })
          }}
        />
        <Form.Control.Feedback type="invalid">
          {fieldState.error?.message}
        </Form.Control.Feedback>
      </Col>
    </Form.Group>
  );
};

SelectInput.propTypes = {
  ...inputPropTypes,
  tooltip: PropTypes.string,
  options: PropTypes.arrayOf(
    PropTypes.shape({
      value: PropTypes.oneOfType(
        [PropTypes.string, PropTypes.number]
      ).isRequired,
      label: PropTypes.string.isRequired,
    })
  ).isRequired,
};

export default SelectInput;
