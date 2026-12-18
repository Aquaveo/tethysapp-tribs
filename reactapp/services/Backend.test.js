import { waitFor } from "@testing-library/react";
import WS from "jest-websocket-mock";
import newUUID from "lib/uuid";
import { toast } from "react-toastify";
import { setTokens } from "react-tethys/services/api/tokens";
import { mockBackend, mockBackendAfterEach } from "config/tests/mocks/backend";
import apiClient, { getFreshAccessToken, redirectToLogin } from "react-tethys/services/api/client";
import {
  UPLOAD_CONCURRENCY, UPLOAD_MAX_CHUNKS, UPLOAD_MAX_FILES, UPLOAD_MAX_NAME_BYTES, UPLOAD_PIECE_SIZE, UPLOAD_RETRIES,
  UPLOAD_UNEXPECTED_ERROR, UploadRefusedError, planUpload,
} from "services/Backend";

jest.mock("react-tethys/services/api/client", () => ({
  __esModule: true,
  ...jest.requireActual("react-tethys/services/api/client"),
  default: { post: jest.fn() },
  getFreshAccessToken: jest.fn(() => Promise.resolve("token")),
  redirectToLogin: jest.fn(),
}));

afterEach(() => {
  mockBackendAfterEach();
});

it("Connects to backend through web socket.", async () => {
  const { server } = await mockBackend();
  expect(server).toHaveReceivedMessages([]);
});

it("Sends a prepare get project data action", async () => {
  const { server, backend } = await mockBackend();
  const actionId = backend.do(backend.actions.PROJECT_DATA, {
    initial: true,
  });
  const expectedMessage =
    `{"action":{"id":"${actionId}","type":"PROJECT_DATA"},"payload":{"initial":true}}`;
  await expect(server).toReceiveMessage(expectedMessage);
  expect(server).toHaveReceivedMessages([expectedMessage]);
});

it('Exclude object properties starting with "_" when serializing data', async () => {
  const { server, backend } = await mockBackend();
  const actionId = backend.do(backend.actions.PROJECT_DATA, {
    runId: "12345",
    simulation: { foo: "bar", _ignore: "me" },
  });
  const expectedMessage =
    `{"action":{"id":"${actionId}","type":"PROJECT_DATA"},"payload":{"runId":"12345","simulation":{"foo":"bar"}}}`;
  await expect(server).toReceiveMessage(expectedMessage);
  expect(server).toHaveReceivedMessages([expectedMessage]);
});

it("Calls a bound handler callback when message received", async () => {
  const { server, backend } = await mockBackend();
  const cb = jest.fn();
  backend.on(backend.actions.PROJECT_DATA, cb);
  server.send(
    JSON.stringify({
      action: {
        id: newUUID(),
        type: backend.actions.PROJECT_DATA,
      },
      payload: { runId: "12345", status: "foo" },
    })
  );
  expect(cb).toHaveBeenCalledWith({
    runId: "12345",
    status: "foo",
  });
});

it('Logs an error if "type" not included in message received', async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const { server } = await mockBackend();
  const actionId = newUUID();
  server.send(
    JSON.stringify({
      action: {
        id: actionId,
      },
      payload: { runId: "12345", status: "foo" },
    })
  );
  expect(console.error).toHaveBeenCalled();
  expect(console.error.mock.calls[0][0]).toEqual(
    `Error: malformed message received: {"action":{"id":"${actionId}"},"payload":{"runId":"12345","status":"foo"}}`
  );
  console.error.mockRestore();
});

it('Logs an error if "payload" not included in message received', async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  const { server, backend } = await mockBackend();
  const actionId = newUUID();
  server.send(
    JSON.stringify({
      action: {
        id: actionId,
        type: backend.actions.PROJECT_DATA,
      },
    })
  );
  expect(console.error).toHaveBeenCalled();
  expect(console.error.mock.calls[0][0]).toEqual(
    `Error: malformed message received: {"action":{"id":"${actionId}","type":"PROJECT_DATA"}}`
  );
  console.error.mockRestore();
});

