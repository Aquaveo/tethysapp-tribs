/** A value as the legends write it, with more digits for a small one that would read as 0.00. */
export const formatValue = (value) => (
  value !== 0 && Math.abs(value) < 0.01 ? value.toPrecision(2) : value.toFixed(2)
);

// From here a tick label is written compactly: five labels share the width of the color bar
const COMPACT_FROM = 10000;
// From here the compact suffixes run out (1000T): the exponent is written instead
const EXPONENT_FROM = 1e15;
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/**
 * A value as the labels under a color bar write it: as formatValue, and with three significant digits and a
 * K / M / B / T suffix (or an exponent) from ten thousand, so that a large value stays a few characters wide and
 * the labels do not run into each other ("-67B" for -67,048,400,000). The value of a selected feature is written in
 * full (formatValue).
 */
export const formatTick = (value) => {
  const size = Math.abs(value);
  if (size >= EXPONENT_FROM) {
    return value.toPrecision(3);
  }
  return size >= COMPACT_FROM ? COMPACT.format(value) : formatValue(value);
};
