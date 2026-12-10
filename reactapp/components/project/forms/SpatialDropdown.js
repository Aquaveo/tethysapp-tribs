import { debounce } from "lodash";
import PropTypes from "prop-types";
import { useCallback, useEffect, useMemo, useState } from "react";
import AsyncSelect from 'react-select';

function SpatialDropdown({ onSelect, select, isDisabled = false }) {
  const [isLoading, setIsLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [referenceOptions, setReferenceOptions] = useState([])
  const TETHYS_ROOT_URL = process.env.TETHYS_APP_ROOT_URL;
  
  const fetchSpatialRefs = useCallback(async (value) => {
    const url = TETHYS_ROOT_URL + `rest/spatial-reference/query/?q=${value}`;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Network response was not ok');
      }
      const { results } = await response.json();
      const formattedResults = results.map(item => ({
        value: item.id,
        label: `${item.text} (${item.id})`
      }))

      setReferenceOptions(formattedResults);
      setIsLoading(false);
    } catch (error) {
      console.error('Error fetching spatial references:', error);
      setReferenceOptions([]);
    }
  }, [TETHYS_ROOT_URL]);

  const debouncedFetchSpatialRefs = useMemo(() => {
    return debounce(fetchSpatialRefs, 500);
  }, [fetchSpatialRefs]);

  useEffect(() => {
    if (query && query.length >= 2) {
      setIsLoading(true);
      debouncedFetchSpatialRefs(query);
    }
  }, [query, debouncedFetchSpatialRefs])

  return (
    <AsyncSelect
      cacheOptions
      // Until a search returns the selected SRID, show its code so a saved value is still visible.
      value={
        referenceOptions.find(option => String(option.value) === String(select))
          ?? (select ? { value: select, label: `EPSG:${select}` } : null)
      }
      options={referenceOptions}
      placeholder="Select a Spatial Reference..."
      onInputChange={(value) => setQuery(value)}
      onChange={onSelect}
      isLoading={isLoading}
      isDisabled={isDisabled}
      noOptionsMessage={
        ({inputValue}) => !inputValue
          ? "Please enter 2 or more characters"
          : "No spatial reference system found"
      }
    />
  );
}

SpatialDropdown.propTypes = {
  onSelect: PropTypes.func,
  select: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  isDisabled: PropTypes.bool,
};

export default SpatialDropdown;