it("Logs a warning if no handler callback registered for type of message received", async () => {
  jest.spyOn(console, "warn").mockImplementation(() => {});
  const { server } = await mockBackend();
  server.send(
    JSON.stringify({
      action: {
        id: newUUID(),
        type: "FOO_BAR",
      },
      payload: { runId: "12345", status: "foo" },
    })
  );
  expect(console.warn).toHaveBeenCalled();
  expect(console.warn.mock.calls[0][0]).toEqual(
    'Warning: no handler found for message of type "FOO_BAR".'
  );
  console.warn.mockRestore();
});

it("Does not reconnect when server closes with 4403", async () => {
  const { server, backend } = await mockBackend();
  const reconnect = jest.spyOn(backend, "reconnect").mockImplementation(() => {});
  const errorToast = jest.spyOn(toast, "error").mockImplementation(() => {});
  server.close({ code: 4403, reason: "", wasClean: true });
  expect(reconnect).not.toHaveBeenCalled();
  expect(errorToast).toHaveBeenCalledWith(
    "You no longer have access to this project.", expect.anything()
  );
  errorToast.mockRestore();
});

it("Reconnects once on a normal close", async () => {
  const { server, backend } = await mockBackend();
  const reconnect = jest.spyOn(backend, "reconnect").mockImplementation(() => {});
  server.error({ code: 1006, reason: "", wasClean: false });
  expect(reconnect).toHaveBeenCalledTimes(1);
});

it("Re-authenticates the open socket when the access token is refreshed", async () => {
  const { server } = await mockBackend();
  setTokens("refreshed-token");
  const message = JSON.parse(await server.nextMessage);
  expect(message.action.type).toEqual("AUTHENTICATE");
  expect(message.payload).toEqual({ token: "refreshed-token" });
});

it("Does not send AUTHENTICATE when the token is refreshed while the socket is closed", async () => {
  const { server, backend } = await mockBackend();
  jest.spyOn(backend, "reconnect").mockImplementation(() => {});
  server.close();
  const send = jest.spyOn(backend.webSocket, "send");
  setTokens("refreshed-token");
  expect(send).not.toHaveBeenCalled();
});

const authenticated = JSON.stringify({
  action: { id: "auth", type: "AUTHENTICATED" },
  payload: { authenticated: true },
});

const closeClient = (backend) => new Promise((resolve) => {
  backend.webSocket.addEventListener("close", resolve);
  backend.webSocket.close();
});

it("Queues actions while not authenticated and sends them in order after AUTHENTICATED", async () => {
  const { server, backend } = await mockBackend();
  jest.spyOn(backend, "reconnect").mockImplementation(() => {});
  await closeClient(backend);
  const closedId = backend.do(backend.actions.PROJECT_DATA, { initial: true });
  backend.connect();
  const connectingId = backend.do(backend.actions.PROJECT_DATA, { initial: false });
  expect(JSON.parse(await server.nextMessage).action.type).toEqual("AUTHENTICATE");
  server.send(authenticated);
  expect(JSON.parse(await server.nextMessage).action.id).toEqual(closedId);
  expect(JSON.parse(await server.nextMessage).action.id).toEqual(connectingId);
});

it("Drops queued actions when the server closes with 4403", async () => {
  const { server, backend, wsUrl } = await mockBackend();
  jest.spyOn(backend, "reconnect").mockImplementation(() => {});
  jest.spyOn(toast, "error").mockImplementation(() => {});
  await closeClient(backend);
  backend.do(backend.actions.PROJECT_DATA, { initial: true });
  backend.connect();
  await server.nextMessage; // AUTHENTICATE
  server.close({ code: 4403, reason: "", wasClean: true });
  const newServer = new WS(wsUrl);
  backend.connect();
  await newServer.nextMessage; // AUTHENTICATE
  newServer.send(authenticated);
  const nextId = backend.do(backend.actions.PROJECT_DATA, { initial: false });
  expect(JSON.parse(await newServer.nextMessage).action.id).toEqual(nextId);
  toast.error.mockRestore();
});


