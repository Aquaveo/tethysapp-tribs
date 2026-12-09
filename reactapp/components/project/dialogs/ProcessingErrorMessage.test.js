import { render, screen } from "@testing-library/react";

import ProcessingErrorMessage from "./ProcessingErrorMessage";

const message = 'Failed to generate visualization for "Rain".';

it("Shows the reason under the message.", () => {
  render(<ProcessingErrorMessage message={message} details="not a supported file format" />);
  expect(screen.getByText(message)).toBeInTheDocument();
  expect(screen.getByTestId("processing-error-details")).toHaveTextContent("not a supported file format");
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
