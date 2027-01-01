import PropTypes from "prop-types";

import { ModelControlPropTypes } from "./ModelControlPropTypes";

// The server sends dates as text; Model Control is also given scenarios whose dates are already Date objects
const DATES = [
  ["text", "2026-12-31T07:40:15.000Z"],
  ["a Date", new Date("2026-12-31T07:40:15.000Z")],
];

describe("ModelControlPropTypes", () => {
  let consoleError;

  beforeEach(() => {
    PropTypes.resetWarningCache();
    consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  const check = (modelScenario) =>
    PropTypes.checkPropTypes({ modelScenario: ModelControlPropTypes }, { modelScenario }, "prop", "ModelControl");

  it.each(DATES)("Accepts a scenario whose date_created is %s", (_, date_created) => {
    check({ date_created });

    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each(DATES)("Accepts a realization whose date_created is %s", (_, date_created) => {
    check({ realizations: [{ date_created }] });

    expect(consoleError).not.toHaveBeenCalled();
  });

  const withStartDate = (STARTDATE) => ({ input_file: { run_parameters: { time_variables: { STARTDATE } } } });

  it.each(DATES)("Accepts a scenario whose STARTDATE is %s", (_, date) => {
    check(withStartDate(date));

    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each(DATES)("Accepts a realization whose STARTDATE is %s", (_, date) => {
    check({ realizations: [withStartDate(date)] });

    expect(consoleError).not.toHaveBeenCalled();
  });

  it("Rejects a date_created that is a number", () => {
    check({ date_created: 1798702815000 });

    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
