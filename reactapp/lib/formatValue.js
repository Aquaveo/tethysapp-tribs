/** A value as the legends write it, with more digits for a small one that would read as 0.00. */
export const formatValue = (value) => (
  value !== 0 && Math.abs(value) < 0.01 ? value.toPrecision(2) : value.toFixed(2)
);
