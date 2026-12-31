// tRIBS dates have no time zone: STARTDATE is compared with the times in the rain and weather files as written.
// JSON turns a Date into its UTC time ("...Z"), which for a user in Arizona moves a start of 00:00 to 07:00. These
// helpers send the time the user sees, with no zone, which is also the form the backend sends dates in.

const pad = (n, width = 2) => String(n).padStart(width, "0");

/** "YYYY-MM-DDTHH:mm:ss" of a Date as the browser shows it, or null for an invalid Date. */
export function wallClockString(date) {
  if (Number.isNaN(date.getTime())) return null;
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

const isPlainObject = (value) => {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * A copy of a value in which every Date, at any depth of its plain objects and arrays, is its wall clock string.
 * Any other object, such as a File, is passed on as it is.
 */
export function withWallClockDates(value) {
  if (value instanceof Date) return wallClockString(value);
  if (Array.isArray(value)) return value.map(withWallClockDates);
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, withWallClockDates(v)]));
  }
  return value;
}
