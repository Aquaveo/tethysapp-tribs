import newUUID from "lib/uuid.js";

import { getTethysPortalHost } from "react-tethys/services/utilities";
import { getAccessToken, onTokenChange } from "react-tethys/services/api/tokens";
import apiClient, { getFreshAccessToken, redirectToLogin } from "react-tethys/services/api/client";
import { toast } from "react-toastify";

// Size of the pieces files are uploaded in, how many piece requests run at once, how many times a piece request that
// failed for a network or server error is tried again, and the wait before the first retry (doubled each time).
export const UPLOAD_PIECE_SIZE = 16 * 1024 * 1024;
export const UPLOAD_CONCURRENCY = 3;
export const UPLOAD_RETRIES = 2;
export const UPLOAD_RETRY_DELAY_MS = 1000;
// The server's limits (tethysapp/tribs/uploads.py), checked here so an upload is refused before anything is sent.
export const UPLOAD_MAX_FILES = 500;
export const UPLOAD_MAX_CHUNKS = 1024;
export const UPLOAD_MAX_NAME_BYTES = 200;
// Shown when an upload fails for a reason the user can't act on (a server error, a dropped connection); the details go
// to the console. The same wording as the server's message for an unexpected error on the websocket.
export const UPLOAD_UNEXPECTED_ERROR = "Something went wrong. Try again, and reload the page if it keeps happening.";

/** An upload refused in the browser for a reason the user can act on. Its message is shown to the user as it is. */
export class UploadRefusedError extends Error {}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run ``request``, trying again after a wait on network errors and 5xx responses. A 4xx is the server refusing the
 * request, and an aborted request (``signal``) is not tried again.
 */
async function withRetries(request, signal, delayMs = UPLOAD_RETRY_DELAY_MS) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const status = error.response?.status;
      const retryable = status === undefined || status >= 500;
      if (!retryable || attempt >= UPLOAD_RETRIES || signal?.aborted) throw error;
      // Back off with jitter: the failures worth retrying (a restarting pod, a dropped connection) take a moment.
      await sleep(delayMs * 2 ** attempt * (0.5 + Math.random()));
      if (signal?.aborted) throw error;
    }
  }
}

/**
 * Check ``files`` against the server's limits and split them into pieces.
 *
 * Returns ``{ files: [{ name, numChunks }], pieces: [{ file, numChunks, currChunk, blob }] }``, or throws an
 * UploadRefusedError naming the problem. An empty file is one empty piece, so the server still creates it.
 */
export function planUpload(files) {
  if (files.length > UPLOAD_MAX_FILES) {
    throw new UploadRefusedError(`an upload may have at most ${UPLOAD_MAX_FILES} files`);
  }
  const seen = new Set();
  const plan = { files: [], pieces: [] };
  for (const file of files) {
    if (seen.has(file.name)) {
      // Pieces are stored by file name, so two files with one name would overwrite each other.
      throw new UploadRefusedError(`more than one file is named "${file.name}"`);
    }
    seen.add(file.name);
    if (new Blob([file.name]).size > UPLOAD_MAX_NAME_BYTES) {  // UTF-8 bytes, as the server counts
      throw new UploadRefusedError(`the file name "${file.name}" is too long`);
    }
    const numChunks = Math.max(1, Math.ceil(file.size / UPLOAD_PIECE_SIZE));
    if (numChunks > UPLOAD_MAX_CHUNKS) {
      const maxGb = UPLOAD_MAX_CHUNKS * UPLOAD_PIECE_SIZE / 1024 ** 3;
      throw new UploadRefusedError(`"${file.name}" is larger than ${maxGb} GB`);
    }
    plan.files.push({ name: file.name, numChunks });
    for (let i = 0; i < numChunks; i++) {
      plan.pieces.push({
        file,
        numChunks,
        currChunk: i + 1,
        blob: file.slice(i * UPLOAD_PIECE_SIZE, (i + 1) * UPLOAD_PIECE_SIZE),
      });
    }
  }
  return plan;
}

/**
 * Run ``task(item, index)`` for every item, at most ``concurrency`` at a time. Stops starting new tasks once
 * ``signal`` is aborted; rejects with the first task's error.
 */
export async function runPool(items, concurrency, task, signal) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) {
      const index = next++;
      await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
}

