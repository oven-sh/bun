import { heapStats } from "bun:jsc";
import { describe, expect, jest, test } from "bun:test";
import { tempDir } from "harness";
import path from "node:path";

test("WebSocket should send Blob data", async () => {
  await using server = Bun.serve({
    port: 0,
    websocket: {
      open(ws) {
        console.log("Server: WebSocket opened");
      },
      message(ws, message) {
        console.log("Server received:", message);
        // Echo back text messages
        ws.send(message);
      },
      close(ws) {
        console.log("Server: WebSocket closed");
      },
    },
    fetch(req, server) {
      if (server.upgrade(req)) {
        return undefined;
      }
      return new Response("Upgrade failed", { status: 500 });
    },
  });

  const url = `ws://localhost:${server.port}`;

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const ws = new WebSocket(url);
  ws.binaryType = "blob" as any;
  let messageReceived = false;

  ws.onopen = () => {
    console.log("Client: WebSocket opened");

    // Create a blob with test data
    const testData = new Uint8Array([72, 101, 108, 108, 111]); // "Hello" in bytes
    const blob = new Blob([testData], { type: "application/octet-stream" });

    console.log("Sending blob with length:", blob.size);
    ws.send(blob as any);
  };

  ws.onmessage = async event => {
    console.log("Client received message:", event.data);
    messageReceived = true;

    if (event.data instanceof Blob) {
      const received = new Uint8Array(await event.data.arrayBuffer());
      console.log("Received bytes:", Array.from(received));

      // Verify we received the correct data
      expect(received).toEqual(new Uint8Array([72, 101, 108, 108, 111]));
      ws.close();
      resolve();
    } else {
      ws.close();
      reject(new Error("Expected blob data, got: " + typeof event.data));
    }
  };

  ws.onerror = error => {
    console.error("WebSocket error:", error);
    ws.close();
    reject(error);
  };

  ws.onclose = event => {
    console.log("Client: WebSocket closed", event.code, event.reason);
    if (!messageReceived) {
      reject(new Error("Connection closed without receiving message"));
    }
  };

  await promise;
});

test("WebSocket should send empty Blob", async () => {
  await using server = Bun.serve({
    port: 0,
    websocket: {
      message(ws, message) {
        // Echo back the message
        ws.send(message);
      },
    },
    fetch(req, server) {
      if (server.upgrade(req)) {
        return undefined;
      }
      return new Response("Upgrade failed", { status: 500 });
    },
  });

  const url = `ws://localhost:${server.port}`;

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const ws = new WebSocket(url);
  ws.binaryType = "blob" as any;
  let messageReceived = false;

  ws.onopen = () => {
    // Create an empty blob
    const blob = new Blob([], { type: "application/octet-stream" });

    console.log("Sending empty blob with length:", blob.size);
    ws.send(blob as any);
  };

  ws.onmessage = async event => {
    console.log("Client received message:", event.data);
    messageReceived = true;

    if (event.data instanceof Blob) {
      const received = new Uint8Array(await event.data.arrayBuffer());
      console.log("Received bytes length:", received.length);

      // Verify we received empty data
      expect(received.length).toBe(0);
      ws.close();
      resolve();
    } else {
      ws.close();
      reject(new Error("Expected blob data, got: " + typeof event.data));
    }
  };

  ws.onerror = error => {
    console.error("WebSocket error:", error);
    ws.close();
    reject(error);
  };

  ws.onclose = event => {
    console.log("Client: WebSocket closed", event.code, event.reason);
    if (!messageReceived) {
      reject(new Error("Connection closed without receiving message"));
    }
  };

  await promise;
});

