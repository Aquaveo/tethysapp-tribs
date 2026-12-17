import { renderHook } from "@testing-library/react";

import useTypeOnOpen from "./useTypeOnOpen";

const renderOpenDialog = (props) =>
  renderHook(({ show, defaultType, setType }) => useTypeOnOpen(show, defaultType, setType), { initialProps: props });

it("sets the default type when the dialog opens", () => {
  const setType = jest.fn();
  const { rerender } = renderOpenDialog({ show: false, defaultType: "TRIBS_TIN", setType });
  expect(setType).not.toHaveBeenCalled();

  rerender({ show: true, defaultType: "TRIBS_TIN", setType });

  expect(setType).toHaveBeenCalledTimes(1);
  expect(setType).toHaveBeenCalledWith("TRIBS_TIN");
});

it("starts with no type when the dialog opens without a default", () => {
  const setType = jest.fn();
  renderOpenDialog({ show: true, defaultType: undefined, setType });
  expect(setType).toHaveBeenCalledWith("");
});

it("leaves the type alone while the dialog is open, and sets it again when it opens again", () => {
  const setType = jest.fn();
  const { rerender } = renderOpenDialog({ show: true, defaultType: "TRIBS_TIN", setType });
  // another default while it is open (the user may have picked a type since it opened)
  rerender({ show: true, defaultType: "RASTER_CONT_ASCII", setType });
  expect(setType).toHaveBeenCalledTimes(1);

  rerender({ show: false, defaultType: "RASTER_CONT_ASCII", setType });
  rerender({ show: true, defaultType: "RASTER_CONT_ASCII", setType });

  expect(setType).toHaveBeenCalledTimes(2);
  expect(setType).toHaveBeenLastCalledWith("RASTER_CONT_ASCII");
});