export default class Backend {
  constructor(rootUrl) {
    const tethys_portal_host = getTethysPortalHost();
    const hostname = tethys_portal_host.hostname;
    const port = tethys_portal_host.port;
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws'; // Determine protocol based on current page's protocol

    if (port) {
      this.wsUrl = `${protocol}://${hostname}:${port}${window.location.pathname}ws/`;
    } else {
      this.wsUrl = `${protocol}://${hostname}${window.location.pathname}ws/`;
    }

    this.rootUrl = rootUrl;
    this.uploadRetryDelayMs = UPLOAD_RETRY_DELAY_MS;
    // The editor page is .../project/<id>/editor/; uploads go to .../project/<id>/upload/.
    this.uploadUrl = window.location.pathname.replace(/editor\/?$/, "upload/");
    this.webSocket = null;
    this.messageHandlers = {};
    this.pendingActions = {};
    this.authenticated = false;
    this.outbox = []; // messages queued until AUTHENTICATED
    this.reconnectToastId = "toast-reconnect";
    this.couldNotReconnectToastId = "toast-disconnect";
    this.connect = this.connect.bind(this);
    this.reconnect = this.reconnect.bind(this);
    this.reconnectInterval = 5000; // Time interval to attempt reconnection (5 seconds)
    this.isReconnecting = false;
    this.onConnectCallback = null;

    // Register AUTHENTICATED action
    this.on(this.actions.AUTHENTICATED, () => {
      this.handle_authenticated();
    });

    // Re-authenticate the open socket whenever the HTTP token is refreshed
    onTokenChange((token) => {
      if (token && this.webSocket?.readyState === WebSocket.OPEN) {
        this.webSocket.send(this.serialize({
          action: {id: newUUID(), type: this.actions.AUTHENTICATE},
          payload: {token}
        }));
      }
    });
  }

  handle_authenticated() {
    this.authenticated = true;
    const queued = this.outbox;
    this.outbox = [];
    queued.forEach(message => this.send(message));
    if (this.isReconnecting) {
      toast.dismiss(this.reconnectToastId);
      toast.success("Successfully reconnected to the backend!", {
        position: "top-right",
        autoClose: 3000,
        hideProgressBar: false,
        closeOnClick: true,
        pauseOnHover: true,
        draggable: true,
        progress: undefined,
      });
    }
    this.isReconnecting = false;
    this.reconnectInterval = 5000; // Reset the reconnect interval after a successful connection
    this.onConnectCallback?.();
  }

  handle_forbidden() {
    this.outbox = [];
    this.isReconnecting = false;
    toast.dismiss(this.reconnectToastId);
    toast.error("You no longer have access to this project.", {
      position: "top-right",
      autoClose: false,
      closeOnClick: false,
      draggable: false,
      toastId: this.couldNotReconnectToastId,
    });
    this.onForbiddenCallback?.();
  }

  get actions() {
    return {
      // Raised in the browser by upload_files; the server no longer sends it
      UPLOAD_FILE_PROGRESS: "UPLOAD_FILE_PROGRESS",
      PROJECT_DATA: "PROJECT_DATA",
      PROJECT_UPDATE: "PROJECT_UPDATE",
      REALIZATION_DATA: "REALIZATION_DATA",
      REALIZATION_UPDATE: "REALIZATION_UPDATE",
      REALIZATION_DELETE: "REALIZATION_DELETE",
      SCENARIO_CREATE: "SCENARIO_CREATE",
      SCENARIO_DATA: "SCENARIO_DATA",
      SCENARIO_DELETE: "SCENARIO_DELETE",
      SCENARIO_UPDATE: "SCENARIO_UPDATE",
      SCENARIO_UPDATE_INPUTFILE: "SCENARIO_UPDATE_INPUTFILE",
      SCENARIO_DUPLICATE: "SCENARIO_DUPLICATE",
      MESSAGE_ERROR: "MESSAGE_ERROR",
      DATASET_CREATE: "DATASET_CREATE",
      DATASET_UPDATE: "DATASET_UPDATE",
      DATASET_DUPLICATE: "DATASET_DUPLICATE",
      DATASET_DATA: "DATASET_DATA",
      DATASET_DELETE: "DATASET_DELETE",
      DATASET_GET_PIXEL_TIMESERIES: "DATASET_GET_PIXEL_TIMESERIES",
      DATASET_GET_MRF_OR_RFT_TIMESERIES: "DATASET_GET_MRF_OR_RFT_TIMESERIES",
      DATASET_PROCESSING_PROGRESS: "DATASET_PROCESSING_PROGRESS",
      WORKFLOW_DATA_ALL: "WORKFLOW_DATA_ALL",
      WORKFLOW_DATA: "WORKFLOW_DATA",
      WORKFLOW_CREATE: "WORKFLOW_CREATE",
      WORKFLOW_UPDATE: "WORKFLOW_UPDATE",
      WORKFLOW_DELETE: "WORKFLOW_DELETE",
      WORKFLOW_DUPLICATE: "WORKFLOW_DUPLICATE",
      AUTHENTICATE: "AUTHENTICATE",
      AUTHENTICATED: "AUTHENTICATED",
    };
  }

