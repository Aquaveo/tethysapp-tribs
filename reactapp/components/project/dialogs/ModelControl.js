import { useState, useEffect } from 'react';
import styled from 'styled-components';
import PropTypes from "prop-types";
import { Col, Form, Row } from "react-bootstrap";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import Tab from 'react-bootstrap/Tab';
import Tabs from 'react-bootstrap/Tabs';

import FormSheet from "components/dialogs/FormSheet";
import modelControlSchema from '../../../constants/ModelControlValidation';
import { ModelControlInitialValues } from '../../../constants/ModelControlInitial';
import { ModelControlPropTypes } from '../../../constants/ModelControlPropTypes';
import VerticalTabs from 'components/buttons/VerticalTabs';
import { getCapitalizedKey, getKeyNames, groupByIdAndType, TabContent } from './TabContent';
import { modelControlDatasetPropTypes } from 'components/tree/propTypes';
import { NON_RENDER_KEYS } from 'constants/ModelControlConstants';
import SpatialDropdown from '../forms/SpatialDropdown';
import { withWallClockDates } from 'lib/wallClockDates';

const StyledTabs = styled(Tabs)`
  position: sticky;
  top: 0;
  background-color: #fff;
  z-index: 5;
  padding-top: 1rem;
  & > * {
    & :hover {
      color: #000;
      background-color: var(--app-secondary-color);
    }
    & > * {
      color: #000;
      &.active,
      &.show {
        color: #fff !important;
        background-color: var(--app-primary-color) !important;
      }
    }
  }
`;

const TIN_PATH = "input_file.files_and_pathnames.mesh_generation.INPUTDATAFILE.resource_id";

export const ScenarioSridField = ({ datasets, readOnly }) => {
  const { control } = useFormContext();
  const srid = useWatch({ control, name: "attributes.srid" });
  const tinId = useWatch({ control, name: TIN_PATH });
  // Datasets are serialized with srid at the top level, not in attributes.
  const tinSrid = datasets?.find((dataset) => dataset.id === tinId)?.srid;
  const mismatch = srid && tinSrid && String(srid) !== String(tinSrid);

  // A read-only realization may have no SRID of its own; an empty disabled field would only mislead.
  if (readOnly && !srid) {
    return null;
  }

  return (
    // Above the sticky tabs (z-index 5), or they cover the dropdown's options.
    <Form.Group as={Row} className="pt-3 position-relative" style={{ zIndex: 6 }} controlId="scenario-srid">
      <Form.Label column sm={3}>Spatial Reference System</Form.Label>
      <Col sm={6}>
        <Controller
          name="attributes.srid"
          control={control}
          render={({ field }) => (
            <SpatialDropdown
              select={field.value ?? ""}
              onSelect={(option) => field.onChange(String(option.value))}
              isDisabled={readOnly}
            />
          )}
        />
        {mismatch && (
          <Form.Text className="text-warning">
            The TIN uses EPSG:{tinSrid}. Simulation output will be placed using EPSG:{srid}.
          </Form.Text>
        )}
      </Col>
    </Form.Group>
  );
};

ScenarioSridField.propTypes = {
  datasets: PropTypes.arrayOf(modelControlDatasetPropTypes),
  readOnly: PropTypes.bool,
};

const ModelControl = ({
  modelScenario: ms,
  datasets,
  onClose,
  updateScenario,
  show,
  readOnly = false,
  ...props
}) => {
  const handleClose = () => {
    onClose && onClose();
  };

  const handleSubmit = (values) => {
    // Dates go as the time the user sees, with no time zone (see lib/wallClockDates)
    updateScenario(withWallClockDates(values))
  };

  const initialValues = ModelControlInitialValues(ms);
  const [dataset_types_map, setDatasetTypesMap] = useState(groupByIdAndType(datasets));

  useEffect(() => {
    setDatasetTypesMap(groupByIdAndType(datasets));
  }, [datasets]);

  return (
    <FormSheet
      title="Model Control"
      show={show}
      initialValues={initialValues}
      validationSchema={modelControlSchema}
      onClose={handleClose}
      onSubmit={handleSubmit}
      {...props}
    >
      {() => (
        <>
          <ScenarioSridField datasets={datasets} readOnly={readOnly} />
          <StyledTabs
            defaultActiveKey="run_parameters"
            id="file-tabs"
            className="mb-3"
          >
            {Object.entries(initialValues.input_file)
              .filter(([key, value]) => typeof value === 'object')
              .map(([keyName, keysWithObjects], i) => {
                const allValuesAreObjects = Object.values(keysWithObjects).every(value => typeof value === 'object');
                const doNotRenderInput = NON_RENDER_KEYS.includes(keyName);

                if (doNotRenderInput) {
                  return null;
                }

                return(
                  <Tab key={i} eventKey={keyName} title={getCapitalizedKey(keyName)}>
                    {allValuesAreObjects ? (
                      <VerticalTabs tabNames={getKeyNames(initialValues.input_file[keyName])}>
                        {TabContent(
                          keysWithObjects,
                          initialValues.input_file[keyName],
                          keyName,
                          datasets,
                          dataset_types_map,
                          readOnly,
                        )}
                      </VerticalTabs>
                    ) :
                      <Row>
                        <Col sm={2} />
                        <Col sm={10}>
                          <Row>
                            <Col sm={3} />
                            <Col sm={9} >
                              <h5>{getCapitalizedKey(keyName)}</h5>
                            </Col>
                          </Row>
                          {TabContent(
                            keysWithObjects,
                            initialValues.input_file[keyName],
                            keyName,
                            datasets,
                            dataset_types_map,
                            readOnly,
                          )}
                        </Col>
                      </Row>
                    }
                  </Tab>
                )
            })}
          </StyledTabs>
        </>
      )}
    </FormSheet>
  );
};

ModelControl.propTypes = {
  modelScenario: ModelControlPropTypes,
  datasets: PropTypes.arrayOf(
    modelControlDatasetPropTypes,
  ),
  updateScenario: PropTypes.func,
  onClose: PropTypes.func,
  show: PropTypes.bool,
  readOnly: PropTypes.bool,
};

export default ModelControl;
