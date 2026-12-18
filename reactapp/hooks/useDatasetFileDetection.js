import { useCallback, useContext, useEffect, useReducer, useRef } from "react";
import { AppContext } from "react-tethys/context";

import { isSpatialDatasetType } from "constants/projectConstants";
import { detectDatasetType } from "lib/datasetDetection/detectDatasetType";
import { detectSrs } from "lib/datasetDetection/detectSrs";
import { probeFiles } from "lib/datasetDetection/probeFiles";

/*
 * Where a field's value came from:
 * - "user": picked in the dialog. Never changed but by the user.
 * - "requested": the type a Model Control + button opened the dialog for. Never changed but by the user.
 * - "detected": read from the chosen files.
 * - "suggested": the spatial reference most of the project's datasets have, for files that name none.
 * - null: not set.
 */
const EMPTY = { type: "", typeSource: null, srid: "", sridSource: null, sridFrom: null };

// A field keeps a value the user (or the + button) gave it; any other value is the files', and goes with them
const isKept = (source) => source === "user" || source === "requested";

function reducer(state, action) {
  switch (action.type) {
    case "open":
      return { ...EMPTY, type: action.requested ?? "", typeSource: action.requested ? "requested" : null };
    case "chooseType": {
      const next = { ...state, type: action.value, typeSource: action.value ? "user" : null };
      // The project's usual spatial reference is suggested for spatial types only
      if (state.sridSource === "suggested" && action.value && !isSpatialDatasetType(action.value)) {
        Object.assign(next, { srid: "", sridSource: null, sridFrom: null });
      }
      return next;
    }
    case "chooseSrid":
      return { ...state, srid: action.value, sridSource: action.value ? "user" : null, sridFrom: null };
    case "detected": {
      const next = { ...state };
      if (!isKept(state.typeSource)) {
        Object.assign(next, action.typeDetected
          ? { type: action.typeDetected, typeSource: "detected" } : { type: "", typeSource: null });
      }
      if (!isKept(state.sridSource)) {
        const type = next.type;
        const suggest = action.suggestedSrid && (!type || isSpatialDatasetType(type));
        if (action.srs) {
          Object.assign(next, { srid: action.srs.srid, sridSource: "detected", sridFrom: action.srs.from });
        } else if (suggest) {
          Object.assign(next, { srid: String(action.suggestedSrid), sridSource: "suggested", sridFrom: null });
        } else {
          Object.assign(next, { srid: "", sridSource: null, sridFrom: null });
        }
      }
      return next;
    }
    case "reset":
      return EMPTY;
    default:
      return state;
  }
}

/**
 * The type and spatial reference fields of an add-dataset dialog, filled in from the files the user chooses.
 *
 * When the dialog opens, the type is the one a Model Control + button asked for (requestedType), or none. When files
 * are chosen, the type is set if exactly one of the dialog's types fits them, and the spatial reference if the files
 * name one; otherwise the project's usual spatial reference is suggested (spatial types only). A value the user
 * picked, or the requested type, is never replaced. Detection that fails leaves the fields as the user can fill them.
 *
 * @param {object} options
 * @param {boolean} options.show - whether the dialog is open.
 * @param {string} [options.requestedType] - the type the dialog was opened for.
 * @param {string[]} options.allowedTypes - the types the dialog offers.
 * @param {string|number} [options.suggestedSrid] - the project's usual spatial reference.
 * @param {boolean} [options.detectSrid=true] - false for a dialog without a spatial reference field.
 * @returns {{type: string, typeSource: ?string, srid: string, sridSource: ?string, sridFrom: ?string,
 *   onFilesSelected: function(FileList|File[]): Promise<void>, onTypeChosen: function(string): void,
 *   onSridChosen: function(string): void, reset: function(): void}}
 */
export default function useDatasetFileDetection({
  show, requestedType, allowedTypes, suggestedSrid, detectSrid = true,
}) {
  const { backend } = useContext(AppContext) ?? {};
  const [state, dispatch] = useReducer(reducer, EMPTY);
  // Each choice of files is one run; the result of a run a later choice (or a reset) replaced is dropped
  const run = useRef(0);
  const wasShown = useRef(false);

  useEffect(() => {
    if (show && !wasShown.current) {
      run.current += 1;
      // A type the dialog does not offer (one asked of another dialog) is no request of this one
      dispatch({ type: "open", requested: allowedTypes.includes(requestedType) ? requestedType : null });
    }
    wasShown.current = show;
  }, [show, requestedType, allowedTypes]);

  const onFilesSelected = useCallback(async (files) => {
    const thisRun = ++run.current;
    let typeDetected = null;
    let srs = null;
    try {
      const probe = await probeFiles(Array.from(files ?? []));
      typeDetected = detectDatasetType(probe, allowedTypes);
      if (detectSrid) {
        srs = await detectSrs(probe, (wkt) => backend?.resolve_srs(wkt) ?? Promise.resolve(null));
      }
    } catch (error) {
      // Detection only saves the user a choice; whatever went wrong, the fields are theirs to fill
      console.warn("Could not read the type or spatial reference of the chosen files:", error);
    }
    if (thisRun === run.current) {
      dispatch({ type: "detected", typeDetected, srs, suggestedSrid: detectSrid ? suggestedSrid : null });
    }
  }, [allowedTypes, backend, detectSrid, suggestedSrid]);

  const onTypeChosen = useCallback((value) => dispatch({ type: "chooseType", value }), []);
  const onSridChosen = useCallback((value) => dispatch({ type: "chooseSrid", value }), []);
  const reset = useCallback(() => {
    run.current += 1;
    dispatch({ type: "reset" });
  }, []);

  return { ...state, onFilesSelected, onTypeChosen, onSridChosen, reset };
}
