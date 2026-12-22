import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, isLinux, isMacOS, isWindows, nodeExe, tempDir, tls as tlsCert } from "harness";
import http from "http";

import { once } from "node:events";
import https from "node:https";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { getDefaultHighWaterMark, PassThrough, Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import tls from "node:tls";
import { WebSocketServer } from "ws";

const ESTABLISHED = "HTTP/1.1 200 Connection established\r\n\r\n";
// The server's default response to a request its parser rejects (no 'clientError' listener).
const BAD_REQUEST = "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n";

// Writes one raw request and resolves with everything the server sent plus the
// client-side events seen before the connection closed.
function rawRequest(address: AddressInfo, request: string) {
  const { promise, resolve } = Promise.withResolvers<{ response: string; events: string[] }>();
  const client = net.connect(address.port, address.address, () => client.write(request));
  const received: Buffer[] = [];
  const events: string[] = [];
  client.on("data", (chunk: Buffer) => received.push(chunk));
  client.on("end", () => events.push("end"));
  client.on("error", (err: NodeJS.ErrnoException) => events.push(`error:${err.code}`));
  client.on("close", () => resolve({ response: Buffer.concat(received).toString(), events }));
  return promise;
}

// A partial head emits nothing on the server, so a whole request on a second connection is the
// barrier: the server has read what was written before by the time it has answered and closed
// that connection.
async function untilTheServerHasRead(connect: () => net.Socket) {
  const barrier = connect();
  barrier.resume();
  barrier.end("GET /barrier HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n");
  await once(barrier, "close");
}

// Writes a request head in two parts that reach the server's parser in two reads.
async function writeInTwoReads(
  client: net.Socket,
  address: AddressInfo,
  first: string,
  second: string,
  connect = (): net.Socket => net.connect(address.port, address.address),
) {
  client.write(first);
  await untilTheServerHasRead(connect);
  client.write(second);
}

describe("HTTP server CONNECT", () => {
  test("should handle backpressure", async () => {
    // Several times what loopback accepts in one write, so the target's end()
    // waits for buffered bytes and the proxy pipes across many reads.
    const payload = Buffer.alloc(8 * 1024 * 1024, "bun");
    const responseHeader = "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n";
    const proxyResponse = "HTTP/1.1 200 Connection established\r\nConnection: close\r\n\r\n";
    await using proxyServer = http.createServer((req, res) => {
      res.end("Hello World from proxy server");
    });
    await using targetServer = net.createServer(socket => {
      // Accepted net sockets start in Node's flowing=null state; drain the
      // inbound GET so 'end' can fire and server.close() can resolve.
      socket.resume();
      socket.write(responseHeader);
      socket.end(payload);
    });
    let connectRequest: { method?: string; url?: string; proxyAuthorization?: string; head?: Buffer } = {};
    proxyServer.on("connect", (req, socket, head) => {
      connectRequest = {
        method: req.method,
        url: req.url,
        proxyAuthorization: req.headers["proxy-authorization"],
        head,
      };
      const [host, port] = req.url?.split(":") ?? [];

      const serverSocket = net.connect(parseInt(port), host, async () => {
        socket.write(proxyResponse);
        serverSocket.pipe(socket);
        socket.pipe(serverSocket);
      });
      serverSocket.on("error", err => {
        socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
      });
      socket.on("error", err => {
        serverSocket.destroy();
      });

      socket.on("end", () => serverSocket.end());
      serverSocket.on("end", () => socket.end());
    });
    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    await once(targetServer.listen(0, "127.0.0.1"), "listening");
    const targetAddress = targetServer.address() as AddressInfo;

    const target = `${targetAddress.address}:${targetAddress.port}`;
    const client = net.connect({ port: proxyAddress.port, host: proxyAddress.address }, () => {
      client.write(
        `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: Basic dXNlcjpwYXNzd29yZA==\r\n\r\n`,
      );
    });
    const received: Buffer[] = [];
    const { promise: response, resolve, reject } = Promise.withResolvers<Buffer>();
    let sentRequest = false;
    client.on("data", (data: Buffer) => {
      received.push(data);
      if (!sentRequest && Buffer.concat(received).includes(proxyResponse)) {
        sentRequest = true;
        client.write("GET / HTTP/1.1\r\nHost: www.example.com:80\r\nConnection: close\r\n\r\n");
      }
    });
    client.on("error", reject);
    client.on("end", () => resolve(Buffer.concat(received)));

    const expected = Buffer.concat([Buffer.from(proxyResponse), Buffer.from(responseHeader), payload]);
    const tunneled = await response;
    // Compared by hand: a failed toEqual on 8 MiB buffers prints megabytes of diff.
    expect({
      connectRequest,
      response: { length: tunneled.length, equalsExpected: tunneled.equals(expected) },
    }).toEqual({
      connectRequest: {
        method: "CONNECT",
        url: target,
        proxyAuthorization: "Basic dXNlcjpwYXNzd29yZA==",
        head: Buffer.alloc(0),
      },
      response: { length: expected.length, equalsExpected: true },
    });
  });

  test("should handle data, drain, end and close events", async () => {
    // One write of this size doesn't fill the loopback buffers, so the loop
    // below runs a few times before write() returns false.
    const chunk = Buffer.alloc(1024 * 1024, "bun");
    await using proxyServer = http.createServer((req, res) => {
      res.end("Hello World from proxy server");
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;
    const proxyReceived: Buffer[] = [];
    const clientReceived: Buffer[] = [];
    const proxyEvents: string[] = [];
    let connectRequest: { url?: string; head?: Buffer } = {};
    let writes = 0;

    const { promise: proxyClosed, resolve: resolveProxyClosed, reject: rejectProxy } = Promise.withResolvers<void>();
    const { promise: clientEnded, resolve: resolveClientEnded, reject: rejectClient } = Promise.withResolvers<void>();
    const clientSocket = net.connect(proxyAddress.port, proxyAddress.address, () => {
      clientSocket.write("CONNECT localhost:80 HTTP/1.1\r\nHost: localhost:80\r\nConnection: close\r\n\r\n");
    });
    clientSocket.on("error", rejectClient);
    clientSocket.on("data", (data: Buffer) => clientReceived.push(data));
    clientSocket.on("end", () => {
      clientSocket.end();
      resolveClientEnded();
    });

    proxyServer.on("connect", (req, socket, head) => {
      connectRequest = { url: req.url, head };
      socket.on("data", data => proxyReceived.push(data));
      socket.on("end", () => proxyEvents.push("end"));
      socket.on("close", () => {
        proxyEvents.push("close");
        resolveProxyClosed();
      });
      socket.on("drain", () => {
        proxyEvents.push("drain");
        socket.end();
      });
      socket.on("error", rejectProxy);
      // write until backpressure
      do {
        writes++;
      } while (socket.write(chunk));
      clientSocket.write("Hello World");
    });

    await Promise.all([proxyClosed, clientEnded]);
    const expected = Buffer.concat(Array.from({ length: writes }, () => chunk));
    const received = Buffer.concat(clientReceived);
    expect({
      connectRequest,
      proxyReceived: Buffer.concat(proxyReceived).toString(),
      proxyEvents,
      clientReceived: { length: received.length, equalsExpected: received.equals(expected) },
    }).toEqual({
      connectRequest: { url: "localhost:80", head: Buffer.alloc(0) },
      proxyReceived: "Hello World",
      proxyEvents: ["drain", "end", "close"],
      clientReceived: { length: expected.length, equalsExpected: true },
    });
  });

  test("should handle CONNECT with invalid target", async () => {
    await using proxyServer = http.createServer((req, res) => {
      res.end("Hello World from proxy server");
    });

    proxyServer.on("connect", (req, socket, head) => {
      const [host, port] = req.url?.split(":") ?? [];

      const serverSocket = net.connect(parseInt(port) || 80, host, () => {
        socket.write(`HTTP/1.1 200 Connection established\r\n\r\n`);
        serverSocket.pipe(socket);
        socket.pipe(serverSocket);
      });

      serverSocket.on("error", err => {
        socket.write("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        socket.end();
      });

      socket.on("error", () => serverSocket.destroy());
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    // A loopback port with no listener, so the upstream connect is refused
    // without DNS. The established connection keeps the port bound, so a
    // concurrent listen(0) can't claim it during the test. localAddress has
    // bind() choose it: a port that connect() chose, Linux may also choose for
    // the upstream socket, which then connects to itself.
    await using sink = net.createServer();
    await once(sink.listen(0, "127.0.0.1"), "listening");
    const holder = net.connect({
      port: (sink.address() as AddressInfo).port,
      host: "127.0.0.1",
      localAddress: "127.0.0.1",
    });
    await once(holder, "connect");
    const target = `127.0.0.1:${holder.localPort}`;

    const result = await rawRequest(proxyAddress, `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
    holder.destroy();
    expect(result).toEqual({ response: "HTTP/1.1 502 Bad Gateway\r\n\r\n", events: ["end"] });
  });

  // TODO: timeout is not supported in bun socket yet
  test.todo("should handle socket timeout", async () => {
    await using proxyServer = http.createServer();
    let timeoutFired = false;

    proxyServer.on("connect", (req, socket, head) => {
      (socket as net.Socket).setTimeout(100);
      socket.on("timeout", () => {
        timeoutFired = true;
        socket.write("HTTP/1.1 408 Request Timeout\r\n\r\n");
        socket.end();
      });

      // Don't send any response immediately
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
      client.write("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com\r\n\r\n");
    });

    const { promise, resolve } = Promise.withResolvers<string>();
    const received: string[] = [];

    client.on("data", data => {
      received.push(data.toString());
    });

    client.on("end", () => {
      resolve(received.join(""));
    });

    const response = await promise;
    expect(timeoutFired).toBe(true);
    expect(response).toContain("408 Request Timeout");
  });

  // 8 MiB that line up with no chunk and no read: 251 is prime.
  const tunnelPayload = Buffer.alloc(8 * 1024 * 1024, Buffer.from(Array.from({ length: 251 }, (_, i) => i)));
  // A read is at most 512 KiB (LIBUS_RECV_BUFFER_LENGTH). The read that fills the buffer stops the reads,
  // and one more can be on its way to JS by then.
  const maxReadAhead = 2 * 512 * 1024;

  describe.each([
    ["http", "CONNECT"],
    ["http", "Upgrade"],
    ["https", "CONNECT"],
    ["https", "Upgrade"],
  ] as const)("read backpressure of an %s %s tunnel", (protocol, kind) => {
    const secure = protocol === "https";
    const handshake =
      kind === "CONNECT"
        ? "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n"
        : "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: tunnel\r\n\r\n";
    const accept =
      kind === "CONNECT"
        ? "HTTP/1.1 200 Connection established\r\n\r\n"
        : "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: tunnel\r\n\r\n";
    const payload = tunnelPayload;
    const total = payload.length;

    // The helpers of one test, around the sockets of that test.
    function setup() {
      const sockets: net.Socket[] = [];

      async function listen(onTunnel: (socket: net.Socket) => void, onRequest?: http.RequestListener) {
        const server = secure ? https.createServer({ key: tlsCert.key, cert: tlsCert.cert }) : http.createServer();
        server.on(kind === "CONNECT" ? "connect" : "upgrade", (req, socket) => {
          sockets.push(socket as net.Socket);
          onTunnel(socket as net.Socket);
        });
        server.on("request", onRequest ?? ((req, res) => res.end("ok")));
        await once(server.listen(0, "127.0.0.1"), "listening");
        return server;
      }

      function connect(server: http.Server) {
        const { port } = server.address() as AddressInfo;
        const socket = secure
          ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
          : net.connect(port, "127.0.0.1");
        sockets.push(socket);
        return socket;
      }

      // One exchange on a connection of its own: the event loop reads every socket that has bytes on the way.
      async function barrier(server: http.Server) {
        const socket = connect(server);
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        let response = "";
        socket.on("data", chunk => (response += chunk));
        socket.on("error", reject);
        socket.on("end", () => socket.end());
        socket.on("close", () => (response.endsWith("ok") ? resolve() : reject(new Error("barrier: " + response))));
        socket.write("GET /barrier HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n");
        await promise;
      }

      // The server has read all that it is going to read when the buffered length is the same after three
      // barriers in a row. Reads only stop at or above the high water mark.
      async function untilReadsStop(server: http.Server, tunnel: net.Socket) {
        let last = -1;
        for (let same = 0, barriers = 0; same < 3; barriers++) {
          if (barriers === 100) throw new Error(`the reads did not stop, ${last} bytes are buffered`);
          await barrier(server);
          const buffered = tunnel.readableLength;
          same = buffered === last && buffered >= tunnel.readableHighWaterMark ? same + 1 : 0;
          last = buffered;
        }
        return last;
      }

      async function openTunnel(server: http.Server) {
        const client = connect(server);
        client.write(handshake);
        const { promise: accepted, resolve: onAccepted } = Promise.withResolvers<void>();
        client.once("data", () => onAccepted());
        await unlessClosed(client, accepted);
        return client;
      }

      return {
        listen,
        connect,
        barrier,
        untilReadsStop,
        openTunnel,
        // Declared after the server: the sockets go first, so that the server can close, also when an assertion fails.
        destroySockets: () => ({ [Symbol.dispose]: () => sockets.splice(0).forEach(socket => socket.destroy()) }),
      };
    }

    // Sends the payload as fast as the socket takes it.
    function sendPayload(client: net.Socket) {
      let offset = 0;
      const pump = () => {
        while (offset < total) {
          const end = Math.min(offset + 64 * 1024, total);
          const more = client.write(payload.subarray(offset, end));
          offset = end;
          if (!more) return;
        }
      };
      client.on("drain", pump);
      pump();
    }

    // Rejects when the socket fails or closes before the promise settles.
    function unlessClosed<T>(socket: net.Socket, promise: Promise<T>) {
      const { promise: closed, reject } = Promise.withResolvers<never>();
      const onClose = () => reject(new Error("the socket closed first"));
      if (socket.destroyed) onClose();
      socket.once("error", reject).once("close", onClose);
      return Promise.race([promise, closed]).finally(() => socket.off("error", reject).off("close", onClose));
    }

    // The server writes only the accept line, which the socket takes at once: Node.js emits no 'drain' in these tests.
    test("a full buffer stops the reads, and resume() delivers every byte", async () => {
      const t = setup();
      let drains = 0;
      const { promise: tunnelPromise, resolve: onTunnel } = Promise.withResolvers<net.Socket>();
      await using server = await t.listen(socket => {
        socket.pause();
        socket.on("drain", () => drains++);
        socket.write(accept);
        onTunnel(socket);
      });
      using _ = t.destroySockets();
      const client = await t.openTunnel(server);
      sendPayload(client);
      const tunnel = await tunnelPromise;

      // Without read backpressure the socket holds the whole payload.
      const buffered = await t.untilReadsStop(server, tunnel);
      expect(buffered).toBeLessThanOrEqual(tunnel.readableHighWaterMark + maxReadAhead);

      // resume() with a full buffer starts no reads: the reader has made no room yet.
      tunnel.resume();
      tunnel.pause();
      await t.barrier(server);
      expect(tunnel.readableLength).toBe(buffered);

      const chunks: Buffer[] = [];
      let received = 0;
      const { promise: receivedAll, resolve: onReceivedAll } = Promise.withResolvers<void>();
      tunnel.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        received += chunk.length;
        if (received >= total) onReceivedAll();
      });
      tunnel.resume();
      await unlessClosed(tunnel, receivedAll);
      expect({ intact: Buffer.concat(chunks).equals(payload), drains }).toEqual({ intact: true, drains: 0 });
    });

    // An open Upgrade tunnel runs the same code as a CONNECT tunnel. The tests below move 8 to 24 MiB
    // each, on one thread, so they run for CONNECT only.
    if (kind === "Upgrade") return;

    // The reader takes the first half as fast as it arrives, so the kernel holds megabytes for the
    // socket when it pauses, and one turn of the read loop can take them all.
    test("a pause in the middle of a fast transfer stops the reads after two of them", async () => {
      const t = setup();
      const chunks: Buffer[] = [];
      let received = 0;
      let drains = 0;
      const { promise: pausedTunnel, resolve: onPaused } = Promise.withResolvers<net.Socket>();
      const { promise: receivedAll, resolve: onReceivedAll } = Promise.withResolvers<void>();
      await using server = await t.listen(socket => {
        socket.write(accept);
        socket.on("drain", () => drains++);
        socket.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          const before = received;
          received += chunk.length;
          if (before < total / 2 && received >= total / 2) {
            socket.pause();
            onPaused(socket);
          }
          if (received >= total) onReceivedAll();
        });
      });
      using _ = t.destroySockets();
      const client = await t.openTunnel(server);
      sendPayload(client);
      const tunnel = await unlessClosed(client, pausedTunnel);

      expect(await t.untilReadsStop(server, tunnel)).toBeLessThanOrEqual(tunnel.readableHighWaterMark + maxReadAhead);

      tunnel.resume();
      await unlessClosed(tunnel, receivedAll);
      expect({ intact: Buffer.concat(chunks).equals(payload), drains }).toEqual({ intact: true, drains: 0 });
    });

    // pipe() pauses the socket when the destination is full and resumes it on 'drain'. The buffer is
    // full at that resume(), so the reads stay stopped until the destination has taken a chunk.
    test("pipe() to a slow destination holds a bounded buffer", async () => {
      const t = setup();
      const chunks: Buffer[] = [];
      let received = 0;
      let drains = 0;
      let maxBuffered = 0;
      const { promise: receivedAll, resolve: onReceivedAll } = Promise.withResolvers<net.Socket>();
      await using server = await t.listen(socket => {
        socket.write(accept);
        socket.on("drain", () => drains++);
        socket.pipe(
          new Writable({
            highWaterMark: 16 * 1024,
            write(chunk, encoding, callback) {
              chunks.push(chunk);
              received += chunk.length;
              maxBuffered = Math.max(maxBuffered, socket.readableLength);
              if (received >= total) onReceivedAll(socket);
              setImmediate(callback);
            },
          }),
        );
      });
      using _ = t.destroySockets();
      const client = await t.openTunnel(server);
      sendPayload(client);
      const tunnel = await unlessClosed(client, receivedAll);

      expect(maxBuffered).toBeLessThanOrEqual(tunnel.readableHighWaterMark + maxReadAhead);
      expect({ intact: Buffer.concat(chunks).equals(payload), drains }).toEqual({ intact: true, drains: 0 });
    });

    // The server pauses the reads of an HTTP connection whose response the client does not take (flood
    // prevention). The tunnel behind that response has the socket's own backpressure.
    test("the drain of the response ahead does not resume the reads that a full buffer stopped", async () => {
      const t = setup();
      const responseWritten = Promise.withResolvers<void>();
      const { promise: tunnelPromise, resolve: onTunnel } = Promise.withResolvers<net.Socket>();
      await using server = await t.listen(
        socket => {
          // An earlier request left the socket flowing. Paused, it buffers what it reads.
          socket.pause();
          onTunnel(socket);
        },
        (req, res) => {
          if (req.url !== "/unread") return void res.end("ok");
          // More than the kernel takes for a client that does not read.
          const chunk = Buffer.alloc(8 * 1024, "r");
          for (let written = 0; written < 16 * 1024 * 1024; written += chunk.length) res.write(chunk);
          res.end();
          responseWritten.resolve();
        },
      );
      using _ = t.destroySockets();
      const client = t.connect(server);
      client.pause();
      client.write("GET /unread HTTP/1.1\r\nHost: example.com\r\n\r\n");
      await unlessClosed(client, responseWritten.promise);
      client.write(handshake);
      const tunnel = await unlessClosed(client, tunnelPromise);
      sendPayload(client);
      const buffered = await t.untilReadsStop(server, tunnel);

      // The client takes the response. It ends with the last chunk of the chunked encoding.
      const { promise: responseRead, resolve: onResponseRead } = Promise.withResolvers<void>();
      const lastChunk = Buffer.from("\r\n0\r\n\r\n");
      let tail: Buffer = Buffer.alloc(0);
      client.on("data", (chunk: Buffer) => {
        tail = (chunk.length < lastChunk.length ? Buffer.concat([tail, chunk]) : chunk).subarray(-lastChunk.length);
        if (tail.equals(lastChunk)) onResponseRead();
      });
      client.resume();
      await unlessClosed(client, responseRead);
      await t.barrier(server);
      expect(tunnel.readableLength).toBe(buffered);
    });

    // The reader takes each chunk at once here. A reader that falls behind still loses what it has
    // not taken when the connection closes.
    test("end() behind a full buffer leaves the reads stopped, and the rest, 'end' and 'close' still arrive", async () => {
      const t = setup();
      const { promise: tunnelPromise, resolve: onTunnel } = Promise.withResolvers<net.Socket>();
      await using server = await t.listen(socket => {
        socket.pause();
        socket.write(accept);
        onTunnel(socket);
      });
      using _ = t.destroySockets();
      const client = await t.openTunnel(server);
      const sent = payload.subarray(0, 1024 * 1024);
      client.end(sent);
      const tunnel = await tunnelPromise;
      const buffered = await t.untilReadsStop(server, tunnel);
      expect(buffered).toBeLessThan(sent.length);

      // The socket stays paused with these listeners: pause() was explicit.
      const events: string[] = [];
      const chunks: Buffer[] = [];
      tunnel.on("data", (chunk: Buffer) => chunks.push(chunk));
      tunnel.on("end", () => events.push("end"));
      const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
      tunnel.on("close", () => onClosed());

      // end() sends the FIN and leaves the reads stopped.
      tunnel.end();
      await t.barrier(server);
      expect({ buffered: tunnel.readableLength, events }).toEqual({ buffered, events: [] });

      tunnel.resume();
      await closed;
      expect({ intact: Buffer.concat(chunks).equals(sent), events }).toEqual({ intact: true, events: ["end"] });
    });
  });

  // Bytes that reach the socket of an 'upgrade' listener before handleUpgrade() fill its buffer and stop
  // the reads. The WebSocket takes the connection over from that socket, so it has to start them again.
  test("handleUpgrade() after the upgrade socket stopped its reads still receives frames", async () => {
    await using server = http.createServer();
    const wss = new WebSocketServer({ noServer: true });
    const upgradeSocket = Promise.withResolvers<net.Socket>();
    const proceed = Promise.withResolvers<void>();
    server.on("upgrade", async (req, socket, head) => {
      upgradeSocket.resolve(socket as net.Socket);
      await proceed.promise;
      wss.handleUpgrade(req, socket, head, ws => ws.on("message", data => ws.send(String(data))));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;

    const client = net.connect(port, "127.0.0.1");
    using _ = {
      [Symbol.dispose]: () => {
        client.destroy();
        wss.close();
      },
    };
    const received: Buffer[] = [];
    const echoed = Promise.withResolvers<void>();
    // The unmasked echo of the text frame below: FIN + text, length 5, "hello".
    const echo = Buffer.from([0x81, 0x05, ...Buffer.from("hello")]);
    const fail = (error: Error) => {
      upgradeSocket.reject(error);
      echoed.reject(error);
    };
    // The test awaits one of the two at a time.
    upgradeSocket.promise.catch(() => {});
    echoed.promise.catch(() => {});
    client.on("error", fail);
    client.on("close", () => fail(new Error("the connection closed before the echo")));
    client.on("data", (chunk: Buffer) => {
      received.push(chunk);
      if (Buffer.concat(received).includes(echo)) echoed.resolve();
    });
    client.write(
      `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
    );

    // A masked frame from the client: 2 bytes of header, the mask, the payload.
    const mask = [1, 2, 3, 4];
    const frame = (opcode: number, payload: Buffer) =>
      Buffer.from([0x80 | opcode, 0x80 | payload.length, ...mask, ...payload.map((byte, i) => byte ^ mask[i % 4])]);

    // Exactly one high water mark of early bytes, sent once the listener has the socket: the socket
    // buffers all of them, so the text frame after them is the first byte that the WebSocket reads.
    // They are pongs, which a server ignores, so they are also valid for a WebSocket that would get them.
    const socket = await upgradeSocket.promise;
    const highWaterMark = socket.readableHighWaterMark;
    const pongs: Buffer[] = [];
    for (let left = highWaterMark; left > 0;) {
      // A frame is 6 to 131 bytes. Never leave less than a frame.
      const length = left <= 131 ? left : Math.min(131, left - 6);
      pongs.push(frame(0xa, Buffer.alloc(length - 6)));
      left -= length;
    }
    client.write(Buffer.concat(pongs));
    while (socket.readableLength < highWaterMark && !socket.destroyed && !client.destroyed) {
      await new Promise(resolve => setImmediate(resolve));
    }
    expect(socket.readableLength).toBe(highWaterMark);
    proceed.resolve();

    client.write(frame(0x1, Buffer.from("hello")));
    await echoed.promise;
    expect(Buffer.concat(received).toString("latin1")).toStartWith("HTTP/1.1 101 ");
  });

  test("should deliver bytes following a CONNECT request with Content-Length: 0 to the connect socket, not as a new request", async () => {
    const requestUrls: string[] = [];
    await using proxyServer = http.createServer((req, res) => {
      requestUrls.push(req.url ?? "");
      res.end();
    });

    const pipelined = "GET /pipelined HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const afterEstablished = "GET /after-established HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const expectedTunneled = pipelined + afterEstablished;

    const { promise: tunneled, resolve: resolveTunneled, reject: rejectTunneled } = Promise.withResolvers<string>();
    proxyServer.on("connect", (req, socket, head) => {
      const chunks: Buffer[] = [head];
      let receivedLength = head.length;
      socket.on("data", chunk => {
        chunks.push(chunk);
        receivedLength += chunk.length;
        if (receivedLength >= Buffer.byteLength(expectedTunneled)) {
          socket.end();
        }
      });
      socket.on("end", () => {
        resolveTunneled(Buffer.concat(chunks).toString());
      });
      socket.on("error", rejectTunneled);
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    const { promise: clientReceived, resolve: resolveClient, reject: rejectClient } = Promise.withResolvers<string>();
    const received: string[] = [];
    const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
      client.write(`CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nContent-Length: 0\r\n\r\n${pipelined}`);
    });
    client.on("data", data => {
      received.push(data.toString());
      if (received.join("") === "HTTP/1.1 200 Connection established\r\n\r\n") {
        client.write(afterEstablished);
      }
    });
    client.on("error", rejectClient);
    client.on("end", () => {
      client.end();
      resolveClient(received.join(""));
    });

    expect(await tunneled).toBe(expectedTunneled);
    expect(await clientReceived).toBe("HTTP/1.1 200 Connection established\r\n\r\n");
    expect(requestUrls).toEqual([]);
  });

  // Node v26.3.0 tunnels "5\r\nhello\r\n0\r\n\r\nGET ..." verbatim — the chunked framing
  // bytes reach the connect socket un-decoded and no 'request' event fires.
  test("should deliver bytes following a CONNECT request with Transfer-Encoding: chunked raw, not chunk-decoded", async () => {
    const requestUrls: string[] = [];
    await using proxyServer = http.createServer((req, res) => {
      requestUrls.push(req.url ?? "");
      res.end();
    });

    const pipelined = "5\r\nhello\r\n0\r\n\r\nGET /smuggled HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const afterEstablished = "GET /after-established HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const expectedTunneled = pipelined + afterEstablished;

    const { promise: tunneled, resolve: resolveTunneled, reject: rejectTunneled } = Promise.withResolvers<string>();
    proxyServer.on("connect", (req, socket, head) => {
      const chunks: Buffer[] = [head];
      let receivedLength = head.length;
      socket.on("data", chunk => {
        chunks.push(chunk);
        receivedLength += chunk.length;
        if (receivedLength >= Buffer.byteLength(expectedTunneled)) {
          socket.end();
        }
      });
      socket.on("end", () => {
        resolveTunneled(Buffer.concat(chunks).toString());
      });
      socket.on("error", rejectTunneled);
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    const { promise: clientReceived, resolve: resolveClient, reject: rejectClient } = Promise.withResolvers<string>();
    const received: string[] = [];
    const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
      client.write(
        `CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nTransfer-Encoding: chunked\r\n\r\n${pipelined}`,
      );
    });
    client.on("data", data => {
      received.push(data.toString());
      if (received.join("") === "HTTP/1.1 200 Connection established\r\n\r\n") {
        client.write(afterEstablished);
      }
    });
    client.on("error", rejectClient);
    client.on("end", () => {
      client.end();
      resolveClient(received.join(""));
    });

    expect(await tunneled).toBe(expectedTunneled);
    expect(await clientReceived).toBe("HTTP/1.1 200 Connection established\r\n\r\n");
    expect(requestUrls).toEqual([]);
  });

  // Node v26.3.0 tunnels "helloGET /smuggled ..." verbatim — the declared body and
  // everything after it reach the connect socket and no 'request' event fires.
  test("should deliver the body and trailing bytes of a CONNECT request with a nonzero Content-Length to the connect socket, not as a new request", async () => {
    const requestUrls: string[] = [];
    await using proxyServer = http.createServer((req, res) => {
      requestUrls.push(req.url ?? "");
      res.end();
    });

    const pipelined = "helloGET /smuggled HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const afterEstablished = "GET /after-established HTTP/1.1\r\nHost: example.com\r\n\r\n";
    const expectedTunneled = pipelined + afterEstablished;

    const { promise: tunneled, resolve: resolveTunneled, reject: rejectTunneled } = Promise.withResolvers<string>();
    proxyServer.on("connect", (req, socket, head) => {
      const chunks: Buffer[] = [head];
      let receivedLength = head.length;
      socket.on("data", chunk => {
        chunks.push(chunk);
        receivedLength += chunk.length;
        if (receivedLength >= Buffer.byteLength(expectedTunneled)) {
          socket.end();
        }
      });
      socket.on("end", () => {
        resolveTunneled(Buffer.concat(chunks).toString());
      });
      socket.on("error", rejectTunneled);
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    const { promise: clientReceived, resolve: resolveClient, reject: rejectClient } = Promise.withResolvers<string>();
    const received: string[] = [];
    const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
      client.write(`CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nContent-Length: 5\r\n\r\n${pipelined}`);
    });
    client.on("data", data => {
      received.push(data.toString());
      if (received.join("") === "HTTP/1.1 200 Connection established\r\n\r\n") {
        client.write(afterEstablished);
      }
    });
    client.on("error", rejectClient);
    client.on("end", () => {
      client.end();
      resolveClient(received.join(""));
    });

    expect(await tunneled).toBe(expectedTunneled);
    expect(await clientReceived).toBe("HTTP/1.1 200 Connection established\r\n\r\n");
    expect(requestUrls).toEqual([]);
  });

  // Node v26.3.0: the request of a 'connect' event has no body, whatever framing the
  // CONNECT declares. It ends with no data and the socket gets each tunnel byte once.
  // The parser enters tunnel mode at the request line only for an authority-form target.
  describe.each([
    ["example.com:80", "Content-Length: 5"],
    ["example.com:80", "Transfer-Encoding: chunked"],
    ["/x", "Content-Length: 5"],
    ["/x", "Transfer-Encoding: chunked"],
  ])("CONNECT %s with %s", (target, framing) => {
    test.each([
      ["a flowing", false],
      ["a paused", true],
    ])("should deliver the tunnel bytes to %s connect socket and none to the request", async (_, paused) => {
      await using proxyServer = http.createServer();
      const payload = "hello tunnel";

      const { promise, resolve, reject } = Promise.withResolvers<{ request: string; tunneled: string }>();
      let tunnelClosed = false;
      proxyServer.on("connect", async (req, socket, head) => {
        try {
          socket.on("error", reject);
          socket.once("close", () => (tunnelClosed = true));
          if (paused) socket.pause();
          socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
          // Paused: every tunnel byte arrives before anything reads the request or the socket.
          // The deadline is below the default test timeout, so a stalled tunnel reports its byte count.
          const deadline = Date.now() + 4000;
          while (paused && socket.readableLength < payload.length) {
            if (tunnelClosed) {
              throw new Error(`tunnel closed with ${socket.readableLength} of ${payload.length} bytes buffered`);
            }
            if (Date.now() > deadline) {
              throw new Error(`only ${socket.readableLength} of ${payload.length} bytes buffered in the paused socket`);
            }
            await new Promise(tick => setImmediate(tick));
          }

          const requestChunks: Buffer[] = [];
          const tunnelChunks: Buffer[] = [head];
          req.on("data", chunk => requestChunks.push(chunk));
          socket.on("data", chunk => tunnelChunks.push(chunk));
          socket.on("end", () => socket.end());
          if (paused) socket.resume();
          await Promise.all([once(req, "end"), once(socket, "end")]);
          resolve({
            request: Buffer.concat(requestChunks).toString(),
            tunneled: Buffer.concat(tunnelChunks).toString(),
          });
        } catch (err) {
          // The server's dispose waits for this socket, and a timeout would hide the error.
          socket.destroy();
          reject(err);
        }
      });

      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
        client.write(`CONNECT ${target} HTTP/1.1\r\nHost: example.com:80\r\n${framing}\r\n\r\n`);
      });
      client.on("error", reject);
      client.once("close", () => (tunnelClosed = true));
      client.once("data", () => client.end(payload));

      expect(await promise).toEqual({ request: "", tunneled: payload });
    });
  });

  // Node v26.3.0: HPE_INVALID_CONTENT_LENGTH — Transfer-Encoding + Content-Length is
  // rejected with a 400 before the 'connect' event is dispatched.
  test("should reject a CONNECT request carrying both Transfer-Encoding and Content-Length with a 400", async () => {
    const requestUrls: string[] = [];
    await using proxyServer = http.createServer((req, res) => {
      requestUrls.push(req.url ?? "");
      res.end();
    });
    let connectEvents = 0;
    proxyServer.on("connect", (req, socket) => {
      connectEvents++;
      socket.end();
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const received: string[] = [];
    const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
      client.write(
        "CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nTransfer-Encoding: chunked\r\nContent-Length: 5\r\n\r\n",
      );
    });
    client.on("data", data => received.push(data.toString()));
    client.on("error", reject);
    client.on("close", () => resolve(received.join("")));

    const response = await promise;
    expect(response).toContain("400 Bad Request");
    expect(connectEvents).toBe(0);
    expect(requestUrls).toEqual([]);
  });

  // A connection is a tunnel once its CONNECT is dispatched, not before. Until then the bytes are
  // HTTP. The request line and the header block can reach the parser in separate reads (a client
  // that writes them separately, or a network that splits the segment), and the head can time
  // out, end early, or fail a check. Every expectation below is Node v26.3.0's.
  describe("before the CONNECT is dispatched", () => {
    test("should emit 'connect' when the header block arrives in a later read", async () => {
      await using proxyServer = http.createServer((req, res) => res.end());
      const { promise: connected, resolve: resolveConnected } = Promise.withResolvers<object>();
      proxyServer.on("connect", (req, socket, head) => {
        resolveConnected({ url: req.url, host: req.headers.host, head: head.toString() });
        socket.end("HTTP/1.1 200 Connection established\r\n\r\n");
      });
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: clientReceived, resolve, reject } = Promise.withResolvers<string>();
      const received: string[] = [];
      const client = net.connect(proxyAddress.port, proxyAddress.address);
      client.on("data", data => received.push(data.toString()));
      client.on("error", reject);
      client.on("close", () => resolve(received.join("")));
      await once(client, "connect");
      await writeInTwoReads(
        client,
        proxyAddress,
        "CONNECT example.com:80 HTTP/1.1\r\nHost: exam",
        "ple.com:80\r\n\r\ntunneled",
      );

      expect(await connected).toEqual({ url: "example.com:80", host: "example.com:80", head: "tunneled" });
      expect(await clientReceived).toBe("HTTP/1.1 200 Connection established\r\n\r\n");
    });

    test("should emit 'connect' when a split CONNECT follows a request on the same connection", async () => {
      await using proxyServer = http.createServer((req, res) => res.end("first"));
      const { promise: connected, resolve: resolveConnected } = Promise.withResolvers<object>();
      proxyServer.on("connect", (req, socket, head) => {
        resolveConnected({ url: req.url, host: req.headers.host, head: head.toString() });
        socket.end("HTTP/1.1 200 Connection established\r\n\r\n");
      });
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: firstAnswered, resolve: resolveFirstAnswered } = Promise.withResolvers<void>();
      const { promise: clientReceived, resolve, reject } = Promise.withResolvers<string>();
      let received = "";
      const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
        // The response to the GET leaves after the server has parsed this whole read.
        client.write("GET /first HTTP/1.1\r\nHost: example.com\r\n\r\nCONNECT example.com:80 HTTP/1.1\r\nHost: exam");
      });
      client.on("data", data => {
        received += data;
        if (received.endsWith("first")) resolveFirstAnswered();
      });
      client.on("error", reject);
      client.on("close", () => resolve(received));
      await firstAnswered;
      client.write("ple.com:80\r\n\r\ntunneled");

      expect(await connected).toEqual({ url: "example.com:80", host: "example.com:80", head: "tunneled" });
      expect(await clientReceived).toEndWith("firstHTTP/1.1 200 Connection established\r\n\r\n");
    });

    test("should close a split CONNECT when nothing listens for 'connect'", async () => {
      const requestUrls: string[] = [];
      await using proxyServer = http.createServer((req, res) => {
        requestUrls.push(req.url ?? "");
        res.end();
      });
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: clientReceived, resolve } = Promise.withResolvers<string>();
      const received: string[] = [];
      const client = net.connect(proxyAddress.port, proxyAddress.address);
      client.on("data", data => received.push(data.toString()));
      client.on("error", () => {});
      client.on("close", () => resolve(received.join("")));
      await once(client, "connect");
      await writeInTwoReads(
        client,
        proxyAddress,
        "CONNECT example.com:80 HTTP/1.1\r\nHost: exam",
        "ple.com:80\r\n\r\n",
      );

      expect(await clientReceived).toBe("");
      expect(requestUrls).toEqual(["/barrier"]);
    });

    test("should apply headersTimeout while the header block is incomplete", async () => {
      await using proxyServer = http.createServer({ connectionsCheckingInterval: 25 });
      let connectEvents = 0;
      proxyServer.on("connect", (req, socket) => {
        connectEvents++;
        socket.end();
      });
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: clientReceived, resolve, reject } = Promise.withResolvers<string>();
      const received: string[] = [];
      const accepted = once(proxyServer, "connection");
      const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
        client.write("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nX-Slow: ");
      });
      client.on("data", data => received.push(data.toString()));
      client.on("error", reject);
      client.on("close", () => resolve(received.join("")));
      // A close over bytes that are not read is a reset, which can drop the response.
      const [serverSide] = await accepted;
      while (serverSide.bytesRead === 0) await new Promise(resolve => setImmediate(resolve));
      proxyServer.headersTimeout = 100;

      expect(await clientReceived).toBe("HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n");
      expect(connectEvents).toBe(0);
    });

    test("should report HPE_INVALID_EOF_STATE when the client ends inside the header block", async () => {
      await using proxyServer = http.createServer();
      let connectEvents = 0;
      proxyServer.on("connect", (req, socket) => {
        connectEvents++;
        socket.end();
      });
      const clientErrors: string[] = [];
      proxyServer.on("clientError", (err: NodeJS.ErrnoException, socket) => {
        clientErrors.push(err.code ?? "");
        socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      });
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: clientReceived, resolve, reject } = Promise.withResolvers<string>();
      const received: string[] = [];
      const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
        client.end("CONNECT example.com:80 HTTP/1.1\r\nHost: exam");
      });
      client.on("data", data => received.push(data.toString()));
      client.on("error", reject);
      client.on("close", () => resolve(received.join("")));

      expect(await clientReceived).toBe("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      expect({ clientErrors, connectEvents }).toEqual({ clientErrors: ["HPE_INVALID_EOF_STATE"], connectEvents: 0 });
    });

    test("should close on the client's FIN after a complete head that failed a framing check", async () => {
      await using proxyServer = http.createServer();
      let connectEvents = 0;
      proxyServer.on("connect", (req, socket) => {
        connectEvents++;
        socket.end();
      });
      // This listener leaves the socket alone, so the server itself has to answer the FIN.
      const { promise: clientError, resolve: resolveClientError } = Promise.withResolvers<string | undefined>();
      proxyServer.on("clientError", (err: NodeJS.ErrnoException) => resolveClientError(err.code));
      await once(proxyServer.listen(0, "127.0.0.1"), "listening");
      const proxyAddress = proxyServer.address() as AddressInfo;

      const { promise: clientReceived, resolve, reject } = Promise.withResolvers<string>();
      const received: string[] = [];
      const client = net.connect(proxyAddress.port, proxyAddress.address, () => {
        client.write(
          "CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\n",
        );
      });
      client.on("data", data => received.push(data.toString()));
      client.on("error", reject);
      client.on("close", () => resolve(received.join("")));

      expect(await clientError).toBe("HPE_UNEXPECTED_CONTENT_LENGTH");
      client.end();
      expect(await clientReceived).toBe("");
      expect(connectEvents).toBe(0);
    });
  });

  test("should handle malformed CONNECT requests", async () => {
    await using proxyServer = http.createServer();

    const connectUrls: string[] = [];
    proxyServer.on("connect", (req, socket, head) => {
      connectUrls.push(req.url ?? "");
      socket.write(ESTABLISHED);
      socket.end();
    });

    await once(proxyServer.listen(0, "127.0.0.1"), "listening");
    const proxyAddress = proxyServer.address() as AddressInfo;

    // Requests Node.js rejects before dispatching the 'connect' event.
    const malformedRequests = [
      "CONNECT\r\n\r\n", // Missing target
      "CONNEC example.com:80 HTTP/1.1\r\n\r\n", // Typo in method
      "CONNECT example.com:80\r\n\r\n", // Missing HTTP version (Node.js treats this as ancient HTTP; we reject it)
    ];

    // Node.js dispatches these to the 'connect' event: CONNECT requests are
    // exempt from the Host requirement and the authority form is not
    // validated beyond tokenization (verified against Node.js).
    const acceptedRequests = [
      "CONNECT example.com HTTP/1.1\r\n\r\n", // Missing port
      "CONNECT :80 HTTP/1.1\r\n\r\n", // Missing host
    ];

    const results = await Promise.all(
      [...acceptedRequests, ...malformedRequests].map(async request => ({
        request,
        ...(await rawRequest(proxyAddress, request)),
      })),
    );
    expect({ results, connectUrls: connectUrls.sort() }).toEqual({
      results: [
        ...acceptedRequests.map(request => ({ request, response: ESTABLISHED, events: ["end"] })),
        ...malformedRequests.map(request => ({ request, response: BAD_REQUEST, events: ["end"] })),
      ],
      connectUrls: [":80", "example.com"],
    });
  });

  test.skipIf(!isLinux)(
    "https CONNECT socket.end() after peer FIN half-closes TCP so the socket can close",
    async () => {
      // tls.connect wraps a raw net.Socket so end() sends a raw FIN (not
      // close_notify first): that ordering has the server's eof already
      // consumed by allow_half_open before the deferred socket.end() runs.
      const fixture = /* js */ `
      const https = require("node:https");
      const net = require("node:net");
      const tls = require("node:tls");

      const server = https.createServer({ cert: process.env.CERT, key: process.env.KEY }, () => {});
      server.on("connect", (req, socket) => {
        socket.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
        socket.on("end", () => {
          console.log("server:end");
          socket.end();
        });
        socket.on("finish", () => console.log("server:finish"));
        socket.on("close", () => {
          console.log("server:close");
          server.close();
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const raw = net.connect({ port: server.address().port, host: "127.0.0.1", allowHalfOpen: true });
        const client = tls.connect({ socket: raw, rejectUnauthorized: false });
        client.on("secureConnect", () => {
          client.write("CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\n\\r\\n");
        });
        client.on("data", () => client.end());
        client.on("close", () => console.log("client:close"));
      });
    `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: { ...bunEnv, CERT: tlsCert.cert, KEY: tlsCert.key },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      // Before the fix the server socket never closes: stdout stops at
      // server:finish and the process hangs until the test timeout. client:close
      // and server:close may interleave, so assert presence + server ordering.
      const lines = stdout.split("\n").filter(Boolean);
      expect({
        server: lines.filter(l => l.startsWith("server:")),
        hasClientClose: lines.includes("client:close"),
        stderr,
        exitCode,
      }).toEqual({
        server: ["server:end", "server:finish", "server:close"],
        hasClientClose: true,
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.each([
    ["ends after the peer's FIN by default", undefined, "allowHalfOpen=false end close"],
    ["stays writable after the peer's FIN with allowHalfOpen: true", true, "allowHalfOpen=true end writable"],
  ])("an https 'upgrade' socket %s", async (_label, allowHalfOpen, expected) => {
    await using server = https.createServer({ ...tlsCert, allowHalfOpen });
    const events: string[] = [];
    const done = Promise.withResolvers<void>();
    server.on("upgrade", (_req, socket) => {
      events.push(`allowHalfOpen=${socket.allowHalfOpen}`);
      socket.on("close", () => {
        events.push("close");
        done.resolve();
      });
      socket.on("end", () => {
        events.push("end");
        if (!allowHalfOpen) return;
        socket.end("still writable", () => {
          events.push("writable");
          socket.removeAllListeners("close");
          done.resolve();
        });
      });
      socket.resume();
      client.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = tls.connect({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      ca: tlsCert.cert,
      allowHalfOpen: true,
    });
    client.on("error", done.reject);
    client.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    try {
      await done.promise;
      expect(events.join(" ")).toBe(expected);
    } finally {
      client.destroy();
    }
  });

  test.skipIf(isWindows)(
    "AF_UNIX CONNECT sockets whose peer closes first do not spin the loop on EPOLLHUP",
    async () => {
      // An AF_UNIX peer close() on a half-open (CONNECT hand-off) socket is EPOLLHUP, which is level-triggered:
      // the loop must stay idle while the server still holds its side, and each socket ends and closes once.
      using dir = tempDir("connect-unix-hangup", {});
      const result = await bunRun(join(import.meta.dir, "node-http-connect-unix-hangup-fixture.js"), {
        SOCK: join(String(dir), "proxy.sock"),
      });
      const perTarget = Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [`peer-${i}:443`, { ends: 1, closes: 1 }]),
      );
      expect(result).toEqual({
        stdout: JSON.stringify(perTarget) + "\nidle",
        stderr: "",
        exitCode: 0,
        signalCode: null,
      });
    },
  );
});

// A CONNECT that the server parses while an earlier response on the connection is still pending.
// The dispatcher answered it like a request: the client got a 200 OK for a tunnel that did not
// exist, the bytes it sent next reached no listener, and the server kept the socket after the
// client was gone. No issue reports this, it was found in the dispatcher's code. Node v26.3.0
// gives the same result in every test here, except in the one that says so.
describe("CONNECT pipelined behind a pending response", () => {
  const get = (path: string) => `GET ${path} HTTP/1.1\r\nHost: example.com\r\n\r\n`;
  const CONNECT = "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n";
  const ESTABLISHED = "HTTP/1.1 200 Connection established\r\n\r\n";
  // Drops the header block of each response. The bodies and the raw tunnel bytes stay.
  const withoutResponseHeads = (received: string) =>
    received.replace(/HTTP\/1\.1 200 OK\r\n(?:[^\r\n]+\r\n)*\r\n/g, "");

  // The client writes `written` in one write. `respond` answers the requests ahead of the CONNECT
  // and leaves the first response open. The 'connect' listener ends that response. The tunnel
  // answers once, when the client ends its side.
  async function pipelinedConnect(options: {
    written: string;
    events: string[];
    respond: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  }) {
    const events: string[] = [];
    let first: http.ServerResponse | undefined;
    const { promise: firstFinished, resolve: onFirstFinished, reject: onFailure } = Promise.withResolvers<void>();
    await using server = http.createServer((req, res) => {
      events.push(`request ${req.method} ${req.url}`);
      if (req.method === "CONNECT") {
        // A CONNECT gets here only when it was not dispatched as 'connect'. Both responses end,
        // so the events below are compared and nothing waits.
        res.end("not a tunnel");
        first!.end();
        return;
      }
      first ??= res.on("finish", onFirstFinished);
      options.respond(req, res);
    });
    server.on("clientError", onFailure);
    server.on("connect", (req, socket, head) => {
      events.push(`connect ${req.url} upgrade=${(req as any).upgrade}`);
      let tunneled = head.toString();
      socket.on("data", chunk => (tunneled += chunk));
      socket.on("end", () => socket.end(`${ESTABLISHED}tunneled:${tunneled}`));
      first!.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");

    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    try {
      const received: Buffer[] = [];
      client.on("data", (chunk: Buffer) => received.push(chunk));
      client.on("error", onFailure);
      client.on("close", () => onFailure(new Error(`closed before the first response finished: ${events}`)));
      client.write(options.written);
      await firstFinished;
      expect(events).toEqual(options.events);
      // The tunnel is not an idle HTTP connection, also when the response ahead of it is complete.
      server.closeIdleConnections();
      client.end("later");
      await once(client, "close");
      return Buffer.concat(received).toString("latin1");
    } finally {
      client.destroy();
    }
  }

  test("should emit 'connect' and tunnel the bytes that follow", async () => {
    const received = await pipelinedConnect({
      written: get("/first") + CONNECT + "head,",
      events: ["request GET /first", "connect example.com:443 upgrade=true"],
      respond: (req, res) => void res.write("first"),
    });
    expect(withoutResponseHeads(received)).toBe(`5\r\nfirst\r\n0\r\n\r\n${ESTABLISHED}tunneled:head,later`);
  });

  test("should keep the order of the responses that are queued ahead of it", async () => {
    const received = await pipelinedConnect({
      written: get("/first") + get("/second") + CONNECT,
      events: ["request GET /first", "request GET /second", "connect example.com:443 upgrade=true"],
      respond: (req, res) => void (req.url === "/first" ? res.write("first") : res.end("second")),
    });
    expect(withoutResponseHeads(received)).toBe(`5\r\nfirst\r\n0\r\n\r\nsecond${ESTABLISHED}tunneled:later`);
  });

  test("should read the tunnel again after the pending response has drained", async () => {
    // The response is larger than the socket buffers, so a part of it is still unsent when the
    // server parses the CONNECT. That pauses the reads of the connection until it has drained.
    const chunk = Buffer.alloc(15 * 1024, "a");
    const count = 1024;
    const received = await pipelinedConnect({
      written: get("/first") + CONNECT,
      events: ["request GET /first", "connect example.com:443 upgrade=true"],
      respond: (req, res) => {
        res.writeHead(200, { "Content-Length": chunk.length * count });
        for (let i = 0; i < count; i++) res.write(chunk);
      },
    });
    const bodyStart = received.indexOf("\r\n\r\n") + 4;
    const tunnelStart = received.indexOf(ESTABLISHED, bodyStart);
    expect({ bodyLength: tunnelStart - bodyStart, tunnel: received.slice(tunnelStart) }).toEqual({
      bodyLength: chunk.length * count,
      tunnel: `${ESTABLISHED}tunneled:later`,
    });
  });

  test("should read the tunnel when the request ahead of it paused the connection", async () => {
    // In tunnel mode req.resume() no longer reaches the connection, so the pause has to end with
    // the handoff. Without that the client's bytes are never read and the test times out.
    const body = "0123456789";
    const received = await pipelinedConnect({
      written: `POST /first HTTP/1.1\r\nHost: example.com\r\nContent-Length: ${body.length}\r\n\r\n${body}` + CONNECT,
      events: ["request POST /first", "connect example.com:443 upgrade=true"],
      respond: (req, res) => {
        req.pause();
        res.write("first");
      },
    });
    expect(withoutResponseHeads(received)).toBe(`5\r\nfirst\r\n0\r\n\r\n${ESTABLISHED}tunneled:later`);
  });

  // A second connection does a whole exchange. When it is over, the server has also read what
  // the first connection sent before it.
  async function barrier(port: number) {
    const socket = net.connect(port, "127.0.0.1");
    socket.resume();
    socket.end(`GET /barrier HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n`);
    await once(socket, "close");
  }

  test("should keep the bytes that arrive before the 'connect' listener reads the socket", async () => {
    // The response ahead ends after the handoff, and its request is dumped then. That must not
    // make the socket flow: a socket that flows without a reader discards what it receives.
    let first: http.ServerResponse | undefined;
    const { promise: handedOff, resolve: onHandoff, reject: onFailure } = Promise.withResolvers<net.Socket>();
    await using server = http.createServer((req, res) => {
      if (req.url === "/first") return void (first = res);
      res.end();
      if (req.method === "CONNECT") {
        first!.end();
        onFailure(new Error("the CONNECT was dispatched as a request"));
      }
    });
    server.on("connect", (req, socket) => {
      first!.end("first");
      onHandoff(socket as net.Socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;

    const client = net.connect(port, "127.0.0.1");
    try {
      client.on("error", onFailure);
      client.resume();
      client.write(get("/first") + CONNECT);
      const tunnel = await handedOff;
      client.write("early,");
      await barrier(port);
      let tunneled = "";
      tunnel.on("data", chunk => (tunneled += chunk));
      const tunnelEnded = once(tunnel, "end");
      client.end("late");
      await tunnelEnded;
      tunnel.end();
      expect(tunneled).toBe("early,late");
    } finally {
      client.destroy();
    }
  });

  // The throw becomes an uncaught exception, and the handoff stands: the tunnel still echoes, and
  // a response ahead of the CONNECT still completes.
  for (const pipelined of [true, false]) {
    test.concurrent(
      `should keep the tunnel when the 'connect' listener throws (${pipelined ? "pipelined" : "first request"})`,
      async () => {
        const fixture = /* js */ `
        const http = require("node:http");
        const net = require("node:net");
        const pipelined = process.env.PIPELINED === "1";
        let client;
        process.on("uncaughtException", err => {
          console.log("uncaught:", err.message);
          client.write("ping");
        });
        let first;
        const server = http.createServer((req, res) => {
          if (req.method === "CONNECT") {
            console.log("the CONNECT was dispatched as a request");
            process.exit(0);
          }
          first = res;
          res.writeHead(200, { "Content-Length": 10 });
          res.write("first");
        });
        server.on("connect", (req, socket) => {
          socket.on("data", chunk => {
            first?.end("-done");
            socket.end("echo:" + chunk);
          });
          throw new Error("listener threw");
        });
        server.listen(0, "127.0.0.1", () => {
          client = net.connect(server.address().port, "127.0.0.1");
          let received = "";
          client.on("data", chunk => (received += chunk));
          client.on("close", () => {
            console.log(JSON.stringify({ first: received.includes("first-done"), echo: received.includes("echo:ping") }));
            process.exit(0);
          });
          client.write(
            (pipelined ? "GET /first HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n" : "") +
              "CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\n\\r\\n",
          );
        });
      `;
        await using proc = Bun.spawn({
          cmd: [bunExe(), "-e", fixture],
          env: { ...bunEnv, PIPELINED: pipelined ? "1" : "0" },
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout, stderr, exitCode }).toEqual({
          stdout: `uncaught: listener threw\n${JSON.stringify({ first: pipelined, echo: true })}\n`,
          stderr: "",
          exitCode: 0,
        });
      },
    );
  }

  test.concurrent("should not let the end of the tunnel release the response ahead of it", async () => {
    // Not Node's result: there only the socket keeps this process alive, and it stops when the
    // tunnel ends. Here a pending response keeps the process alive, and after server.unref()
    // nothing else does, so the process must stay until the response ahead is complete.
    const fixture = /* js */ `
      const http = require("node:http");
      let first;
      const server = http.createServer((req, res) => {
        console.log("request " + req.method + " " + req.url);
        if (req.url === "/first") {
          server.unref();
          return void (first = res);
        }
        // The test ends this process: a connection that an exit leaves open is reset on Windows, with what the client has
        // not read of it.
        server.ref();
        first.end("first");
        res.end("released");
      });
      server.on("connect", (req, socket) => {
        socket.on("end", () => {
          console.log("tunnel end");
          // An unref'd timer runs only while something else keeps the process alive.
          setTimeout(() => console.log("still alive"), 50).unref();
        });
        socket.resume();
      });
      server.listen(0, "127.0.0.1", () => console.log("port " + server.address().port));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let stdout = "";
    // The first `count` lines of the server's output, as soon as it has printed them.
    async function lines(count: number) {
      while (stdout.split("\n").length <= count) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`the server exited after ${JSON.stringify(stdout)}`);
        stdout += decoder.decode(value, { stream: true });
      }
      return stdout.split("\n").slice(0, count);
    }

    const port = Number((await lines(1))[0].slice("port ".length));
    const client = net.connect(port, "127.0.0.1");
    try {
      const { promise: gotFirst, resolve: onFirst, reject: onFailure } = Promise.withResolvers<void>();
      // Awaited last. An earlier failure must not leave its rejection unhandled.
      gotFirst.catch(() => {});
      let received = "";
      client.on("data", chunk => {
        received += chunk;
        if (received.endsWith("first")) onFirst();
      });
      client.on("error", onFailure);
      client.on("close", () => onFailure(new Error(`closed after ${JSON.stringify(received)}`)));
      client.write(get("/first") + CONNECT);
      client.end();
      expect((await lines(4)).slice(1)).toEqual(["request GET /first", "tunnel end", "still alive"]);

      const released = await fetch(`http://127.0.0.1:${port}/release`);
      expect(await released.text()).toBe("released");
      await gotFirst;
    } finally {
      client.destroy();
    }
  });

  test("should close the connection when the server has no 'connect' listener", async () => {
    const events: string[] = [];
    let first: http.ServerResponse | undefined;
    const { promise: firstClosed, resolve: onFirstClosed } = Promise.withResolvers<boolean>();
    await using server = http.createServer((req, res) => {
      events.push(`request ${req.method} ${req.url}`);
      if (req.method === "CONNECT") {
        res.end("not a tunnel");
        first!.end();
        return;
      }
      first = res.on("close", () => onFirstClosed(res.writableFinished));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");

    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    let received = "";
    const { promise: clientClosed, resolve: onClientClosed } = Promise.withResolvers<void>();
    client.on("error", () => {});
    client.on("close", () => onClientClosed());
    // Node sends nothing. A client that gets an answer has seen enough.
    client.on("data", chunk => {
      received += chunk;
      client.destroy();
    });
    client.write(get("/first") + CONNECT);
    await clientClosed;
    expect({ events, received, firstFinished: await firstClosed }).toEqual({
      events: ["request GET /first"],
      received: "",
      firstFinished: false,
    });
  });

  // A proxy that serves some tunnels in-process does this (proxy-chain's customConnectServer).
  test.concurrent("should let a second server take the tunnel with emit('connection')", async () => {
    const fixture = /* js */ `
      const http = require("node:http");
      const net = require("node:net");
      function run(event) {
        const { promise, resolve } = Promise.withResolvers();
        const second = http.createServer();
        const server = http.createServer((req, res) => void res.write("first"));
        server.on("connect", (req, socket) => {
          socket.once(event, () => {
            console.log(event);
            socket.destroy();
            server.close();
          });
          socket.once("close", resolve);
          socket.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
          second.emit("connection", socket);
          if (event === "drain") {
            const chunk = Buffer.alloc(1 << 20, "x");
            while (socket.write(chunk)) {}
          }
        });
        server.listen(0, "127.0.0.1", () => {
          const client = net.connect(server.address().port, "127.0.0.1");
          let head = "";
          client.on("data", chunk => {
            if (event !== "close" || head.includes("Established")) return;
            head += chunk.toString("latin1");
            if (head.includes("Established")) client.destroy();
          });
          client.on("error", () => {});
          client.write(
            "GET /first HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n" +
              "CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\n\\r\\n",
          );
        });
        return promise;
      }
      run("drain").then(() => run("close"));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "drain\nclose\n", stderr: "", exitCode: 0 });
  });
});

describe.each(["http", "https"] as const)("%s: a CONNECT whose target has only a query", proto => {
  const ways = [
    ["alone", undefined],
    ["behind a response that has not begun", ""],
    ["behind a response that is being streamed", "part"],
  ] as const;
  async function send(part: string | undefined, listens: boolean) {
    const events: string[] = [];
    const handled = Promise.withResolvers<void>();
    const listener: http.RequestListener = (req, res) => {
      events.push(`request ${req.url}`);
      if (part) res.write(part);
      handled.resolve();
    };
    await using server = proto === "https" ? https.createServer(tlsCert, listener) : http.createServer(listener);
    server.on("clientError", (err: NodeJS.ErrnoException) => events.push(err.code!));
    if (listens) {
      server.on("connect", (req, socket) => {
        events.push(`connect ${req.url}`);
        socket.destroy();
      });
    }
    await once(server.listen(0, "127.0.0.1"), "listening");
    const options = { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false };
    const client = proto === "https" ? tls.connect(options) : net.connect(options);
    try {
      let received = "";
      const closed = new Promise(resolve => client.on("close", resolve));
      client.on("data", chunk => (received += chunk)).on("error", () => {});
      if (part !== undefined) {
        client.write("GET /first HTTP/1.1\r\nHost: x\r\n\r\n");
        await Promise.race([handled.promise, closed]);
      }
      client.write("CONNECT ?x HTTP/1.1\r\nHost: x\r\n\r\nGET /last HTTP/1.1\r\nHost: x\r\n\r\n");
      await closed;
      return { events, afterHead: received.replace(/^HTTP\/1\.1 200 OK\r\n(?:[^\r\n]+\r\n)*\r\n/, "") };
    } finally {
      client.destroy();
    }
  }

  test.each(ways)("reaches the 'connect' listener %s", async (_, part) => {
    expect(await send(part, true)).toEqual({
      events: [...(part === undefined ? [] : ["request /first"]), "connect ?x"],
      afterHead: part ? "4\r\npart\r\n" : "",
    });
  });

  test.each(ways)("closes the connection of a server with no 'connect' listener %s", async (_, part) => {
    expect(await send(part, false)).toEqual({
      events: part === undefined ? [] : ["request /first"],
      afterHead: part ? "4\r\npart\r\n" : "",
    });
  });
});

/**
 * Test variations using normal HTTP requests and res.socket
 * These tests should run in both Node.js and Bun
 */

describe("HTTP server socket access via normal requests", () => {
  test("should handle socket errors during normal requests", async () => {
    const { promise: serverError, resolve: resolveServerError } = Promise.withResolvers<Error>();

    await using server = http.createServer((req, res) => {
      const socket = res.socket!;
      socket.on("error", resolveServerError);
      socket.destroy(new Error("Simulated error"));
    });

    await once(server.listen(0, "127.0.0.1"), "listening");
    const serverAddress = server.address() as AddressInfo;

    const result = await rawRequest(serverAddress, "GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    expect({ ...result, serverError: (await serverError).message }).toEqual({
      response: "",
      events: ["end"],
      serverError: "Simulated error",
    });
  });

  test.todo("should handle socket pause/resume during request", async () => {
    const largeData = Buffer.alloc(1024 * 1024, "x").toString();
    let pauseCount = 0;
    let resumeCount = 0;

    await using server = http.createServer((req, res) => {
      const socket = res.socket!;

      // Monitor socket state
      const originalPause = socket.pause.bind(socket);
      const originalResume = socket.resume.bind(socket);

      socket.pause = function () {
        pauseCount++;
        return originalPause();
      };

      socket.resume = function () {
        resumeCount++;
        return originalResume();
      };

      // Send large response to trigger backpressure
      res.writeHead(200, { "Content-Type": "text/plain" });

      const sendData = () => {
        let ok = true;
        while (ok) {
          ok = res.write(largeData);
          if (!ok) {
            // Wait for drain event
            res.once("drain", sendData);
            break;
          }
        }
      };

      sendData();

      setTimeout(() => res.end(), 100);
    });

    await once(server.listen(0, "127.0.0.1"), "listening");
    const serverAddress = server.address() as AddressInfo;

    const client = net.connect(serverAddress.port, serverAddress.address, () => {
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    });

    const { promise, resolve } = Promise.withResolvers<number>();
    let bytesReceived = 0;

    // Slow reader to trigger backpressure
    client.on("data", chunk => {
      bytesReceived += chunk.length;
      client.pause();
      setTimeout(() => client.resume(), 10);
    });

    client.on("end", () => {
      resolve(bytesReceived);
    });

    const total = await promise;
    expect(total).toBeGreaterThan(0);
  });
});

describe.concurrent("Should be compatible with node.js", () => {
  // https://github.com/oven-sh/bun/issues/34158
  test("server.close(cb) completes after a CONNECT handoff once both sockets are destroyed", async () => {
    const server = http.createServer();
    let serverSocket: net.Socket;
    server.on("connect", (req, socket) => {
      serverSocket = socket as net.Socket;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = (server.address() as AddressInfo)!;

    const request = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: "example.com:80" });
    request.on("error", () => {});
    request.end();
    const [, clientSocket] = (await once(request, "connect")) as [unknown, net.Socket];

    clientSocket.destroy();
    serverSocket!.destroy();
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
    server.close(() => onClosed());
    await closed;
  });

  test("tests should run on node.js", async () => {
    const process = Bun.spawn({
      cmd: [nodeExe()!, "--test", join(import.meta.dir, "node-http-connect.node.mts")],
      stdout: "inherit",
      stderr: "inherit",
      stdin: "ignore",
      env: bunEnv,
    });
    expect(await process.exited).toBe(0);
  });
  test("tests should run on bun", async () => {
    const process = Bun.spawn({
      cmd: [bunExe(), "test", join(import.meta.dir, "node-http-connect.node.mts")],
      stdout: "inherit",
      stderr: "inherit",
      stdin: "ignore",
      env: bunEnv,
    });
    expect(await process.exited).toBe(0);
    // A nested `bun test` run takes more than the default 5s on a debug build.
  }, 60_000);
});

test("a CONNECT tunnel can write after an earlier response on the connection ended corked", async () => {
  const corked: number[] = [];
  await using server = http.createServer((req, res) => {
    res.cork();
    res.end("body");
    corked.push(req.socket.writableCorked);
  }) as http.Server & AsyncDisposable;
  let tunnel: Duplex | undefined;
  server.on("connect", (req, socket) => {
    tunnel = socket;
    corked.push(socket.writableCorked);
    socket.write(ESTABLISHED);
    socket.write("tunnel-data");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  const client = net.connect(port, "127.0.0.1");
  try {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    let received = "";
    client.on("error", reject);
    client.on("close", () => reject(new Error(`closed after ${JSON.stringify(received)}`)));
    client.on("data", chunk => {
      received += chunk;
      if (received.endsWith("body")) client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
      else if (received.endsWith(ESTABLISHED + "tunnel-data")) resolve();
    });
    client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
    await promise;
    expect(corked).toEqual([0, 0]);
  } finally {
    client.destroy();
    tunnel?.destroy();
  }
});

// Windows: after FIN on a CONNECT-tunnel socket, AFD's level-triggered
// DISCONNECT used to re-derive EOF and bounce the poll between 0 and
// WRITABLE forever.
test.concurrent(
  "CONNECT: process exits after the tunnel socket is re-emitted as a connection and the server closes",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http = require("node:http");
       let endCount = 0;
       const server = http.createServer(() => { throw new Error("request listener should not run"); });
       server.on("connect", (req, socket) => {
         socket.on("end", () => endCount++);
         socket.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
         // In this order: close() destroys a connection that has received nothing (nodejs/node 417aacbc365).
         server.close();
         server.emit("connection", socket);
       });
       server.listen(0, () => {
         http.request({ port: server.address().port, method: "CONNECT" }).end();
       });
       process.on("exit", () => {
         if (endCount !== 1) throw new Error("end fired " + endCount + " times (expected 1)");
         console.log("ok");
       });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "ok\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  },
);

// The socket is half-open after the peer's FIN (an http.Server socket has allowHalfOpen) and has
// nothing to send. In Node.js such a handle is not active, so it does not keep the process alive.
test.concurrent.each([
  [
    "connect",
    "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n",
    "HTTP/1.1 200 Connection Established\r\n\r\n",
  ],
  [
    "upgrade",
    "GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
  ],
])(
  "'%s': the process exits after server.close() when the peer closed a tunnel that the listener never reads or ends",
  async (event, request, response) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http = require("node:http");
         const net = require("node:net");
         const events = [];
         const server = http.createServer();
         server.on(${JSON.stringify(event)}, (req, socket) => {
           socket.on("end", () => events.push("socket end"));
           socket.on("close", () => events.push("socket close"));
           socket.write(${JSON.stringify(response)});
         });
         server.listen(0, "127.0.0.1", () => {
           const client = net.connect(server.address().port, "127.0.0.1", () => client.write(${JSON.stringify(request)}));
           client.once("data", () => {
             client.destroy();
             server.close(() => events.push("server close"));
           });
         });
         process.on("exit", () => console.log(JSON.stringify(events)));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // The socket is still open, so neither it nor the server emits 'close'.
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: '["socket end"]\n', stderr: "", exitCode: 0 });
  },
);

test.concurrent("server.close(cb) still waits for a tunnel that is half-open after the peer's FIN", async () => {
  const server = http.createServer();
  const tunnel = Promise.withResolvers<net.Socket>();
  server.on("connect", (req, socket) => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    tunnel.resolve(socket as net.Socket);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
  try {
    await once(client, "connect");
    client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
    const serverSocket = await tunnel.promise;
    await once(client, "data");
    const ended = once(serverSocket, "end");
    serverSocket.resume();
    client.end();
    await ended;

    let serverClosed = false;
    const closed = Promise.withResolvers<void>();
    server.close(() => {
      serverClosed = true;
      closed.resolve();
    });
    // The native close promise settles in one turn of the loop, and 'close' follows it by a tick.
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    expect(serverClosed).toBe(false);

    serverSocket.end();
    await closed.promise;
  } finally {
    client.destroy();
  }
});

test.concurrent("a half-open tunnel with bytes left to send keeps the process alive until they are sent", async () => {
  // More than a loopback socket takes in one write, so the rest waits for a writable event.
  const size = 64 * 1024 * 1024;
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const http = require("node:http");
       const server = http.createServer();
       server.on("connect", (req, socket) => {
         socket.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
         // From here on, only the tunnel can keep the process alive.
         server.close();
         socket.on("end", () => socket.end(Buffer.alloc(${size}, "x")));
         socket.resume();
       });
       server.listen(0, "127.0.0.1", () => console.log(server.address().port));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = proc.stdout.getReader();
  let firstLine = "";
  while (!firstLine.includes("\n")) {
    const { value, done } = await stdout.read();
    if (done) break;
    firstLine += Buffer.from(value).toString();
  }
  stdout.releaseLock();

  const client = net.connect(Number(firstLine), "127.0.0.1");
  try {
    await once(client, "connect");
    client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
    let received = -1;
    const closed = once(client, "close");
    client.on("data", chunk => {
      if (received < 0) {
        // The 200. Half-close: the server answers from its 'end' listener.
        received = 0;
        client.end();
      } else {
        received += chunk.length;
      }
    });
    await closed;
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ received, stderr, exitCode }).toEqual({ received: size, stderr: "", exitCode: 0 });
  } finally {
    client.destroy();
  }
});

async function runToExit(...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    // A child that hangs exits with the test process.
    env: { ...bunEnv, BUN_FEATURE_FLAG_NO_ORPHANS: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const exitedWith = (result: object) => ({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });

test.concurrent(
  "a CONNECT proxy built from two pipes exits after server.close() when its upstream closed",
  async () => {
    expect(await runToExit(join(import.meta.dir, "node-http-connect-proxy-pipes-fixture.js"))).toEqual(
      exitedWith({ clientSocketIsPaused: true }),
    );
  },
);

// 16 KiB on Windows, 64 KiB elsewhere. A socket that nothing reads stops its reads once it buffers this much.
const highWaterMark = getDefaultHighWaterMark(false);

// `listener` is the 'connect' listener's body. `peer` runs once `client` has the reply. The process prints `result` at exit.
function runTunnel(proto: string, listener: string, peer = "client.write(full);") {
  return runToExit(
    "-e",
    `const server = require("node:${proto}").createServer(${JSON.stringify(proto === "https" ? tlsCert : {})});
     const reply = "HTTP/1.1 200 OK\\r\\n\\r\\n";
     const full = Buffer.alloc(${highWaterMark}, "a");
     const result = {};
     let client;
     server.on("connect", (req, socket) => {
       ${listener}
     });
     server.listen(0, "127.0.0.1", () => {
       client = require("node:${proto === "https" ? "tls" : "net"}").connect({
         port: server.address().port,
         host: "127.0.0.1",
         ca: ${JSON.stringify(tlsCert.cert)},
         allowHalfOpen: true,
       });
       // Only the server's side of the tunnel may keep the process alive.
       client.unref();
       client.write("CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\n\\r\\n");
       client.once("data", () => {
         ${peer}
       });
     });
     process.on("exit", () => console.log(JSON.stringify(result)));`,
  );
}

describe.concurrent.each(["http", "https"])("%s: a tunnel whose reads stopped, after server.close()", proto => {
  test("doesn't keep the process alive", async () => {
    const listener = `
      server.close();
      socket.end(reply);
      process.on("beforeExit", () => (result.buffered = socket.readableLength));`;
    expect(await runTunnel(proto, listener)).toEqual(exitedWith({ buffered: highWaterMark }));
  });

  test("keeps the process alive again while it has bytes to send", async () => {
    const listener = `
      server.close();
      socket.write(reply);
      process.once("beforeExit", () => {
        // The peer is in this process, so it reads nothing during the loop and the kernel's buffers fill up.
        const chunk = Buffer.alloc(1024 * 1024, "x");
        while (socket.writable && socket.writableLength === 0) socket.write(chunk);
        socket.write(chunk, () => (result.sent = true));
      });`;
    expect(await runTunnel(proto, listener, "client.write(full); client.resume();")).toEqual(
      exitedWith({ sent: true }),
    );
  });

  test("keeps the process alive again once it reads", async () => {
    const more = 8 * 1024 * 1024;
    const listener = `
      server.close();
      socket.write(reply);
      result.received = 0;
      process.once("beforeExit", () => {
        socket.on("data", chunk => (result.received += chunk.length)).on("end", () => socket.end());
        client.end(Buffer.alloc(${more}, "b"));
      });`;
    expect(await runTunnel(proto, listener)).toEqual(exitedWith({ received: highWaterMark + more }));
  });

  // Node keeps this process alive: there each socket holds the loop itself. Bun 1.4 exits, and still does.
  test("doesn't keep the process alive once it reads, after server.unref()", async () => {
    const listener = `
      socket.write(reply);
      server.unref();
      server.close();
      const hold = setInterval(() => {
        if (socket.readableLength === full.length) clearInterval(hold);
      }, 1);
      result.received = 0;
      process.once("beforeExit", () => socket.on("data", chunk => (result.received += chunk.length)));`;
    expect(await runTunnel(proto, listener)).toEqual(exitedWith({ received: highWaterMark }));
  });
});

// A listener with nothing to send ends its side in the listener. It still reads: an http.Server
// socket has allowHalfOpen. Every expectation below is Node v26.3.0's.
describe("a tunnel behind a request head that took more than one read", () => {
  const exchanges = {
    connect: {
      request: "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n",
      reply: "HTTP/1.1 200 Connection Established\r\n\r\n",
    },
    upgrade: {
      request: "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n",
      reply: "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n",
    },
  };
  // More than the parser keeps of a head that is not complete (maxHeaderSize, 16 KiB, and some slack).
  const big = Buffer.alloc(64 * 1024, "abcdefghijklmnopqrstuvwxyz").toString();
  const summary = (bytes: Buffer | string) => ({
    length: bytes.length,
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
  });

  type Respond = (socket: Duplex, reply: string) => void;
  const endAtOnce: Respond = (socket, reply) => {
    socket.write(reply);
    socket.end();
  };

  // `withHead` is in the same write as the end of the head, and `later` is a write of its own.
  // Returns what the listener got: `head`, then every 'data' chunk up to 'end'.
  async function readTunnel({
    proto = "http",
    event,
    withHead,
    later,
    respond = endAtOnce,
    endsInTheListener = true,
    behindAnotherRequest = false,
    reads = 2,
  }: {
    proto?: "http" | "https";
    event: "connect" | "upgrade";
    withHead: string;
    later: string;
    respond?: Respond;
    endsInTheListener?: boolean;
    behindAnotherRequest?: boolean;
    reads?: 2 | 3;
  }) {
    const { request, reply } = exchanges[event];
    const listener = (req: http.IncomingMessage, res: http.ServerResponse) => void res.end("first");
    const server =
      proto === "https"
        ? https.createServer({ key: tlsCert.key, cert: tlsCert.cert }, listener)
        : http.createServer(listener);
    const received: Buffer[] = [];
    const ended = Promise.withResolvers<void>();
    server.on(event, (req, socket: Duplex, head: Buffer) => {
      received.push(head);
      socket.on("data", chunk => received.push(chunk));
      socket.on("end", () => ended.resolve());
      socket.on("error", ended.reject);
      respond(socket, reply);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const address = server.address() as AddressInfo;
    const connect = (options = {}): net.Socket =>
      proto === "https"
        ? tls.connect({ port: address.port, host: address.address, rejectUnauthorized: false, ...options })
        : net.connect({ port: address.port, host: address.address, ...options });

    const client = connect({ allowHalfOpen: true });
    try {
      await once(client, proto === "https" ? "secureConnect" : "connect");
      client.on("error", () => {});
      let fromServer = "";
      const answered = Promise.withResolvers<void>();
      const replied = Promise.withResolvers<void>();
      client.on("data", chunk => {
        fromServer += chunk.toString("latin1");
        if (fromServer.endsWith("first")) answered.resolve();
        if (fromServer.endsWith(reply)) replied.resolve();
      });
      const serverEnded = once(client, "end");
      if (behindAnotherRequest) {
        // The response to the GET leaves after the server has parsed this whole read.
        client.write("GET /first HTTP/1.1\r\nHost: example.com\r\n\r\n" + request.slice(0, 30));
        await answered.promise;
        client.write(request.slice(30) + withHead);
      } else if (reads === 3) {
        await writeInTwoReads(client, address, request.slice(0, 20), request.slice(20, 40), connect);
        await untilTheServerHasRead(connect);
        client.write(request.slice(40) + withHead);
      } else {
        await writeInTwoReads(client, address, request.slice(0, 30), request.slice(30) + withHead, connect);
      }
      // The listener has run. Its FIN leaves the tunnel half-open.
      await (endsInTheListener ? serverEnded : replied.promise);
      client.end(later);
      await ended.promise;
      return Buffer.concat(received);
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  }

  describe.each(["http", "https"] as const)("%s, socket.end() in the listener", proto => {
    test.each(["connect", "upgrade"] as const)("'%s': a later read arrives as it was sent", async event => {
      const received = await readTunnel({ proto, event, withHead: "FIRST-", later: "SECOND" });
      expect(received.toString("latin1")).toBe("FIRST-SECOND");
    });

    test.each(["connect", "upgrade"] as const)("'%s': 64 KiB in the read that completes the head", async event => {
      const received = await readTunnel({ proto, event, withHead: big, later: "SECOND" });
      expect(summary(received)).toEqual(summary(big + "SECOND"));
    });
  });

  describe.each([
    ["socket.end(reply) in the listener", (socket, reply) => void socket.end(reply)],
    [
      "socket.end() from process.nextTick",
      (socket, reply) => {
        socket.write(reply);
        process.nextTick(() => socket.end());
      },
    ],
    [
      "socket.end() from queueMicrotask",
      (socket, reply) => {
        socket.write(reply);
        queueMicrotask(() => socket.end());
      },
    ],
  ] as [string, Respond][])("%s", (_, respond) => {
    test.each(["connect", "upgrade"] as const)("'%s'", async event => {
      const received = await readTunnel({ event, respond, withHead: big, later: "SECOND" });
      expect(summary(received)).toEqual(summary(big + "SECOND"));
    });
  });

  // The parser keeps what it has of the head between the reads.
  test.each(["connect", "upgrade"] as const)("'%s', head in three reads, socket.end() in the listener", async event => {
    const received = await readTunnel({ event, reads: 3, withHead: big, later: "SECOND" });
    expect(summary(received)).toEqual(summary(big + "SECOND"));
  });

  test.each(["connect", "upgrade"] as const)(
    "'%s' behind another request on the same connection, socket.end() in the listener",
    async event => {
      const received = await readTunnel({ event, behindAnotherRequest: true, withHead: big, later: "SECOND" });
      expect(summary(received)).toEqual(summary(big + "SECOND"));
    },
  );

  // The same bytes reach a listener that keeps its side open until the client has ended.
  test.each(["connect", "upgrade"] as const)("'%s': socket.end() after the client has ended", async event => {
    const received = await readTunnel({
      event,
      respond: (socket, reply) => {
        socket.write(reply);
        socket.on("end", () => socket.end());
      },
      endsInTheListener: false,
      withHead: big,
      later: "SECOND",
    });
    expect(summary(received)).toEqual(summary(big + "SECOND"));
  });
});

describe.each([
  [
    "connect",
    "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n",
    "HTTP/1.1 200 Connection Established\r\n\r\n",
  ],
  [
    "upgrade",
    "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n",
    "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n",
  ],
] as const)("req.destroy() on a '%s' request", (event, request, accepted) => {
  test.each([
    ["in the listener, after its reply", accepted, false],
    ["in a later task, after the listener's reply", accepted, true],
    ["in the listener, with no reply", "", false],
    ["in a later task, with no reply", "", true],
  ])("%s, writes nothing to the tunnel", async (_, reply, later) => {
    await using server = http.createServer();
    server.on(event, (req: http.IncomingMessage, socket: Duplex) => {
      socket.on("error", () => {});
      if (reply) socket.write(reply);
      if (later) setImmediate(() => req.destroy());
      else req.destroy();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    try {
      let received = "";
      client.on("data", chunk => (received += chunk));
      client.on("error", () => {});
      client.write(request);
      await once(client, "close");
      expect(received).toBe(reply);
    } finally {
      client.destroy();
    }
  });
});

test("a tunnel write that waits for a drain settles its callbacks when the client goes away", async () => {
  const events: string[] = [];
  const wrote = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const server = http.createServer();
  server.on("connect", (req, socket) => {
    socket.on("error", () => {});
    socket.on("close", () => {
      events.push("close");
      closed.resolve();
    });
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    // More than a Linux or macOS loopback socket takes in one write, so this write waits for a drain.
    socket.write(Buffer.alloc(16 * 1024 * 1024, "b"), () => events.push("write callback"));
    socket.write("after", () => events.push("buffered write callback"));
    socket.end(() => events.push("end callback"));
    wrote.resolve();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
  try {
    await once(client, "connect");
    client.pause();
    client.on("error", () => {});
    client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
    await wrote.promise;
    client.destroy();
    await closed.promise;
    expect(events).toEqual(["write callback", "buffered write callback", "end callback", "close"]);
  } finally {
    client.destroy();
    server.closeAllConnections();
    server.close();
  }
});

// Node.js keeps the socket for a reader.
test("a proxy made of two pipes closes the socket of a tunnel with its connection", async () => {
  const origin = net.createServer(socket => void socket.on("error", () => {}).end("bye"));
  const proxy = http.createServer();
  const { promise: tunnelClosed, resolve: onTunnelClosed } = Promise.withResolvers<void>();
  proxy.on("connect", (_req, clientSocket, head) => {
    const serverSocket = net.connect((origin.address() as AddressInfo).port, "127.0.0.1", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      serverSocket.write(head);
      serverSocket.pipe(clientSocket);
      clientSocket.pipe(serverSocket);
    });
    serverSocket.on("error", () => {});
    clientSocket.on("error", () => {}).on("close", () => onTunnelClosed());
  });
  await once(origin.listen(0, "127.0.0.1"), "listening");
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const client = net.connect({ port: (proxy.address() as AddressInfo).port, host: "127.0.0.1", allowHalfOpen: true });
  try {
    client.on("error", () => {}).resume();
    client.write("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n");
    await once(client, "end");
    client.end("more from the client");
    await tunnelClosed;
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<Error | undefined>();
    proxy.close(onClosed);
    expect(await closed).toBeUndefined();
  } finally {
    client.destroy();
    origin.close();
    proxy.close();
  }
});

// Node.js emits 'error' in every row.
describe.each(["http", "https"] as const)("%s: a socket handed to a listener, when its connection fails", proto => {
  const requests = {
    upgrade: "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n",
    connect: "CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n",
  };
  const rows = (["upgrade", "connect"] as const).flatMap(event =>
    [false, true].flatMap(listens =>
      [false, true].map(
        writes =>
          [
            `'${event}', ${writes ? "writing" : "reading"}, ${listens ? "with" : "without"} an 'error' listener`,
            event,
            listens,
            writes,
          ] as const,
      ),
    ),
  );

  test.each(rows)("%s", async (_name, event, listens, writes) => {
    const { promise: handedOff, resolve: onHandedOff } = Promise.withResolvers<net.Socket>();
    await using server = proto === "https" ? https.createServer({ ...tlsCert }) : http.createServer();
    server.on(event, (_req, socket) => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      onHandedOff(socket as net.Socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    const client = proto === "https" ? tls.connect({ socket: raw, host: "127.0.0.1", ca: tlsCert.cert }) : raw;
    try {
      raw.on("error", () => {});
      client.on("error", () => {}).write(requests[event]);
      const [socket] = await Promise.all([handedOff, once(client, "data")]);

      const events: string[] = [];
      const { promise: closed, resolve: onClosed } = Promise.withResolvers<unknown>();
      if (listens) socket.on("error", () => events.push("error"));
      const listeners = socket.listenerCount("error");
      socket.on("end", () => events.push("end"));
      socket.on("close", onClosed).resume();
      raw.resetAndDestroy();
      let callbacks = 0;
      if (writes) for (const chunk of ["a", "b"]) socket.write(chunk, () => callbacks++);

      expect({ hadError: await closed, events, callbacks, listeners }).toEqual({
        hadError: false,
        events: ["end"],
        callbacks: writes ? 2 : 0,
        // A TLSSocket has one of its own, as in Node.js.
        listeners: Number(listens) + Number(proto === "https"),
      });
    } finally {
      client.destroy();
      raw.destroy();
    }
  });

  test.each(
    (["upgrade", "connect"] as const).flatMap(event =>
      [false, true].flatMap(both =>
        [false, true].map(
          writes =>
            [
              `'${event}', ${both ? "piped into and from" : "piped into"}, ${writes ? "writing" : "reading"}`,
              event,
              both,
              writes,
            ] as const,
        ),
      ),
    ),
  )("%s", async (_name, event, both, writes) => {
    const { promise: handedOff, resolve: onHandedOff } = Promise.withResolvers<net.Socket>();
    await using server = proto === "https" ? https.createServer({ ...tlsCert }) : http.createServer();
    server.on(event, (_req, socket) => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      onHandedOff(socket as net.Socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    const client = proto === "https" ? tls.connect({ socket: raw, host: "127.0.0.1", ca: tlsCert.cert }) : raw;
    try {
      raw.on("error", () => {});
      client.on("error", () => {}).write(requests[event]);
      const [socket] = await Promise.all([handedOff, once(client, "data")]);

      const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
      const source = new PassThrough();
      const sink = new PassThrough();
      source.pipe(socket);
      if (both) socket.pipe(sink).resume();
      socket.on("close", () => onClosed());
      raw.resetAndDestroy();
      if (writes) for (const chunk of ["a", "b"]) source.write(chunk);
      await closed;
      expect({ destroyed: socket.destroyed, sinkEnded: sink.writableEnded }).toEqual({
        destroyed: true,
        sinkEnded: both,
      });
    } finally {
      client.destroy();
      raw.destroy();
    }
  });
});

test.each([
  ["for await", async (socket: net.Socket) => void (await Array.fromAsync(socket))],
  ["events.once(socket, 'close')", async (socket: net.Socket) => void (await once(socket.resume(), "close"))],
  ["events.once(socket, 'end')", async (socket: net.Socket) => void (await once(socket.resume(), "end"))],
  ["stream/promises.pipeline()", (socket: net.Socket) => pipeline(socket, new PassThrough().resume())],
  ["stream/consumers.text()", async (socket: net.Socket) => void (await text(socket))],
])("%s on a socket handed to 'upgrade' resolves when the connection fails", async (_name, read) => {
  const { promise: handedOff, resolve: onHandedOff } = Promise.withResolvers<net.Socket>();
  await using server = http.createServer();
  server.on("upgrade", (_req, socket) => {
    socket.write("HTTP/1.1 101 Switching Protocols\r\n\r\n");
    onHandedOff(socket as net.Socket);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
  try {
    client.on("error", () => {});
    client.write("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n");
    const [socket] = await Promise.all([handedOff, once(client, "data")]);
    const done = read(socket);
    client.resetAndDestroy();
    expect(await done).toBeUndefined();
  } finally {
    client.destroy();
  }
});

test.each([
  ["", ""],
  [", also after server.ref()", "server.ref();"],
])("unref() on the socket that 'upgrade' got lets the process exit with the connection open%s", async (_name, then) => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const server = require("node:http").createServer();
        server.on("upgrade", (req, socket) => {
          socket.write("HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n");
          socket.unref();
          ${then}
          server.close();
        });
        server.listen(0, "127.0.0.1", () => console.log(server.address().port));
        process.on("exit", () => console.log("exit"));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  let stdout = "";
  while (!stdout.includes("\n")) stdout += decoder.decode((await reader.read()).value, { stream: true });
  const client = net.connect(parseInt(stdout), "127.0.0.1");
  try {
    client.on("error", () => {}).resume();
    client.write("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n");
    for (let read; !(read = await reader.read()).done;) stdout += decoder.decode(read.value, { stream: true });
    expect(stdout.replace(/^\d+/, "<port>")).toBe("<port>\nexit\n");
    expect(await proc.exited).toBe(0);
  } finally {
    client.destroy();
  }
});

// Node.js throws a TypeError for each of these assignments.
test.each(["http", "https"] as const)(
  "%s: the socket of a server's connection keeps a peer address that the program assigns",
  async proto => {
    const seen: object[] = [];
    const listener: http.RequestListener = (req, res) => {
      const socket = req.socket as any;
      const before = { address: socket.remoteAddress, family: socket.remoteFamily, port: typeof socket.remotePort };
      socket.remoteAddress = "192.0.2.1";
      socket.remotePort = 7;
      socket.remoteFamily = "IPv6";
      seen.push({ before, address: socket.remoteAddress, port: socket.remotePort, family: socket.remoteFamily });
      res.end();
    };
    await using server = proto === "https" ? https.createServer(tlsCert, listener) : http.createServer(listener);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const options = { port: (server.address() as AddressInfo).port, host: "127.0.0.1", ca: tlsCert.cert };
    // The sockets after the first get the accessors another way.
    for (let i = 0; i < 3; i++) {
      const client = proto === "https" ? tls.connect(options) : net.connect(options);
      client.resume().write("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n");
      await once(client, "close");
    }
    const before = { address: "127.0.0.1", family: "IPv4", port: "number" };
    expect(seen).toEqual(Array(3).fill({ before, address: "192.0.2.1", port: 7, family: "IPv6" }));
  },
);

// Every value is Node v26.3.0's.
describe.each(["http", "https"] as const)("%s: the socket of a server's connection", proto => {
  test("is a plain net.Socket or tls.TLSSocket over one handle, before and after 'upgrade'", async () => {
    const prototype = proto === "https" ? tls.TLSSocket.prototype : net.Socket.prototype;
    const sockets: net.Socket[] = [];
    const handles: unknown[] = [];
    const seen: object[] = [];
    const look = (event: string, socket: net.Socket) => {
      sockets.push(socket);
      handles.push((socket as any)._handle);
      seen.push({
        event,
        plain: Object.getPrototypeOf(socket) === prototype,
        address: socket.address(),
        flowing: socket.readableFlowing,
        encrypted: (socket as any).encrypted,
        server: (socket as any).server === server && (socket as any)._server === server,
        connections: (server as any)._connections,
        fd: typeof (socket as any)._handle.fd,
      });
    };
    await using server = proto === "https" ? https.createServer({ ...tlsCert }) : http.createServer();
    server.on(proto === "https" ? "secureConnection" : "connection", socket => look("connection", socket));
    server.on("request", (req, res) => {
      look("request", req.socket);
      res.end();
    });
    const { promise: closed, resolve: onClosed } = Promise.withResolvers<unknown>();
    server.on("upgrade", (req, socket) => {
      look("upgrade", socket as net.Socket);
      socket.on("close", onClosed).destroy();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client =
      proto === "https" ? tls.connect({ port, host: "127.0.0.1", ca: tlsCert.cert }) : net.connect(port, "127.0.0.1");
    try {
      client.on("error", () => {});
      client.write("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n");
      await once(client, "data");
      client.write("GET / HTTP/1.1\r\nHost: example.com\r\nConnection: Upgrade\r\nUpgrade: raw\r\n\r\n");
      expect({ hadError: await closed }).toEqual({ hadError: false });
    } finally {
      client.destroy();
    }
    const same = {
      plain: true,
      address: { address: "127.0.0.1", family: "IPv4", port },
      encrypted: proto === "https" ? true : undefined,
      server: true,
      connections: 1,
      fd: "number",
    };
    expect(seen).toEqual([
      { event: "connection", flowing: true, ...same },
      { event: "request", flowing: true, ...same },
      { event: "upgrade", flowing: null, ...same },
    ]);
    expect((server as any).highWaterMark).toBe(getDefaultHighWaterMark(false));
    expect(handles[0]).toBeObject();
    expect({ oneSocket: new Set(sockets).size, oneHandle: new Set(handles).size }).toEqual({
      oneSocket: 1,
      oneHandle: 1,
    });
  });
});

describe("tunnel socket bytesWritten and bytesRead", () => {
  describe.each(["http", "https"] as const)("%s", proto => {
    // Compares deltas, because Node also counts the HTTP bytes sent on this connection before the tunnel.
    test.each(["connect", "upgrade"] as const)(
      "'%s': count raw bytes and keep the counts after 'close'",
      async event => {
        const server = proto === "https" ? https.createServer(tlsCert) : http.createServer();
        const reply =
          event === "connect"
            ? "HTTP/1.1 200 Connection Established\r\n\r\n"
            : "HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n";
        const seen: Record<string, number | number[]> = {};
        const closed = Promise.withResolvers<void>();
        server.on(event, (req, duplex, head) => {
          const socket = duplex as net.Socket;
          const writtenBefore = socket.bytesWritten;
          const readBefore = socket.bytesRead - head.length;
          let received = head.length;
          socket.cork();
          socket.write(reply);
          socket.write("héllo");
          seen.corked = socket.bytesWritten - writtenBefore;
          socket.uncork();
          seen.uncorked = socket.bytesWritten - writtenBefore;
          socket.on("data", chunk => {
            received += chunk.length;
            if (received < 8) return;
            seen.read = socket.bytesRead - readBefore;
            socket.end("bye");
            seen.ended = socket.bytesWritten - writtenBefore;
          });
          socket.on("close", () => {
            seen.closed = [socket.bytesWritten - writtenBefore, socket.bytesRead - readBefore];
            closed.resolve();
          });
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        const port = (server.address() as AddressInfo).port;
        const client =
          proto === "https"
            ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
            : net.connect(port, "127.0.0.1");
        try {
          const replyLength = reply.length + Buffer.byteLength("héllo");
          let got = 0;
          client.on("data", chunk => {
            const before = got;
            got += chunk.length;
            if (before < replyLength && got >= replyLength) client.write("12345");
          });
          client.on("end", () => client.end());
          client.write(
            (event === "connect"
              ? "CONNECT a.test:443 HTTP/1.1\r\nHost: a.test:443\r\n\r\n"
              : "GET / HTTP/1.1\r\nHost: x\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n") + "abc",
          );
          await closed.promise;
          expect(seen).toEqual({
            corked: replyLength,
            uncorked: replyLength,
            read: 8,
            ended: replyLength + 3,
            closed: [replyLength + 3, 8],
          });
        } finally {
          client.destroy();
          server.closeAllConnections();
          server.close();
        }
      },
    );
  });

  test("bytesWritten includes a write waiting for drain and the write queued behind it", async () => {
    const server = http.createServer();
    // Two chunks are more than a loopback socket buffers while the peer isn't reading. Winsock accepts them whole.
    const chunk = Buffer.alloc(16 * 1024 * 1024, "a");
    const seen = Promise.withResolvers<{ waiting: boolean; written: number }>();
    server.on("upgrade", (req, duplex) => {
      const socket = duplex as net.Socket;
      socket.on("error", () => {});
      const before = socket.bytesWritten;
      socket.write(chunk);
      socket.write(chunk);
      seen.resolve({ waiting: socket.writableLength > 0, written: socket.bytesWritten - before });
      socket.destroy();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    try {
      client.on("error", () => {});
      client.write("GET / HTTP/1.1\r\nHost: x\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n");
      expect(await seen.promise).toEqual({
        waiting: isWindows ? expect.any(Boolean) : true,
        written: 2 * chunk.length,
      });
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  });
});

// Windows takes a first send of any size whole, so nothing is unsent there.
test.skipIf(isWindows).each(["http", "https"] as const)(
  "%s: bytesWritten keeps what was still unsent when the body of an Upgrade request ended",
  async proto => {
    const { setSocketOptions } = require("bun:internal-for-testing");
    const big = Buffer.alloc(2 << 20, "a");
    const server = proto === "https" ? https.createServer(tlsCert) : http.createServer();
    const upgraded = Promise.withResolvers<void>();
    const seen = Promise.withResolvers<Record<string, number | boolean>>();
    server.on("upgrade", (req, stream) => {
      const socket = req.socket as net.Socket & { _handle: { bytesWritten: number; writeQueueSize: number } };
      setSocketOptions(socket, 1, 65536);
      stream.on("error", () => {});
      stream.write(big);
      const written = socket.bytesWritten;
      const sent = socket._handle.bytesWritten - socket._handle.writeQueueSize;
      req.resume().on("close", async () => {
        // The connection leaves HTTP once the read that brought the end of the body is over.
        for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve));
        seen.resolve({
          unsent: socket._handle.writeQueueSize > 0,
          written: socket.bytesWritten - written,
          sentNoLess: socket._handle.bytesWritten - socket._handle.writeQueueSize >= sent,
        });
      });
      upgraded.resolve();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client =
      proto === "https"
        ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
        : net.connect(port, "127.0.0.1");
    try {
      client.on("error", () => {});
      await once(client, proto === "https" ? "secureConnect" : "connect");
      setSocketOptions(client, 2, 65536);
      client.write("GET / HTTP/1.1\r\nHost: x\r\nUpgrade: x\r\nConnection: Upgrade\r\nContent-Length: 8\r\n\r\nhalf");
      await upgraded.promise;
      client.write("half");
      expect(await seen.promise).toEqual({ unsent: true, written: 0, sentNoLess: true });
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  },
);

// Node also counts the heads, so only the order is compared.
test.each(["http", "https"] as const)(
  "%s: req.socket.bytesWritten only grows over the responses of a connection and its hand-off",
  async proto => {
    const seen: number[] = [];
    const body = Buffer.alloc(1000, "a");
    const server = proto === "https" ? https.createServer(tlsCert) : http.createServer();
    let finished = Promise.withResolvers<void>();
    server.on("request", (req, res) => {
      seen.push(req.socket.bytesWritten);
      res.end(body, () => {
        seen.push(req.socket.bytesWritten);
        finished.resolve();
      });
    });
    const done = Promise.withResolvers<void>();
    server.on("upgrade", (req, duplex) => {
      const socket = duplex as net.Socket;
      seen.push(socket.bytesWritten);
      socket.end("tunnel", () => {
        seen.push(socket.bytesWritten);
        done.resolve();
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client =
      proto === "https"
        ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
        : net.connect(port, "127.0.0.1");
    try {
      client.on("error", () => {}).resume();
      for (let i = 0; i < 3; i++) {
        client.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n");
        await finished.promise;
        finished = Promise.withResolvers<void>();
      }
      client.write("GET / HTTP/1.1\r\nHost: x\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n");
      await done.promise;
      expect(seen).toEqual(seen.toSorted((a, b) => a - b));
      expect(seen.at(-1)).toBeGreaterThanOrEqual(3 * body.length + "tunnel".length);
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  },
);

// The handed-off socket writes straight to the kernel. While uWS still holds
// bytes of the response before the CONNECT, such a write must go out behind them.
describe("a CONNECT tunnel pipelined behind a response that still drains", () => {
  // More than a loopback socket takes in one write.
  const size = 64 * 1024 * 1024;
  const reply = "HTTP/1.1 200 Connection Established\r\n\r\n";

  // Runs `onConnect` on the handed-off socket. Then the client reads the connection until it closes.
  async function readTunnel(
    proto: string,
    onConnect: (socket: Duplex) => void,
    respond = (res: http.ServerResponse) => void res.end(Buffer.alloc(size, "a")),
  ) {
    const listener = (req: http.IncomingMessage, res: http.ServerResponse) => {
      if (req.url === "/big") respond(res);
      else res.end("pong");
    };
    const server =
      proto === "https"
        ? https.createServer({ key: tlsCert.key, cert: tlsCert.cert }, listener)
        : http.createServer(listener);
    const handedOff = Promise.withResolvers<void>();
    server.on("connect", (req, socket) => {
      onConnect(socket);
      handedOff.resolve();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const roundTrip = () =>
      new Promise<void>((resolve, reject) => {
        const options = { port, host: "127.0.0.1", path: "/ping", agent: false, rejectUnauthorized: false };
        (proto === "https" ? https : http)
          .get(options, res => res.resume().on("end", () => resolve()))
          .on("error", reject);
      });

    const client =
      proto === "https"
        ? tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false })
        : net.connect(port, "127.0.0.1");
    try {
      await once(client, proto === "https" ? "secureConnect" : "connect");
      client.pause();
      client.on("error", () => {});
      client.write("GET /big HTTP/1.1\r\nHost: x\r\n\r\n");
      // The kernel gets room for a small write before it reports the socket writable again.
      for (let i = 0; i < 4; i++) await roundTrip();
      client.write("CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n");
      await handedOff.promise;

      const chunks: Buffer[] = [];
      client.on("data", (chunk: Buffer) => chunks.push(chunk));
      const closed = once(client, "close");
      client.resume();
      await closed;
      const wire = Buffer.concat(chunks);
      const bodyStart = wire.indexOf("\r\n\r\n") + 4;
      return {
        bodyBeforeReply: wire.indexOf(reply) - bodyStart,
        tail: wire.subarray(-"tunnel bytes".length).toString(),
      };
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  }

  test.each(["http", "https"])("%s: its bytes arrive after that response", async proto => {
    const received = await readTunnel(proto, socket => {
      socket.write(reply);
      socket.end("tunnel bytes");
    });
    expect(received).toEqual({ bodyBeforeReply: size, tail: "tunnel bytes" });
  });

  // The rest of a large res.write() waits outside the uWS buffer, as a zero-copy tail. The response has not ended.
  test("its bytes arrive after the rest of a res.write() that is still unsent", async () => {
    const received = await readTunnel(
      "http",
      socket => {
        socket.write(reply);
        socket.end("tunnel bytes");
      },
      res => {
        res.setHeader("Content-Length", size);
        res.write(Buffer.alloc(size, "a"));
      },
    );
    expect(received).toEqual({ bodyBeforeReply: size, tail: "tunnel bytes" });
  });

  // The server corks the socket while it parses a read, so the small res.write() of a request in the same packet waits in the cork buffer.
  test("its bytes arrive after a small res.write() of the request before it in the same packet", async () => {
    const server = http.createServer((req, res) => void res.write("partial"));
    server.on("connect", (req, socket) => {
      socket.write(reply);
      socket.end("tunnel bytes");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    try {
      await once(client, "connect");
      const chunks: Buffer[] = [];
      client.on("data", (chunk: Buffer) => chunks.push(chunk));
      client.on("error", () => {});
      const closed = once(client, "close");
      client.write(
        "GET / HTTP/1.1\r\nHost: x\r\n\r\nCONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n",
      );
      await closed;
      const wire = Buffer.concat(chunks).toString("latin1");
      expect(wire.slice(wire.indexOf("\r\n\r\n") + 4)).toBe("7\r\npartial\r\n" + reply + "tunnel bytes");
    } finally {
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  });

  // A zero-length write puts no bytes on the wire. Its callback still has to run, or the writes after it never start.
  test("a zero-length write does not hold back the writes after it", async () => {
    const callbacks: string[] = [];
    const received = await readTunnel("http", socket => {
      socket.write("", () => callbacks.push("empty"));
      socket.write(reply, () => callbacks.push("reply"));
      socket.end("tunnel bytes", () => callbacks.push("end"));
    });
    expect({ ...received, callbacks }).toEqual({
      bodyBeforeReply: size,
      tail: "tunnel bytes",
      callbacks: ["empty", "reply", "end"],
    });
  });
});

test.concurrent(
  "'connect' and 'upgrade' don't pass a promise-settling internal to a patched Function.prototype.bind",
  async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
      // Record every function bind() is called on without calling any of them.
      const original = Function.prototype.bind;
      const handed = [];
      Function.prototype.bind = function (...args) {
        handed.push(this);
        return Reflect.apply(original, this, args);
      };
      const settlesAPromise = fn => /(resolve|reject|fulfill)Promise/.test(Function.prototype.toString.call(fn));
      const http = await import("node:http");
      const net = await import("node:net");
      const server = http.createServer();
      server.on("connect", (req, socket) => socket.end("HTTP/1.1 200 OK\\r\\n\\r\\n"));
      server.on("upgrade", (req, socket) => socket.end("HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n"));
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      for (const request of [
        "CONNECT example.com:80 HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n",
        "GET / HTTP/1.1\\r\\nHost: example.com\\r\\nConnection: Upgrade\\r\\nUpgrade: websocket\\r\\n\\r\\n",
      ]) {
        await new Promise((resolve, reject) => {
          const client = net.connect(server.address().port, "127.0.0.1", () => client.write(request));
          client.on("error", reject);
          client.on("close", resolve);
          client.resume();
        });
      }
      await new Promise(resolve => server.close(resolve));
      function own() {}
      own.bind();
      console.log(JSON.stringify({ recordsOwn: handed.includes(own), settlers: handed.filter(settlesAPromise).map(fn => fn.name) }));
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
      out: { recordsOwn: true, settlers: [] },
      stderr: "",
      exitCode: 0,
    });
  },
);

test("only a CONNECT or a body-less Upgrade request gets a 'head' Buffer from the native dispatcher", async () => {
  const host = "Host: example.com\r\n";
  const upgrade = "Connection: Upgrade\r\nUpgrade: test\r\n";
  const next = `GET /next HTTP/1.1\r\n${host}\r\n`;
  // [request, bytes after it in the same write, expected head]
  const cases: Record<string, [string, string, string | null]> = {
    "/post": [`POST /post HTTP/1.1\r\n${host}Content-Length: 5\r\n\r\n`, "hello", null],
    "/pipelined": [`GET /pipelined HTTP/1.1\r\n${host}\r\n`, next, null],
    "/upgrade-with-body": [
      `POST /upgrade-with-body HTTP/1.1\r\n${host}${upgrade}Content-Length: 5\r\n\r\n`,
      "hello",
      null,
    ],
    "/upgrade-behind-pending": [
      `GET /pending HTTP/1.1\r\n${host}\r\nGET /upgrade-behind-pending HTTP/1.1\r\n${host}${upgrade}\r\n`,
      next,
      next,
    ],
    "/upgrade": [`GET /upgrade HTTP/1.1\r\n${host}${upgrade}\r\n`, "tunneled", "tunneled"],
    "/connect": [`CONNECT /connect HTTP/1.1\r\n${host}\r\n`, "tunneled", "tunneled"],
  };
  const heads: Record<string, string | null> = {};
  const dispatched = new Map<string, () => void>();
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    // @ts-expect-error internal option used by node:http's Server
    onNodeHTTPRequest(url: string, ...rest: unknown[]) {
      const head = rest.find(argument => ArrayBuffer.isView(argument)) as Buffer | undefined;
      heads[url] = head ? head.toString("latin1") : null;
      dispatched.get(url)?.();
    },
  });
  for (const [url, [request, behind]] of Object.entries(cases)) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    dispatched.set(url, resolve);
    const client = net.connect(server.port!, "127.0.0.1", () => client.write(request + behind));
    client.on("error", reject);
    client.on("close", () => reject(new Error(`the connection closed before ${url} was dispatched`)));
    try {
      await promise;
    } finally {
      client.destroy();
    }
  }
  expect(Object.fromEntries(Object.keys(cases).map(url => [url, heads[url]]))).toEqual(
    Object.fromEntries(Object.entries(cases).map(([url, [, , head]]) => [url, head])),
  );
});

// As in Node.js, and like every other net.Socket.
test.each(["connect", "upgrade"] as const)(
  "destroy() over unread input resets the connection of a '%s' socket",
  async event => {
    const requests = {
      connect: "CONNECT example.com:80 HTTP/1.1\r\nHost: example.com\r\n\r\n",
      upgrade: "GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n",
    };
    await using server = http.createServer();
    server.on(event, (_request, socket: Duplex) => {
      socket.on("error", () => {});
      socket.write(ESTABLISHED);
      client.once("data", () => {
        // Called before the server gets back to its loop, so it has not read these bytes.
        client.write("unread", () => {
          socket.write(Buffer.alloc(16 * 1024 * 1024, "t"));
          socket.destroy();
          destroyed.resolve();
        });
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const destroyed = Promise.withResolvers<void>();
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    client.write(requests[event]);
    const events: string[] = [];
    client.on("error", (error: NodeJS.ErrnoException) => events.push(error.code!));
    client.on("end", () => events.push("end"));
    const closed = new Promise<void>(resolve => client.once("close", () => resolve()));
    client.resume();
    await destroyed.promise;
    // macOS 26 can lose a reset that is sent while data is on its way, from Node.js too. One that arrived shows within a
    // few turns of the loop. Otherwise a byte to the connection, which the server has closed by now, draws another. Any
    // closed connection answers it like that, so there this only shows that no FIN was sent.
    if (isMacOS) {
      for (let turns = 0; turns < 1000 && !client.destroyed; turns++) {
        await new Promise(resolve => setImmediate(resolve));
      }
      if (!client.destroyed) client.write("?");
    }
    await closed;
    expect(events).toEqual(["ECONNRESET"]);
  },
);
