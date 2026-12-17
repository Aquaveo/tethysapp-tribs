import { formatTick, formatValue } from "./formatValue";

it("writes a value with two decimals, and a small one with two significant digits", () => {
  expect(formatValue(4033.7)).toBe("4033.70");
  expect(formatValue(0)).toBe("0.00");
  expect(formatValue(0.00123)).toBe("0.0012");
  expect(formatValue(-67048400000)).toBe("-67048400000.00");
});

it.each([
  [-67048400000, "-67B"], // the minimum of a basin averaged evapotranspiration in Sonia's screenshot
  [-50286300000, "-50.3B"],
  [12345, "12.3K"],
  [10000, "10K"],
  [2500000, "2.5M"],
  [-1.23e14, "-123T"],
  [4.56e15, "4.56e+15"],
  [-1.7976931348623157e308, "-1.80e+308"],
  [Infinity, "Infinity"],
  [-Infinity, "-Infinity"],
])("writes the tick label of %s compactly", (value, label) => {
  expect(formatTick(value)).toBe(label);
});

it.each([
  [9999.99, "9999.99"],
  [-9999.99, "-9999.99"],
  [0, "0.00"],
  [0.00123, "0.0012"],
  [-0, "0.00"],
  [NaN, "NaN"],
])("writes the tick label of %s as any other value", (value, label) => {
  expect(formatTick(value)).toBe(label);
});
