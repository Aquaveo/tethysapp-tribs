import { debounce } from "lodash";
import PropTypes from "prop-types";
import { useCallback, useEffect, useMemo, useState } from "react";
import AsyncSelect from 'react-select';

import { fetchSpatialReference, spatialReferenceOption } from "lib/spatialReference";

function SpatialDropdown({ onSelect, select, isDisabled = false, isClearable = false }) {
  const [isLoading, setIsLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [referenceOptions, setReferenceOptions] = useState([])
  // The option of the selected SRID, looked up when it was set from outside (a saved, detected or suggested one)
  const [selectedOption, setSelectedOption] = useState(null);
  const TETHYS_ROOT_URL = process.env.TETHYS_APP_ROOT_URL;
  
  const fetchSpatialRefs = useCallback(async (value) => {
    const url = TETHYS_ROOT_URL + `rest/spatial-reference/query/?q=${encodeURIComponent(value)}`;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error('Network response was not ok');
      }
      const { results } = await response.json();
      const formattedResults = results.map(spatialReferenceOption)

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

  useEffect(() => {
    let current = true;
    setSelectedOption(null);
    if (select) {
      fetchSpatialReference(select).then((option) => current && setSelectedOption(option));
    }
    return () => { current = false; };
  }, [select]);

  return (
    <AsyncSelect
      cacheOptions
      // The selected SRID by its name once looked up, and by its code until then (or when it is not known)
      value={
        referenceOptions.find(option => String(option.value) === String(select))
          ?? (selectedOption && String(selectedOption.value) === String(select) ? selectedOption : null)
          ?? (select ? { value: select, label: `EPSG:${select}` } : null)
      }
      options={referenceOptions}
      placeholder="Select a Spatial Reference..."
      onInputChange={(value) => setQuery(value)}
      onChange={onSelect}
      isLoading={isLoading}
      isDisabled={isDisabled}
      // A clearable dropdown calls onSelect with null when cleared
      isClearable={isClearable}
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
  isClearable: PropTypes.bool,
};

export default SpatialDropdown;