describe("File uploads", () => {
  const uploadBase = "/apps/foo/project/12345678-90a1-4b2c-def3-4567ab8cd90e/upload/";

  beforeEach(() => {
    apiClient.post.mockReset();
    apiClient.post.mockResolvedValue({});
    jest.spyOn(toast, "error").mockImplementation(() => {});
    jest.spyOn(toast, "dismiss").mockImplementation(() => {});
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const chunkCalls = () => apiClient.post.mock.calls.filter(([url]) => url.endsWith("chunk/"));
  const completeCalls = () => apiClient.post.mock.calls.filter(([url]) => url.endsWith("complete/"));
  const formFields = (form) => Object.fromEntries(
    ["forActionId", "fileName", "currChunk", "numChunks"].map((key) => [key, form.get(key)])
  );

  it("Uploads each file over HTTP, then sends the held action", async () => {
    const { server, backend } = await mockBackend();
    const progress = jest.fn();
    backend.on(backend.actions.UPLOAD_FILE_PROGRESS, progress);
    const files = [new File(["abc"], "a.txt"), new File(["defg"], "b.txt")];

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files, name: "Mine" });

    await expect(server).toReceiveMessage(
      `{"action":{"id":"${actionId}","type":"DATASET_CREATE"},"payload":{"name":"Mine"}}`
    );
    expect(chunkCalls().map(([url, form]) => [url, formFields(form)])).toEqual([
      [`${uploadBase}chunk/`, { forActionId: actionId, fileName: "a.txt", currChunk: "1", numChunks: "1" }],
      [`${uploadBase}chunk/`, { forActionId: actionId, fileName: "b.txt", currChunk: "1", numChunks: "1" }],
    ]);
    expect(chunkCalls()[0][2].headers).toEqual({ "Content-Type": "multipart/form-data" });
    expect(completeCalls()).toEqual([[`${uploadBase}complete/`, {
      forActionId: actionId,
      files: [{ name: "a.txt", numChunks: 1 }, { name: "b.txt", numChunks: 1 }],
    }, { signal: expect.any(AbortSignal) }]]);
    expect(progress).toHaveBeenLastCalledWith({
      forActionId: actionId,
      numFiles: 2,
      fileNames: ["a.txt", "b.txt"],
      currFileName: "2 files",
      progress: 1,
    });
    expect(backend.pendingActions[actionId]).toBeUndefined();
  });

  it("Splits a large file into pieces", async () => {
    const { server, backend } = await mockBackend();
    const file = new File([new Uint8Array(UPLOAD_PIECE_SIZE + 5)], "big.bin");

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [file] });

    await expect(server).toReceiveMessage(expect.stringContaining(actionId));
    const pieces = chunkCalls().map(([, form]) => [form.get("currChunk"), form.get("numChunks"), form.get("chunk").size]);
    expect(pieces).toEqual([["1", "2", UPLOAD_PIECE_SIZE], ["2", "2", 5]]);
    expect(completeCalls()[0][1].files).toEqual([{ name: "big.bin", numChunks: 2 }]);
  });

  it("Sends an empty file as one empty piece", async () => {
    const { server, backend } = await mockBackend();

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File([], "empty.txt")] });

    await expect(server).toReceiveMessage(expect.stringContaining(actionId));
    expect(chunkCalls().map(([, form]) => form.get("chunk").size)).toEqual([0]);
    expect(completeCalls()[0][1].files).toEqual([{ name: "empty.txt", numChunks: 1 }]);
  });

  it("Sends the action at once when there are no files", async () => {
    const { server, backend } = await mockBackend();

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [], name: "None" });

    await expect(server).toReceiveMessage(
      `{"action":{"id":"${actionId}","type":"DATASET_CREATE"},"payload":{"name":"None"}}`
    );
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("Retries a piece after a network error", async () => {
    const { server, backend } = await mockBackend();
    backend.uploadRetryDelayMs = 0;
    apiClient.post.mockRejectedValueOnce(new Error("Network Error"));

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "a.txt")] });

    await expect(server).toReceiveMessage(expect.stringContaining(actionId));
    expect(chunkCalls()).toHaveLength(2);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("Gives up after the retries, reports the failure and drops the action", async () => {
    const { server, backend } = await mockBackend();
    backend.uploadRetryDelayMs = 0;
    const progress = jest.fn();
    backend.on(backend.actions.UPLOAD_FILE_PROGRESS, progress);
    const serverError = { message: "Request failed with status code 503", response: { status: 503 } };
    apiClient.post.mockRejectedValue(serverError);

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "a.txt")] });

    // The general message for the user, and the details in the console
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      `Upload failed for a.txt: ${UPLOAD_UNEXPECTED_ERROR}`, expect.anything()
    ));
    expect(console.error).toHaveBeenCalledWith("Upload failed for a.txt:", serverError);
    expect(chunkCalls()).toHaveLength(UPLOAD_RETRIES + 1);
    expect(completeCalls()).toHaveLength(0);
    expect(backend.pendingActions[actionId]).toBeUndefined();
    expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ forActionId: actionId, failed: true }));
    expect(server).toHaveReceivedMessages([]);
  });

  it("Does not retry a refused request and shows the server's reason", async () => {
    const { server, backend } = await mockBackend();
    apiClient.post.mockRejectedValue({ message: "Request failed", response: { status: 400, data: { error: "Bad" } } });

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "a.txt")] });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Upload failed for a.txt: Bad", expect.anything()));
    expect(console.error).not.toHaveBeenCalled();
    expect(chunkCalls()).toHaveLength(1);
    expect(backend.pendingActions[actionId]).toBeUndefined();
    expect(server).toHaveReceivedMessages([]);
  });

  it.each([
    ["a dropped connection", new Error("Network Error")],
    ["a server error with a page for a body", {
      message: "Request failed with status code 500", response: { status: 500, data: "<html>Server Error</html>" },
    }],
    ["a refusal with no reason given", { message: "Request failed with status code 413", response: { status: 413 } }],
    ["a reason that is not text", {
      message: "Request failed with status code 400", response: { status: 400, data: { error: { code: 7 } } },
    }],
  ])("Shows the general message for %s, with the details in the console", async (_, error) => {
    const { server, backend } = await mockBackend();
    backend.uploadRetryDelayMs = 0;
    apiClient.post.mockRejectedValue(error);

    backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "model.zip")] });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      `Upload failed for model.zip: ${UPLOAD_UNEXPECTED_ERROR}`, expect.anything()
    ));
    expect(console.error).toHaveBeenCalledWith("Upload failed for model.zip:", error);
    expect(server).toHaveReceivedMessages([]);
  });

  it("Does not retry completing the upload", async () => {
    const { server, backend } = await mockBackend();
    apiClient.post.mockImplementation((url) => (url.endsWith("complete/")
      ? Promise.reject({ message: "Request failed", response: { status: 502 } })
      : Promise.resolve({})));

    backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "a.txt")] });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(completeCalls()).toHaveLength(1);
    expect(server).toHaveReceivedMessages([]);
  });

  it("Runs at most UPLOAD_CONCURRENCY piece requests at once and starts no more after a failure", async () => {
    const { server, backend } = await mockBackend();
    const held = [];
    apiClient.post.mockImplementation(() => new Promise((resolve, reject) => held.push({ resolve, reject })));
    const file = new File([new Uint8Array(UPLOAD_PIECE_SIZE * 5)], "big.bin");  // 5 pieces

    backend.do(backend.actions.DATASET_CREATE, { files: [file] });

    await waitFor(() => expect(held).toHaveLength(UPLOAD_CONCURRENCY));
    held[0].resolve({});
    await waitFor(() => expect(held).toHaveLength(UPLOAD_CONCURRENCY + 1));
    held[1].reject({ message: "Request failed", response: { status: 400, data: { error: "Refused" } } });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());

    // The requests still in flight were aborted, and the fifth piece was never sent.
    expect(apiClient.post.mock.calls[2][2].signal.aborted).toBe(true);
    held.slice(2).forEach(({ resolve }) => resolve({}));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chunkCalls()).toHaveLength(UPLOAD_CONCURRENCY + 1);
    expect(completeCalls()).toHaveLength(0);
    expect(server).toHaveReceivedMessages([]);
  });

  it("Reports progress by bytes sent, holding back the last step until the upload completes", async () => {
    const { server, backend } = await mockBackend();
    const progress = jest.fn();
    backend.on(backend.actions.UPLOAD_FILE_PROGRESS, progress);
    apiClient.post.mockImplementation((url, data, config) => {
      config?.onUploadProgress?.({ loaded: 2 });  // 2 of the 4 bytes
      config?.onUploadProgress?.({ loaded: 4 });
      return Promise.resolve({});
    });

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abcd"], "a.txt")] });

    await expect(server).toReceiveMessage(expect.stringContaining(actionId));
    expect(progress.mock.calls.map(([update]) => update.progress)).toEqual([0, 0.5, 0.99, 1]);
  });

  it("Sends the user to log in when the session has ended", async () => {
    const { server, backend } = await mockBackend();
    getFreshAccessToken.mockRejectedValueOnce(new Error("not authenticated"));

    const actionId = backend.do(backend.actions.DATASET_CREATE, { files: [new File(["abc"], "a.txt")] });

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(toast.error).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(backend.pendingActions[actionId]).toBeUndefined();
    expect(server).toHaveReceivedMessages([]);
  });

  it("Refuses duplicate file names before sending anything", async () => {
    const { server, backend } = await mockBackend();

    backend.do(backend.actions.DATASET_CREATE, { files: [new File(["a"], "x.txt"), new File(["b"], "x.txt")] });

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      'Upload failed for 2 files: more than one file is named "x.txt"', expect.anything()
    ));
    expect(console.error).not.toHaveBeenCalled();
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(server).toHaveReceivedMessages([]);
  });
});

