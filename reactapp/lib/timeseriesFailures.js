// A time series request that fails is answered with the backend's general error message, which has one handler
// (the toast in views/project/Project.js). That handler passes the failed request on here, so the plot sheet that
// is waiting for the series can stop waiting.

const TIMESERIES_ACTIONS = ["DATASET_GET_PIXEL_TIMESERIES", "DATASET_GET_MRF_OR_RFT_TIMESERIES"];

const failureHandlers = new Map(); // dataset id -> handler of that dataset's plot sheet

/**
 * Call `handler` with the payload of a time series request for `datasetId` that the backend could not answer.
 * Returns the function that ends it.
 */
export function onTimeseriesFailure(datasetId, handler) {
  failureHandlers.set(datasetId, handler);
  return () => {
    if (failureHandlers.get(datasetId) === handler) {
      failureHandlers.delete(datasetId);
    }
  };
}

/** Tell the plot sheet of a failed time series request: `received` is what the error message says it answers. */
export function timeseriesRequestFailed(received) {
  if (!TIMESERIES_ACTIONS.includes(received?.action?.type)) return;
  failureHandlers.get(received.payload?.id)?.(received.payload);
}
