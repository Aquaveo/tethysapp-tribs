import { render, screen } from "@testing-library/react";

import ProcessingErrorMessage from "./ProcessingErrorMessage";

const message = 'Couldn\'t add "Rain": its files could not be read.';
const hint = "Check that each file is an ASCII grid (.asc) and that the spatial reference is right.";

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