describe("planUpload", () => {
  // A File reporting ``size`` without holding that many bytes; planUpload only slices it lazily.
  const sizedFile = (name, size) => {
    const file = new File([], name);
    Object.defineProperty(file, "size", { value: size });
    return file;
  };

  it("Splits files into pieces and lists each file's piece count", () => {
    const plan = planUpload([new File([new Uint8Array(UPLOAD_PIECE_SIZE + 1)], "a.bin"), new File([], "b.txt")]);

    expect(plan.files).toEqual([{ name: "a.bin", numChunks: 2 }, { name: "b.txt", numChunks: 1 }]);
    expect(plan.pieces.map((p) => [p.file.name, p.currChunk, p.blob.size])).toEqual([
      ["a.bin", 1, UPLOAD_PIECE_SIZE], ["a.bin", 2, 1], ["b.txt", 1, 0],
    ]);
  });

  it.each([
    ["too many files", () => Array.from({ length: UPLOAD_MAX_FILES + 1 }, (_, i) => new File([], `${i}`)), /at most/],
    ["a long name", () => [new File([], "é".repeat(UPLOAD_MAX_NAME_BYTES / 2 + 1))], /too long/],
    ["a duplicate name", () => [new File([], "a"), new File([], "a")], /more than one file/],
    ["a file with too many pieces", () => [sizedFile("huge.bin", UPLOAD_MAX_CHUNKS * UPLOAD_PIECE_SIZE + 1)], /larger/],
  ])("Refuses %s", (_, files, message) => {
    expect(() => planUpload(files())).toThrow(message);
    expect(() => planUpload(files())).toThrow(UploadRefusedError);
  });

  it("Accepts files at the limits", () => {
    const plan = planUpload([
      new File([], "a".repeat(UPLOAD_MAX_NAME_BYTES)),
      sizedFile("largest.bin", UPLOAD_MAX_CHUNKS * UPLOAD_PIECE_SIZE),
    ]);

    expect(plan.files.map((f) => f.numChunks)).toEqual([1, UPLOAD_MAX_CHUNKS]);
  });
});

describe("resolve_srs", () => {
  beforeEach(() => {
    apiClient.post.mockReset();
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("asks the project's upload endpoint for the EPSG code of a WKT string", async () => {
    const { backend } = await mockBackend();
    // apiClient's response interceptor answers the body
    apiClient.post.mockResolvedValue({ srid: 26912, name: "NAD83 / UTM zone 12N" });

    expect(await backend.resolve_srs("PROJCS[...]")).toBe(26912);
    expect(apiClient.post).toHaveBeenCalledWith(
      "/apps/foo/project/12345678-90a1-4b2c-def3-4567ab8cd90e/upload/resolve-srs/", { wkt: "PROJCS[...]" }
    );
  });

  it("answers null when the WKT names no EPSG code", async () => {
    const { backend } = await mockBackend();
    apiClient.post.mockResolvedValue({ srid: null, name: null });

    expect(await backend.resolve_srs("custom")).toBeNull();
  });

  it("answers null, and logs why, when the request fails", async () => {
    const { backend } = await mockBackend();
    apiClient.post.mockRejectedValue(new Error("Network Error"));

    expect(await backend.resolve_srs("PROJCS[...]")).toBeNull();
    expect(console.warn).toHaveBeenCalled();
  });
});