test("WebSocket should ping with Blob", async () => {
  await using server = Bun.serve({
    port: 0,
    websocket: {
      ping(ws, data) {
        console.log("Server received ping with data:", data);
        // Respond with pong containing the same data
        ws.pong(data);
      },
    } as Bun.WebSocketHandler<undefined>,
    fetch(req, server) {
      if (server.upgrade(req)) {
        return undefined;
      }
      return new Response("Upgrade failed", { status: 500 });
    },
  });

  const url = `ws://localhost:${server.port}`;

  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const ws = new WebSocket(url);
  ws.binaryType = "blob" as any;
  let pongReceived = false;

  ws.onopen = () => {
    console.log("Client: WebSocket opened");

    // Create a blob with ping data
    const pingData = new Uint8Array([80, 73, 78, 71]); // "PING" in bytes
    const blob = new Blob([pingData], { type: "application/octet-stream" });

    console.log("Sending ping with blob");
    ws.ping(blob as any);
  };

  ws.addEventListener("pong", async (event: any) => {
    console.log("Client received pong:", event.data);
    pongReceived = true;

    if (event.data instanceof Blob) {
      const received = new Uint8Array(await event.data.arrayBuffer());

      // Verify we received the correct ping data back
      expect(new Uint8Array(received)).toEqual(new Uint8Array([80, 73, 78, 71]));
      ws.close();
      resolve();
    } else {
      ws.close();
      reject(new Error("Expected blob data in pong, got: " + typeof event.data));
    }
  });

  ws.onerror = error => {
    console.error("WebSocket error:", error);
    ws.close();
    reject(error);
  };

  ws.onclose = event => {
    console.log("Client: WebSocket closed", event.code, event.reason);
    if (!pongReceived) {
      reject(new Error("Connection closed without receiving pong"));
    }
  };

  await promise;
});

// Records every frame the server receives, with its payload as text, so a test
// can prove what was sent and that a rejected payload wasn't sent as an empty
// frame. The server closes the connection once it receives the "done" text message.
function startRecordingServer() {
  const received: string[] = [];
  const server = Bun.serve({
    port: 0,
    websocket: {
      message(ws, message) {
        received.push(typeof message === "string" ? `text:${message}` : `binary:${message.toString()}`);
        if (message === "done") ws.close();
      },
      ping(_ws, data) {
        received.push(`ping:${data.toString()}`);
      },
      pong(_ws, data) {
        received.push(`pong:${data.toString()}`);
      },
    },
    fetch(req, server) {
      if (server.upgrade(req)) return undefined;
      return new Response("Upgrade failed", { status: 500 });
    },
  });
  return { server, received };
}

function connect(server: Bun.Server<undefined>) {
  const ws = new WebSocket(`ws://localhost:${server.port}`);
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  ws.onopen = () => opened.resolve();
  ws.onerror = event => opened.reject((event as ErrorEvent).error ?? new Error("WebSocket error"));
  ws.onclose = () => closed.resolve();
  return { ws, opened: opened.promise, closed: closed.promise };
}

function thrownBy(fn: () => void): { name: string; message: string } | undefined {
  try {
    fn();
  } catch (error) {
    const { name, message } = error as Error;
    return { name, message };
  }
  return undefined;
}

const expectedError = (fn: string) => ({
  name: "Error",
  message: `${fn} cannot send a file- or S3-backed Blob synchronously; await blob.bytes() first`,
});

