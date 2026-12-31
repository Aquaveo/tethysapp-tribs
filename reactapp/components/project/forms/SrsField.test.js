import { render, screen } from "@testing-library/react";

import SrsField from "./SrsField";

jest.mock("./SpatialDropdown", () => {
  // eslint-disable-next-line react/prop-types
  const SpatialDropdown = ({ select }) => <div data-testid="dropdown">{select}</div>;
  return SpatialDropdown;
});

it.each([
  ["detected", "payson.prj", "Detected from file (payson.prj)"],
  ["suggested", null, "Suggested: most used in this project. Not read from the file."],
])("says where a %s spatial reference came from", (source, from, hint) => {
  render(<SrsField srid="26912" source={source} from={from} onChange={() => {}} />);

  expect(screen.getByTestId("srs-source")).toHaveTextContent(hint);
  expect(screen.getByTestId("dropdown")).toHaveTextContent("26912");
});

it.each([["user"], [null]])("says nothing of a spatial reference from %p", (source) => {
  render(<SrsField srid="26912" source={source} onChange={() => {}} />);

  expect(screen.queryByTestId("srs-source")).toBeNull();
});
