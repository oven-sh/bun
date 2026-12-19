import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { tls as certificate } from "harness";
import { once } from "node:events";
import http, { type ClientRequest, type RequestOptions } from "node:http";
import https from "node:https";
import { createServer, type AddressInfo, type Server, type Socket } from "node:net";
import { pipeline, Readable, Writable } from "node:stream";
import tls from "node:tls";

/** Ends its request from final(), as the streams of HTTP clients like got do. */
class RequestStream extends Writable {
  constructor(readonly request: ClientRequest) {
    super();
  }
  _write(chunk: Buffer, encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.request.write(chunk, encoding, () => callback());
  }
  _final(callback: (error?: Error | null) => void) {
    this.request.end(callback);
  }
}

let resetting: Server;
let refusedPort: number;
beforeAll(async () => {
  resetting = createServer(socket => {
    socket.on("error", () => {});
    socket.resetAndDestroy();
  });
  const closed = createServer();
  await Promise.all([resetting, closed].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  refusedPort = (closed.address() as AddressInfo).port;
  await new Promise(resolve => closed.close(resolve));
});
afterAll(() => void resetting.close());

const notFound = Object.assign(new Error("not found"), { code: "ENOTFOUND" });
const failures: Record<string, { options: () => RequestOptions; started?: (request: ClientRequest) => void }> = {
  "the connection is refused": { options: () => ({ host: "127.0.0.1", port: refusedPort }) },
  "the server resets the connection": {
    options: () => ({ host: "127.0.0.1", port: (resetting.address() as AddressInfo).port }),
  },
  "the host isn't found": {
    options: () => ({
      host: "host.invalid",
      lookup: (_host, _options, callback) => void setImmediate(callback, notFound, "", 4),
    }),
  },
  "it is destroyed before it is connected": {
    options: () => ({ host: "host.invalid", lookup: () => {} }),
    started: request => setImmediate(() => request.destroy(new Error("too late"))),
  },
};

/** Resolves when all callbacks of a failed request have run. */
async function failed(request: ClientRequest) {
  const errors: Error[] = [];
  request.on("error", error => errors.push(error));
  await new Promise(resolve => request.on("close", resolve));
  for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setImmediate(resolve));
  expect(errors).toHaveLength(1);
}

describe.each([
  ["http", http],
  ["https", https],
])("%s.request()", (_, { request: open }) => {
  describe.each(Object.keys(failures))("when %s", name => {
    const { options, started } = failures[name];
    const start = () => {
      const request = open({ ...options(), method: "POST" });
      started?.(request);
      return request;
    };

    it("the callback of end() gets no error", async () => {
      const request = start();
      const errors: unknown[] = [];
      request.end("body", (error?: Error) => error && errors.push(error));
      await failed(request);
      expect(errors).toEqual([]);
    });

    it("a stream that ends it from final() can try again", async () => {
      let tries = 0;
      while (tries < 3) {
        const stream = new RequestStream(start());
        const errors: Error[] = [];
        stream.on("error", error => errors.push(error));
        stream.end();
        await failed(stream.request);
        expect({ errors, destroyed: stream.errored !== null }).toEqual({ errors: [], destroyed: false });
        tries++;
      }
    });
  });
});

it("the callback of end() is called without an error when the request is destroyed during its upload", async () => {
  const peers: Socket[] = [];
  const server = createServer({ pauseOnConnect: true }, peer => void peers.push(peer.on("error", () => {})));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const request = http.request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, method: "POST" });
  try {
    const events: unknown[] = [];
    request.on("finish", () => events.push("finish"));
    request.on("error", (error: NodeJS.ErrnoException) => events.push(error.code));
    await once(request, "socket");
    await once(request.socket!, "connect");
    // The peer doesn't read, so this stays in the socket.
    request.write(Buffer.alloc(32 << 20));
    request.end((...args: unknown[]) => events.push(args));
    const closed = failed(request);
    request.destroy();
    await closed;
    expect(events).toEqual(["finish", [], "ECONNRESET"]);
  } finally {
    request.destroy();
    for (const peer of peers) peer.destroy();
    server.close();
  }
});

it.each([
  ["destroy(error)", "EBOOM"],
  ["its signal", "ABORT_ERR"],
])("an upload over https that is stopped by %s doesn't finish", async (how, code) => {
  const peers: Socket[] = [];
  const server = tls.createServer({ ...certificate, pauseOnConnect: true }, peer => {
    peers.push(peer.on("error", () => {}));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const abort = new AbortController();
  const request = https.request({
    host: "127.0.0.1",
    port: (server.address() as AddressInfo).port,
    method: "POST",
    rejectUnauthorized: false,
    signal: abort.signal,
  });
  try {
    const events: unknown[] = [];
    request.on("finish", () => events.push("finish"));
    request.on("error", (error: NodeJS.ErrnoException) => events.push(error.code));
    await once(request, "socket");
    await once(request.socket!, "secureConnect");
    // The peer doesn't read, so what the request writes waits behind this.
    const filler = Buffer.alloc(1 << 20);
    while (request.socket!.write(filler)) {}
    request.end("body", (...args: unknown[]) => events.push(args));
    const closed = failed(request);
    if (how === "its signal") abort.abort();
    else request.destroy(Object.assign(new Error("boom"), { code }));
    await closed;
    expect(events).toEqual([code]);
  } finally {
    request.destroy();
    for (const peer of peers) peer.destroy();
    server.close();
  }
});

it("the callback of end() gets no error when the server has reset the connection and the client hasn't seen it", async () => {
  const { promise: accepted, resolve: onAccepted } = Promise.withResolvers<Socket>();
  const server = createServer(onAccepted);
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const request = http.request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, method: "POST" });
    request.flushHeaders();
    const [socket] = await Promise.all([accepted, once(request, "socket").then(([it]) => once(it, "connect"))]);
    socket.on("error", () => {});
    const errors: unknown[] = [];
    const closed = failed(request);
    socket.resetAndDestroy();
    Bun.sleepSync(20);
    request.end("body", (error?: Error) => error && errors.push(error));
    await closed;
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

it.each([
  ["its last write fails", ["late"], ["finish", "error", "pipeline"]],
  ["an earlier write has failed", ["late", "later"], ["error", "pipeline"]],
])("events of an upload from pipeline() over a connection that was reset, when %s", async (_, chunks, expected) => {
  const { promise: accepted, resolve: onAccepted } = Promise.withResolvers<Socket>();
  const server = createServer(onAccepted);
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const request = http.request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, method: "POST" });
    request.flushHeaders();
    const [socket] = await Promise.all([accepted, once(request, "socket").then(([it]) => once(it, "connect"))]);
    socket.on("error", () => {});
    const events: string[] = [];
    const errors: unknown[] = [];
    request.on("finish", () => events.push("finish"));
    request.on("error", error => {
      events.push("error");
      errors.push(error);
    });
    const closed = failed(request);
    socket.resetAndDestroy();
    Bun.sleepSync(20);
    pipeline(Readable.from(chunks), request, error => {
      events.push("pipeline");
      errors.push(error);
    });
    await closed;
    expect(events).toEqual(expected);
    // BSD kernels report a send() after a received reset as EPIPE, the others as ECONNRESET.
    expect(errors[0]).toMatchObject({ syscall: "write", code: expect.stringMatching(/^(ECONNRESET|EPIPE)$/) });
    expect(errors[1]).toBe(errors[0]);
  } finally {
    server.close();
  }
});