// Bun.file() and S3 blobs aren't in memory, and the client's send paths are
// synchronous. So, like ServerWebSocket, they must throw instead of sending an
// empty frame.
describe("WebSocket client with a file- or S3-backed Blob", () => {
  const blobKinds: [description: string, makeBlob: (dir: string) => Blob][] = [
    ["Bun.file()", dir => Bun.file(path.join(dir, "payload.bin"))],
    ["Bun.file().slice()", dir => Bun.file(path.join(dir, "payload.bin")).slice(0, 4)],
    [
      "S3Client.file()",
      () =>
        new Bun.S3Client({
          accessKeyId: "test",
          secretAccessKey: "test",
          region: "us-east-1",
          bucket: "my-bucket",
          endpoint: "http://localhost:1",
        }).file("payload.bin"),
    ],
  ];

  test.concurrent.each(blobKinds)("%s: send(), ping() and pong() throw and send nothing", async (_, makeBlob) => {
    using dir = tempDir("ws-client-file-blob", { "payload.bin": "file-bytes" });
    const blob = makeBlob(String(dir));
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);
    await opened;

    expect([thrownBy(() => ws.send(blob)), thrownBy(() => ws.ping(blob)), thrownBy(() => ws.pong(blob))]).toEqual([
      expectedError("send"),
      expectedError("ping"),
      expectedError("pong"),
    ]);

    // The connection is still usable, and no frame was sent for the rejected payloads.
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.send("done");
    await closed;
    expect(recording.received).toEqual(["text:done"]);
  });

  // The argument is validated before readyState is checked.
  test.concurrent("send(), ping() and pong() throw in every readyState", async () => {
    using dir = tempDir("ws-client-file-blob", { "payload.bin": "file-bytes" });
    const blob = Bun.file(path.join(String(dir), "payload.bin"));
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);
    const thrown = () => [thrownBy(() => ws.send(blob)), thrownBy(() => ws.ping(blob)), thrownBy(() => ws.pong(blob))];
    const expectedErrors = [expectedError("send"), expectedError("ping"), expectedError("pong")];

    expect(ws.readyState).toBe(WebSocket.CONNECTING);
    expect(thrown()).toEqual(expectedErrors);

    await opened;
    ws.send("done");
    await closed;

    expect(ws.readyState).toBe(WebSocket.CLOSED);
    expect(thrown()).toEqual(expectedErrors);
    expect(ws.bufferedAmount).toBe(0);
    expect(recording.received).toEqual(["text:done"]);
  });
});

// An output of Bun.build() holds a Blob, and the client takes it as that Blob, like ServerWebSocket.
// Each test asserts once the connection has closed, so that a failure leaves no socket behind.
describe("WebSocket client with a Bun.build() output", () => {
  // Without `outdir` the bytes of an output are in memory. With it, the output is a file-backed Blob.
  async function build(dir: string, outdir?: string) {
    const { outputs } = await Bun.build({ entrypoints: [path.join(dir, "entry.js")], minify: true, outdir });
    expect(outputs).toHaveLength(1);
    return outputs[0];
  }

  const sendPingPong = (ws: WebSocket, output: Blob) => [
    thrownBy(() => ws.send(output)),
    thrownBy(() => ws.ping(output)),
    thrownBy(() => ws.pong(output)),
  ];

  test.concurrent("in memory: send(), ping() and pong() carry its bytes", async () => {
    using dir = tempDir("ws-client-build-output", { "entry.js": `console.log("marker-4711");` });
    const output = await build(String(dir));
    const code = await output.text();
    // A payload that is sent as a string calls toString().
    const toString = jest.fn(() => "not the bytes");
    output.toString = toString;
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);
    await opened;

    const thrown = sendPingPong(ws, output);
    ws.send("done");
    await closed;

    expect(code).toContain("marker-4711");
    expect(thrown).toEqual([undefined, undefined, undefined]);
    expect(recording.received).toEqual([`binary:${code}`, `ping:${code}`, `pong:${code}`, "text:done"]);
    expect(toString).not.toHaveBeenCalled();
  });

  test.concurrent("in memory: InvalidStateError while connecting, and a closed socket counts its bytes", async () => {
    using dir = tempDir("ws-client-build-output", { "entry.js": `console.log("marker-4711");` });
    const output = await build(String(dir));
    const invalidState = { name: "InvalidStateError", message: "The object is in an invalid state." };
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);

    const connecting = { readyState: ws.readyState, thrown: sendPingPong(ws, output) };
    await opened;
    ws.send("done");
    await closed;
    const afterClose = {
      readyState: ws.readyState,
      thrown: sendPingPong(ws, output),
      bufferedAmount: ws.bufferedAmount,
    };

    expect(connecting).toEqual({
      readyState: WebSocket.CONNECTING,
      thrown: [invalidState, invalidState, invalidState],
    });
    // A closed socket ignores ping() and pong(), and send() counts the bytes that it does not send.
    expect(afterClose).toEqual({
      readyState: WebSocket.CLOSED,
      thrown: [undefined, undefined, undefined],
      bufferedAmount: output.size,
    });
    expect(recording.received).toEqual(["text:done"]);
  });

  test.concurrent("in memory and over 125 bytes: ping() and pong() throw a RangeError", async () => {
    using dir = tempDir("ws-client-build-output", {
      "entry.js": `console.log("${Buffer.alloc(200, "x").toString()}");`,
    });
    const output = await build(String(dir));
    const code = await output.text();
    const tooLarge = {
      name: "RangeError",
      message: `The data size must not be greater than 125 bytes. Received ${output.size} bytes.`,
    };
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);
    await opened;

    // A data frame has no such limit.
    const thrown = sendPingPong(ws, output);
    ws.send("done");
    await closed;

    expect(output.size).toBeGreaterThan(125);
    expect(thrown).toEqual([undefined, tooLarge, tooLarge]);
    expect(recording.received).toEqual([`binary:${code}`, "text:done"]);
  });

  test.concurrent("written to outdir: send(), ping() and pong() throw in every readyState", async () => {
    using dir = tempDir("ws-client-build-output", { "entry.js": `console.log("marker-4711");` });
    const output = await build(String(dir), path.join(String(dir), "out"));
    const errors = [expectedError("send"), expectedError("ping"), expectedError("pong")];
    const recording = startRecordingServer();
    await using server = recording.server;
    const { ws, opened, closed } = connect(server);

    const connecting = { readyState: ws.readyState, thrown: sendPingPong(ws, output) };
    await opened;
    const open = { readyState: ws.readyState, thrown: sendPingPong(ws, output) };
    ws.send("done");
    await closed;
    const afterClose = {
      readyState: ws.readyState,
      thrown: sendPingPong(ws, output),
      bufferedAmount: ws.bufferedAmount,
    };

    expect(connecting).toEqual({ readyState: WebSocket.CONNECTING, thrown: errors });
    expect(open).toEqual({ readyState: WebSocket.OPEN, thrown: errors });
    expect(afterClose).toEqual({ readyState: WebSocket.CLOSED, thrown: errors, bufferedAmount: 0 });
    expect(recording.received).toEqual(["text:done"]);
  });
});

