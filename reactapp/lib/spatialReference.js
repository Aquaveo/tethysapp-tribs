/**
 * The spatial reference of an SRID, as the spatial reference dropdown lists it: `{ value: "26912", label:
 * "26912 NAD83 / UTM zone 12N (26912)" }`, or null when the SRID is unknown or cannot be looked up.
 *
 * Only an SRID of digits is looked up: the lookup puts it into SQL as it is.
 *
 * @param {string|number} srid - an EPSG code.
 * @returns {Promise<{value: string, label: string}|null>}
 */
export async function fetchSpatialReference(srid) {
  const id = String(srid ?? "");
  if (!/^\d+$/.test(id)) {
    return null;
  }
  try {
    const response = await fetch(`${process.env.TETHYS_APP_ROOT_URL}rest/spatial-reference/query/?id=${id}`);
    if (!response?.ok) {
      return null;
    }
    const { results } = await response.json();
    const found = results?.find((item) => String(item.id) === id);
    return found ? spatialReferenceOption(found) : null;
  } catch {
    return null;
  }
}

/** A result of the spatial reference query (`{ id, text }`) as an option of the dropdown. */
export const spatialReferenceOption = (item) => ({ value: item.id, label: `${item.text} (${item.id})` });
