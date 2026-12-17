import { render, screen } from "@testing-library/react";

import ProcessingErrorMessage from "./ProcessingErrorMessage";

const message = 'Couldn\'t add "Rain": its map layer could not be made.';
const hint = "Check that each file is an ESRI ASCII grid and that the spatial reference is correct.";

it("Shows the hint under the message.", () => {
  render(<ProcessingErrorMessage message={message} details={hint} />);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(screen.getByTestId("processing-error-details")).toHaveTextContent(hint);
});

it.each([
  ["no details", undefined],
  ["empty details", "  "],
  ["details that are not text", { errors: [] }],
])("Shows the message alone with %s.", (_, details) => {
  render(<ProcessingErrorMessage message={message} details={details} />);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(screen.queryByTestId("processing-error-details")).not.toBeInTheDocument();
});
