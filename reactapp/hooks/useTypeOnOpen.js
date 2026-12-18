import { useEffect, useRef } from "react";

/**
 * Sets the type of an add-dataset dialog when it opens, and not while it is open: a Model Control + button opens
 * the dialog with the type its field takes (defaultType), and any other opening starts with none.
 *
 * @param {boolean} show - whether the dialog is open.
 * @param {string} [defaultType] - the type to start with.
 * @param {function(string): void} setType - sets the dialog's type.
 */
export default function useTypeOnOpen(show, defaultType, setType) {
  const wasShown = useRef(false);
  useEffect(() => {
    if (show && !wasShown.current) {
      setType(defaultType ?? "");
    }
    wasShown.current = show;
  }, [show, defaultType, setType]);
}
