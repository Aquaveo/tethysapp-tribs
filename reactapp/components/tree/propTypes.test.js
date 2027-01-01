import PropTypes from "prop-types";

import { dateOrString, matchesUUID } from "./propTypes";

const UUID = "0f4c3a52-6f1e-4a0b-9d57-2f2b0d7c9a11";

describe("matchesUUID", () => {
  it.each([UUID, null, undefined])("Accepts %p", (id) => {
    expect(matchesUUID({ id }, "id", "Thing")).toBeUndefined();
  });

  it("Accepts a prop that was not passed", () => {
    expect(matchesUUID({}, "id", "Thing")).toBeUndefined();
  });

  it.each(["not-a-uuid", "", 7])("Rejects %p", (id) => {
    const error = matchesUUID({ id }, "id", "Thing");

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(`Invalid prop id passed to Thing. Expected a valid UUID and got ${id}`);
  });

  describe("isRequired", () => {
    it("Accepts a UUID", () => {
      expect(matchesUUID.isRequired({ id: UUID }, "id", "Thing")).toBeUndefined();
    });

    it.each([null, undefined])("Rejects %p", (id) => {
      const error = matchesUUID.isRequired({ id }, "id", "Thing");

      expect(error.message).toBe(`The prop id is marked as required in Thing, but its value is ${id}.`);
    });

    it("Rejects a value that is not a UUID", () => {
      expect(matchesUUID.isRequired({ id: "not-a-uuid" }, "id", "Thing")).toBeInstanceOf(Error);
    });
  });
});

describe("dateOrString", () => {
  let consoleError;
  beforeEach(() => {
    PropTypes.resetWarningCache();
    consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
  });

  const check = (date_created) =>
    PropTypes.checkPropTypes({ date_created: dateOrString }, { date_created }, "prop", "Thing");

  it.each([
    ["a date as text", "2024-06-12T21:42:26.107876"],
    ["a Date", new Date("2024-06-12T21:42:26.107876")],
    ["no date", undefined],
  ])("Accepts %s", (_name, value) => {
    check(value);

    expect(consoleError).not.toHaveBeenCalled();
  });

  it("Rejects a number", () => {
    check(1718228546);

    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});
