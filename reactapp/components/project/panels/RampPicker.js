import PropTypes from "prop-types";
import React from "react";
import Dropdown from "react-bootstrap/Dropdown";
import Form from "react-bootstrap/Form";
import { BsCheck, BsChevronDown } from "react-icons/bs";

import { rampStops } from "lib/colorRamps";

/** A ramp as its menu entry shows it: a swatch of its gradient in front of its label. */
const RampLabel = ({ value, label }) => {
  const stops = rampStops(value, 8);
  const background = `linear-gradient(to right, ${stops.map((stop) => `${stop.color} ${stop.offset * 100}%`).join(", ")})`;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
      <span
        aria-hidden
        style={{ display: "inline-block", width: "2.5rem", height: "0.9rem", background, border: "1px solid #999" }}
      />
      {label}
    </span>
  );
};

RampLabel.propTypes = {
  value: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
};

/** The small button beside the bar: sets its own classes, so Bootstrap's "dropdown-toggle" caret is not drawn too. */
const PickerToggle = React.forwardRef(({ onClick, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    onClick={(event) => {
      event.preventDefault();
      onClick(event);
    }}
    {...props}
    className="btn btn-sm btn-outline-secondary"
    style={{ padding: "0 0.3rem", lineHeight: 1, minHeight: "1.4rem" }}
  >
    {children}
  </button>
));
PickerToggle.displayName = "PickerToggle";
PickerToggle.propTypes = { onClick: PropTypes.func, children: PropTypes.node };

/**
 * The picker of a layer's color ramp: a small button with a caret, standing beside the legend's bar, that opens a
 * menu of the ramps (`options`, as lib/colorRamps `rampOptions` gives them) with the one in use (`value`) checked.
 * Choosing one calls `onChange(name)` and closes the menu.
 *
 * A layer with a color scale has "Reverse" as the menu's first row (`reversed`, `onReversedChange(boolean)`); the
 * menu stays open when it is switched, so the bar can be seen turning round. The menu is positioned against the
 * viewport, so that the side panel it is in does not clip it, and mounted from the start (`renderOnMount`):
 * mounted only as it opens, it is placed at the top of the window the first time, away from its button. Arrow
 * keys move through the ramps; "Reverse" is reached by Tab.
 */
const RampPicker = ({ id, options, value, onChange, reversed, onReversedChange }) => (
  <Dropdown align="end">
    <Dropdown.Toggle as={PickerToggle} id={id} title="Change color ramp" aria-label="Change color ramp" aria-haspopup="menu">
      <BsChevronDown aria-hidden size="0.8em" />
    </Dropdown.Toggle>
    <Dropdown.Menu role="menu" popperConfig={{ strategy: "fixed" }} renderOnMount style={{ zIndex: 2000 }}>
      {onReversedChange && (
        <>
          <div className="px-3 py-1">
            <Form.Check
              type="switch"
              id={`${id}-reversed`}
              label="Reverse"
              checked={Boolean(reversed)}
              onChange={(event) => onReversedChange(event.target.checked)}
            />
          </div>
          <Dropdown.Divider />
        </>
      )}
      {options.map((option) => {
        const current = option.value === value;
        return (
          <Dropdown.Item
            key={option.value}
            as="button"
            type="button"
            role="menuitemradio"
            aria-checked={current}
            className="d-flex align-items-center gap-1"
            onClick={() => onChange(option.value)}
          >
            <span aria-hidden style={{ display: "inline-flex", width: "1.1em" }}>{current && <BsCheck />}</span>
            <RampLabel value={option.value} label={option.label} />
          </Dropdown.Item>
        );
      })}
    </Dropdown.Menu>
  </Dropdown>
);

RampPicker.propTypes = {
  id: PropTypes.string.isRequired,
  options: PropTypes.arrayOf(PropTypes.shape({ value: PropTypes.string, label: PropTypes.string })).isRequired, // lib/colorRamps rampOptions
  value: PropTypes.string, // the name of the ramp in use
  onChange: PropTypes.func.isRequired,
  reversed: PropTypes.bool,
  onReversedChange: PropTypes.func, // without it the menu has no "Reverse" row
};

export default RampPicker;