  connect(onConnectCallback, onForbiddenCallback) {
    this.authenticated = false;
    this.onConnectCallback = onConnectCallback;
    this.onForbiddenCallback = onForbiddenCallback;
    const url = this.wsUrl;
    this.webSocket = new WebSocket(url);
    this.webSocket.addEventListener("open", () => {
      this.webSocket.send(this.serialize({
        action: {id: newUUID(), type: this.actions.AUTHENTICATE},
        payload: {token: getAccessToken()}
      }))
    });
    /***************************************************************************/
    /* On message received, parse the message and call the appropriate handler */
    /***************************************************************************/
    this.webSocket.addEventListener("message", (event) => {
      const data = JSON.parse(event.data);

      if (!("action" in data) || !("type" in data.action) || !("payload" in data)) {
        console.error(
          `Error: malformed message received: ${JSON.stringify(data)}`
        );
        return;
      }

      if (data.action.type in this.messageHandlers) {
        this.messageHandlers[data.action.type](data.payload);
      } else {
        console.warn(
          `Warning: no handler found for message of type "${data.action.type}".`
        );
      }
    });

    this.webSocket.addEventListener("close", (event) => {
      this.authenticated = false;
      if (event.code === 4403) {
        this.handle_forbidden();
        return;
      }
      this.reconnect();
    });
    // No "error" listener: per the WebSocket spec, "error" is always followed by "close".
  }

  reconnect() {
    if (this.reconnectInterval >= 320000) {
      toast.dismiss(this.reconnectToastId);
      toast.error("Could not reconnect to the backend in time. Refresh the page to try again.", {
        position: "top-right",
        autoClose: false,
        hideProgressBar: true,
        closeOnClick: false,
        pauseOnHover: false,
        pauseOnFocusLoss: false,
        draggable: false,
        progress: undefined,
        toastId: this.couldNotReconnectToastId,
      })
      return;
    }
    if (!toast.isActive(this.reconnectToastId)) {
      toast.error(`WebSocket connection lost, attempting to reconnect...`, {
        position: "top-right",
        autoClose: false,
        hideProgressBar: true,
        closeOnClick: false,
        pauseOnHover: false,
        pauseOnFocusLoss: false,
        draggable: false,
        progress: undefined,
        toastId: this.reconnectToastId,
      });
    }
    this.isReconnecting = true;
    setTimeout(async () => {
      try {
        await getFreshAccessToken();
      } catch(e) {
        // Session gone: /api/token/ returns 200 with null access (plain Error)
        // or 401; either way reconnecting with a stale token is pointless.
        if (e.response?.status === 401 || e.message === "not authenticated") {
          return redirectToLogin();
        }
      }
      this.connect(this.onConnectCallback, this.onForbiddenCallback);
    }, this.reconnectInterval);
    this.reconnectInterval *= 2;
  }

  on(type, func) {
    this.messageHandlers[type] = func;
  }

  send(message) {
    if (this.authenticated && this.webSocket?.readyState === WebSocket.OPEN) {
      this.webSocket.send(message);
    } else {
      this.outbox.push(message);
    }
  }

  do(action, data) {
    const actionId = newUUID();
    let actionMessage = {
      action: {
        id: actionId,
        type: action,
      },
      payload: data
    };

    if ('files' in actionMessage.payload) {
      const files = Array.from(actionMessage.payload.files ?? []);
      // Remove files from the action message, and hold the message until the files are uploaded
      delete actionMessage.payload.files;
      this.pendingActions[actionId] = actionMessage;
      if (files.length) {
        this.upload_files(files, actionId);
      } else {
        this.handle_upload_complete({ forActionId: actionId });
      }
    } else {
      // Send the message
      this.send(this.serialize(actionMessage));
    }

    return actionId;
  }

