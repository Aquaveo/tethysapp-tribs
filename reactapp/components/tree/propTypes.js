import { DATASET_VIZ_TYPES } from "constants/GraphicsWindowConstants";
import { DATASET_TYPE_MAPS } from "constants/projectConstants";
import PropTypes from "prop-types";
import { validate as uuidValidate } from "uuid";

// An optional UUID: one that is absent (null or undefined) is not an error
export const matchesUUID = (props, propName, componentName) => {
  if (props[propName] != null && !uuidValidate(props[propName])) {
    return new Error(`Invalid prop ${propName} passed to ${componentName}. Expected a valid UUID and got ${props[propName]}`);
  }
};

matchesUUID.isRequired = (props, propName, componentName) => {
  if (props[propName] == null) {
    return new Error(
      `The prop ${propName} is marked as required in ${componentName}, but its value is ${props[propName]}.`
    );
  }
  return matchesUUID(props, propName, componentName);
};

// A date as the server sends it (text) or already made a Date
export const dateOrString = PropTypes.oneOfType([
  PropTypes.string,
  PropTypes.instanceOf(Date),
]);

const datasetProps = {
  id: matchesUUID.isRequired,
  attributes: PropTypes.object,
  name: PropTypes.string.isRequired,
  dataset_type: PropTypes.oneOf(Object.keys(DATASET_TYPE_MAPS)),
  created_by: PropTypes.string,
  date_created: PropTypes.oneOfType([
    PropTypes.string.isRequired,
    PropTypes.instanceOf(Date)
  ]),
  description: PropTypes.string,
  display_type_plural: PropTypes.string.isRequired,
  display_type_singular: PropTypes.string.isRequired,
  locked: PropTypes.bool.isRequired,
  public: PropTypes.bool.isRequired,
  slug: PropTypes.string.isRequired,
  status: PropTypes.string, // This can be null, so it's optional
  type: PropTypes.string.isRequired,
  organizations: PropTypes.oneOfType([
    PropTypes.arrayOf(
      PropTypes.shape({
        id: matchesUUID.isRequired,
        name: PropTypes.string.isRequired,
      })
    ),
    PropTypes.array,
  ]).isRequired,
  viz: PropTypes.shape({
    type: PropTypes.oneOf(Object.values(DATASET_VIZ_TYPES)),
    url: PropTypes.oneOfType([
      PropTypes.arrayOf(PropTypes.string),
      PropTypes.string,
    ]),
    legend: PropTypes.oneOfType([
      PropTypes.arrayOf(PropTypes.string),
      PropTypes.string,
    ]),
    layer: PropTypes.oneOfType([
      PropTypes.arrayOf(PropTypes.string),
      PropTypes.string,
    ]),
    center: PropTypes.arrayOf(PropTypes.number), // This will have 3 values: latitude, longitude and altitude
    extent: PropTypes.arrayOf(PropTypes.number), // This will be an array of 4 values, one for each corner of the boundary
    origin: PropTypes.arrayOf(PropTypes.number),
    env_str: PropTypes.oneOfType([
      PropTypes.object, // The keys to this object are dynamically created so this is as granular as it can get
      PropTypes.string,
    ]),
    // Basin output: the surface of the mesh as a glTF file, drawn in the basin's color (see CzmlLayers.js)
    surface: PropTypes.shape({
      url: PropTypes.string,
      origin: PropTypes.arrayOf(PropTypes.number), // longitude, latitude and height of the model's origin
    }),
    // Node and outlet output: why each file left out of the layer could not be read (one reason per file, naming it)
    warnings: PropTypes.arrayOf(PropTypes.string),
    // One entry per variable/layer (see lib/outputVariables.js); glTF mesh output adds the time steps of each
    // variable (see lib/meshTimeSeries.js), node/outlet/basin output the url of its values (lib/layerValues.js)
    variables: PropTypes.arrayOf(
      PropTypes.shape({
        name: PropTypes.string.isRequired, // raw layer key
        label: PropTypes.string, // friendly name; absent on datasets visualized before labels existed
        units: PropTypes.string, // display units (values, min/max and timeseries are in these); null for none
        tier: PropTypes.oneOf(["priority", "secondary"]), // null/absent: not tiered, always listed
        description: PropTypes.string,
        factor: PropTypes.number, // display value = file value * factor
        start: PropTypes.string, // ISO 8601 UTC; null for a static variable (bare mesh)
        end: PropTypes.string,
        step_hours: PropTypes.number,
        min: PropTypes.number, // value range the colors are scaled to over all time steps (absent on old datasets)
        max: PropTypes.number,
        timesteps: PropTypes.arrayOf(
          PropTypes.shape({
            hours: PropTypes.number, // hours since the simulation start; null for a static variable
            time: PropTypes.string,
            url: PropTypes.string.isRequired,
            legend: PropTypes.string,
          })
        ), // glTF only
        values: PropTypes.string, // value layers only: url of the variable's values file (see lib/layerValues.js)
      })
    ),
  }),
};

export const datasetPropTypes = PropTypes.shape({
  ...datasetProps
});

export const meshDatasetPropTypes = PropTypes.shape({
  ...datasetProps,
  datasets: PropTypes.arrayOf(PropTypes.shape({...datasetProps}))
});

export const modelControlDatasetPropTypes = PropTypes.shape({
  ...datasetProps,
  attributes: PropTypes.object.isRequired,
});
