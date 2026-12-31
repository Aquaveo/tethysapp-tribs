import { ModelControlInitialValues } from "constants/ModelControlInitial";
import modelControlSchema from "constants/ModelControlValidation";

const scenarioWithStartDate = (startDate) => ({
  id: "scenario-1",
  date_created: "2026-12-01T00:00:00",
  input_file: {
    file_name: "CF01.in",
    run_parameters: { time_variables: { STARTDATE: startDate, RUNTIME: 24 } },
  },
});

describe("ModelControlInitialValues STARTDATE", () => {
  it("Keeps a blank STARTDATE blank instead of using the current time", () => {
    const values = ModelControlInitialValues(scenarioWithStartDate(null));

    expect(values.input_file.run_parameters.time_variables.STARTDATE).toBeNull();
  });

  it("Parses a STARTDATE that is set", () => {
    const values = ModelControlInitialValues(scenarioWithStartDate("2021-07-20T00:00:00"));

    expect(values.input_file.run_parameters.time_variables.STARTDATE).toEqual(new Date("2021-07-20T00:00:00"));
  });
});

describe("modelControlSchema STARTDATE", () => {
  it("Accepts a blank STARTDATE", () => {
    const schema = modelControlSchema.pick(["input_file"]);

    expect(
      schema.isValidSync({ input_file: { run_parameters: { time_variables: { STARTDATE: null } } } })
    ).toBe(true);
  });
});