// `Response` and `URL` have the cell type of a Blob, so they reach the check for a Blob, and hold none.
test("WebSocket client sends a value that holds no Blob as a string", async () => {
  const values = [{ toString: () => "plain object" }, new Response("body"), new URL("http://example.com/path")];
  const recording = startRecordingServer();
  await using server = recording.server;
  const { ws, opened, closed } = connect(server);
  await opened;

  for (const value of values) {
    ws.send(value as any);
    ws.ping(value as any);
    ws.pong(value as any);
  }
  ws.send("done");
  await closed;

  expect(recording.received).toEqual([
    ...["plain object", "[object Response]", "http://example.com/path"].flatMap(text => [
      `text:${text}`,
      `ping:${text}`,
      `pong:${text}`,
    ]),
    "text:done",
  ]);
});

test("WebSocket client receives a Blob that is no File", async () => {
  await using server = Bun.serve({
    port: 0,
    fetch: (request, server) => void server.upgrade(request),
    websocket: {
      open: ws => void ws.send(new Uint8Array([1, 2, 3])),
      message() {},
    },
  });
  const ws = new WebSocket(server.url);
  ws.binaryType = "blob";
  const { data } = await new Promise<MessageEvent>((resolve, reject) => {
    ws.onmessage = resolve;
    ws.onclose = ws.onerror = reject;
  });
  ws.close();
  expect(data).toBeInstanceOf(Blob);
  expect(data).not.toBeInstanceOf(File);
  expect(structuredClone(data)).not.toBeInstanceOf(File);
  expect(await data.bytes()).toEqual(new Uint8Array([1, 2, 3]));
});

test("no event is made of a message that nobody listens to", async () => {
  const data = new Uint8Array(1);
  using server = Bun.serve({
    port: 0,
    fetch: (request, server) => void server.upgrade(request),
    websocket: {
      open(ws) {
        for (let i = 0; i < 1000; i++) ws.send(data);
        ws.close();
      },
      message() {},
    },
  });
  const count = () => heapStats().objectTypeCounts.MessageEvent ?? 0;
  const before = count();
  const ws = new WebSocket(server.url.href.replace("http", "ws"));
  ws.binaryType = "blob";
  await new Promise(resolve => (ws.onclose = resolve));
  expect(count() - before).toBeLessThan(10);
});