  /**
   * Upload files for an action over HTTP, then send the action held for them.
   *
   * Each file goes in pieces to the project's upload/chunk endpoint, a few requests at a time, then upload/complete
   * assembles them in the action's upload directory on the server. Progress goes to the UPLOAD_FILE_PROGRESS handler
   * as a fraction of all bytes, reaching 1 only once the files are assembled; a failure is reported to the same
   * handler as ``failed: true``, after an error toast. The held action is dropped on failure.
   */
  async upload_files(files, forActionId) {
    const fileList = Array.from(files);
    const fileNames = fileList.map((file) => file.name);
    const numFiles = fileList.length;
    const label = numFiles === 1 ? fileNames[0] : `${numFiles} files`;
    const abort = new AbortController();
    let lastReported = -1;

    const notify = (update) => {
      this.messageHandlers[this.actions.UPLOAD_FILE_PROGRESS]?.({
        forActionId, numFiles, fileNames, currFileName: label, ...update,
      });
    };
    const reportProgress = (progress) => {
      // Whole-percent steps only (progress events fire far more often), and nothing once the upload has failed.
      const percent = Math.floor(progress * 100);
      if (abort.signal.aborted || percent <= lastReported) return;
      lastReported = percent;
      notify({ progress });
    };

    try {
      const plan = planUpload(fileList);
      const totalBytes = Math.max(1, plan.pieces.reduce((sum, piece) => sum + piece.blob.size, 0));
      const sentBytes = new Array(plan.pieces.length).fill(0);
      reportProgress(0);
      // One token refresh up front, rather than one per concurrent request if the token expired while idle.
      await getFreshAccessToken();

      await runPool(plan.pieces, UPLOAD_CONCURRENCY, async (piece, index) => {
        const form = new FormData();
        form.append("forActionId", forActionId);
        form.append("fileName", piece.file.name);
        form.append("currChunk", piece.currChunk);
        form.append("numChunks", piece.numChunks);
        form.append("chunk", piece.blob, piece.file.name);
        await withRetries(() => apiClient.post(`${this.uploadUrl}chunk/`, form, {
          // apiClient defaults to JSON, which would make axios turn the FormData into JSON. With this axios leaves
          // the header to the browser, which adds the multipart boundary.
          headers: { "Content-Type": "multipart/form-data" },
          signal: abort.signal,
          onUploadProgress: (event) => {
            sentBytes[index] = Math.min(event.loaded, piece.blob.size);
            // Hold back the last step until the server has assembled the files.
            reportProgress(Math.min(0.99, sentBytes.reduce((a, b) => a + b, 0) / totalBytes));
          },
        }), abort.signal, this.uploadRetryDelayMs);
        sentBytes[index] = piece.blob.size;
      }, abort.signal);

      // Not retried: completing removes the pieces, so a repeat after a lost response would fail an upload that
      // worked.
      await apiClient.post(`${this.uploadUrl}complete/`, { forActionId, files: plan.files }, { signal: abort.signal });
    } catch (error) {
      abort.abort();  // stop the other piece requests
      delete this.pendingActions[forActionId];
      if (error.response?.status === 401 || error.message === "not authenticated") {
        // The session has ended (the token could not be refreshed): log in again, as reconnect() does.
        notify({ failed: true });
        redirectToLogin();
        return;
      }
      // A refusal has a message written for the user: the upload endpoints send one in ``error``, and planUpload
      // throws one. Anything else (a server error, a dropped connection) gets the general message, with the details
      // in the console.
      const serverReason = error.response?.data?.error;
      let reason;
      if (error instanceof UploadRefusedError) {
        reason = error.message;
      } else if (typeof serverReason === "string" && serverReason) {
        reason = serverReason;
      } else {
        console.error(`Upload failed for ${label}:`, error);
        reason = UPLOAD_UNEXPECTED_ERROR;
      }
      toast.error(`Upload failed for ${label}: ${reason}`, {
        position: "top-right",
        autoClose: false,
        closeOnClick: true,
      });
      notify({ failed: true });
      return;
    }
    lastReported = -1;
    reportProgress(1);
    this.handle_upload_complete({ forActionId });
  }

  /**
   * The EPSG code of a spatial reference spelled out as WKT (the text of a .prj file), from the project's
   * upload/resolve-srs endpoint, or null when it names none. Detection only: a failed request is logged and answers
   * null, since the user can still pick the spatial reference.
   *
   * @param {string} wkt
   * @returns {Promise<number|null>}
   */
  async resolve_srs(wkt) {
    try {
      // apiClient answers the response body, not the response
      const body = await apiClient.post(`${this.uploadUrl}resolve-srs/`, { wkt });
      return body?.srid ?? null;
    } catch (error) {
      console.warn("Could not read the spatial reference of a .prj file:", error);
      return null;
    }
  }

  handle_upload_complete(data) {
    const actionId = data.forActionId;
    const actionMessage = this.pendingActions[actionId];
    if (actionMessage) {
      this.send(this.serialize(actionMessage));
      delete this.pendingActions[actionId];
    }
  }

  serialize(obj) {
    return JSON.stringify(obj, this._jsonSerializer);
  }

  _jsonSerializer(key, value) {
    // Serialize name of file and send file separately
    if (value instanceof File) {
      return value.name;
    }
    // Don't serialize private members (i.e. start with "_")
    if (key.startsWith("_")) {
      return; // skip
    }
    // Everything else default serialization
    return value;
  }
}
