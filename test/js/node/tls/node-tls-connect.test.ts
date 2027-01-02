import { AsyncLocalStorage } from "async_hooks";
import { fakeLibraryTimers, setSocketOptions } from "bun:internal-for-testing";
import { heapStats } from "bun:jsc";
import { afterEach, describe, expect, it, jest } from "bun:test";
import { once } from "events";
import { readFileSync, writeFileSync } from "fs";
import {
  bunEnv,
  bunExe,
  bunRun,
  tls as COMMON_CERT_,
  expectToEndAtThrow,
  isASAN,
  isWindows,
  nodeExe,
  nodeExeAtLeast,
  rejectUnauthorizedScope,
  tempDir,
} from "harness";
import http2 from "http2";
import https from "https";
import net from "net";
import { join } from "path";
import stream from "stream";
import tls, { checkServerIdentity, connect as tlsConnect, TLSSocket } from "tls";
import { decodeErrorAlert, startMalformedServerHelloServer, tlsRecords } from "./tls-handshake-alert-utils";

import type { AddressInfo } from "net";
import { Duplex } from "node:stream";
import { pathToFileURL } from "node:url";
import * as clientWrap from "./node-tls-client-wrap-fixture.mjs";
import { report as closeReport, stalledConnection } from "./tls-client-close-fixture.mjs";
import { report as refuseReport } from "./tls-server-refuse-fixture.mjs";

const symbolConnectOptions = Symbol.for("::buntlsconnectoptions::");

class SocketProxy extends Duplex {
  socket: net.Socket;
  constructor(socket: net.Socket) {
    super();
    this.socket = socket;

    // Handle incoming data from the socket
    this.socket.on("data", chunk => {
      // Push data to be read by the Duplex stream
      if (!this.push(chunk)) {
        this.socket.pause();
      }
    });

    // Handle when the socket ends
    this.socket.on("end", () => {
      this.push(null); // Signal that no more data will be provided
    });

    // Handle socket errors
    this.socket.on("error", err => {
      console.error("Socket error:", err);
      this.destroy(err); // Destroy the stream on error
    });

    // Handle socket close
    this.socket.on("close", () => {
      this.push(null); // Signal the end of data if the socket closes
    });

    this.socket.on("drain", () => {
      this.emit("drain");
    });
  }

  // Implement the _read method to receive data
  _read(size: number) {
    // Resume the socket if it was paused
    if (this.socket.isPaused()) {
      this.socket.resume();
    }
  }

  // Implement the _write method to send data
  _write(chunk, encoding, callback) {
    // Write data to the socket
    this.socket.write(chunk, encoding, callback);
  }

  // Implement the _final method to handle stream ending
  _final(callback) {
    // End the socket connection
    this.socket.end();
    callback();
  }
}
function duplexProxy(options: tls.ConnectionOptions, callback?: () => void): TLSSocket {
  if (typeof options === "number") {
    // handle port, host, options
    let options = arguments[2] || {};
    let callback = arguments[3];
    if (typeof options === "function") {
      callback = options;
      options = {};
    }
    //@ts-ignore

    const socket = net.connect(arguments[0], arguments[1], options);
    const duplex = new SocketProxy(socket);
    return tls.connect(
      {
        ...options,
        socket: duplex,
        host: arguments[1],
        servername: options.servername || arguments[1],
      },
      callback,
    );
  }

  //@ts-ignore
  const socket = net.connect(options);
  const duplex = new SocketProxy(socket);
  return tls.connect(
    {
      ...options,
      socket: duplex,
      host: options.host,
      servername: options.servername || options.host,
    },
    callback,
  );
}
const tests = [
  {
    name: "tls.connect",
    connect: tlsConnect,
  },
  {
    name: "tls.connect using duplex proxy",
    connect: duplexProxy as typeof tlsConnect,
  },
];

// Some tests connect to the live bun.sh host. Skip them when the network (or
// DNS) is unavailable so the suite still passes offline instead of failing
// with DNSException/getaddrinfo errors unrelated to what is under test. The
// probe is bounded by a hard timer so a stalled handshake or black-holed
// connection can't hang module load (per-test timeouts don't apply yet).
const canReachBunSh = await (async () => {
  const socket = tlsConnect({ host: "bun.sh", servername: "bun.sh", port: 443, rejectUnauthorized: false });
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const timer = setTimeout(() => resolve(false), 5000);
  socket.once("secureConnect", () => resolve(true));
  socket.once("error", () => resolve(false));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
})();
const itNetwork = it.skipIf(!canReachBunSh);

it("should have checkServerIdentity", async () => {
  expect(checkServerIdentity).toBeFunction();
  expect(tls.checkServerIdentity).toBeFunction();
});

it("should thow ECONNRESET if FIN is received before handshake", async () => {
  await using server = net.createServer(c => {
    // resume() so the ClientHello the peer still sends is discarded and `c`
    // can reach 'end' -> autoDestroy; Node buffers otherwise and server.close()
    // (from await using) would wait on it forever.
    c.resume();
    c.end();
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { promise, resolve } = Promise.withResolvers();
  tls.connect((server.address() as AddressInfo).port).on("error", resolve);

  const error = await promise;

  expect(error).toBeDefined();
  expect((error as NodeJS.ErrnoException).code as string).toBe("ECONNRESET");
});
it("reports ECONNRESET when the peer closes during the handshake with a write pending", async () => {
  await using server = net.createServer(c => {
    c.on("error", () => {});
    c.once("data", () => c.end());
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = tls.connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1" });
  const events: string[] = [];
  socket.on("end", () => events.push("end"));
  socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
  socket.write("hello", (err?: NodeJS.ErrnoException | null) => events.push(`write ${err?.code}`));
  await new Promise(resolve => socket.once("close", resolve));
  // As in Node.
  expect(events).toEqual(["end", "error ECONNRESET", "write ECANCELED"]);
});
describe("the message of a canceled write", () => {
  // As in Node.
  it("says that TLS was the reason when the handshake has not finished", async () => {
    await using server = net.createServer(c => void c.on("error", () => {}).resume());
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = tls.connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1" });
    const messages: (string | undefined)[] = [];
    const closed = once(socket, "close");
    socket.write("one", err => messages.push(err?.message));
    socket.write("two", err => messages.push(err?.message));
    await once(socket, "connect");
    socket.destroy();
    await closed;
    expect(messages).toEqual([
      "write ECANCELED Canceled because of SSL destruction",
      "write ECANCELED Canceled because of SSL destruction",
    ]);
  });

  it("does not when the connection is secure", async () => {
    const accepted = Promise.withResolvers<TLSSocket>();
    await using server = tls.createServer(COMMON_CERT_, c => accepted.resolve(c.on("error", () => {}).pause()));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;
    const socket = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    await once(socket, "secureConnect");
    const peer = await accepted.promise;
    const messages: (string | undefined)[] = [];
    const closed = once(socket, "close");
    // More than the kernel takes from a client whose peer doesn't read.
    socket.write(Buffer.alloc(32 * 1024 * 1024), err => messages.push(err?.message));
    socket.write("two", err => messages.push(err?.message));
    socket.destroy();
    await closed;
    peer.destroy();
    expect(messages).toEqual(["write ECANCELED", "write ECANCELED"]);
  });
});
it.each(["socket", "port"])(
  "write() and end() made before secureConnect call back when the connection is reset ({ %s })",
  async form => {
    await using server = net.createServer(c => {
      c.on("error", () => {});
      c.once("data", () => c.resetAndDestroy());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;
    const socket =
      form === "socket"
        ? tls.connect({ socket: net.connect(port, "127.0.0.1").on("error", () => {}) })
        : tls.connect({ port, host: "127.0.0.1" });
    const events: string[] = [];
    socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
    const closed = Promise.withResolvers<void>();
    socket.on("close", () => closed.resolve());
    socket.write("a", (err?: NodeJS.ErrnoException | null) => events.push(`write ${err?.code}`));
    socket.end((err?: NodeJS.ErrnoException) => events.push(`end ${err?.code}`));
    await closed.promise;
    // As in Node.
    expect(events).toEqual(["error ECONNRESET", "write ECANCELED", "end ECONNRESET"]);
  },
);
it("initializes authorizationError to null in the TLSSocket constructor", () => {
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L556
  // Node's onServerSocketSecure/onConnectSecure only assign on failure; a
  // clean handshake leaves the constructor's null untouched.
  // @ts-expect-error no socket
  const socket = new tls.TLSSocket();
  expect({ value: socket.authorizationError, hasOwn: "authorizationError" in socket }).toEqual<object>({
    value: null,
    hasOwn: true,
  });
  socket.destroy();
});

it("setMaxSendFragment mirrors OpenSSL's [512, 16384] acceptance without throwing", async () => {
  // Node returns whatever SSL_set_max_send_fragment returns: OpenSSL rejects a
  // size outside [512, 16384] with 0 (-> false). BoringSSL clamps and always
  // returns 1, so bun enforces the same contract in the native binding.
  const server = tls.createServer(COMMON_CERT_, s => s.on("data", () => {}));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const connected = Promise.withResolvers<void>();
  const client = tls.connect(
    { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false },
    connected.resolve,
  );
  client.on("error", connected.reject);
  try {
    await connected.promise;
    const results = [0, -1, 511, 512, 16384, 16385].map(size => [size, client.setMaxSendFragment(size)]);
    expect(results).toEqual([
      [0, false],
      [-1, false],
      [511, false],
      [512, true],
      [16384, true],
      [16385, false],
    ]);
  } finally {
    client.destroy();
    server.close();
  }
});

it("should be able to grab the JSStreamSocket constructor", () => {
  // this keep http2-wrapper compatibility with node.js
  const socket = new tls.TLSSocket(new stream.PassThrough());
  //@ts-ignore
  expect(socket._handle).not.toBeNull();
  //@ts-ignore
  expect(socket._handle._parentWrap).not.toBeNull();
  //@ts-ignore
  expect(socket._handle._parentWrap.constructor).toBeFunction();
});

it("a JSStreamSocket reads in the async context that made it, and completes a write in that of the write", async () => {
  const transport = new stream.PassThrough();
  const wrap = (new tls.TLSSocket(transport) as any)._handle._parentWrap;
  expect(wrap.stream).toBe(transport);

  const storage = new AsyncLocalStorage();
  const socket: net.Socket = storage.run("made", () => new wrap.constructor(new stream.PassThrough()));
  const log: string[] = [];
  socket.on("data", chunk => log.push(`${chunk} ${storage.getStore()}`));
  await new Promise(setImmediate);
  storage.run("wrote", () => socket.write("echo", () => log.push(`callback ${storage.getStore()}`)));
  expect(() => socket.resetAndDestroy()).toThrow(expect.objectContaining({ code: "ERR_INVALID_HANDLE_TYPE" }));
  await once(socket.end(), "close");
  expect(log).toEqual(["echo made", "callback wrote"]);
});

it("setDefaultCACertificates() describes a missing argument as Node does", () => {
  expect(() => (tls as any).setDefaultCACertificates()).toThrow(
    'The "certs" argument must be an instance of Array. Received undefined',
  );
});

// A TLS record that fails after the handshake is a fatal protocol error. Node
// reports it as the socket's ERR_SSL_<REASON> 'error' and keeps the socket, so
// a clean 'end' follows when the connection goes away. The cases that use
// these helpers put a TCP proxy between the two TLS peers and inject a record
// that cannot authenticate once both handshakes are done. Every assertion also
// holds on Node.js; only the alert's code name depends on the SSL library.

// application_data, legacy version TLS 1.2, 32 bytes of ciphertext that cannot
// authenticate: the receiver fails the AEAD open and alerts bad_record_mac.
const BAD_RECORD = Buffer.concat([Buffer.from([0x17, 0x03, 0x03, 0x00, 0x20]), Buffer.alloc(32, 0x42)]);
// BoringSSL and OpenSSL 3 name the bad_record_mac alert differently.
const ALERT_BAD_RECORD_MAC = (process.features as { openssl_is_boringssl?: boolean }).openssl_is_boringssl
  ? "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC"
  : "ERR_SSL_SSL/TLS_ALERT_BAD_RECORD_MAC";

type FaultedPeers = {
  client: TLSSocket;
  server: TLSSocket;
  toClient: net.Socket;
  toServer: net.Socket;
  // Append `bytes` to the next chunk the proxy forwards from the server.
  appendToNextServerChunk(bytes: Buffer): void;
};

async function withFaultProxy<T>(
  engines: { connect: typeof tlsConnect; serverOverDuplex?: boolean },
  body: (peers: FaultedPeers) => Promise<T>,
): Promise<T> {
  const sockets: (net.Socket | undefined)[] = [];
  const servers: net.Server[] = [];
  try {
    const server = tls.createServer(COMMON_CERT_);
    servers.push(server);
    const accepted = once(server, "secureConnection") as Promise<[TLSSocket]>;
    let upstream: net.Server = server;
    if (engines.serverOverDuplex) {
      // This server never listens. A TCP server hands it each connection as a generic Duplex.
      upstream = net.createServer(raw => {
        sockets.push(raw);
        server.emit("connection", new SocketProxy(raw));
      });
      servers.push(upstream);
    }
    await once(upstream.listen(0, "127.0.0.1"), "listening");

    let toClient: net.Socket | undefined;
    let toServer: net.Socket | undefined;
    let appendOnce: Buffer | undefined;
    const proxy = net.createServer(c => {
      toClient = c;
      toServer = net.connect((upstream.address() as AddressInfo).port, "127.0.0.1");
      sockets.push(c, toServer);
      c.on("data", chunk => toServer!.write(chunk));
      toServer.on("data", (chunk: Buffer) => {
        if (appendOnce) {
          chunk = Buffer.concat([chunk, appendOnce]);
          appendOnce = undefined;
        }
        c.write(chunk);
      });
      // However one side goes away, the other side gets a clean FIN.
      c.on("close", () => toServer!.end());
      toServer.on("close", () => c.end());
      c.on("error", () => {});
      toServer.on("error", () => {});
    });
    servers.push(proxy);
    await once(proxy.listen(0, "127.0.0.1"), "listening");

    const client = engines.connect({
      host: "127.0.0.1",
      port: (proxy.address() as AddressInfo).port,
      servername: "localhost",
      rejectUnauthorized: false,
    });
    sockets.push(client);
    await once(client, "secureConnect");
    const [accepted_] = await accepted;
    sockets.push(accepted_);
    return await body({
      client,
      server: accepted_,
      toClient: toClient!,
      toServer: toServer!,
      appendToNextServerChunk: bytes => (appendOnce = bytes),
    });
  } finally {
    for (const socket of sockets) socket?.destroy();
    for (const server of servers) server.close();
  }
}

// The 'error', 'end' and 'close' events of `socket`, in order, up to the first
// 'end' or 'close'. Node keeps `socket` open after the error, so `peer` ends
// then: its FIN is what ends `socket` there.
function faultEvents(socket: TLSSocket, peer: TLSSocket) {
  const events: string[] = [];
  let library: string | undefined;
  const { promise: settled, resolve } = Promise.withResolvers<void>();
  socket.on("error", (err: NodeJS.ErrnoException & { library?: string }) => {
    events.push(`error ${err.code}`);
    library = err.library;
    peer.end();
  });
  socket.on("end", () => {
    events.push("end");
    resolve();
  });
  socket.on("close", hadError => {
    events.push(`close ${hadError}`);
    resolve();
  });
  socket.resume();
  peer.on("error", () => {});
  peer.resume();
  return settled.then(() => ({ events: [...events], library }));
}

for (const { name, connect } of tests) {
  describe(name, () => {
    it("a record that fails to decrypt after the handshake is the socket's ERR_SSL_* error", async () => {
      const result = await withFaultProxy({ connect }, ({ client, server, toClient }) => {
        const events = faultEvents(client, server);
        toClient.write(BAD_RECORD);
        return events;
      });
      expect(result).toEqual({
        events: ["error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", "end"],
        library: "SSL routines",
      });
    });

    it("a paused reader keeps the data that came before the record that fails to decrypt", async () => {
      const received = await withFaultProxy({ connect }, async ({ client, server, appendToNextServerChunk }) => {
        client.pause();
        const failed = once(client, "error");
        appendToNextServerChunk(BAD_RECORD);
        server.write("before");
        server.on("error", () => {});
        await failed;
        // Node keeps the socket open after the error: the peer's FIN is what ends it there.
        server.end();
        return await new Response(stream.Readable.toWeb(client) as ReadableStream).text();
      });
      expect(received).toBe("before");
    });

    it("the peer's fatal alert after the handshake is the socket's ERR_SSL_* error", async () => {
      // The bad record goes to the server, whose SSL_read fails and sends a
      // bad_record_mac alert back. The client's SSL_read fails on that alert.
      const result = await withFaultProxy({ connect }, ({ client, server, toServer }) => {
        const events = faultEvents(client, server);
        toServer.write(BAD_RECORD);
        return events;
      });
      expect(result).toEqual({
        events: [`error ${ALERT_BAD_RECORD_MAC}`, "end"],
        library: "SSL routines",
      });
    });

    itNetwork("should work with alpnProtocols", done => {
      try {
        let socket: TLSSocket | null = connect({
          ALPNProtocols: ["http/1.1"],
          host: "bun.sh",
          servername: "bun.sh",
          port: 443,
          rejectUnauthorized: false,
        });

        socket.on("error", err => {
          done(err);
        });

        socket.on("secureConnect", () => {
          done(socket?.alpnProtocol === "http/1.1" ? undefined : "alpnProtocol is not http/1.1");
          socket?.end();
          socket = null;
        });
      } catch (err) {
        done(err);
      }
    });
    const COMMON_CERT: { cert: string; key: string; passphrase?: string } = { ...COMMON_CERT_ };

    it("surfaces the fatal TLS alert when ALPN has no overlap", async () => {
      await using server = tls.createServer({
        key: COMMON_CERT.key,
        cert: COMMON_CERT.cert,
        ALPNProtocols: ["h2"],
      });
      server.on("tlsClientError", () => {});
      server.on("secureConnection", s => {
        s.on("error", () => {});
        s.end();
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const port = (server.address() as AddressInfo).port;

      const identityCheck = jest.fn(tls.checkServerIdentity);
      const result = await new Promise<{ kind: string; code?: string; library?: string }>(resolve => {
        const socket = connect({
          host: "127.0.0.1",
          port,
          servername: "localhost",
          ca: COMMON_CERT.cert,
          ALPNProtocols: ["xyz"],
          checkServerIdentity: identityCheck,
        });
        socket.on("secureConnect", () => {
          resolve({ kind: "secureConnect" });
          socket.destroy();
        });
        socket.on("error", (err: NodeJS.ErrnoException & { library?: string }) => {
          resolve({ kind: "error", code: err.code, library: err.library });
        });
      });

      expect(result).toEqual({
        kind: "error",
        code: "ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL",
        library: "SSL routines",
      });
      expect(identityCheck).not.toHaveBeenCalled();
    });

    it("emits error (not secureConnect) on a handshake_failure alert with rejectUnauthorized: false", async () => {
      await using server = net.createServer(s => {
        s.resume();
        // TLS alert record: level fatal (2), description handshake_failure (40).
        s.end(Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x02, 0x28]));
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const port = (server.address() as AddressInfo).port;

      const result = await new Promise<{ kind: string; code?: string }>(resolve => {
        const socket = connect({ host: "127.0.0.1", port, servername: "localhost", rejectUnauthorized: false });
        socket.on("secureConnect", () => {
          resolve({ kind: "secureConnect" });
          socket.destroy();
        });
        socket.on("error", (err: NodeJS.ErrnoException) => {
          resolve({ kind: "error", code: err.code });
        });
      });

      expect(result).toEqual({
        kind: "error",
        code: (process.features as { openssl_is_boringssl?: boolean }).openssl_is_boringssl
          ? "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE"
          : "ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE",
      });
    });

    it("Bun.serve() should work with tls and Bun.file()", async () => {
      using server = Bun.serve({
        port: 0,
        fetch() {
          return new Response(Bun.file(join(import.meta.dir, "fixtures/index.html")));
        },
        tls: {
          cert: COMMON_CERT.cert,
          key: COMMON_CERT.key,
        },
      });
      const res = await fetch(`https://${server.hostname}:${server.port}/`, { tls: { rejectUnauthorized: false } });
      expect(await res.text()).toBe("<h1>HELLO</h1>");
    });

    it("should have peer certificate when using self asign certificate", async () => {
      using server = Bun.serve({
        tls: {
          cert: COMMON_CERT.cert,
          key: COMMON_CERT.key,
          passphrase: COMMON_CERT.passphrase,
        },
        port: 0,
        fetch() {
          return new Response("Hello World");
        },
      });

      const { promise: socketPromise, resolve: resolveSocket, reject: rejectSocket } = Promise.withResolvers();
      const socket = connect(
        {
          ALPNProtocols: ["http/1.1"],
          host: server.hostname,
          servername: "localhost",
          port: server.port,
          rejectUnauthorized: false,
          requestCert: true,
        },
        resolveSocket,
      ).on("error", rejectSocket);

      await socketPromise;

      try {
        expect(socket).toBeDefined();
        const cert = socket.getPeerCertificate();
        expect(cert).toBeDefined();
        expect(cert.subject).toMatchObject({
          C: "US",
          CN: "server-bun",
          L: "San Francisco",
          O: "Oven",
          OU: "Team Bun",
          ST: "CA",
        });
        expect(cert.issuer).toBeDefined();
        expect(cert.issuer).toMatchObject({
          C: "US",
          CN: "server-bun",
          L: "San Francisco",
          O: "Oven",
          OU: "Team Bun",
          ST: "CA",
        });
        expect(cert.subjectaltname).toBe("DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1");
        expect(cert.infoAccess).toBeUndefined();
        expect(cert.ca).toBe(true);
        expect(cert.bits).toBe(2048);
        expect(cert.modulus).toBe(
          "E5633A2C8118171CBEAF321D55D0444586CBE566BB51A234B0EAD69FAF7490069854EFDDFFAC68986652FF949F472252E4C7D24C6EE4E3366E54D9E4701E24D021E583E1A088112C0F96475A558B42F883A3E796C937CC4D6BB8791B227017B3E73DEB40B0AC84F033019F580A3216888ACEC71CE52D938FCADD8E29794E38774E33D323EDE89B58E526EF8B513BA465FA4FFD9CF6C1EC7480DE0DCB569DEC295D7B3CCE40256B428D5907E90E7A52E77C3101F4AD4C0E254AB03D75AC42EE1668A5094BC4521B264FB404B6C4B17B6B279E13E6282E1E4FB6303540CB830EA8FF576CA57B7861E4EF797AF824B0987C870718780A1C5141E4F904FD0C5139F5",
        );
        expect(cert.exponent).toBe("0x10001");
        expect(cert.pubkey).toBeInstanceOf(Buffer);
        expect(cert.valid_from).toBe("Sep  6 03:00:49 2025 GMT"); // yes this space is intentional
        expect(cert.valid_to).toBe("Sep  4 03:00:49 2035 GMT");
        expect(cert.fingerprint).toBe("D2:5E:B9:AD:8B:48:3B:7A:35:D3:1A:45:BD:32:AC:AD:55:4A:BA:AD");
        expect(cert.fingerprint256).toBe(
          "85:F4:47:0C:6D:D8:DE:C8:68:77:7C:5E:3F:9B:56:A6:D3:69:C7:C2:1A:E8:B8:F8:1C:16:1D:04:78:A0:E9:91",
        );
        expect(cert.fingerprint512).toBe(
          "CE:00:17:97:29:5E:1C:7E:59:86:8D:1F:F0:F4:AF:A0:B0:10:F2:2E:0E:79:D1:32:D0:44:F9:B4:3A:DE:D5:83:A9:15:0E:E4:47:24:D4:2A:10:FB:21:BE:3A:38:21:FC:40:20:B3:BC:52:64:F7:38:93:EF:C9:3F:C8:57:89:31",
        );
        expect(cert.serialNumber).toBe("71A46AE89FD817EF81A34D5973E1DE42F09B9D63");
        expect(cert.raw).toBeInstanceOf(Buffer);
      } finally {
        // Tear the socket down immediately: the local server is disposed right
        // after this test, and a lingering half-closed connection would observe
        // its hard close as ECONNRESET (Node surfaces the same error).
        socket.destroy();
      }
    });

    itNetwork("should have peer certificate", async () => {
      const socket = (await new Promise((resolve, reject) => {
        const instance = connect(
          {
            ALPNProtocols: ["http/1.1"],
            host: "bun.sh",
            servername: "bun.sh",
            port: 443,
            rejectUnauthorized: false,
            requestCert: true,
          },
          function () {
            resolve(instance);
          },
        ).on("error", reject);
      })) as TLSSocket;

      try {
        expect(socket).toBeDefined();
        const cert = socket.getPeerCertificate();
        expect(cert).toBeDefined();
        expect(cert.subject).toBeDefined();
        // this should never change
        expect(cert.subject.CN).toBe("bun.sh");
        expect(cert.subjectaltname).toContain("DNS:bun.sh");
        expect(cert.infoAccess).toBeDefined();
        // The live cert's AIA contents change on reissue (public CAs stopped
        // including OCSP URIs in 2025), so only assert the stable CA Issuers
        // entry here; exact parsing is covered by the fixed-fixture x509 tests.
        const infoAccess = cert.infoAccess as NodeJS.Dict<string[]>;
        expect(infoAccess["CA Issuers - URI"]).toEqual(expect.arrayContaining([expect.stringMatching(/^https?:\/\//)]));
        expect(cert.ca).toBeFalse();
        expect(cert.bits).toBeInteger();
        // These can change:
        // expect(typeof cert.modulus).toBe("string");
        // expect(typeof cert.exponent).toBe("string");
        expect(cert.pubkey).toBeInstanceOf(Buffer);
        expect(typeof cert.valid_from).toBe("string");
        expect(typeof cert.valid_to).toBe("string");
        expect(typeof cert.fingerprint).toBe("string");
        expect(typeof cert.fingerprint256).toBe("string");
        expect(typeof cert.fingerprint512).toBe("string");
        expect(typeof cert.serialNumber).toBe("string");
        expect(cert.raw).toBeInstanceOf(Buffer);
      } finally {
        socket.end();
      }
    });

    itNetwork(
      "getCipher, getProtocol, getEphemeralKeyInfo, getSharedSigalgs, getSession, exportKeyingMaterial and isSessionReused should work",
      async () => {
        const allowedCipherObjects = [
          {
            name: "TLS_AES_128_GCM_SHA256",
            standardName: "TLS_AES_128_GCM_SHA256",
            version: "TLSv1.3",
          },
          {
            name: "TLS_AES_256_GCM_SHA384",
            standardName: "TLS_AES_256_GCM_SHA384",
            version: "TLSv1.3",
          },
          {
            name: "TLS_CHACHA20_POLY1305_SHA256",
            standardName: "TLS_CHACHA20_POLY1305_SHA256",
            version: "TLSv1.3",
          },
        ];
        const socket = (await new Promise((resolve, reject) => {
          connect({
            ALPNProtocols: ["http/1.1"],
            host: "bun.sh",
            servername: "bun.sh",
            port: 443,
            rejectUnauthorized: false,
            requestCert: true,
          })
            .on("secure", resolve)
            .on("error", reject);
        })) as TLSSocket;

        try {
          const cipher = socket.getCipher();
          let hadMatch = false;
          for (const allowedCipher of allowedCipherObjects) {
            if (cipher.name === allowedCipher.name) {
              expect(cipher).toMatchObject(allowedCipher);
              hadMatch = true;
              break;
            }
          }
          if (!hadMatch) {
            throw new Error(`Unexpected cipher ${cipher.name}`);
          }
          expect(socket.getProtocol()).toBe("TLSv1.3");
          expect(typeof socket.getEphemeralKeyInfo()).toBe("object");
          expect(socket.getSharedSigalgs()).toBeInstanceOf(Array);
          expect(socket.getSession()).toBeInstanceOf(Buffer);
          expect((socket as any).exportKeyingMaterial(512, "client finished")).toBeInstanceOf(Buffer);
          expect(socket.isSessionReused()).toBe(false);

          // BoringSSL does not support these methods for >= TLSv1.3
          expect(socket.getFinished()).toBeUndefined();
          expect(socket.getPeerFinished()).toBeUndefined();
        } finally {
          socket.end();
        }
      },
    );

    // Test using only options
    // prettier-ignore
    it.skipIf(connect === duplexProxy || !canReachBunSh)("should process options correctly when connect is called with only options", done => {
      let socket = connect({
        port: 443,
        host: "bun.sh",
        rejectUnauthorized: false,
      });

      socket.on("secureConnect", () => {
        expect(socket.remotePort).toBe(443);
        expect(socket[symbolConnectOptions].servername).toBe("bun.sh");
        socket.end();
        done();
      });

      socket.on("error", err => {
        socket.end();
        done(err);
      });
    });

    // Test using port and host
    itNetwork("should process port and host correctly", done => {
      let socket = connect(443, "bun.sh", {
        rejectUnauthorized: false,
      });

      socket.on("secureConnect", () => {
        if (connect === tlsConnect) {
          expect(socket.remotePort).toBe(443);
        }
        expect(socket[symbolConnectOptions].servername).toBe("bun.sh");
        socket.end();
        done();
      });

      socket.on("error", err => {
        socket.end();
        done(err);
      });
    });

    // Test using port, host, and callback
    itNetwork("should process port, host, and callback correctly", done => {
      let socket = connect(
        443,
        "bun.sh",
        {
          rejectUnauthorized: false,
        },
        () => {
          if (connect === tlsConnect) {
            expect(socket.remotePort).toBe(443);
          }
          expect(socket[symbolConnectOptions].servername).toBe("bun.sh");
          socket.end();
          done();
        },
      ).on("error", err => {
        done(err);
      });
    });

    // Additional tests to ensure the callback is optional and handled correctly
    itNetwork("should handle the absence of a callback gracefully", done => {
      let socket = connect(443, "bun.sh", {
        rejectUnauthorized: false,
      });

      socket.on("secureConnect", () => {
        expect(socket[symbolConnectOptions].servername).toBe("bun.sh");
        if (connect === tlsConnect) {
          expect(socket.remotePort).toBe(443);
        }
        socket.end();
        done();
      });

      socket.on("error", err => {
        socket.end();
        done(err);
      });
    });

    itNetwork(
      "should timeout",
      done => {
        const socket = connect(
          {
            port: 443,
            host: "bun.sh",
          },
          () => {
            socket.setTimeout(1000, () => {
              done();
              socket.end();
            });
          },
        );

        socket.on("error", err => {
          socket.end();
          done(err);
        });
      },
      10_000,
    ); // 10 seconds because uWS sometimes is not that precise with timeouts

    it("should be able to transfer data", async () => {
      const body = Buffer.alloc(256 * 1024, "0123456789abcdef!").toString();
      await using server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: COMMON_CERT,
        fetch: () => new Response(body),
      });
      const socket = connect({ port: server.port!, host: "127.0.0.1", servername: "localhost", ca: COMMON_CERT.cert });
      try {
        await once(socket, "secureConnect");
        let data = "";
        socket.on("data", chunk => (data += chunk));
        socket.write("GET / HTTP/1.1\r\n");
        socket.write("Host: localhost\r\n");
        socket.write("User-Agent: Bun/1.0\r\n");
        socket.write("Accept: */*\r\n");
        socket.write("Accept-Encoding: identity\r\n");
        socket.write("Connection: close\r\n");
        socket.write("\r\n");
        await once(socket, "end");
        expect(data).toStartWith("HTTP/1.1 200 OK\r\n");
        expect(data.endsWith("\r\n\r\n" + body)).toBe(true);
      } finally {
        socket.destroy();
      }
    });
  });
}

// In a process of its own: BoringSSL's SSL_set_session abort()s once the handshake has started.
it("setSession() after the handshake started is ignored on every node:tls door", async () => {
  const client = { threw: null, echo: "ping", reused: false };
  const server = { threw: null, side: "server" };
  const expected = {
    "node-client": client,
    "node-duplex": client,
    "node-wrap": client,
    "node-session-event": client,
    "node-session-event-duplex": client,
    "node-check-server-identity": client,
    // Node v26.3.0 returns undefined from these too, but OpenSSL then fails the connection.
    "node-duplex-in-flight": client,
    "node-keylog": client,
    "node-keylog-duplex": client,
    "node-client-tls13": client,
    "node-server": server,
    "node-server-wrap": server,
  };
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dirname, "node-tls-set-session-after-start.fixture.ts"), ...Object.keys(expected)],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual(expected);
  expect(exitCode).toBe(0);
});

it.each([
  ["nothing", 1, (_socket: TLSSocket) => {}],
  ["a write made before 'connect'", 2, (socket: TLSSocket) => void socket.write("x")],
  ["a write made in 'connect'", 2, (socket: TLSSocket) => void socket.once("connect", () => socket.write("x"))],
])("with %s behind a handshake that stalls, 'timeout' takes %d period(s), like in Node", async (_, expected, act) => {
  jest.useFakeTimers();
  // A socket's timeout is a timer of node:net, which fake timers leave on the real clock.
  fakeLibraryTimers(true);
  const server = net.createServer();
  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = tlsConnect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1" });
    act(socket);
    let timedOut = false;
    socket.setTimeout(60_000, () => (timedOut = true));
    const [[accepted]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
    await once(accepted, "data");
    let periods = 0;
    for (; !timedOut && periods < 5; periods++) jest.advanceTimersByTime(60_000);
    socket.destroy();
    accepted.destroy();
    expect(periods).toBe(expected);
  } finally {
    fakeLibraryTimers(false);
    jest.useRealTimers();
    server.close();
  }
});

describe("a fatal post-handshake SSL error over a Duplex", () => {
  it("is still reported when a 'data' listener writes back", async () => {
    // Good data and the bad record arrive in one chunk. The engine delivers
    // the data first, the listener's write hits the now-fatal SSL, and the
    // read's error must still be the one that surfaces.
    const result = await withFaultProxy({ connect: duplexProxy as typeof tlsConnect }, async peers => {
      const { client, server, appendToNextServerChunk } = peers;
      const events = faultEvents(client, server);
      client.on("data", () => client.write("back"));
      server.write("first");
      await once(client, "data");
      appendToNextServerChunk(BAD_RECORD);
      server.write("second");
      return events;
    });
    // What follows the error depends on what the runtime does with the write.
    expect({ first: result.events[0], library: result.library }).toEqual({
      first: "error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC",
      library: "SSL routines",
    });
  });

  it("sends its own fatal alert to the peer", async () => {
    const code = await withFaultProxy(
      { connect: duplexProxy as typeof tlsConnect },
      async ({ client, server, toClient }) => {
        client.on("error", () => {});
        const alerted = once(server, "error");
        toClient.write(BAD_RECORD);
        return (await alerted)[0].code;
      },
    );
    expect(code).toBe(ALERT_BAD_RECORD_MAC);
  });

  it("is reported on a server socket", async () => {
    const result = await withFaultProxy({ connect: tlsConnect, serverOverDuplex: true }, peers => {
      const { client, server, toServer } = peers;
      const events = faultEvents(server, client);
      toServer.write(BAD_RECORD);
      return events;
    });
    expect(result).toEqual({
      events: ["error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", "end"],
      library: "SSL routines",
    });
  });
});

it("setSession() should not leak the SSL_SESSION returned by d2i_SSL_SESSION", async () => {
  // d2i_SSL_SESSION returns an owned SSL_SESSION; SSL_set_session takes its own
  // reference ("the caller retains ownership"), so the caller's reference must
  // be freed. The fixture calls setSession 20,000× on one socket in its `open`
  // handler (the only window before the handshake starts) and reports RSS growth.
  //
  // Without the SSL_SESSION_free: ~125–140 MB growth (~7 KB leaked per call).
  // With it: ~5–10 MB (allocator noise, no per-call growth).
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dirname, "node-tls-set-session-leak.fixture.ts"), "20000"],
    env: {
      ...bunEnv,
      // ASAN's default 256MB quarantine retains every freed allocation, so
      // RSS growth would measure the total allocation churn instead of leaks
      // on any ASAN-instrumented build (including a local `bun bd` debug
      // build, which is ASAN but not named `bun-asan`). Cap the quarantine
      // so the measurement reflects live memory.
      // Preserve the harness ASAN options (bunEnv sets allow_user_segv_handler /
      // disable_coredump) instead of rebuilding from process.env only.
      ASAN_OPTIONS: ["quarantine_size_mb=8", bunEnv.ASAN_OPTIONS ?? process.env.ASAN_OPTIONS].filter(Boolean).join(":"),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const { calls, growthBytes } = JSON.parse(stdout);
  expect(calls).toBe(20000);
  // Leave generous headroom above the fixed-build measurement so unrelated
  // allocator changes don't turn this into a flaky test, while still being
  // far below the ~125 MB leak signature.
  expect(growthBytes).toBeLessThan((isASAN ? 60 : 40) * 1024 * 1024);
  expect(exitCode).toBe(0);
}, 60_000);

it.each([["TLSv1.2"], ["TLSv1.3"]] as const)(
  "%s: data written after secureConnect is delivered both ways even when the server ends first",
  async version => {
    // Under TLS 1.2 the server finishes its handshake one flight before the
    // client, so a write()+end() server has already sent its FIN by the time
    // the client's reply arrives - the half-closed socket must keep reading.
    const serverReceived: string[] = [];
    const serverGotData = Promise.withResolvers<void>();
    const server = tls.createServer({ ...COMMON_CERT_, minVersion: version, maxVersion: version }, socket => {
      socket.on("data", d => {
        serverReceived.push(d.toString());
        serverGotData.resolve();
      });
      socket.write("hello");
      socket.end();
    });
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    let clientReceived = "";
    client.on("data", d => (clientReceived += d));
    await once(client, "secureConnect");
    expect(client.getProtocol()).toBe(version);
    client.write("hello");
    client.end();
    await once(client, "close");
    // The server's read of the client's last record happens on its own loop
    // turn - wait for it instead of sleeping.
    await serverGotData.promise;
    expect(clientReceived).toBe("hello");
    expect(serverReceived.join("")).toBe("hello");
    server.close();
    await once(server, "close");
  },
);

it("tls.DEFAULT_MAX_VERSION is honored by contexts built without explicit versions", async () => {
  const prev = tls.DEFAULT_MAX_VERSION;
  try {
    tls.DEFAULT_MAX_VERSION = "TLSv1.2";
    const server = tls.createServer({ ...COMMON_CERT_ }, socket => {
      socket.end();
    });
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    await once(client, "secureConnect");
    expect(client.getProtocol()).toBe("TLSv1.2");
    client.end();
    await once(client, "close");
    server.close();
    await once(server, "close");
  } finally {
    tls.DEFAULT_MAX_VERSION = prev;
  }
});

it("'session' and 'keylog' are emitted for a TLSSocket over a duplex stream (tls.connect({ socket }))", async () => {
  // The TLS engine over a stream has no us_socket_t: its own read loop has to hand over what the SSL parked.
  const server = tls.createServer({ ...COMMON_CERT_ }, socket => {
    socket.on("data", () => socket.end());
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;

  const raw = net.connect(port, "127.0.0.1");
  await once(raw, "connect");
  const duplex = new SocketProxy(raw);
  const client = tls.connect({ socket: duplex, rejectUnauthorized: false });
  const sessionPromise = once(client, "session");
  const keylogPromise = once(client, "keylog");
  await once(client, "secureConnect");
  client.write("x");
  const [session] = await sessionPromise;
  const [keylogLine] = await keylogPromise;
  expect(Buffer.isBuffer(session)).toBe(true);
  expect(session.length).toBeGreaterThan(0);
  expect(Buffer.isBuffer(keylogLine)).toBe(true);
  expect(keylogLine.length).toBeGreaterThan(0);
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

it("a write from inside 'data' does not re-enter 'data' on a TLSSocket over a duplex (tls.connect({ socket }))", async () => {
  // The TLS engine behind a duplex decrypts into a 64 KiB buffer and emits one
  // buffer at a time. A write() from inside the 'data' handler used to pump the
  // engine again from within that dispatch, so the next 64 KiB arrived as a
  // 'data' event nested inside the handler for the previous one; node never
  // does that. The transport below hands the engine the whole burst in one
  // push, so there is always more to decrypt at the moment the handler writes.
  const payload = Buffer.alloc(128 * 1024, Buffer.from(Array.from({ length: 256 }, (_, i) => i)));
  // 64 KiB of plaintext plus a whole 16 KiB TLS record of slack.
  const releaseAt = 96 * 1024;

  // "got reply" is only sent once the ack written from inside 'data' actually
  // arrived; the client writes nothing after the ack, so the ack has to reach
  // the wire on its own.
  await using server = tls.createServer({ ...COMMON_CERT_ }, socket => {
    socket.on("data", data => {
      if (data.toString() === "go") socket.write(payload);
      else if (data.toString() === "ack") socket.end("got reply");
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const port = (server.address() as AddressInfo).port;

  // Like SocketProxy, except that while `held` is set the ciphertext is
  // accumulated and pushed as one chunk once `releaseAt` bytes are queued.
  class HoldingTransport extends Duplex {
    held: Buffer[] | null = null;
    constructor(readonly raw: net.Socket) {
      super();
      raw.on("data", (chunk: Buffer) => {
        if (this.held === null) {
          this.push(chunk);
          return;
        }
        this.held.push(chunk);
        if (this.held.reduce((total, part) => total + part.length, 0) >= releaseAt) {
          const burst = Buffer.concat(this.held);
          this.held = null;
          this.push(burst);
        }
      });
      raw.on("end", () => this.push(null));
    }
    _read() {}
    _write(chunk: Buffer, _encoding: string, callback: (error?: Error | null) => void) {
      this.raw.write(chunk, callback);
    }
    _final(callback: () => void) {
      this.raw.end();
      callback();
    }
  }

  const raw = net.connect(port, "127.0.0.1");
  await once(raw, "connect");
  const transport = new HoldingTransport(raw);
  const client = tls.connect({ socket: transport, rejectUnauthorized: false });
  await once(client, "secureConnect");

  const chunks: Buffer[] = [];
  let depth = 0;
  let nestedDataEvents = 0;
  let acked = false;
  client.on("data", (chunk: Buffer) => {
    depth++;
    if (depth > 1) nestedDataEvents++;
    chunks.push(chunk);
    if (!acked) {
      acked = true;
      client.write("ack");
    }
    depth--;
  });
  transport.held = [];
  client.write("go");
  await once(client, "end");
  client.end();
  await once(client, "close");

  const received = Buffer.concat(chunks);
  expect({
    nestedDataEvents,
    payloadIntact: received.subarray(0, payload.length).equals(payload),
    tail: received.subarray(payload.length).toString(),
  }).toEqual({ nestedDataEvents: 0, payloadIntact: true, tail: "got reply" });
});

it("a client and a server TLSSocket connected through a synchronous in-memory duplex pair talk to each other", async () => {
  // Each side's _write pushes straight into the other side, so every reply,
  // including the server's handshake flight, is fed to the engine from inside
  // its own write callback. The engine has to pick those bytes up after the
  // write that provoked them instead of decrypting them in place.
  const makeSide = (peer: () => Duplex) =>
    new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        peer().push(chunk);
        callback();
      },
      final(callback) {
        peer().push(null);
        callback();
      },
    });
  const clientSide: Duplex = makeSide(() => serverSide);
  const serverSide: Duplex = makeSide(() => clientSide);

  const secure = { client: false, server: false };
  const exchange: string[] = [];
  const server = new TLSSocket(serverSide, { isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
  server.on("secure", () => (secure.server = true));
  server.on("data", (data: Buffer) => {
    exchange.push(`server got ${data}`);
    server.write(`pong ${data}`);
  });
  server.on("end", () => server.end());

  const client = tls.connect({ socket: clientSide, rejectUnauthorized: false }, () => {
    secure.client = true;
    client.write("one");
  });
  client.on("data", (data: Buffer) => {
    exchange.push(`client got ${data}`);
    if (String(data) === "pong one") client.write("two");
    else client.end();
  });
  await once(client, "close");

  expect({ secure, exchange }).toEqual({
    secure: { client: true, server: true },
    exchange: ["server got one", "client got pong one", "server got two", "client got pong two"],
  });
});

describe("a TLS socket over a Duplex transport reads it with backpressure", () => {
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L117-L125
  // Each side's _write pushes straight into the other side and never waits, so
  // only the reading TLS socket can slow its transport down.
  function inMemoryPair(onWrite?: (side: Duplex) => Error | undefined) {
    const gotEOF = new WeakSet<Duplex>();
    const makeSide = (peer: () => Duplex) =>
      new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          const err = gotEOF.has(this) ? onWrite?.(this) : undefined;
          if (err) return callback(err);
          peer().push(chunk);
          callback();
        },
        final(callback) {
          gotEOF.add(peer());
          peer().push(null);
          callback();
        },
      });
    const clientSide: Duplex = makeSide(() => serverSide);
    const serverSide: Duplex = makeSide(() => clientSide);
    return { clientSide, serverSide };
  }
  const serverOptions = () => ({ isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
  const piece = Buffer.alloc(64 * 1024, "x");
  const pieces = 16;
  const total = piece.length * pieces;
  // An engine takes in a whole transport chunk once it has it, and node hands the writes queued
  // behind a pending one over as one chunk. So: one write at a time.
  async function writePieces(socket: TLSSocket, end = false) {
    for (let i = 1; i <= pieces; i++) {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const done = (err?: Error | null) => (err ? reject(err) : resolve());
      if (end && i === pieces) socket.end(piece, done);
      else socket.write(piece, done);
      await promise;
    }
  }
  // Rejects with the first 'error' any of `sockets` emits. Meant to be raced.
  function firstErrorOf(...sockets: TLSSocket[]) {
    const { promise, reject } = Promise.withResolvers<never>();
    promise.catch(() => {});
    for (const socket of sockets) socket.on("error", reject);
    return promise;
  }
  function destroyedOnExit(sockets: { destroy(): unknown }[]) {
    return {
      [Symbol.dispose]() {
        for (const socket of sockets) socket.destroy();
      },
    };
  }
  async function securePair(reader: "client" | "server", pair = inMemoryPair()) {
    const { clientSide, serverSide } = pair;
    const server = new TLSSocket(serverSide, serverOptions());
    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    const failed = firstErrorOf(server, client);
    const cleanup = destroyedOnExit([client, server]);
    try {
      await Promise.race([Promise.all([once(server, "secure"), once(client, "secureConnect")]), failed]);
    } catch (err) {
      cleanup[Symbol.dispose]();
      throw err;
    }
    const [readerSocket, transport, writerSocket] =
      reader === "client" ? [client, clientSide, server] : [server, serverSide, client];
    return { readerSocket, transport, writerSocket, failed, ...cleanup };
  }

  describe.each(["client", "server"] as const)("%s reader", reader => {
    it("a paused socket pauses the transport once its buffer is full", async () => {
      using pair = await securePair(reader);
      const { readerSocket, transport, writerSocket, failed } = pair;
      readerSocket.pause();
      await Promise.race([writePieces(writerSocket), failed]);
      expect({
        transportFlowing: transport.readableFlowing,
        socketIsFull: readerSocket.readableLength >= readerSocket.readableHighWaterMark,
        mostOfItWaitsInTheTransport: transport.readableLength > total / 2,
      }).toEqual({ transportFlowing: false, socketIsFull: true, mostOfItWaitsInTheTransport: true });

      let received = 0;
      const receivedAll = Promise.withResolvers<void>();
      readerSocket.on("data", (chunk: Buffer) => {
        if ((received += chunk.length) >= total) receivedAll.resolve();
      });
      readerSocket.resume();
      await Promise.race([receivedAll.promise, failed]);
      expect(received).toBe(total);
    });

    it("a slow reader gets everything while the transport is paused and resumed under it", async () => {
      using pair = await securePair(reader);
      const { readerSocket, transport, writerSocket, failed } = pair;
      let pauses = 0;
      transport.on("pause", () => pauses++);
      await Promise.race([writePieces(writerSocket), failed]);

      const read = (async () => {
        let received = 0;
        let mostHeld = 0;
        for await (const chunk of readerSocket) {
          received += chunk.length;
          mostHeld = Math.max(mostHeld, readerSocket.readableLength);
          if (received >= total) break;
        }
        return { received, heldLessThanHalfAtAnyTime: mostHeld < total / 2 };
      })();
      expect({ ...(await Promise.race([read, failed])), pausedMoreThanOnce: pauses > 1 }).toEqual({
        received: total,
        heldLessThanHalfAtAnyTime: true,
        pausedMoreThanOnce: true,
      });
    });

    it("a destroy() from the transport's 'pause' listener closes the socket", async () => {
      using pair = await securePair(reader);
      const { readerSocket, transport, writerSocket, failed } = pair;
      readerSocket.pause();
      let destroyedFromPause = false;
      transport.once("pause", () => {
        destroyedFromPause = true;
        readerSocket.destroy();
      });
      const closed = once(readerSocket, "close");
      await Promise.race([writePieces(writerSocket), failed]);
      expect(destroyedFromPause).toBe(true);
      await Promise.race([closed, failed]);
    });
  });

  it("does not answer a close_notify that it reads after the transport's EOF", async () => {
    // A net.Socket that has read its peer's FIN fails a later write with EPIPE, and so does this
    // transport. A paused reader makes the engine read the close_notify long after that EOF, and
    // the transport's 'end' event, held back by the pause, comes later still.
    let writesAfterEOF = 0;
    const transports = inMemoryPair(() => {
      writesAfterEOF++;
      return Object.assign(new Error("write after the peer's FIN"), { code: "EPIPE" });
    });
    using pair = await securePair("client", transports);
    const { readerSocket: client, writerSocket: server, failed } = pair;
    client.pause();
    // Like a TLS server over TCP: the payload, the close_notify, then the FIN.
    await Promise.race([writePieces(server, true), failed]);
    transports.serverSide.end();

    let received = 0;
    client.on("data", (chunk: Buffer) => (received += chunk.length));
    const ended = once(client, "end");
    client.resume();
    await Promise.race([ended, failed]);
    expect({ received, writesAfterEOF }).toEqual({ received: total, writesAfterEOF: 0 });
  });

  it("a pause() issued before the engine exists does not stall the handshake", async () => {
    const { clientSide, serverSide } = inMemoryPair();
    const server = new TLSSocket(serverSide, serverOptions());
    const client = tls.connect({
      socket: clientSide,
      rejectUnauthorized: false,
      // Only an onread socket stops its handle from pause().
      onread: { buffer: Buffer.alloc(64), callback: () => {} },
    } as tls.ConnectionOptions);
    using _ = destroyedOnExit([client, server]);
    client.pause();
    await Promise.race([
      Promise.all([once(server, "secure"), once(client, "secureConnect")]),
      firstErrorOf(server, client),
    ]);
    expect(client.getProtocol()).toBe("TLSv1.3");
  });

  it("destroying a paused server wrap over a net.Socket with unflushed writes closes that net.Socket", async () => {
    // Such a wrap cannot take the fd over, so it reads the net.Socket like any other Duplex.
    const sockets: { destroy(): unknown }[] = [];
    using _ = destroyedOnExit(sockets);
    const accepted = Promise.withResolvers<{ transport: net.Socket; wrapped: TLSSocket }>();
    await using listener = net.createServer(transport => {
      transport.cork();
      transport.write("!");
      const wrapped = new TLSSocket(transport, serverOptions());
      transport.uncork();
      sockets.push(wrapped, transport);
      accepted.resolve({ transport, wrapped });
    });
    await once(listener.listen(0, "127.0.0.1"), "listening");
    const clientTransport = net.connect((listener.address() as AddressInfo).port, "127.0.0.1");
    sockets.push(clientTransport);
    const [{ transport, wrapped }] = await Promise.all([accepted.promise, once(clientTransport, "data")]);
    const client = tls.connect({ socket: clientTransport, rejectUnauthorized: false });
    sockets.push(client);
    // node resets the connection under the client.
    client.on("error", () => {});
    const failed = firstErrorOf(wrapped);
    await Promise.race([Promise.all([once(wrapped, "secure"), once(client, "secureConnect")]), failed]);

    wrapped.pause();
    for (let i = 0; i < pieces; i++) client.write(piece);
    // A full buffer is what stops the reads.
    while (wrapped.readableLength < wrapped.readableHighWaterMark) {
      await Promise.race([new Promise<void>(resolve => setImmediate(resolve)), failed]);
    }
    const closed = once(transport, "close");
    wrapped.destroy();
    await closed;
    expect(transport.destroyed).toBe(true);
  });
});

it("a server TLSSocket over a duplex reports a first record that is not TLS as ERR_SSL_WRONG_VERSION_NUMBER", async () => {
  const transport = new Duplex({
    read() {},
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  const server = new TLSSocket(transport, { isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
  const { promise, resolve } = Promise.withResolvers<{ event: string; code?: string; library?: string }>();
  server.on("error", (err: NodeJS.ErrnoException & { library?: string }) =>
    resolve({ event: "error", code: err.code, library: err.library }),
  );
  server.on("secure", () => resolve({ event: "secure" }));
  server.on("close", () => resolve({ event: "close" }));
  transport.push("not a TLS record\r\n\r\n");

  const outcome = await promise;
  transport.destroy();
  expect(outcome).toEqual({
    event: "error",
    code: "ERR_SSL_WRONG_VERSION_NUMBER",
    library: "SSL routines",
  });
});

it("the last 'data' event fires before the close_notify reply is written to a duplex transport (tls.connect({ socket }))", async () => {
  // The peer's last application data and its close_notify reach the engine in
  // one chunk. The engine used to answer the close_notify before it emitted
  // the data decrypted ahead of it. Node emits the data first.
  //
  // TLS 1.2 keeps the record type readable on the wire: 21 is an alert.
  const version = { minVersion: "TLSv1.2", maxVersion: "TLSv1.2" } as const;
  // The record types in `bytes`, or null while the last record is incomplete.
  const recordTypes = (bytes: Buffer) => {
    const types: number[] = [];
    let offset = 0;
    while (offset + 5 <= bytes.length) {
      const next = offset + 5 + bytes.readUInt16BE(offset + 3);
      if (next > bytes.length) return null;
      types.push(bytes[offset]);
      offset = next;
    }
    return offset === bytes.length ? types : null;
  };

  const log: string[] = [];
  // Once armed, the server's bytes are held until they end with its complete
  // close_notify, then pushed to the client as one chunk.
  let held: Buffer | null = null;
  const clientSide: Duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      if (recordTypes(chunk)?.includes(21)) log.push("write close_notify");
      serverSide.push(chunk);
      callback();
    },
    final(callback) {
      log.push("transport end");
      serverSide.push(null);
      callback();
    },
  });
  const serverSide: Duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding, callback) {
      if (held === null) {
        clientSide.push(chunk);
      } else {
        held = Buffer.concat([held, chunk]);
        if (recordTypes(held)?.at(-1) === 21) {
          const burst = held;
          held = null;
          log.push(`push ${recordTypes(burst)!.join(",")}`);
          clientSide.push(burst);
        }
      }
      callback();
    },
    final(callback) {
      clientSide.push(null);
      callback();
    },
  });

  const server = new TLSSocket(serverSide, {
    isServer: true,
    secureContext: tls.createSecureContext({ ...COMMON_CERT_, ...version }),
  });
  server.on("error", () => {});
  server.on("data", () => server.end("last"));

  const client = tls.connect({ socket: clientSide, rejectUnauthorized: false, ...version });
  await once(client, "secureConnect");
  client.on("data", (chunk: Buffer) => log.push(`data ${chunk}`));
  client.on("end", () => log.push("end"));
  held = Buffer.alloc(0);
  client.write("go");
  await once(client, "close");

  // 23 is application data. One push carried it and the alert.
  expect(log).toEqual(["push 23,21", "data last", "write close_notify", "transport end", "end"]);
});

describe("application data written over a Duplex transport before the handshake completes", () => {
  // Node parks such a write (TLSWrap's pending cleartext) and sends it right
  // after the handshake: the write is still pending when 'secureConnect' /
  // 'secure' fires, its callback runs afterwards, and the peer receives it
  // ahead of anything written later. Bun's fd-backed path behaves the same;
  // these pin the stream-level engine to it.
  // `after` runs inside that side's n-th transport write, once the chunk is handed to `deliver`.
  type AfterWrite = { client?: (n: number) => void; server?: (n: number) => void };
  function inMemoryPair(
    deliver: (push: () => void) => void,
    onClientTransportWrite = () => {},
    after: AfterWrite = {},
  ) {
    const makeSide = (peer: () => Duplex, onWrite = () => {}, afterWrite = (_n: number) => {}) => {
      let writes = 0;
      return new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          onWrite();
          deliver(() => peer().push(chunk));
          afterWrite(++writes);
          callback();
        },
        final(callback) {
          deliver(() => peer().push(null));
          callback();
        },
      });
    };
    const clientSide: Duplex = makeSide(() => serverSide, onClientTransportWrite, after.client);
    const serverSide: Duplex = makeSide(() => clientSide, undefined, after.server);
    return { clientSide, serverSide };
  }
  const synchronously = (push: () => void) => push();
  const serverContext = () => ({ isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
  // Resolves when `closing` emits 'close'; an 'error' on any of `failing` rejects instead.
  function closeOf(closing: TLSSocket, failing: TLSSocket[] = [closing]) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    closing.on("close", () => resolve());
    for (const socket of failing) socket.on("error", reject);
    return promise;
  }

  it("client write() issued right after tls.connect() reaches the server, in order", async () => {
    // The engine for a Duplex transport is created on a later event-loop
    // turn, so this write lands before it even exists.
    const { clientSide, serverSide } = inMemoryPair(synchronously);
    const log: string[] = [];
    const received: Buffer[] = [];

    const server = new TLSSocket(serverSide, serverContext());
    server.on("data", (chunk: Buffer) => received.push(chunk));
    server.on("end", () => server.end());

    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    client.on("secureConnect", () => {
      log.push(`secureConnect writableLength=${client.writableLength}`);
      client.write("two");
      client.end();
    });
    client.on("data", () => {});
    const closed = closeOf(client, [client, server]);
    client.write("one", err => log.push(`write callback err=${err}`));
    log.push(`write() returned writableLength=${client.writableLength}`);
    await closed;

    expect({ log, received: Buffer.concat(received).toString() }).toEqual({
      log: ["write() returned writableLength=3", "secureConnect writableLength=3", "write callback err=null"],
      received: "onetwo",
    });
  });

  it("client write() issued while the engine is waiting for the server's flight reaches the server", async () => {
    // The transport hands chunks over on a later macrotask, so once the engine
    // has written its ClientHello nothing can answer it before the write below.
    const clientHelloWritten = Promise.withResolvers<void>();
    const { clientSide, serverSide } = inMemoryPair(
      push => setImmediate(push),
      () => clientHelloWritten.resolve(),
    );
    const log: string[] = [];
    const received: Buffer[] = [];

    const server = new TLSSocket(serverSide, serverContext());
    server.on("data", (chunk: Buffer) => received.push(chunk));
    server.on("end", () => server.end());

    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    client.on("secureConnect", () => log.push(`secureConnect writableLength=${client.writableLength}`));
    client.on("data", () => {});
    client.on("error", clientHelloWritten.reject);
    const closed = closeOf(client, [client, server]);
    await clientHelloWritten.promise;
    log.push(`ClientHello written secureConnecting=${(client as any).secureConnecting}`);
    client.write("one", err => log.push(`write callback err=${err}`));
    client.end();
    await closed;

    expect({ log, received: Buffer.concat(received).toString() }).toEqual({
      log: ["ClientHello written secureConnecting=true", "secureConnect writableLength=3", "write callback err=null"],
      received: "one",
    });
  });

  it("server-side TLSSocket write() issued before the handshake reaches the client", async () => {
    const { clientSide, serverSide } = inMemoryPair(synchronously);
    const log: string[] = [];
    const received: Buffer[] = [];

    const server = new TLSSocket(serverSide, serverContext());
    server.on("secure", () => log.push(`secure writableLength=${server.writableLength}`));
    server.on("data", () => {});
    server.write("banner", err => log.push(`write callback err=${err}`));
    server.end();

    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    client.on("data", (chunk: Buffer) => received.push(chunk));
    client.on("end", () => client.end());
    await closeOf(client, [client, server]);

    expect({ log, received: Buffer.concat(received).toString() }).toEqual({
      log: ["secure writableLength=6", "write callback err=null"],
      received: "banner",
    });
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("quota");
      },
    ],
    ["destroys the TLS socket", (client: TLSSocket) => client.destroy(new Error("quota"))],
  ] as const)("a pending write is failed when the transport's write() %s as it is sent", async (_, fail) => {
    let secure = false;
    const { clientSide, serverSide } = inMemoryPair(
      push => setImmediate(push),
      () => {
        if (secure) fail(client);
      },
    );
    const server = new TLSSocket(serverSide, serverContext());
    server.on("error", () => {}).resume();

    const log: string[] = [];
    // TLS 1.2: the client's last flight has left by the time the handshake completes.
    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false, maxVersion: "TLSv1.2" });
    client.on("secureConnect", () => (secure = true));
    client.on("error", err => log.push(`error ${err.message}`));
    const settled = (name: string) => (err?: NodeJS.ErrnoException | null) =>
      void log.push(`${name} ${err?.code ?? err?.message}`);
    client.write("one", settled("first write"));
    client.write("two", settled("second write"));
    client.end(settled("end"));
    await new Promise(resolve => client.on("close", resolve));
    server.destroy();

    expect(log).toEqual(["error quota", "first write ECANCELED", "second write quota", "end quota"]);
  });

  it("a pending write is failed, not delivered, when the server's certificate is rejected", async () => {
    const { clientSide, serverSide } = inMemoryPair(synchronously);
    const received: Buffer[] = [];
    const clientError = Promise.withResolvers<NodeJS.ErrnoException>();
    const writeOutcome = Promise.withResolvers<string>();

    const server = new TLSSocket(serverSide, serverContext());
    server.on("data", (chunk: Buffer) => received.push(chunk));
    server.on("error", () => {});

    // The self-signed fixture fails verification under the default rejectUnauthorized.
    const client = tls.connect({ socket: clientSide });
    client.on("error", clientError.resolve);
    client.write("secret", err => writeOutcome.resolve(err ? "failed" : "succeeded"));
    const closed = closeOf(client, []);

    const [{ code: clientErrorCode }, outcome] = await Promise.all([clientError.promise, writeOutcome.promise, closed]);
    // 'close' is emitted a macrotask after the teardown, so anything the engine
    // had handed to the synchronous transport has reached the server by now.
    expect({ clientErrorCode, outcome, serverReceived: Buffer.concat(received).toString() }).toEqual({
      clientErrorCode: "DEPTH_ZERO_SELF_SIGNED_CERT",
      outcome: "failed",
      serverReceived: "",
    });
  });

  // Destroying from the handshake event tears the engine down right under the
  // retry of the pending write: it must be failed, not delivered.
  it("a pending client write is failed when a 'secureConnect' listener destroys the socket", async () => {
    const { clientSide, serverSide } = inMemoryPair(synchronously);
    const received: Buffer[] = [];
    const writeOutcome = Promise.withResolvers<string>();

    const server = new TLSSocket(serverSide, serverContext());
    server.on("data", (chunk: Buffer) => received.push(chunk));
    server.on("error", () => {});

    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    client.write("parked", err => writeOutcome.resolve(err ? "failed" : "succeeded"));
    client.on("secureConnect", () => client.destroy());
    const closed = closeOf(client);

    const [outcome] = await Promise.all([writeOutcome.promise, closed]);
    expect({ outcome, serverReceived: Buffer.concat(received).toString() }).toEqual({
      outcome: "failed",
      serverReceived: "",
    });
  });

  it("a pending server write is failed when a 'secure' listener destroys the socket", async () => {
    const { clientSide, serverSide } = inMemoryPair(synchronously);
    const received: Buffer[] = [];
    const writeOutcome = Promise.withResolvers<string>();

    const server = new TLSSocket(serverSide, serverContext());
    server.write("banner", err => writeOutcome.resolve(err ? "failed" : "succeeded"));
    server.on("secure", () => server.destroy());
    const closed = closeOf(server);

    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    client.on("error", () => {});
    client.on("data", (chunk: Buffer) => received.push(chunk));

    const [outcome] = await Promise.all([writeOutcome.promise, closed]);
    expect({ outcome, clientReceived: Buffer.concat(received).toString() }).toEqual({
      outcome: "failed",
      clientReceived: "",
    });
  });

  // A synchronous transport feeds the peer's answer to the engine from inside
  // the engine's own transport write. A TLS write issued there, before that
  // transport write returns, finds the peer's last handshake flight queued but
  // not processed yet. The handshake must still be reported, and the
  // certificate verdict applied, before the write goes out.
  const flights = [
    // The server's last flight answers the ClientHello in TLS 1.3 and the
    // client's second flight in TLS 1.2.
    { version: "TLSv1.3", clientFlight: 1 },
    { version: "TLSv1.2", clientFlight: 2 },
  ] as const;
  describe.each(flights)("$version: write() with the peer's last flight queued", ({ version, clientFlight }) => {
    const versions = { minVersion: version, maxVersion: version };
    const hookedPair = (after: AfterWrite) => inMemoryPair(synchronously, undefined, after);
    const serverOptions = () => ({
      isServer: true,
      secureContext: tls.createSecureContext({ ...COMMON_CERT_, ...versions }),
    });

    it("client: 'secureConnect' fires and the write reaches the server", async () => {
      const log: string[] = [];
      const received: Buffer[] = [];
      const written = Promise.withResolvers<void>();
      let client: TLSSocket;
      let serverFlights = 0;
      const { clientSide, serverSide } = hookedPair({
        server: n => (serverFlights = n),
        client: n => {
          if (n !== clientFlight) return;
          log.push(`write() secureConnecting=${(client as any).secureConnecting} serverFlights=${serverFlights}`);
          client.write("early", err => {
            log.push(`write callback err=${err}`);
            written.resolve();
          });
          client.end();
        },
      });

      const server = new TLSSocket(serverSide, serverOptions());
      server.on("data", (chunk: Buffer) => received.push(chunk));
      server.on("end", () => server.end());

      client = tls.connect({ socket: clientSide, ca: COMMON_CERT_.cert, servername: "localhost", ...versions });
      client.on("secureConnect", () => log.push(`secureConnect authorized=${client.authorized}`));
      client.on("data", () => {});
      const closed = closeOf(client, [client, server]);

      try {
        await Promise.race([written.promise, closed]);
        expect(log).toEqual([
          // The server's last flight answered this transport write already.
          `write() secureConnecting=true serverFlights=${clientFlight}`,
          "secureConnect authorized=true",
          "write callback err=null",
        ]);
        await closed;
        expect(Buffer.concat(received).toString()).toBe("early");
      } finally {
        client.destroy();
        server.destroy();
      }
    });

    // A checkServerIdentity function gives its verdict after the handshake. A client acts
    // on the chain and on the built-in name check as soon as it has the certificate, and
    // a TLS 1.2 client has it before the flight this write waits for. So those rows are TLS 1.3 only.
    const wrongName = { ca: COMMON_CERT_.cert, servername: "wrong.example" };
    const verdicts = [
      {
        verdict: "identity (function)",
        options: {
          ...wrongName,
          checkServerIdentity: (...args: Parameters<typeof checkServerIdentity>) => checkServerIdentity(...args),
        },
        code: "ERR_TLS_CERT_ALTNAME_INVALID",
      },
      ...(version === "TLSv1.3"
        ? [
            { verdict: "identity", options: wrongName, code: "ERR_TLS_CERT_ALTNAME_INVALID" },
            // The self-signed fixture fails verification under the default rejectUnauthorized.
            { verdict: "chain", options: {}, code: "DEPTH_ZERO_SELF_SIGNED_CERT" },
          ]
        : []),
    ];
    it.each(verdicts)("client: a rejected $verdict fails the write and sends nothing", async ({ options, code }) => {
      const received: Buffer[] = [];
      const firstOutcome = Promise.withResolvers<string>();
      const writeOutcome = Promise.withResolvers<string>();
      let client: TLSSocket;
      const { clientSide, serverSide } = hookedPair({
        client: n => {
          if (n !== clientFlight) return;
          client.write("secret", err => writeOutcome.resolve(err ? "failed" : "succeeded"));
        },
      });

      const server = new TLSSocket(serverSide, serverOptions());
      server.on("data", (chunk: Buffer) => {
        received.push(chunk);
        firstOutcome.resolve(`server received ${chunk}`);
      });
      server.on("error", () => {});

      client = tls.connect({ socket: clientSide, ...options, ...versions });
      client.on("secureConnect", () => firstOutcome.resolve("client secureConnect"));
      client.on("error", (err: NodeJS.ErrnoException) => firstOutcome.resolve(`client error ${err.code}`));
      const closed = closeOf(client, []);

      try {
        expect(await firstOutcome.promise).toBe(`client error ${code}`);
        // 'close' is emitted a macrotask after the teardown, so anything the engine
        // had handed to the synchronous transport has reached the server by now.
        const [outcome] = await Promise.all([writeOutcome.promise, closed]);
        expect({ outcome, serverReceived: Buffer.concat(received).toString() }).toEqual({
          outcome: "failed",
          serverReceived: "",
        });
      } finally {
        client.destroy();
        server.destroy();
      }
    });

    it("server: 'secure' fires and the write reaches the client", async () => {
      const log: string[] = [];
      const received: Buffer[] = [];
      const written = Promise.withResolvers<void>();
      let server: TLSSocket;
      let clientFlights = 0;
      const { clientSide, serverSide } = hookedPair({
        client: n => (clientFlights = n),
        // The client's engine starts first and is idle when the server's first
        // flight arrives, so it answers from inside this transport write. That
        // answer ends with the client's Finished in both versions.
        server: n => {
          if (n !== 1) return;
          log.push(`write() clientFlights=${clientFlights}`);
          server.write("banner", err => {
            log.push(`write callback err=${err}`);
            written.resolve();
          });
          server.end();
        },
      });

      const client = tls.connect({ socket: clientSide, rejectUnauthorized: false, ...versions });
      client.on("data", (chunk: Buffer) => received.push(chunk));
      client.on("end", () => client.end());

      server = new TLSSocket(serverSide, serverOptions());
      server.on("secure", () => log.push("secure"));
      server.on("data", () => {});
      const closed = closeOf(client, [client, server]);

      try {
        await Promise.race([written.promise, closed]);
        // Two client flights: the ClientHello, and the answer that ends with its Finished.
        expect(log).toEqual(["write() clientFlights=2", "secure", "write callback err=null"]);
        await closed;
        expect(Buffer.concat(received).toString()).toBe("banner");
      } finally {
        client.destroy();
        server.destroy();
      }
    });
  });

  it("server write() and end(data) from inside ALPNCallback are delivered after the handshake", async () => {
    // ALPNCallback runs inside the engine's handshake step. A write made there
    // used to reach SSL_write and fail, and the close that followed freed the
    // SSL under the running handshake. That crashed the process, so this runs
    // in a child. The fd-backed twin for write() is in node-tls-server.test.ts.
    const transports = ["pair", "tcp"];
    const actions = ["write", "end"];
    const versions = ["TLSv1.3", "TLSv1.2"];
    const script = `
      const net = require("node:net");
      const tls = require("node:tls");
      const { once } = require("node:events");
      const { Duplex } = require("node:stream");
      // Two Duplex streams that deliver to each other synchronously.
      function syncPair() {
        const makeSide = peer =>
          new Duplex({
            read() {},
            write(chunk, _encoding, callback) {
              peer().push(chunk);
              callback();
            },
            final(callback) {
              peer().push(null);
              callback();
            },
          });
        const clientSide = makeSide(() => serverSide);
        const serverSide = makeSide(() => clientSide);
        return [clientSide, serverSide];
      }
      // A Duplex over an accepted TCP socket, so the TLS client is a real remote peer.
      function overSocket(raw) {
        const duplex = new Duplex({
          read() {
            raw.resume();
          },
          write(chunk, _encoding, callback) {
            raw.write(chunk, callback);
          },
          final(callback) {
            raw.end(callback);
          },
        });
        raw.on("data", chunk => duplex.push(chunk) || raw.pause());
        raw.on("end", () => duplex.push(null));
        raw.on("error", err => duplex.destroy(err));
        return duplex;
      }
      function serve(transport, action, version, log) {
        const secureContext = tls.createSecureContext({
          ...${JSON.stringify(COMMON_CERT_)},
          minVersion: version,
          maxVersion: version,
        });
        const server = new tls.TLSSocket(transport, {
          isServer: true,
          secureContext,
          ALPNCallback({ protocols }) {
            if (action === "end") server.end("from-callback;");
            else server.write("from-callback;", err => log.push("write callback err=" + err));
            return protocols[0];
          },
        });
        server.on("secure", () => {
          log.push("secure alpn=" + server.alpnProtocol);
          if (action === "write") server.end("after-handshake;");
        });
        server.on("error", err => log.push("server error " + err.code));
      }
      async function run(transport, action, version) {
        const log = [];
        const options = { rejectUnauthorized: false, ALPNProtocols: ["x/1"] };
        let client, listener;
        if (transport === "pair") {
          const [clientSide, serverSide] = syncPair();
          serve(serverSide, action, version, log);
          client = tls.connect({ socket: clientSide, ...options });
        } else {
          listener = net.createServer(raw => serve(overSocket(raw), action, version, log)).listen(0, "127.0.0.1");
          await once(listener, "listening");
          client = tls.connect({ port: listener.address().port, host: "127.0.0.1", ...options });
        }
        let received = "";
        client.setEncoding("utf8");
        client.on("data", chunk => (received += chunk));
        client.on("end", () => client.end());
        client.on("error", err => log.push("client error " + err.code));
        await new Promise(resolve => client.on("close", resolve));
        listener?.close();
        return { transport, action, version, log, received };
      }
      (async () => {
        const results = [];
        for (const transport of ${JSON.stringify(transports)})
          for (const action of ${JSON.stringify(actions)})
            for (const version of ${JSON.stringify(versions)}) results.push(await run(transport, action, version));
        console.log(JSON.stringify(results));
      })();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const expected = transports.flatMap(transport =>
      actions.flatMap(action =>
        versions.map(version => ({
          transport,
          action,
          version,
          log: action === "write" ? ["secure alpn=x/1", "write callback err=null"] : ["secure alpn=x/1"],
          received: action === "write" ? "from-callback;after-handshake;" : "from-callback;",
        })),
      ),
    );
    expect({
      results: exitCode === 0 ? JSON.parse(stdout) : stdout,
      exitCode,
      failureDetail: exitCode === 0 ? "" : stderr,
    }).toEqual({ results: expected, exitCode: 0, failureDetail: "" });
  });
});

it.each(["server", "client"])(
  "destroySoon() on a TLS %s over a Duplex whose writes complete later loses nothing",
  async side => {
    const makeSide = (peer: () => Duplex) =>
      new Duplex({
        read() {},
        write(chunk, _, callback) {
          setImmediate(() => {
            if (this.destroyed) return;
            peer().push(chunk);
            callback();
          });
        },
        destroy(err, callback) {
          setImmediate(() => peer().destroy());
          callback(err);
        },
      });
    const clientSide: Duplex = makeSide(() => serverSide);
    const serverSide: Duplex = makeSide(() => clientSide);
    const server = new TLSSocket(serverSide, { isServer: true, ...COMMON_CERT_ });
    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    await Promise.all([once(server, "secure"), once(client, "secureConnect")]);
    const [writer, reader] = side === "server" ? [server, client] : [client, server];
    let received = "";
    reader.on("data", chunk => (received += chunk));
    writer.write("last words");
    writer.destroySoon();
    await Promise.all([once(writer, "close"), once(reader, "close")]);
    expect(received).toBe("last words");
  },
);

describe("a TLS socket over a Duplex transport follows that transport's teardown", () => {
  // Node wraps a stream that has no fd in a JSStreamSocket and destroys the
  // TLS socket when that wrap closes:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L739-L741
  // So a destroyed transport always reaches the TLS socket as 'close' with
  // hadError === false. Bun runs a TLS engine over the stream instead, and
  // that engine is created on a later event-loop turn, so the cases below
  // cover both sides of that turn.
  const makeTransport = () =>
    new Duplex({
      read() {},
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
  const serverContext = () => ({ isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
  // Resolves with the 'error' and 'close' events the socket emitted, in order.
  const recordTeardown = (socket: TLSSocket) => {
    const events: string[] = [];
    const closed = Promise.withResolvers<string[]>();
    socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error:${err.code}`));
    socket.on("close", hadError => {
      events.push(`close:${hadError}`);
      closed.resolve(events);
    });
    return closed.promise;
  };
  // The transport's FIN: its readable side ends, then it closes by itself.
  const finish = (transport: Duplex) => {
    transport.push(null);
    transport.end();
  };

  it("a server wrap closes when the transport is destroyed in the same tick", async () => {
    // The engine does not exist yet, so the close has to be held and reported
    // when it starts. Without that the socket never closes at all.
    const transport = makeTransport();
    const wrapped = new TLSSocket(transport, serverContext());
    const teardown = recordTeardown(wrapped);
    transport.destroy();
    expect(await teardown).toEqual(["close:false"]);
    expect(wrapped.destroyed).toBe(true);
  });

  it("tls.connect({ socket }) closes when the transport is destroyed in the same tick", async () => {
    const transport = makeTransport();
    const client = tls.connect({ socket: transport, rejectUnauthorized: false });
    const teardown = recordTeardown(client);
    transport.destroy();
    expect(await teardown).toEqual(["close:false"]);
    expect(client.destroyed).toBe(true);
  });

  it("a server wrap closes when the transport is destroyed after the engine started", async () => {
    // The engine is up and its handshake is still pending. The aborted
    // handshake must not surface as an ECONNRESET instead of the close.
    const transport = makeTransport();
    const wrapped = new TLSSocket(transport, serverContext());
    const teardown = recordTeardown(wrapped);
    // 'secure' never fires without a peer, but the upgrade task that creates
    // the engine is queued ahead of this one.
    await new Promise<void>(resolve => setImmediate(resolve));
    transport.destroy();
    expect(await teardown).toEqual(["close:false"]);
    expect(wrapped.destroyed).toBe(true);
  });

  it("a server wrap closes when the transport of an established connection is destroyed", async () => {
    // Each side's _write pushes into the other, so this handshakes for real
    // over two in-memory duplexes (what Playwright's client-certificate proxy
    // does with its browser-facing transport).
    const makeSide = (peer: () => Duplex) =>
      new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          peer().push(chunk);
          callback();
        },
        final(callback) {
          peer().push(null);
          callback();
        },
      });
    const clientSide: Duplex = makeSide(() => serverSide);
    const serverSide: Duplex = makeSide(() => clientSide);
    const wrapped = new TLSSocket(serverSide, serverContext());
    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    try {
      const secured = Promise.withResolvers<void>();
      client.on("error", secured.reject);
      wrapped.on("error", secured.reject);
      wrapped.on("secure", () => secured.resolve());
      await secured.promise;
      const teardown = recordTeardown(wrapped);
      serverSide.destroy();
      expect(await teardown).toEqual(["close:false"]);
      expect(wrapped.destroyed).toBe(true);
    } finally {
      client.destroy();
      wrapped.destroy();
    }
  });

  // A peer that ends cleanly can leave decrypted data unread inside the TLS
  // socket, because the reader is paused or slower than the transport. That
  // data has to outlive the peer's close. Bun's engine reads the transport with
  // no backpressure and ends it on the peer's close_notify, so in Bun the
  // transport has already closed by then. Node keeps it open.
  describe.each(["paused", "for-await"] as const)("a clean peer close keeps unread data (%s reader)", reader => {
    it("delivers every byte and 'end'", async () => {
      const makeSide = (peer: () => Duplex) =>
        new Duplex({
          read() {},
          write(chunk, _encoding, callback) {
            peer().push(chunk);
            callback();
          },
          final(callback) {
            peer().push(null);
            callback();
          },
        });
      const clientSide: Duplex = makeSide(() => serverSide);
      const serverSide: Duplex = makeSide(() => clientSide);
      const payload = Buffer.alloc(256 * 1024, "bun");
      const server = new TLSSocket(serverSide, serverContext());
      server.on("secure", () => server.end(payload));
      const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
      // Only a failure ahead of the last byte counts. What happens to the
      // socket after 'end' differs between runtimes.
      const failed = Promise.withResolvers<never>();
      server.on("error", failed.reject);
      client.on("error", failed.reject);

      const read = (async () => {
        let total = 0;
        if (reader === "for-await") {
          for await (const chunk of client) {
            total += chunk.length;
            // Yield, so the peer's close lands between two reads.
            await new Promise<void>(resolve => setImmediate(resolve));
          }
          return total;
        }
        client.pause();
        // The server handed everything to the transport, its close_notify included.
        await once(server, "finish");
        // One turn for the transport's own teardown, where a runtime runs it this early.
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(client.destroyed).toBe(false);
        client.on("data", chunk => (total += chunk.length));
        const ended = once(client, "end");
        client.resume();
        await ended;
        return total;
      })();

      expect(await Promise.race([read, failed.promise])).toBe(payload.length);
      client.destroy();
      server.destroy();
    });
  });

  it.each([
    ["destroyed", (transport: Duplex) => transport.destroy()],
    ["ended", finish],
  ])("a transport %s before the engine starts leaves no native socket behind", async (_how, teardown) => {
    // The queued engine start has to see that close. An engine started for a
    // transport that is gone is never closed, and it keeps the native socket,
    // and through it the TLSSocket, strongly referenced for good.
    const nativeSockets = () => heapStats().objectTypeCounts.TLSSocket || 0;
    Bun.gc(true);
    const baseline = nativeSockets();
    const count = 40;
    // Up to 3 of the latest sockets stay reachable for a while, however many were made (3 of 1,200). Well under
    // the 20 of each kind, so a leak of every client or of every server wrap fails.
    const bound = 5;
    await (async () => {
      const closes: Promise<void>[] = [];
      for (let i = 0; i < count; i++) {
        const transport = makeTransport();
        const socket =
          i % 2 === 0
            ? tls.connect({ socket: transport, rejectUnauthorized: false })
            : new TLSSocket(transport, serverContext());
        const closed = Promise.withResolvers<void>();
        // A client whose transport ended fails with ECONNRESET before it closes.
        socket.on("error", () => {});
        socket.on("close", () => closed.resolve());
        closes.push(closed.promise);
        teardown(transport);
      }
      await Promise.all(closes);
    })();
    let alive = count;
    for (let i = 0; i < 10 && alive > bound; i++) {
      await new Promise<void>(resolve => setImmediate(resolve));
      Bun.gc(true);
      alive = nativeSockets() - baseline;
    }
    expect(alive).toBeLessThanOrEqual(bound);
  });

  it.each([
    ["socket", "in the same tick"],
    ["socket", "after the engine started"],
    ["transport", "in the same tick"],
    ["transport", "after the engine started"],
  ])("the %s is destroyed %s: the destroyed transport gets no end()", async (which, when) => {
    // Node destroys the transport and never ends it.
    const transport = makeTransport();
    let ends = 0;
    const end = transport.end;
    transport.end = function (this: Duplex, ...args: Parameters<Duplex["end"]>) {
      ends++;
      return end.apply(this, args);
    } as Duplex["end"];
    const client = tls.connect({ socket: transport, rejectUnauthorized: false });
    const teardown = recordTeardown(client);
    if (when === "after the engine started") await new Promise<void>(resolve => setImmediate(resolve));
    (which === "socket" ? client : transport).destroy();
    expect(await teardown).toEqual(["close:false"]);
    expect({ ends, writableEnded: transport.writableEnded }).toEqual({ ends: 0, writableEnded: false });
  });

  it.each(["in the same tick", "after the engine started"])(
    "a connected net.Socket is closed when the TLS socket is destroyed %s",
    async when => {
      const peerSawFin = Promise.withResolvers<void>();
      await using server = net.createServer({ allowHalfOpen: true }, peer => {
        peer.on("error", () => {});
        peer.resume();
        peer.on("end", () => {
          peerSawFin.resolve();
          peer.end();
        });
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const transport = net.connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1" });
      await once(transport, "connect");
      // A held write sends the wrap to the engine that runs over the stream.
      transport.cork();
      transport.write("x");
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const teardown = recordTeardown(client);
      const transportClosed = once(transport, "close");
      if (when === "after the engine started") await new Promise<void>(resolve => setImmediate(resolve));
      client.destroy();
      expect(await teardown).toEqual(["close:false"]);
      await Promise.all([transportClosed, peerSawFin.promise]);
      expect(transport.destroyed).toBe(true);
    },
  );

  // A transport that ends has delivered a FIN. Node hands that EOF to the TLS
  // socket inside the transport's 'end', so the socket's own 'end' is ahead of
  // the transport's 'close':
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L82-L86
  // A client that is still connecting then fails with ECONNRESET. A server
  // wrap emits 'end', and the transport's 'close' closes it with no error.
  describe("a transport that ends before it closes", () => {
    // Resolves with what the socket emitted, and with where the transport's 'close' fell.
    const recordLifecycle = (socket: TLSSocket, transport?: Duplex) => {
      const events: string[] = [];
      const closed = Promise.withResolvers<string[]>();
      transport?.on("close", () => events.push("transport close"));
      socket.on("end", () => events.push("end"));
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error:${err.code}`));
      socket.on("close", hadError => {
        events.push(`close:${hadError}`);
        closed.resolve(events);
      });
      return closed.promise;
    };
    const resetByPeer = ["end", "transport close", "error:ECONNRESET", "close:true"];
    // The start of a handshake record: an engine that reads it waits for the rest.
    const partialRecord = Buffer.from([0x16, 0x03, 0x03]);
    // Only the last one runs after the engine exists.
    const timings = {
      "in the same tick": (fn: () => void) => fn(),
      "in a microtask": (fn: () => void) => queueMicrotask(fn),
      "on the next tick": (fn: () => void) => process.nextTick(fn),
      "after the engine started": (fn: () => void) => setImmediate(fn),
    };

    describe.each(Object.keys(timings) as (keyof typeof timings)[])("%s", when => {
      it("tls.connect({ socket }) fails with ECONNRESET", async () => {
        const transport = makeTransport();
        const client = tls.connect({ socket: transport, rejectUnauthorized: false });
        const lifecycle = recordLifecycle(client, transport);
        let message: string | undefined;
        client.on("error", err => (message = err.message));
        timings[when](() => finish(transport));
        expect(await lifecycle).toEqual(resetByPeer);
        expect(message).toBe("Client network socket disconnected before secure TLS connection was established");
      });

      it("a server wrap emits 'end' and closes with no error", async () => {
        const transport = makeTransport();
        const wrapped = new TLSSocket(transport, serverContext());
        const lifecycle = recordLifecycle(wrapped, transport);
        timings[when](() => finish(transport));
        expect(await lifecycle).toEqual(["end", "transport close", "close:false"]);
      });

      it("tls.connect({ socket }) fails with ECONNRESET when bytes come ahead of the EOF", async () => {
        const transport = makeTransport();
        const client = tls.connect({ socket: transport, rejectUnauthorized: false });
        const lifecycle = recordLifecycle(client, transport);
        timings[when](() => {
          transport.push(partialRecord);
          finish(transport);
        });
        expect(await lifecycle).toEqual(resetByPeer);
      });

      it("a server wrap emits 'end' and closes with no error when bytes come ahead of the EOF", async () => {
        const transport = makeTransport();
        const wrapped = new TLSSocket(transport, serverContext());
        const lifecycle = recordLifecycle(wrapped, transport);
        timings[when](() => {
          transport.push(partialRecord);
          finish(transport);
        });
        expect(await lifecycle).toEqual(["end", "transport close", "close:false"]);
      });
    });

    it("a paused socket fails with ECONNRESET", async () => {
      const transport = makeTransport();
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const lifecycle = recordLifecycle(client, transport);
      client.pause();
      finish(transport);
      expect(await lifecycle).toEqual(resetByPeer);
    });

    it("a transport with allowHalfOpen: false ends itself after its EOF", async () => {
      const transport = new Duplex({
        allowHalfOpen: false,
        read() {},
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const lifecycle = recordLifecycle(client, transport);
      transport.push(null);
      expect(await lifecycle).toEqual(resetByPeer);
    });

    it("a transport with autoDestroy: false is closed by the socket", async () => {
      // The transport stays open after its FIN. No handshake byte goes to its
      // ended writable side ahead of the 'end'.
      const transport = new Duplex({
        autoDestroy: false,
        read() {},
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const lifecycle = recordLifecycle(client, transport);
      finish(transport);
      expect(await lifecycle).toEqual(resetByPeer);
    });

    it("TLS in TLS: the inner socket fails with ECONNRESET", async () => {
      const transport = makeTransport();
      const outer = tls.connect({ socket: transport, rejectUnauthorized: false });
      outer.on("error", () => {});
      const inner = tls.connect({ socket: outer, rejectUnauthorized: false });
      const lifecycle = recordLifecycle(inner);
      finish(transport);
      expect(await lifecycle).toEqual(["end", "error:ECONNRESET", "close:true"]);
    });

    it("two sockets in one tick: only the one whose transport ended reports an EOF", async () => {
      const ended = makeTransport();
      const destroyed = makeTransport();
      const first = tls.connect({ socket: ended, rejectUnauthorized: false });
      const second = tls.connect({ socket: destroyed, rejectUnauthorized: false });
      const lifecycles = [recordLifecycle(first, ended), recordLifecycle(second, destroyed)];
      finish(ended);
      destroyed.destroy();
      expect(await Promise.all(lifecycles)).toEqual([resetByPeer, ["transport close", "close:false"]]);
    });

    it.each(["in the same tick", "on the next tick"] as const)(
      "a socket that is destroyed %s reports no EOF",
      async when => {
        // On the next tick the transport's 'end' comes after the destroy.
        const transport = makeTransport();
        const client = tls.connect({ socket: transport, rejectUnauthorized: false });
        const lifecycle = recordLifecycle(client, transport);
        finish(transport);
        timings[when](() => client.destroy());
        expect(await lifecycle).toEqual(["transport close", "close:false"]);
      },
    );

    it("a transport that ended before the wrap and is then destroyed reports no EOF", async () => {
      // That EOF predates the wrap, so none is on its way to the TLS socket.
      const transport = makeTransport();
      transport.push(null);
      transport.resume();
      await once(transport, "end");
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const lifecycle = recordLifecycle(client, transport);
      transport.destroy();
      expect(await lifecycle).toEqual(["transport close", "close:false"]);
    });

    it.each([true, false])(
      "a connected net.Socket with allowHalfOpen: %p is closed with the socket",
      async allowHalfOpen => {
        // A half-open socket does not close itself after its EOF, and the TLS
        // socket does not destroy a net.Socket. So the close of the TLS socket
        // has to end it, also when no engine exists yet. A FIN over loopback
        // arrives after the engine started, so the EOF is pushed by hand.
        const peerSawFin = Promise.withResolvers<void>();
        await using server = net.createServer({ allowHalfOpen: true }, peer => {
          peer.on("error", () => {});
          peer.resume();
          peer.on("end", () => {
            peerSawFin.resolve();
            peer.end();
          });
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        const transport = net.connect({
          port: (server.address() as AddressInfo).port,
          host: "127.0.0.1",
          allowHalfOpen,
        });
        await once(transport, "connect");
        // A held write sends the wrap to the engine that runs over the stream.
        transport.cork();
        transport.write("x");
        const client = tls.connect({ socket: transport, rejectUnauthorized: false });
        const lifecycle = recordLifecycle(client);
        const transportClosed = once(transport, "close");
        transport.push(null);
        expect(await lifecycle).toEqual(["end", "error:ECONNRESET", "close:true"]);
        await Promise.all([transportClosed, peerSawFin.promise]);
        expect(transport.destroyed).toBe(true);
      },
    );
  });
});

it("a wrap whose transport closed before its engine started leaves later wraps alone", async () => {
  // The close of a transport that has no engine yet is carried out by the
  // queued StartTLS task, and the native context is freed by a second task
  // after it. That context holds the four functions it listens with. They
  // were left set, so a GC between the two tasks could free them, and the
  // second task then wrote a null data pointer into freed cells. Another
  // wrap made in between gets those cells for its own functions, and its
  // handshake never finishes.
  const script = `
    const tls = require("node:tls");
    const { Duplex } = require("node:stream");

    const secureContext = tls.createSecureContext(${JSON.stringify(COMMON_CERT_)});
    const clients = 8;
    const earlyCloses = 16;

    // Two streams joined in memory: a write reaches the peer inside the call.
    function pair(onWrite) {
      let a, b;
      a = new Duplex({
        read() {},
        write(chunk, _encoding, callback) { if (onWrite) onWrite(); b.push(chunk); callback(); },
        final(callback) { b.push(null); callback(); },
      });
      b = new Duplex({
        read() {},
        write(chunk, _encoding, callback) { a.push(chunk); callback(); },
        final(callback) { a.push(null); callback(); },
      });
      return [a, b];
    }
    function serve(stream) {
      const server = new tls.TLSSocket(stream, { isServer: true, secureContext });
      server.on("error", () => {});
      server.once("data", data => server.end("hello " + data));
    }

    const state = [];
    let answered = 0;
    function report() {
      const counts = {};
      for (const one of state) counts[one] = (counts[one] || 0) + 1;
      console.log("answered " + answered + " of " + clients + " " + JSON.stringify(counts));
      process.exit(0);
    }
    // Bounds the failure only. The success path reports as soon as the last
    // client holds its answer.
    const bound = setTimeout(report, 15000);

    function client(i) {
      const [serverSide, clientSide] = pair();
      serve(serverSide);
      state[i] = "no secureConnect";
      const socket = tls.connect({ socket: clientSide, rejectUnauthorized: false }, () => {
        state[i] = "secure, no answer";
        socket.write("c" + i);
      });
      socket.on("data", data => {
        if (String(data) !== "hello c" + i) return;
        state[i] = "answered";
        if (++answered === clients) {
          clearTimeout(bound);
          report();
        }
      });
      socket.on("error", err => { state[i] = "error " + err.code; });
    }

    let started = false;
    function insideTheWindow() {
      // Runs while the last wrap writes its ClientHello: after the closed
      // wraps ran their close, and before the task that frees them.
      if (started) return;
      started = true;
      Bun.gc(true);
      for (let i = 0; i < clients; i++) client(i);
    }

    // Wraps whose transport closes in the turn that made them.
    // resetAndDestroy() holds no closure over the wrap, and
    // removeAllListeners() takes the four native functions off the
    // transport, so nothing roots them. Each one alone keeps them rooted.
    for (let i = 0; i < earlyCloses; i++) {
      const transport = new Duplex({ read() {}, write(chunk, _encoding, callback) { callback(); } });
      const socket = tls.connect({ socket: transport, rejectUnauthorized: false });
      socket.on("error", () => {});
      socket.resetAndDestroy();
      transport.removeAllListeners();
    }
    {
      const [serverSide, clientSide] = pair(insideTheWindow);
      tls.connect({ socket: clientSide, rejectUnauthorized: false }).on("error", () => {});
      serve(serverSide);
    }
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: 'answered 8 of 8 {"answered":8}',
    stderr: "",
    exitCode: 0,
  });
});

describe("a TLS socket over a Duplex transport reports that transport's error", () => {
  // Node re-emits the transport's 'error' on its JSStreamSocket wrap, and
  // TLSSocket._init routes the wrap's error through _emitTLSError:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L65
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L977
  // Without a listener on the transport, node:stream throws the error.

  it.each(["client", "server", "tls.Server"])("a %s wrap listens for the transport's 'error'", side => {
    const transport = new Duplex({
      read() {},
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
    let socket: TLSSocket | undefined;
    try {
      if (side === "client") {
        socket = tls.connect({ socket: transport, rejectUnauthorized: false });
      } else if (side === "server") {
        socket = new TLSSocket(transport, { isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
      } else {
        // The server makes the wrap, and the transport's close ends it.
        tls.createServer(COMMON_CERT_).emit("connection", transport);
      }
      // Exactly one, like node's wrap: the forward to the TLS socket.
      expect(transport.listenerCount("error")).toBe(1);
    } finally {
      socket?.destroy();
      transport.destroy();
    }
  });

  it("a transport error reaches the TLS socket and leaves the process alive", async () => {
    // Out of process: with nothing listening on the transport the error is
    // thrown, which takes the process down. Each line is what node v26.3.0 prints.
    const fixture = join(import.meta.dir, "node-tls-duplex-transport-error-fixture.ts");
    const { key, cert } = COMMON_CERT_;
    const result = await bunRun(fixture, { KEY: key, CERT: cert });
    expect(result).toEqual({
      stdout: [
        "client early: _tlsError:transport failed|error:transport failed|close:false",
        "client late: _tlsError:transport failed|error:transport failed|close:false",
        // A server wrap still owns its socket, so there is no 'error'.
        "server early: _tlsError:transport failed|close:false",
        "server late: _tlsError:transport failed|close:false",
        // A tls.Server reports the '_tlsError' of its wrap as 'tlsClientError'.
        "tls.Server early: tlsClientError:transport failed:TLSSocket|close:false",
        "tls.Server late: tlsClientError:transport failed:TLSSocket|close:false",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  it("a transport error fails an https.request over the wrap", async () => {
    // The http layer listens on the TLS socket only.
    let started = false;
    const transport = new Duplex({
      read() {},
      write(_chunk, _encoding, callback) {
        callback();
        if (started) return;
        started = true;
        // The engine runs: this write is its ClientHello.
        process.nextTick(() => transport.destroy(new Error("transport failed")));
      },
    });
    const req = https.request({
      host: "localhost",
      path: "/",
      createConnection: () => tls.connect({ socket: transport, rejectUnauthorized: false }),
    });
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    req.on("error", err => events.push(`error:${err.message}`));
    req.on("close", () => {
      events.push(`close destroyed=${req.destroyed}`);
      closed.resolve();
    });
    req.end();
    await closed.promise;
    expect(events).toEqual(["error:transport failed", "close destroyed=true"]);
  });

  it("what a method or an accessor of the transport throws is reported", async () => {
    // Out of process: a socket that has closed emits no 'error', so the throw is uncaught, as in node.
    const script = `
      const tls = require("node:tls");
      const { Duplex } = require("node:stream");

      const uncaught = [];
      process.on("uncaughtException", err => uncaught.push(err.message));

      async function run(method, kind, when) {
        const transport = new Duplex({ read() {}, write(chunk, encoding, callback) { callback(); } });
        const name = method + " " + kind;
        const fail = () => { throw new Error(name); };
        Object.defineProperty(transport, method, kind === "call" ? { value: fail } : { get: fail });
        // Only a transport that is still open is ended.
        transport.destroy = function () { return this; };
        const socket = tls.connect({ socket: transport, rejectUnauthorized: false });
        const events = [];
        const closed = Promise.withResolvers();
        socket.on("error", err => events.push("error:" + err.message));
        socket.on("close", hadError => {
          events.push("close:" + hadError);
          closed.resolve();
        });
        if (when === "after the engine started") await new Promise(resolve => setImmediate(resolve));
        // The ClientHello is the write that fails, and that destroys the socket.
        if (method === "end") socket.destroy();
        await closed.promise;
        console.log(name + ", " + when + ": " + events.join("|") + " uncaught:" + uncaught.splice(0).join("|"));
      }

      for (const kind of ["call", "getter"]) {
        await run("end", kind, "before the engine starts");
        await run("end", kind, "after the engine started");
        await run("write", kind, "after the engine started");
      }
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
      stdout: [
        "end call, before the engine starts: close:false uncaught:end call",
        "end call, after the engine started: close:false uncaught:end call",
        "write call, after the engine started: error:write call|close:true uncaught:",
        "end getter, before the engine starts: close:false uncaught:end getter",
        "end getter, after the engine started: close:false uncaught:end getter",
        "write getter, after the engine started: error:write getter|close:true uncaught:",
      ],
      stderr: "",
      exitCode: 0,
    });
  });
});

it("verifies against the CAs of its context when the TLS socket rides on a Duplex", async () => {
  const fixtures = join(import.meta.dir, "fixtures");
  const ca1 = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");
  const server = tls.createServer(
    {
      key: readFileSync(join(fixtures, "agent1-key.pem"), "utf8"),
      cert: readFileSync(join(fixtures, "agent1-cert.pem"), "utf8"),
    },
    socket => socket.end("hi"),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");

  async function outcome(connectOptions: tls.ConnectionOptions): Promise<string> {
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    await once(raw, "connect");
    const client = tls.connect({ socket: new SocketProxy(raw), servername: "agent1", ...connectOptions });
    const { promise, resolve } = Promise.withResolvers<string>();
    client.on("secureConnect", () => resolve(`authorized=${client.authorized}`));
    client.on("error", err => resolve((err as NodeJS.ErrnoException).code!));
    client.on("close", () => resolve("closed"));
    try {
      return await promise;
    } finally {
      client.destroy();
      raw.destroy();
    }
  }

  try {
    const extended = tls.createSecureContext();
    extended.context.addCACert(ca1);
    expect({
      ca: await outcome({ ca: ca1 }),
      secureContext: await outcome({ secureContext: tls.createSecureContext({ ca: ca1 }) }),
      addCACert: await outcome({ secureContext: extended }),
      none: await outcome({}),
    }).toEqual({
      ca: "authorized=true",
      secureContext: "authorized=true",
      addCACert: "authorized=true",
      none: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    });
  } finally {
    server.close();
  }
});

it("tls.connect() and https.request() build their context with a replaced tls.createSecureContext", async () => {
  const fixtures = join(import.meta.dir, "fixtures");
  const ca1 = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");
  const server = https.createServer(
    {
      key: readFileSync(join(fixtures, "agent1-key.pem"), "utf8"),
      cert: readFileSync(join(fixtures, "agent1-cert.pem"), "utf8"),
    },
    (req, res) => res.end("hi"),
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  const target = { port: (server.address() as AddressInfo).port, host: "127.0.0.1", servername: "agent1" };

  function connectOutcome(options: tls.ConnectionOptions = {}): Promise<string> {
    const { promise, resolve } = Promise.withResolvers<string>();
    const client = tls.connect({ ...target, ...options }, () => resolve(`authorized=${client.authorized}`));
    client.on("error", err => resolve((err as NodeJS.ErrnoException).code!));
    return promise.finally(() => client.destroy());
  }
  function requestOutcome(): Promise<string> {
    const { promise, resolve } = Promise.withResolvers<string>();
    const req = https.get({ ...target, agent: false }, res => {
      res.resume();
      res.on("end", () => resolve(`status=${res.statusCode}`));
    });
    req.on("error", err => resolve((err as NodeJS.ErrnoException).code!));
    return promise;
  }

  // This is how win-ca, mac-ca and syswide-cas add their certificates to every client connection.
  const createSecureContext = tls.createSecureContext;
  const seenCiphers: unknown[] = [];
  const addsCA = (options?: tls.SecureContextOptions) => {
    seenCiphers.push(options?.ciphers);
    const context = createSecureContext(options);
    context.context.addCACert(ca1);
    return context;
  };
  try {
    const before = await connectOutcome();
    tls.createSecureContext = addsCA;
    const replaced = { connect: await connectOutcome(), request: await requestOutcome() };
    const calls = seenCiphers.length;
    const ownContext = await connectOutcome({ secureContext: createSecureContext() });
    expect({ before, replaced, calls, seenCiphers, ownContext, callsAfterOwnContext: seenCiphers.length }).toEqual({
      before: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      replaced: { connect: "authorized=true", request: "status=200" },
      calls: 2,
      seenCiphers: [tls.DEFAULT_CIPHERS, tls.DEFAULT_CIPHERS],
      ownContext: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      callsAfterOwnContext: 2,
    });
  } finally {
    tls.createSecureContext = createSecureContext;
    server.close();
  }
});

describe("a TLS server wrap over a Duplex transport whose peer ends the handshake with close_notify", () => {
  // The peer keeps the transport open, so only the alert says that no handshake will come. BoringSSL reads the alert
  // as the peer's close at every point of the handshake. OpenSSL refuses one ahead of the ClientHello and reads one
  // behind it as the end of the stream. The client side runs in node-tls-duplex-end-verify.test.ts.
  const closeNotify = Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x01, 0x00]);
  const isBoringSSL = (process.features as { openssl_is_boringssl?: boolean }).openssl_is_boringssl;
  const aheadOfClientHello = isBoringSSL ? "ECONNRESET" : "ERR_SSL_UNEXPECTED_MESSAGE";
  const serverContext = (options: tls.SecureContextOptions = {}) => ({
    isServer: true,
    secureContext: tls.createSecureContext({ ...COMMON_CERT_, ...options }),
  });
  // `onWrite` gets each chunk that the TLS socket writes to the transport.
  const makeTransport = (onWrite: (chunk: Buffer) => void = () => {}) =>
    new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        callback();
        onWrite(chunk);
      },
    });
  const firstEvent = (socket: TLSSocket) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    socket.on("error", (err: NodeJS.ErrnoException) => resolve(`error ${err.code}`));
    socket.on("end", () => resolve("end"));
    socket.on("secure", () => resolve("secure"));
    socket.resume();
    return promise;
  };

  it("the alert is the first record", async () => {
    const transport = makeTransport();
    const wrapped = new TLSSocket(transport, serverContext());
    const reported = firstEvent(wrapped);
    setImmediate(() => transport.push(closeNotify));
    expect(await reported).toBe(`error ${aheadOfClientHello}`);
    expect(wrapped.destroyed).toBe(true);
    transport.destroy();
  });

  it("the alert follows a ClientHello", async () => {
    // A client that is thrown away writes the ClientHello.
    const hello = Promise.withResolvers<Buffer>();
    const donor = tls.connect({ socket: makeTransport(hello.resolve), rejectUnauthorized: false });
    donor.on("error", () => {});
    const clientHello = await hello.promise;
    donor.destroy();

    // The alert answers the wrap's first flight. In TLS 1.2 the client's next records are still plaintext.
    let answered = false;
    const transport: Duplex = makeTransport(() => {
      if (answered) return;
      answered = true;
      setImmediate(() => transport.push(closeNotify));
    });
    const wrapped = new TLSSocket(transport, serverContext({ maxVersion: "TLSv1.2" }));
    const reported = firstEvent(wrapped);
    setImmediate(() => transport.push(clientHello));
    expect(await reported).toBe(isBoringSSL ? "error ECONNRESET" : "end");
    expect(answered).toBe(true);
    wrapped.destroy();
    transport.destroy();
  });

  it("a tls.Server reports it as 'tlsClientError'", async () => {
    const server = tls.createServer(COMMON_CERT_);
    const transport = makeTransport();
    const reported = once(server, "tlsClientError");
    server.emit("connection", transport);
    setImmediate(() => transport.push(closeNotify));
    const [err, socket] = await reported;
    expect({ code: err.code, destroyed: socket.destroyed }).toEqual({ code: aheadOfClientHello, destroyed: true });
    transport.destroy();
  });
});

describe("a TLS socket over a Duplex transport sends its fatal alert when the handshake fails", () => {
  // Node writes the alert to the stream before it reports the error:
  // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L899-L905

  // A Duplex in front of a TCP socket, so the other end of the handshake is a real remote peer.
  const overTcp = (socket: net.Socket) => {
    const transport = new Duplex({
      read() {},
      write(chunk, encoding, callback) {
        socket.write(chunk, encoding, callback);
      },
      final(callback) {
        socket.end();
        callback();
      },
    });
    socket.on("data", chunk => transport.push(chunk));
    socket.on("end", () => transport.push(null));
    socket.on("error", () => {});
    transport.on("close", () => socket.destroy());
    return transport;
  };

  it.each(["TLSSocket", "tls.Server"])("a server wrap made by %s: the client gets the alert, not a reset", async by => {
    // The server speaks only h2 and the client offers only xyz. The server
    // fails the handshake with a no_application_protocol alert.
    const options = { ...COMMON_CERT_, ALPNProtocols: ["h2"] };
    const server = tls.createServer(options);
    server.on("tlsClientError", () => {});
    await using listener = net.createServer(socket => {
      if (by === "tls.Server") {
        server.emit("connection", overTcp(socket));
      } else {
        new TLSSocket(overTcp(socket), { isServer: true, ...options }).on("error", () => {});
      }
    });
    await once(listener.listen(0, "127.0.0.1"), "listening");
    const { port } = listener.address() as AddressInfo;

    const client = tls.connect({ host: "127.0.0.1", port, rejectUnauthorized: false, ALPNProtocols: ["xyz"] });
    try {
      const outcome = await new Promise<string>(resolve => {
        client.on("secureConnect", () => resolve("secureConnect"));
        client.on("error", (err: NodeJS.ErrnoException) => resolve(`error:${err.code}`));
        client.on("close", () => resolve("close"));
      });
      expect(outcome).toBe("error:ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL");
    } finally {
      client.destroy();
    }
  });

  it("a client wrap: the server gets the alert", async () => {
    using server = await startMalformedServerHelloServer();
    const transport = overTcp(net.connect(server.port, "127.0.0.1"));
    const client = tls.connect({ socket: transport, rejectUnauthorized: false });
    client.on("error", () => {});
    try {
      expect(await server.afterClientHello).toEqual(decodeErrorAlert);
    } finally {
      client.destroy();
    }
  });

  it("a transport that destroys the socket from inside the alert's write gets a plain close", async () => {
    const events: string[] = [];
    const settled = Promise.withResolvers<void>();
    const transport = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        events.push(`write:${JSON.stringify(tlsRecords(chunk))}`);
        wrapped.destroy();
        callback();
      },
    });
    const wrapped = new TLSSocket(transport, { isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
    wrapped.on("secure", () => {
      events.push("secure");
      settled.resolve();
    });
    wrapped.on("error", (err: NodeJS.ErrnoException) => {
      events.push(`error:${err.code}`);
      settled.resolve();
    });
    wrapped.on("close", hadError => {
      events.push(`close:${hadError}`);
      settled.resolve();
    });
    // An application data record where the ClientHello belongs. A TLS server
    // answers it with a fatal unexpected_message (10) alert.
    transport.push(Buffer.from([0x17, 0x03, 0x03, 0x00, 0x01, 0x00]));

    await settled.promise;
    // The socket was destroyed with no error before the failure could be reported.
    expect(events).toEqual([`write:[{"type":21,"body":"020a"}]`, "close:false"]);
  });
});

it("delivers 'session' even when the data handler destroys the socket immediately", async () => {
  // The TLS1.3 NewSessionTickets ride in the same read pass as the response
  // bytes. If the parked session were only flushed after the data dispatch,
  // a consumer that tears the socket down inside 'data' (an https.Agent with
  // keepAlive off destroys the tunneled socket as soon as the response
  // completes) would silently lose the 'session' event - Node delivers the
  // session before the data reaches JS.
  const server = tls.createServer({ ...COMMON_CERT_ }, socket => {
    socket.on("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;

  let session = false;
  const client = tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
    client.write("x");
  });
  client.on("session", () => (session = true));
  client.on("data", () => {
    // Mirrors the agent flow: socket destroyed during the data dispatch,
    // before any later flush could run.
    client.destroy();
  });
  await once(client, "close");
  expect(session).toBe(true);
  server.close();
  await once(server, "close");
});

it("connect() from a 'session' listener drops the other tickets of the connection it leaves", async () => {
  await using first = tls.createServer({ ...COMMON_CERT_ }, socket => socket.on("error", () => {}).write("first"));
  await using second = tls.createServer({ ...COMMON_CERT_ }, socket => socket.on("error", () => {}).write("second"));
  const [from, to] = await Promise.all(
    [first, second].map(async server => {
      await once(server.listen(0, "127.0.0.1"), "listening");
      return { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false };
    }),
  );

  const events: string[] = [];
  const client = tlsConnect(from);
  client.on("secureConnect", () => events.push("secureConnect"));
  client.on("session", () => events.push("session"));
  client.once("session", () => client.connect(to));
  const [data] = await once(client, "data");
  client.destroy();
  expect([...events, String(data)]).toEqual([
    "secureConnect",
    "session",
    "secureConnect",
    "session",
    "session",
    "second",
  ]);
});

describe.each(["TLSv1.2", "TLSv1.3"] as const)("%s: getSession() / getTLSTicket()", version => {
  // BoringSSL never folds a TLS 1.3 NewSessionTicket into the SSL's own
  // established_session; it only hands the ticket-bearing session to the
  // new-session callback. getSession()/getTLSTicket() must read from that
  // session once it arrives, or the blob they return cannot resume.
  type Snapshot = {
    protocol: string | null;
    viaGetSession: Buffer | undefined;
    ticket: Buffer | undefined;
  };

  function onFirstSession(client: TLSSocket) {
    const { promise, resolve, reject } = Promise.withResolvers<Snapshot>();
    client.on("error", reject);
    client.on("data", () => {});
    client.once("session", () =>
      resolve({
        protocol: client.getProtocol(),
        viaGetSession: client.getSession(),
        ticket: client.getTLSTicket(),
      }),
    );
    return promise;
  }

  it("returns a resumable session once the NewSessionTicket arrives", async () => {
    const serverReused: boolean[] = [];
    const twoConnections = Promise.withResolvers<void>();
    await using server = tls.createServer({ ...COMMON_CERT_, minVersion: version, maxVersion: version }, socket => {
      serverReused.push(socket.isSessionReused());
      if (serverReused.length === 2) twoConnections.resolve();
      socket.write("x");
      socket.on("data", () => {});
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;
    const opts = {
      port,
      host: "127.0.0.1",
      servername: "localhost",
      ca: COMMON_CERT_.cert,
      minVersion: version,
      maxVersion: version,
    } as const;

    const first = tlsConnect(opts);
    const { protocol, viaGetSession, ticket } = await onFirstSession(first);
    first.destroy();
    await once(first, "close");

    expect(protocol).toBe(version);
    expect(Buffer.isBuffer(viaGetSession)).toBe(true);

    // Second connection: the getSession() blob resumes on both ends.
    const second = tlsConnect({ ...opts, session: viaGetSession });
    second.on("data", () => {});
    await once(second, "secureConnect");
    const clientReused = second.isSessionReused();
    await twoConnections.promise;
    second.destroy();
    await once(second, "close");

    expect({ clientReused, serverReused }).toEqual({ clientReused: true, serverReused: [false, true] });
    expect(Buffer.isBuffer(ticket)).toBe(true);
    expect(ticket!.length).toBeGreaterThan(0);
  });

  it("over a duplex-wrapped TLSSocket", async () => {
    await using server = tls.createServer({ ...COMMON_CERT_, minVersion: version, maxVersion: version }, socket => {
      socket.on("data", () => socket.end());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;

    const raw = net.connect(port, "127.0.0.1");
    await once(raw, "connect");
    const client = tls.connect({
      socket: new SocketProxy(raw),
      servername: "localhost",
      ca: COMMON_CERT_.cert,
      minVersion: version,
      maxVersion: version,
    });
    const snapshot = onFirstSession(client);
    await once(client, "secureConnect");
    client.write("x");
    const { viaGetSession, ticket } = await snapshot;
    client.destroy();
    await once(client, "close");

    expect(Buffer.isBuffer(viaGetSession)).toBe(true);
    expect(Buffer.isBuffer(ticket)).toBe(true);
    expect(ticket!.length).toBeGreaterThan(0);
  });
});

it("a write before 'secureConnect' still reports the handshake's own failure", async () => {
  // An early write drives the handshake from inside SSL_write. The fatal
  // reason that write hit used to be dropped, so the handshake dispatch had
  // nothing to report and the dead session looked established: the only error
  // left was checkServerIdentity's verdict on an empty peer certificate.
  await using server = tls.createServer({ ...COMMON_CERT_ }, socket => socket.end());
  await once(server.listen(0, "127.0.0.1"), "listening");

  const client = tlsConnect({
    port: (server.address() as AddressInfo).port,
    host: "127.0.0.1",
    servername: "localhost",
    ca: COMMON_CERT_.cert,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.2",
  });
  let secureConnect = false;
  client.on("secureConnect", () => (secureConnect = true));
  client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");

  const [error] = await once(client, "error");
  expect(error.code).toBe("ERR_SSL_NO_SUPPORTED_VERSIONS_ENABLED");
  expect(secureConnect).toBe(false);
});

it("https.request reports an impossible version window as a TLS error, not a certificate error", async () => {
  // The http client flushes the request headers as soon as the socket
  // connects, so every https.request hits the early-write path above.
  await using server = https.createServer({ ...COMMON_CERT_ }, (_req, res) => res.end("ok"));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const options = {
    host: "127.0.0.1",
    port: (server.address() as AddressInfo).port,
    servername: "localhost",
    ca: COMMON_CERT_.cert,
    agent: false as const,
  };

  const failing = https.request({ ...options, minVersion: "TLSv1.3", maxVersion: "TLSv1.2" });
  failing.end();
  const [error] = await once(failing, "error");
  expect(error.code).toBe("ERR_SSL_NO_SUPPORTED_VERSIONS_ENABLED");

  // A satisfiable window over the same cert/CA/servername still succeeds: the
  // version range is the only thing that failed above.
  const ok = https.request({ ...options, minVersion: "TLSv1.2", maxVersion: "TLSv1.3" });
  ok.end();
  const [response] = await once(ok, "response");
  let body = "";
  response.on("data", (chunk: Buffer) => (body += chunk));
  await once(response, "end");
  expect(body).toBe("ok");
});

describe("rejectUnauthorized only treats a literal `false` as opting out", () => {
  // Node applies `options.rejectUnauthorized !== false`, so other falsy
  // values must keep peer verification enabled.
  it.each([null, 0, ""])("rejects a self-signed peer when rejectUnauthorized is %p", async value => {
    const server = tls.createServer({ ...COMMON_CERT_ }, s => s.end());
    let client: TLSSocket | undefined;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const { promise, resolve, reject } = Promise.withResolvers<Error & { code?: string }>();
      client = tlsConnect(
        { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: value as any },
        () => reject(new Error("secureConnect must not be reached")),
      );
      client.on("error", resolve);
      const error = await promise;
      expect(error.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
    } finally {
      client?.destroy();
      server.close();
    }
  });

  it("still completes the handshake unauthorized for a literal `false`", async () => {
    const server = tls.createServer({ ...COMMON_CERT_ }, s => s.end());
    let client: TLSSocket | undefined;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      client = tlsConnect(
        { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false },
        resolve,
      );
      client.on("error", reject);
      await promise;
      expect(client.authorized).toBe(false);
    } finally {
      client?.destroy();
      server.close();
    }
  });
});

it("a server using `crl` must not poison the process-wide default CA store", async () => {
  // An mTLS server with `crl` and no `ca` shares the process-wide default
  // root store; the CRL flags must land on a private copy or every later
  // default-CA verification in the process fails with UNABLE_TO_GET_CRL.
  const fixturesDir = join(import.meta.dir, "fixtures");
  const agent6KeyPath = join(fixturesDir, "agent6-key.pem");
  const agent6CertPath = join(fixturesDir, "agent6-cert.pem");
  const crlPath = join(import.meta.dir, "..", "test", "fixtures", "keys", "ca2-crl.pem");
  const script = `
    const tls = require("node:tls");
    const { readFileSync } = require("node:fs");
    const { once } = require("node:events");
    const key = readFileSync(${JSON.stringify(agent6KeyPath)}, "utf8");
    const cert = readFileSync(${JSON.stringify(agent6CertPath)}, "utf8");
    const crl = readFileSync(${JSON.stringify(crlPath)}, "utf8");
    async function main() {
      const poison = tls.createServer({ key, cert, requestCert: true, crl });
      poison.listen(0, "127.0.0.1");
      await once(poison, "listening");
      const server = tls.createServer({ key, cert }, s => s.end());
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      // No \`ca\`: relies on NODE_EXTRA_CA_CERTS reaching the default store.
      const socket = tls.connect({ port: server.address().port, host: "127.0.0.1", checkServerIdentity: () => undefined });
      await once(socket, "secureConnect");
      console.log("authorized=" + socket.authorized);
      socket.end();
      poison.close();
      server.close();
    }
    main().catch(error => {
      console.error(error?.code || error?.message || String(error));
      process.exit(1);
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(fixturesDir, "ca1-cert.pem") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // stderr is drained but only surfaced on failure: debug builds may emit
  // benign warnings, so it must never be asserted to be empty.
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "authorized=true",
    exitCode: 0,
    failureDetail: "",
  });
});

it("a no-`ca` tls.connect({ crl }) applies the CRL to its own copy of the default roots", async () => {
  // The context starts on SSL_CTX_new()'s empty store; it must be seeded with
  // a private copy of the default roots that the per-socket attach keeps, so
  // CRL checking fails closed exactly like Node (no CRL covers the ca1 chain).
  const fixturesDir = join(import.meta.dir, "fixtures");
  const crlPath = join(import.meta.dir, "..", "test", "fixtures", "keys", "ca2-crl.pem");
  const script = `
    const tls = require("node:tls");
    const { readFileSync } = require("node:fs");
    const { once } = require("node:events");
    const key = readFileSync(${JSON.stringify(join(fixturesDir, "agent6-key.pem"))}, "utf8");
    const cert = readFileSync(${JSON.stringify(join(fixturesDir, "agent6-cert.pem"))}, "utf8");
    const crl = readFileSync(${JSON.stringify(crlPath)}, "utf8");
    async function main() {
      const server = tls.createServer({ key, cert }, s => s.end());
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const socket = tls.connect({ port: server.address().port, host: "127.0.0.1", checkServerIdentity: () => undefined, crl });
      socket.on("error", error => {
        console.log("error=" + error.code);
        process.exit(0);
      });
      await once(socket, "secureConnect");
      console.log("authorized=" + socket.authorized);
      process.exit(0);
    }
    main().catch(error => {
      console.error(error?.code || error?.message || String(error));
      process.exit(1);
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(fixturesDir, "ca1-cert.pem") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  // stderr is drained but only surfaced on failure (debug builds may warn).
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "error=UNABLE_TO_GET_CRL",
    exitCode: 0,
    failureDetail: "",
  });
});

it("TLSSocket._requestCert follows Node's _init rule", () => {
  // Clients always request the peer certificate; servers only when asked.
  // Must be decided in the constructor, before a server wrap starts its
  // upgrade: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L845-L848
  // Like the JSStreamSocket test above, the detached wrappers are not
  // destroyed: tearing down a never-connected duplex wrap is its own quirk.
  const cases = [
    new TLSSocket(new stream.PassThrough()), // client
    new TLSSocket(new stream.PassThrough(), { isServer: true }),
    new TLSSocket(new stream.PassThrough(), { isServer: true, requestCert: true }),
  ];
  expect(cases.map(s => (s as any)._requestCert)).toEqual([true, false, true]);
});

it("socket.ssl is assignable like Node's plain own property", async () => {
  // Node assigns `this.ssl` in _init and nulls it in _destroySSL, so it must
  // accept writes; a getter-only accessor would throw in strict mode.
  const server = tls.createServer({ ...COMMON_CERT_ }, s => s.end());
  let client: TLSSocket | undefined;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const connected = Promise.withResolvers<void>();
    client = tlsConnect(
      { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false },
      connected.resolve,
    );
    client.on("error", connected.reject);
    await connected.promise;
    expect(typeof (client as any).ssl?.verifyError).toBe("function");
    (client as any).ssl = null;
    expect((client as any).ssl).toBeNull();
  } finally {
    client?.destroy();
    server.close();
  }
});

it("rejects a `ca` option that contains no certificates at construction time", () => {
  // Deliberately stricter than Node here: Node tolerates an unusable `ca`
  // (zero certificates parse) and only fails later at verification with an
  // empty trust store; Bun rejects the option itself, so a misconfigured pin
  // can never silently fall back to any other roots.
  let err: any;
  try {
    tls.createSecureContext({ ca: "\n" });
  } catch (e) {
    err = e;
  }
  expect(err?.message).toBe("Invalid CA");
});

it("a `ca` that parses to zero certificates is an empty pin set, never the default roots", async () => {
  // A key PEM passed as `ca` is tolerated (like Node) and adds nothing; the
  // resulting empty own store must fail closed instead of falling back to the
  // default roots, which NODE_EXTRA_CA_CERTS makes able to verify this chain:
  // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_context.cc#L1831
  const fixturesDir = join(import.meta.dir, "fixtures");
  const script = `
    const tls = require("node:tls");
    const { readFileSync } = require("node:fs");
    const { once } = require("node:events");
    const key = readFileSync(${JSON.stringify(join(fixturesDir, "agent6-key.pem"))}, "utf8");
    const cert = readFileSync(${JSON.stringify(join(fixturesDir, "agent6-cert.pem"))}, "utf8");
    async function main() {
      const server = tls.createServer({ key, cert }, s => s.end());
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const socket = tls.connect({
        port: server.address().port,
        host: "127.0.0.1",
        ca: key,
        allowPartialTrustChain: true,
        checkServerIdentity: () => undefined,
      });
      socket.on("error", error => {
        console.log("error=" + error.code);
        server.close();
      });
      socket.on("secureConnect", () => {
        console.log("secureConnect authorized=" + socket.authorized);
        socket.end();
        server.close();
      });
    }
    main();
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(fixturesDir, "ca1-cert.pem") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "error=UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    exitCode: 0,
    failureDetail: "",
  });
});

it("tls.connect({rejectUnauthorized: undefined}) with NODE_TLS_REJECT_UNAUTHORIZED=0 still rejects", async () => {
  // Node's spread `{rejectUnauthorized: !allowUnauthorized, ...options}`:
  // an explicit own-property `undefined` overrides the env-derived default and
  // then coerces to true via `!== false`; only an OMITTED key falls through to
  // the env var. https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1732-L1781
  const script = `
    const tls = require("node:tls");
    const { once } = require("node:events");
    const server = tls.createServer(${JSON.stringify(COMMON_CERT_)}, s => s.end());
    server.listen(0, "127.0.0.1");
    server.on("listening", () => {
      const socket = tls.connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: undefined });
      socket.on("error", error => {
        console.log("error=" + error.code);
        socket.destroy();
        server.close();
      });
      socket.on("secureConnect", () => {
        console.log("secureConnect authorized=" + socket.authorized);
        socket.end();
        server.close();
      });
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "error=DEPTH_ZERO_SELF_SIGNED_CERT",
    exitCode: 0,
    failureDetail: "",
  });
});

it("an inherited rejectUnauthorized cannot disable certificate verification", async () => {
  // Node merges the user options with an own-property spread, so a polluted
  // Object.prototype never reaches the socket and the peer is still verified.
  const script = `
    Object.prototype.rejectUnauthorized = false;
    const tls = require("node:tls");
    const server = tls.createServer(${JSON.stringify(COMMON_CERT_)}, s => s.end());
    server.listen(0, "127.0.0.1");
    server.on("listening", () => {
      const socket = tls.connect({ port: server.address().port, host: "127.0.0.1" });
      socket.on("error", error => {
        console.log("error=" + error.code);
        socket.destroy();
        server.close();
      });
      socket.on("secureConnect", () => {
        console.log("secureConnect authorized=" + socket.authorized);
        socket.end();
        server.close();
      });
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "error=DEPTH_ZERO_SELF_SIGNED_CERT",
    exitCode: 0,
    failureDetail: "",
  });
});

it("an inherited checkServerIdentity cannot become the hostname verifier", async () => {
  // Node installs its own default before spreading the user options, so a
  // polluted Object.prototype never reaches the socket. Trusting the cert makes
  // verification succeed, which is the only path that runs the identity check.
  const script = `
    let called = false;
    Object.prototype.checkServerIdentity = () => { called = true; };
    const tls = require("node:tls");
    const c = ${JSON.stringify(COMMON_CERT_)};
    const server = tls.createServer({ key: c.key, cert: c.cert }, s => s.end());
    server.listen(0, "127.0.0.1", () => {
      const socket = tls.connect({
        port: server.address().port,
        host: "127.0.0.1",
        ca: [c.cert],
        servername: "localhost",
      });
      socket.on("secureConnect", () => {
        console.log("polluted=" + called);
        socket.end();
        server.close();
      });
      socket.on("error", error => {
        console.log("error=" + error.code);
        socket.destroy();
        server.close();
      });
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
    stdout: "polluted=false",
    exitCode: 0,
    failureDetail: "",
  });
});

describe("throwing 'secureConnect' listener", () => {
  // Node has no try/catch around the handshake-done emits, so a throwing
  // listener becomes uncaughtException — never a socket 'error'. Verified
  // against node v26.3.0.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1107
  it("becomes uncaughtException, not a socket 'error'", async () => {
    const script = `
      const tlsMod = require("node:tls");
      const state = { uncaught: null, socketError: null };
      function finish() {
        console.log(JSON.stringify(state));
        process.exit(0);
      }
      process.on("uncaughtException", function onUncaught(err) {
        state.uncaught = err.message;
        setImmediate(finish);
      });
      const server = tlsMod.createServer(${JSON.stringify(COMMON_CERT_)}, function onConn() {});
      server.listen(0, "127.0.0.1", function onListen() {
        const client = tlsMod.connect({
          port: server.address().port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
        });
        client.on("secureConnect", function onSecureConnect() {
          throw new Error("boom-secureConnect");
        });
        client.on("error", function onError(err) {
          state.socketError = err.message;
          setImmediate(finish);
        });
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(JSON.parse(stdout.trim())).toEqual({ uncaught: "boom-secureConnect", socketError: null });
    expect(exitCode).toBe(0);
  });

  it("ends the process when nothing listens for uncaughtException", async () => {
    await expectToEndAtThrow(`
      const tls = require("node:tls");
      const server = tls.createServer(${JSON.stringify(COMMON_CERT_)}, () => {}).listen(0, "127.0.0.1", () => {
        tls.connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false })
          .on("secureConnect", boom)
          .on("error", error => console.log("socket error", error.message));
      });`);
  });
});

describe.concurrent("a client paused while connecting", () => {
  // Node starts the TLS handle's reads from its own read(0) whatever the stream's
  // paused state, and pause() while connecting never readStops, onread mode
  // included (lib/net.js pause). So the handshake completes, and the reading
  // handle is what keeps the process alive until then: everything on the server
  // side is unref'd. Verified against node v26.3.0 for both variants.
  it.each([
    ["plain", ""],
    ["onread", "onread: { buffer: Buffer.alloc(1024), callback() {} },"],
  ])("%s: still completes the handshake and holds the process until then", async (_mode, onreadOption) => {
    const script = `
      const tlsMod = require("node:tls");
      const server = tlsMod.createServer(${JSON.stringify(COMMON_CERT_)}, function onConn(socket) {
        socket.unref();
      });
      server.listen(0, "127.0.0.1", function onListen() {
        server.unref();
        const client = tlsMod.connect({
          port: server.address().port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          ${onreadOption}
        });
        client.pause();
        client.on("secureConnect", function onSecureConnect() {
          console.log("secureConnect paused=" + client.isPaused());
          client.destroy();
          server.close();
        });
        client.on("error", function onError(err) {
          console.log("error " + (err.code || err.message));
        });
      });
      process.on("exit", function onExit(code) {
        console.log("exit " + code);
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // Debug builds may write benign diagnostics to stderr, so it is only shown
    // when the fixture failed (the convention of the fixtures above).
    expect({ stdout: stdout.trim().split("\n"), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
      stdout: ["secureConnect paused=true", "exit 0"],
      exitCode: 0,
      failureDetail: "",
    });
  });
});

// #40653: a TLS 1.3 client must send its final handshake flight and the first
// write issued from the 'secureConnect' callback in ONE TCP segment, like
// Node does through its memory BIO. Two segments let a server that tears the
// connection down right after the handshake (Node's post-verify destroy of a
// rejected client certificate) close with the second segment unread, which
// turns its FIN teardown into an RST and a bogus 'read ECONNRESET' at the
// client. A raw TCP proxy in front of the server records the client's segment
// boundaries: the client child's writes are milliseconds apart when they are
// separate sends, so each reaches the proxy as its own 'data' chunk.
it("TLS 1.3 client coalesces its final handshake flight with the first write from secureConnect into one segment (#40653)", async () => {
  // Resolves with the number of client-to-server chunks the proxy had
  // forwarded by the time the server's plaintext 'data' event fired.
  const { promise: chunksWhenServerGotData, resolve: reportChunks } = Promise.withResolvers<number>();

  // Client-to-server chunk sizes as the proxy receives them. One recv per
  // arriving segment: the proxy is idle between the child's sends.
  const upstreamChunks: number[] = [];

  const server = tls.createServer({
    key: COMMON_CERT_.key,
    cert: COMMON_CERT_.cert,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  });
  server.on("secureConnection", socket => {
    socket.on("data", () => {
      reportChunks(upstreamChunks.length);
      socket.end();
    });
    socket.on("error", () => {});
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const serverPort = (server.address() as AddressInfo).port;

  const proxy = net.createServer({ allowHalfOpen: true }, client => {
    const upstream = net.connect({ port: serverPort, host: "127.0.0.1", allowHalfOpen: true });
    client.on("data", data => {
      upstreamChunks.push(data.length);
      upstream.write(data);
    });
    upstream.on("data", data => client.write(data));
    client.on("end", () => upstream.end());
    upstream.on("end", () => client.end());
    client.on("error", () => {});
    upstream.on("error", () => {});
  });
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const proxyPort = (proxy.address() as AddressInfo).port;

  try {
    const clientScript = `
      const tls = require("node:tls");
      const events = [];
      const socket = tls.connect({
        host: "127.0.0.1",
        port: ${proxyPort},
        rejectUnauthorized: false,
        minVersion: "TLSv1.3",
        maxVersion: "TLSv1.3",
      });
      socket.on("secureConnect", () => {
        events.push("secureConnect");
        socket.write("HELLO");
      });
      socket.on("data", () => events.push("data"));
      socket.on("end", () => events.push("end"));
      socket.on("error", error => events.push("error:" + error.code));
      socket.on("close", hadError => {
        events.push("close:" + hadError);
        console.log(events.join(","));
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", clientScript],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("secureConnect,end,close:false");
    expect(exitCode).toBe(0);

    // ClientHello, then ONE segment carrying change_cipher_spec + Finished +
    // the "HELLO" application record. On the unfixed client the flight and
    // the application record are two sends, so the server's data arrives in
    // a third chunk. Note: the two unfixed sends can coalesce in the kernel
    // when this process is descheduled between them (a heavily loaded
    // machine), so a PASS discriminates reliably only on an unloaded one. A
    // split of the single fixed send cannot happen: 1.3KB is far below the
    // loopback MTU and the receive buffer.
    expect(await chunksWhenServerGotData).toBe(2);
  } finally {
    proxy.close();
    server.close();
  }
});

// Hard path of the batching fix: a write to a SECOND TLS socket on the same
// loop, issued from inside 'secureConnect' while the first socket's final
// flight is still held in the shared batch. The BIO must deliver the held
// flight to its owner before it takes the slot for the second socket, or one
// socket's ciphertext lands on the other's fd and both connections die.
it("a write to a second TLS socket from inside secureConnect keeps both streams intact (#40653)", async () => {
  const tlsOptions = {
    key: COMMON_CERT_.key,
    cert: COMMON_CERT_.cert,
    minVersion: "TLSv1.3" as const,
    maxVersion: "TLSv1.3" as const,
  };
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  function makeServer(got: (data: string) => void) {
    const server = tls.createServer(tlsOptions, socket => {
      socket.on("data", data => {
        got(data.toString());
        socket.end();
      });
      socket.on("error", () => {});
    });
    return server;
  }
  const server1 = makeServer(first.resolve);
  const server2 = makeServer(second.resolve);
  await once(server1.listen(0, "127.0.0.1"), "listening");
  await once(server2.listen(0, "127.0.0.1"), "listening");

  try {
    const connectOptions = {
      host: "127.0.0.1",
      rejectUnauthorized: false,
      minVersion: "TLSv1.3" as const,
      maxVersion: "TLSv1.3" as const,
    };
    // Establish the second socket fully first.
    const client2 = tlsConnect({ ...connectOptions, port: (server2.address() as AddressInfo).port });
    await once(client2, "secureConnect");
    client2.on("error", () => {});

    const client1 = tlsConnect({ ...connectOptions, port: (server1.address() as AddressInfo).port });
    client1.on("error", () => {});
    const closed = Promise.all([once(client1, "close"), once(client2, "close")]);
    client1.on("secureConnect", () => {
      // Foreign-owner write while client1's flight is held in the batch.
      client2.write("to-second");
      client1.write("to-first");
    });

    expect(await first.promise).toBe("to-first");
    expect(await second.promise).toBe("to-second");
    await closed;
  } finally {
    server1.close();
    server2.close();
  }
});

// Hard path of the batching fix: end() called synchronously from the
// handshake callback, with the final flight still held in the batch. The
// shutdown path must flush the held flight before it sends close_notify and
// FIN; in the wrong order the server never completes the handshake. The Bun
// socket API is used because its end() reaches the TLS shutdown inside the
// same dispatch.
it("ending a TLS 1.3 socket from its handshake callback still completes the server's handshake (#40653)", async () => {
  const serverSaw = Promise.withResolvers<string>();
  const clientClosed = Promise.withResolvers<void>();
  await using listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    tls: { key: COMMON_CERT_.key, cert: COMMON_CERT_.cert },
    socket: {
      handshake(_socket, success, authorizationError) {
        serverSaw.resolve(success ? "handshake" : `fail:${authorizationError}`);
      },
      data() {},
      error() {},
      close() {},
    },
  });
  await Bun.connect({
    hostname: "127.0.0.1",
    port: listener.port,
    tls: { rejectUnauthorized: false },
    socket: {
      handshake(socket) {
        socket.end();
      },
      data() {},
      error() {},
      close() {
        clientClosed.resolve();
      },
    },
  });
  expect(await serverSaw.promise).toBe("handshake");
  await clientClosed.promise;
});

// The release of the held flight is node:net's. A socket of the Bun socket API
// keeps its behaviour: with close() or end() in its handshake callback, its final
// flight goes out and the server completes its handshake. A socket with no
// handshake callback gets its open callback at that point.
describe("a TLS 1.3 Bun.connect client that closes once its handshake is done", () => {
  const keys = join(import.meta.dir, "..", "test", "fixtures", "keys");
  const pem = (name: string) => readFileSync(join(keys, name), "utf8");
  type Close = "end" | "close" | "terminate";

  async function run(callback: "handshake" | "open", method: Close) {
    const serverSaw = Promise.withResolvers<string>();
    await using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: { key: pem("agent1-key.pem"), cert: pem("agent1-cert.pem"), requestCert: true, rejectUnauthorized: false },
      socket: {
        handshake(socket, success, error) {
          const peerCN = (socket.getPeerCertificate() as tls.PeerCertificate)?.subject?.CN;
          serverSaw.resolve(success ? `handshake:${peerCN}` : `fail:${(error as NodeJS.ErrnoException)?.code}`);
        },
        data() {},
        error() {},
        close() {},
      },
    });
    const fromClient: Buffer[] = [];
    const relay = net.createServer(downstream => {
      const upstream = net.connect(listener.port, "127.0.0.1");
      downstream.on("data", (chunk: Buffer) => {
        fromClient.push(chunk);
        upstream.write(chunk);
      });
      upstream.on("data", chunk => downstream.write(chunk));
      downstream.on("end", () => upstream.end());
      upstream.on("end", () => downstream.end());
      downstream.on("error", () => upstream.destroy());
      upstream.on("error", () => downstream.destroy());
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    try {
      const clientClosed = Promise.withResolvers<void>();
      await Bun.connect({
        hostname: "127.0.0.1",
        port: (relay.address() as AddressInfo).port,
        tls: {
          ca: pem("ca1-cert.pem"),
          serverName: "agent1",
          key: pem("agent3-key.pem"),
          cert: pem("agent3-cert.pem"),
        },
        socket: {
          [callback]: (socket: { [method in Close]: () => void }) => void socket[method](),
          data() {},
          error() {},
          close: () => clientClosed.resolve(),
        },
      });
      const [server] = await Promise.all([serverSaw.promise, clientClosed.promise]);
      const bytes = Buffer.concat(fromClient);
      return { server, sentAfterClientHello: bytes.length > 5 + bytes.readUInt16BE(3) };
    } finally {
      relay.close();
    }
  }

  it.each([
    ["handshake", "close"],
    ["open", "close"],
    ["handshake", "end"],
  ] as const)("%s: %s() completes the server's handshake", async (callback, method) => {
    expect(await run(callback, method)).toEqual({ server: "handshake:agent3", sentAfterClientHello: true });
  });

  // A reset sends nothing more, so this is how a `handshake` callback refuses the server.
  it.each(["handshake", "open"] as const)("%s: terminate() sends no client certificate", async callback => {
    expect(await run(callback, "terminate")).toEqual({ server: "fail:ECONNRESET", sentAfterClientHello: false });
  });

  it("handshake: terminate() sends no client certificate beside a stalled TLS socket", async () => {
    const stalled = await stalledConnection();
    try {
      expect(await run("handshake", "terminate")).toEqual({ server: "fail:ECONNRESET", sentAfterClientHello: false });
    } finally {
      stalled.close();
    }
  });
});

// End-to-end shape of the issue: a Node TLS 1.3 server that rejects the
// client's certificate does so AFTER the client saw 'secureConnect' (TLS 1.3
// clients finish first), and destroys the raw socket with no close_notify.
// With the coalesced segment above, the server closes with an empty receive
// buffer, so the client sees a bare FIN and reports a clean 'end'. The server
// must be Node: it is Node's post-verify destroy (bare close, no
// SSL_shutdown) that produces this teardown shape.
it.skipIf(!nodeExe())(
  "TLS 1.3 client sees 'end', not ECONNRESET, when the server tears down right after rejecting its certificate (#40653)",
  async () => {
    using dir = tempDir("tls13-bare-fin", {
      "server.mjs": `
        import tls from "node:tls";
        const server = tls.createServer({
          key: ${JSON.stringify(COMMON_CERT_.key)},
          cert: ${JSON.stringify(COMMON_CERT_.cert)},
          // No 'ca': the client's self-signed cert fails verification.
          requestCert: true,
          rejectUnauthorized: true,
          minVersion: "TLSv1.3",
          maxVersion: "TLSv1.3",
        });
        server.on("tlsClientError", () => {});
        server.listen(0, "127.0.0.1", () => {
          console.log(server.address().port);
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [nodeExe()!, "server.mjs"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let out = "";
    while (!out.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      out += decoder.decode(value);
    }
    const port = parseInt(out.trim(), 10);
    expect(port).toBeGreaterThan(0);

    // The bug is a race between the client's second segment and the server's
    // destroy. One clean run proves little; five runs failed 5/5 before the
    // fix on Linux and 20/20 in the report on macOS.
    for (let i = 0; i < 5; i++) {
      const events: string[] = [];
      await new Promise<void>(resolve => {
        const socket = tlsConnect({
          host: "127.0.0.1",
          port,
          rejectUnauthorized: false,
          key: COMMON_CERT_.key,
          cert: COMMON_CERT_.cert,
          minVersion: "TLSv1.3",
          maxVersion: "TLSv1.3",
        });
        socket.on("secureConnect", () => {
          events.push("secureConnect");
          socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        });
        socket.on("error", error => events.push(`error:${(error as NodeJS.ErrnoException).code}`));
        socket.on("end", () => events.push("end"));
        socket.on("close", hadError => {
          events.push(`close:${hadError}`);
          resolve();
        });
      });
      expect(events).toEqual(["secureConnect", "end", "close:false"]);
    }
  },
);

// A write issued before the handshake completes (node:https sends its request
// that way) must leave in the same TCP segment as the final handshake flight,
// like Node. As a second segment it lets a server with Nagle on send its
// session tickets first and then hold the reply until they are acknowledged.
describe.concurrent("the final handshake flight and a write issued before the handshake leave in one segment", () => {
  // Runs `client` against a raw TCP proxy in front of a TLS 1.3 server. Resolves
  // with, per connection, the client-to-server chunks the proxy had received
  // when the server first saw plaintext: each send is its own chunk unless the
  // kernel coalesces two before the proxy reads. `received` is the count so
  // far on the latest connection.
  async function countClientChunks(
    serverOptions: tls.TlsOptions,
    client: (proxyPort: number, received: () => number) => Promise<void>,
  ) {
    const proxied = new Map<number, { chunks: number }>();
    const chunkCounts: number[] = [];
    let latest = { chunks: 0 };

    const server = tls.createServer({
      key: COMMON_CERT_.key,
      cert: COMMON_CERT_.cert,
      minVersion: "TLSv1.3",
      maxVersion: "TLSv1.3",
      ...serverOptions,
    });
    server.on("secureConnection", socket => {
      socket.once("data", () => {
        chunkCounts.push(proxied.get(socket.remotePort!)?.chunks ?? -1);
        socket.end();
      });
      socket.on("error", () => {});
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const serverPort = (server.address() as AddressInfo).port;

    const proxy = net.createServer({ allowHalfOpen: true }, downstream => {
      const counter = (latest = { chunks: 0 });
      const upstream = net.connect({ port: serverPort, host: "127.0.0.1", allowHalfOpen: true });
      upstream.once("connect", () => proxied.set(upstream.localPort!, counter));
      downstream.on("data", data => {
        counter.chunks++;
        upstream.write(data);
      });
      upstream.on("data", data => downstream.write(data));
      downstream.on("end", () => upstream.end());
      upstream.on("end", () => downstream.end());
      downstream.on("error", () => {});
      upstream.on("error", () => {});
    });
    await once(proxy.listen(0, "127.0.0.1"), "listening");

    try {
      await client((proxy.address() as AddressInfo).port, () => latest.chunks);
      return chunkCounts;
    } finally {
      proxy.close();
      server.close();
    }
  }

  it("node:tls", async () => {
    // The flight and the write leave natively, back to back, so two sends can
    // reach the proxy as one chunk: several connections, each must show 2.
    const connections = 4;
    let result: { stdout?: string; exitCode?: number; failureDetail?: string } = {};
    const chunkCounts = await countClientChunks({}, async proxyPort => {
      const script = `
        const tls = require("node:tls");
        let left = ${connections};
        (function next() {
          if (left-- === 0) return;
          const socket = tls.connect({
            host: "127.0.0.1",
            port: ${proxyPort},
            rejectUnauthorized: false,
            minVersion: "TLSv1.3",
            maxVersion: "TLSv1.3",
          });
          socket.write("HELLO");
          socket.resume();
          socket.on("error", error => console.log("error:" + error.code));
          socket.on("close", next);
        })();
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      result = { stdout, exitCode, failureDetail: exitCode === 0 ? "" : stderr };
    });
    // ClientHello, then one segment with change_cipher_spec + Finished + "HELLO".
    expect({ ...result, chunkCounts }).toEqual({
      stdout: "",
      exitCode: 0,
      failureDetail: "",
      chunkCounts: Array(connections).fill(2),
    });
  });

  // A socket that shut down while its handshake ran seals a flight that can
  // never leave. It must not take the spill slot of the loop: the sockets
  // after it still send their flight and their first write in one segment.
  it("node:tls, after another socket shut down while its handshake ran", async () => {
    const connections = 4;
    const other = tls.createServer({ key: COMMON_CERT_.key, cert: COMMON_CERT_.cert, minVersion: "TLSv1.3" }, socket =>
      socket.on("error", () => {}),
    );
    other.on("tlsClientError", () => {});
    await once(other.listen(0, "127.0.0.1"), "listening");
    // Holds the server's flight until the client's FIN arrived, and keeps the connection open.
    const relayed: net.Socket[] = [];
    const relay = net.createServer({ allowHalfOpen: true }, downstream => {
      const upstream = net.connect({
        port: (other.address() as AddressInfo).port,
        host: "127.0.0.1",
        allowHalfOpen: true,
      });
      relayed.push(downstream, upstream);
      const held: Buffer[] = [];
      let sawClientFin = false;
      downstream.on("data", data => upstream.write(data));
      downstream.on("end", () => {
        sawClientFin = true;
        for (const data of held.splice(0)) downstream.write(data);
      });
      upstream.on("data", (data: Buffer) => (sawClientFin ? downstream.write(data) : held.push(data)));
      downstream.on("error", () => {});
      upstream.on("error", () => {});
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    let result: { stdout?: string; exitCode?: number; failureDetail?: string } = {};
    try {
      const chunkCounts = await countClientChunks({}, async proxyPort => {
        const script = `
          const tls = require("node:tls");
          const reported = Promise.withResolvers();
          Bun.connect({
            hostname: "127.0.0.1",
            port: ${(relay.address() as AddressInfo).port},
            tls: { rejectUnauthorized: false },
            socket: {
              open(socket) {
                setImmediate(() => socket.shutdown());
              },
              handshake: () => reported.resolve(),
              data() {},
              close() {},
              error() {},
            },
          })
            .then(() => reported.promise)
            .then(() => {
              let left = ${connections};
              (function next() {
                if (left-- === 0) process.exit(0);
                const socket = tls.connect({
                  host: "127.0.0.1",
                  port: ${proxyPort},
                  rejectUnauthorized: false,
                  minVersion: "TLSv1.3",
                  maxVersion: "TLSv1.3",
                });
                socket.write("HELLO");
                socket.resume();
                socket.on("error", error => console.log("error:" + error.code));
                socket.on("close", next);
              })();
            });
        `;
        await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        result = { stdout, exitCode, failureDetail: exitCode === 0 ? "" : stderr };
      });
      expect({ ...result, chunkCounts }).toEqual({
        stdout: "",
        exitCode: 0,
        failureDetail: "",
        chunkCounts: Array(connections).fill(2),
      });
    } finally {
      for (const socket of relayed) socket.destroy();
      relay.close();
      other.close();
    }
  });

  // With a handshake callback, open runs before the handshake. drain blocks
  // until the proxy has read everything sent so far, so a flight that left
  // before the handler's write is always its own chunk.
  it.each([
    // write() reports 0 bytes before the handshake; the retry from drain joins the flight.
    { name: "Bun.connect, retried from drain", writeInOpen: true, serverOptions: {}, chunks: 2 },
    // Two reads complete this handshake: HelloRetryRequest, then the server flight.
    {
      name: "Bun.connect, retried from drain after a HelloRetryRequest",
      writeInOpen: true,
      serverOptions: { ecdhCurve: "P-384" },
      chunks: 3,
    },
    // Nothing was refused, so the flight does not wait for the drain handler.
    {
      name: "Bun.connect, first write from drain leaves after the flight",
      writeInOpen: false,
      serverOptions: {},
      chunks: 3,
    },
  ])("$name", async ({ writeInOpen, serverOptions, chunks }) => {
    using dir = tempDir("tls-parked-write", {});
    const proceed = join(String(dir), "proceed");
    let result: { stdout?: string; exitCode?: number; failureDetail?: string } = {};
    const chunkCounts = await countClientChunks(serverOptions, async (proxyPort, received) => {
      const script = `
        const fs = require("node:fs");
        let pending = "HELLO";
        Bun.connect({
          hostname: "127.0.0.1",
          port: ${proxyPort},
          tls: { rejectUnauthorized: false },
          socket: {
            open(socket) {
              if (${writeInOpen}) pending = pending.slice(socket.write(pending));
            },
            handshake() {},
            drain(socket) {
              if (!pending) return;
              fs.writeSync(1, "drain\\n");
              const deadline = Date.now() + 10_000;
              while (!fs.existsSync(${JSON.stringify(proceed)}) && Date.now() < deadline) {}
              if (Date.now() >= deadline) console.log("the parent never released drain");
              pending = pending.slice(socket.write(pending));
            },
            data() {},
            error(socket, error) {
              console.log("error:" + error.code);
            },
          },
        });
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
      const stderrText = proc.stderr.text();
      const decoder = new TextDecoder();
      let stdout = "";
      let released = false;
      for await (const chunk of proc.stdout) {
        stdout += decoder.decode(chunk, { stream: true });
        if (!released && stdout.includes("drain\n")) {
          released = true;
          // All but the handler's own write is on the wire by now: wait until the
          // proxy has read it. One more turn reads a flight that is still queued.
          const deadline = Date.now() + 2_000;
          do await new Promise(resolve => setImmediate(resolve));
          while (received() < chunks - 1 && Date.now() < deadline);
          writeFileSync(proceed, "");
        }
      }
      const [stderr, exitCode] = await Promise.all([stderrText, proc.exited]);
      result = { stdout, exitCode, failureDetail: exitCode === 0 ? "" : stderr };
    });
    expect({ ...result, chunkCounts }).toEqual({
      stdout: "drain\n",
      exitCode: 0,
      failureDetail: "",
      chunkCounts: [chunks],
    });
  });
});

// The retry of a write issued before the handshake runs right after the
// handshake callback: a peer that callback rejects must not receive it.
describe("a write issued before the handshake is failed, not delivered", () => {
  async function run(connectOptions: tls.ConnectionOptions, onClient: (client: TLSSocket) => void) {
    const received: Buffer[] = [];
    const serverDone = Promise.withResolvers<void>();
    const server = tls.createServer({ key: COMMON_CERT_.key, cert: COMMON_CERT_.cert }, socket => {
      socket.on("data", (chunk: Buffer) => received.push(chunk));
      socket.on("error", () => {});
      socket.on("close", () => serverDone.resolve());
    });
    server.on("tlsClientError", () => serverDone.resolve());
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const writeOutcome = Promise.withResolvers<string>();
      const clientClosed = Promise.withResolvers<void>();
      const client = tlsConnect({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, ...connectOptions });
      let clientErrorCode: string | undefined;
      client.on("error", error => (clientErrorCode = (error as NodeJS.ErrnoException).code));
      client.on("close", () => clientClosed.resolve());
      client.write("secret", error => writeOutcome.resolve(error ? "failed" : "succeeded"));
      onClient(client);
      const [outcome] = await Promise.all([writeOutcome.promise, clientClosed.promise, serverDone.promise]);
      return { clientErrorCode, outcome, serverReceived: Buffer.concat(received).toString() };
    } finally {
      server.close();
    }
  }

  it("when the server's certificate is rejected", async () => {
    // The self-signed fixture fails verification under the default rejectUnauthorized.
    expect(await run({}, () => {})).toEqual({
      clientErrorCode: "DEPTH_ZERO_SELF_SIGNED_CERT",
      outcome: "failed",
      serverReceived: "",
    });
  });

  it("when a 'secureConnect' listener destroys the socket", async () => {
    expect(
      await run({ rejectUnauthorized: false }, client => client.on("secureConnect", () => client.destroy())),
    ).toEqual({
      clientErrorCode: undefined,
      outcome: "failed",
      serverReceived: "",
    });
  });
});

// The peer accepts the TCP connection and never answers the ClientHello (a dead
// TLS backend, a plaintext service on a TLS port). A caller that gives up must
// still finish its writable side and send the FIN, as node does:
// https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1203-L1213
// The fixture runs on both runtimes so the expected reports are pinned to node.
async function runShutdownFixture(exe: string, ...mode: string[]) {
  await using proc = Bun.spawn({
    cmd: [exe, join(import.meta.dir, "tls-shutdown-before-handshake-fixture.mjs"), ...mode],
    env: { ...bunEnv, TLS_KEY: COMMON_CERT_.key, TLS_CERT: COMMON_CERT_.cert },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  // The report is the fixture's last line before exit(0): no exit 0, nothing to parse.
  expect(exitCode).toBe(0);
  return JSON.parse(stdout);
}
describe.each([
  ["bun", bunExe()],
  ["node", nodeExe()],
])("end() and destroySoon() before the handshake completes (%s)", (runtime, exe) => {
  const run = (...mode: string[]) => runShutdownFixture(exe!, ...mode);

  it.skipIf(!exe)("end() finishes the writable side and sends the FIN", async () => {
    expect(await run("end")).toEqual({
      log: ["connect secureConnecting=true", "finish"],
      peerSawFin: true,
      writableFinished: true,
      readyState: "readOnly",
      destroyed: false,
    });
  });

  // A handshake that our own FIN ended is no reason to close a client that rejects unauthorized peers.
  it.skipIf(!exe)("end() leaves a client that rejects unauthorized peers open for the peer's close", async () => {
    expect(await run("end-strict")).toEqual({
      log: ["connect secureConnecting=true", "finish"],
      peerSawFin: true,
      writableFinished: true,
      readyState: "readOnly",
      destroyed: false,
    });
  });

  it.skipIf(!exe)("destroySoon() closes the socket", async () => {
    expect(await run("destroySoon")).toEqual({
      log: ["connect secureConnecting=true", "finish", "close"],
      peerSawFin: true,
      writableFinished: true,
      readyState: "closed",
      destroyed: true,
    });
  });

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L964-L973
  describe.concurrent("before the TLS handle is attached", () => {
    it.skipIf(!exe)("end() and destroySoon() wait for a tls.connect({ socket }) transport to connect", async () => {
      const ended = {
        log: ["transport connect", "finish"],
        peerSawFin: true,
        writableFinished: true,
        readyState: "readOnly",
        destroyed: false,
      };
      const destroyed = {
        log: ["transport connect", "finish", "close"],
        peerSawFin: true,
        writableFinished: true,
        readyState: "closed",
        destroyed: true,
      };
      expect(await run("pending-transport")).toEqual({
        "end connecting": ended,
        "end unconnected": ended,
        "destroySoon connecting": destroyed,
        "destroySoon unconnected": destroyed,
      });
    });

    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L739-L741
    it.skipIf(!exe)(
      "a tls.connect({ socket }) transport that closes before it connects closes the socket",
      async () => {
        const closed = { log: ["close"], writableFinished: false, readyState: "closed", destroyed: true };
        // A 'connect' listener that ran first destroyed the transport: the upgrade finds no handle.
        const closedOnConnect = { readyState: "closed", destroyed: true, transportDestroyed: true };
        expect(await run("closed-transport")).toEqual({
          "end refused": closed,
          "end destroyed": closed,
          "end destroyed on connect": closedOnConnect,
          "destroySoon refused": closed,
          "destroySoon destroyed": closed,
          "destroySoon destroyed on connect": closedOnConnect,
        });
      },
    );

    // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1119-L1133
    it.skipIf(!exe)(
      "end('') over a tls.connect({ socket }) transport that is still connecting follows the handshake",
      async () => {
        expect(await run("end-over-connecting-socket")).toEqual({
          log: ["end connecting=true", "secureConnect", "finish", "close"],
          serverSawEnd: true,
        });
      },
    );

    it.skipIf(!exe)("a server-side TLSSocket end()s and destroySoon()s in the tick that wraps the socket", async () => {
      expect(await run("server-same-tick")).toEqual({
        end: { log: ["finish"], clientSawFin: true, writableFinished: true, destroyed: false },
        destroySoon: { log: ["finish", "close"], clientSawFin: true, writableFinished: true, destroyed: true },
      });
    });
  });

  it.skipIf(!exe)("a server-side TLSSocket end()s while it waits for the client's first flight", async () => {
    expect(await run("server-end")).toEqual({
      log: ["end secureConnecting=true", "finish"],
      clientSawFin: true,
    });
  });

  // tls.connect({ socket: duplex }) and new TLSSocket(duplex): the engine has no
  // fd to shut down, so the FIN is the transport's own end(), which runs its
  // final(). Node: TLSWrap::DoShutdown -> JSStreamSocket.doShutdown -> stream.end().
  describe("over a Duplex transport", () => {
    const clientEnded = {
      log: ["end secureConnecting=true", "finish"],
      transportFinalCalled: true,
      peerSawFin: true,
      peerSawHandshakeRecord: true,
      writableFinished: true,
      readyState: "readOnly",
      destroyed: false,
    };
    const clientDestroyed = {
      ...clientEnded,
      log: ["destroySoon secureConnecting=true", "finish", "close"],
      readyState: "closed",
      destroyed: true,
    };

    it.skipIf(!exe)(
      "end() in the turn that created the socket sends the ClientHello, then ends the transport",
      async () => {
        expect(await run("duplex-end", "same-turn")).toEqual(clientEnded);
      },
    );

    it.skipIf(!exe)("end() while the engine waits for the server's flight ends the transport", async () => {
      expect(await run("duplex-end", "after-first-flight")).toEqual(clientEnded);
    });

    it.skipIf(!exe)("destroySoon() ends the transport, then closes the socket", async () => {
      expect(await run("duplex-destroySoon", "after-first-flight")).toEqual(clientDestroyed);
    });

    // Known gap in bun: 'finish' does not wait for the transport's end(). In
    // the turn that created the socket it fires before the engine exists, so
    // destroySoon()'s destroy() runs first and destroys the transport: no
    // ClientHello and no final(), the peer only sees the connection close.
    (!exe ? it.skip : runtime === "bun" ? it.failing : it)(
      "destroySoon() in the turn that created the socket ends the transport, then closes the socket",
      async () => {
        expect(await run("duplex-destroySoon", "same-turn")).toEqual(clientDestroyed);
      },
    );

    // A healthy server. Without the FIN its handshake completes and the
    // session stays open with nothing left to close it.
    it.skipIf(!exe)("end() makes a healthy server give up on the handshake", async () => {
      expect(await run("duplex-end-live-server")).toEqual({
        log: ["end secureConnecting=true", "finish"],
        transportFinalCalled: true,
        server: "tlsClientError:ECONNRESET",
        destroyed: true,
      });
    });

    it.skipIf(!exe)("a server-side TLSSocket end()s while it waits for the client's first flight", async () => {
      expect(await run("duplex-server-end", "same-turn")).toEqual({
        log: ["end secureConnecting=true", "finish"],
        transportFinalCalled: true,
        transportWroteHandshakeRecord: false,
        clientSawFin: true,
        clientSawHandshakeRecord: false,
      });
    });
  });
});

// The ClientHello is already in the stream's readable buffer when the server
// wraps it and ends in the same turn. The engine answers what arrived first, so
// the client gets the server's flight and then the FIN. Bun only: node v26.3.0
// aborts here (ERR_INTERNAL_ASSERTION in JSStreamSocket.doWrite).
it("a server-side TLSSocket over a Duplex answers a buffered ClientHello before its end()", async () => {
  expect(await runShutdownFixture(bunExe(), "duplex-server-end", "buffered-client-hello")).toEqual({
    log: ["end secureConnecting=true", "finish"],
    transportFinalCalled: true,
    transportWroteHandshakeRecord: true,
    clientSawFin: true,
    clientSawHandshakeRecord: true,
  });
});

// The half-close is the close_notify and then the end of the transport, whatever
// the peer does next: this server reads the close_notify and does not answer it.
// https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1203-L1213
describe.each([
  ["bun", bunExe()],
  ["node", nodeExe()],
])("end() after the handshake over a Duplex transport (%s)", (_runtime, exe) => {
  it.skipIf(!exe)("ends the transport without waiting for the peer's close_notify", async () => {
    expect(await runShutdownFixture(exe!, "duplex-end-established")).toEqual({
      log: ["secureConnect", "finish"],
      transportFinalCalled: true,
      writableFinished: true,
      readyState: "readOnly",
      destroyed: false,
    });
  });
});

// A Worker that ends closes the sockets it left open, and so does the main thread
// with BUN_DESTRUCT_VM_ON_EXIT. Otherwise the process ends with them open, and Winsock
// resets those. fetch()'s pooled connection belongs to the HTTP thread, which outlives
// both. The relay in front of the server sees the TCP connection: what the client sent
// after the server's greeting, and how it ended.
describe.each([
  ["a worker", "worker", ["tls", "tcp"], []],
  ["a process", "process", [], ["tls", "tcp", "fetch"]],
  ["a process that calls process.exit()", "exit", [], ["tls", "tcp", "fetch"]],
  ["a process with BUN_DESTRUCT_VM_ON_EXIT", "teardown", ["tls", "tcp"], ["fetch"]],
] as const)("when %s exits with a connection open", (_name, kind, closed, leftOpen) => {
  const protocols = isWindows ? closed : [...closed, ...leftOpen];
  it.concurrent.each(protocols)("the %s connection ends with a FIN, not a reset", async protocol => {
    let greeted = false;
    const greet = (socket: net.Socket) => {
      socket.on("error", () => {});
      if (protocol === "fetch") return void socket.once("data", () => greetWith(socket, keepAliveResponse));
      greetWith(socket, "ready");
    };
    const greetWith = (socket: net.Socket, greeting: string) => {
      greeted = true;
      socket.write(greeting);
    };
    const keepAliveResponse = "HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 5\r\n\r\nready";
    // A TLS 1.2 record shows its type.
    await using server =
      protocol === "tls"
        ? tls.createServer({ ...COMMON_CERT_, maxVersion: "TLSv1.2" }, greet)
        : net.createServer(greet);
    await once(server.listen(0, "127.0.0.1"), "listening");

    const seen = Promise.withResolvers<{ events: string[]; sentLast: number[] }>();
    await using relay = net.createServer({ allowHalfOpen: true }, client => {
      const events: string[] = [];
      const sentLast: Buffer[] = [];
      const upstream = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
      upstream.on("error", () => {});
      upstream.on("data", chunk => client.write(chunk));
      // The server must not answer the client's last record: the client's socket is closed by then.
      client.on("data", (chunk: Buffer) => void (greeted ? sentLast.push(chunk) : upstream.write(chunk)));
      client.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      client.on("end", () => {
        events.push("end");
        client.destroy();
      });
      client.on("close", hadError => {
        events.push(`close ${hadError}`);
        upstream.destroy();
        seen.resolve({ events, sentLast: tlsRecords(Buffer.concat(sentLast)).map(record => record.type) });
      });
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");

    const options = { port: (relay.address() as AddressInfo).port, host: "127.0.0.1" };
    using dir = tempDir("ends-with-open-connection", {
      "client.mjs": `
        import net from "node:net";
        import tls from "node:tls";
        // Once the greeting is read, so is everything the server sent, and the kernel has no reason of its own to reset.
        const leave = () => ${kind === "exit" ? "process.exit(0)" : "socket.unref()"};
        ${
          protocol === "fetch"
            ? `await (await fetch("http://127.0.0.1:${options.port}/")).text(); ${kind === "exit" ? "process.exit(0);" : ""}`
            : protocol === "tls"
              ? `const socket = tls.connect(${JSON.stringify({ ...options, servername: "localhost", ca: COMMON_CERT_.cert })});
                 socket.once("data", leave);`
              : `const socket = net.connect(${JSON.stringify(options)});
                 socket.once("data", leave);`
        }
      `,
      "worker.mjs": `
        const worker = new Worker(new URL("./client.mjs", import.meta.url).href);
        await new Promise(resolve => worker.addEventListener("close", resolve));
        // The connection has to end with the Worker, not with this process.
        process.stdin.on("data", () => {}).on("end", () => process.exit(0));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), kind === "worker" ? "worker.mjs" : "client.mjs"],
      env: { ...bunEnv, BUN_DESTRUCT_VM_ON_EXIT: kind === "teardown" ? "1" : undefined },
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const result = await seen.promise;
    proc.stdin.end();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "", stderr: "" });
    // No close_notify either way: the peer's answer would be left unread, and the kernel resets a connection that closes with unread bytes.
    expect(result).toEqual({ events: ["end", "close false"], sentLast: [] });
    expect(exitCode).toBe(0);
  });
});

// The send buffer of a server's socket and the receive buffer of the relay's, so that little data fills them. More than
// the TLS layer hands to the kernel in one write, which has to fit once the peer has read.
const kernelBuffer = 256 << 10;

// Names the step in place of the test's own timeout.
async function step<T>(name: string, promise: Promise<T>) {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error(`still waiting for ${name}`)), 60_000);
  try {
    return await Promise.race([promise, late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

// macOS 26 can lose a reset that is sent while data is on its way, from Node.js too. One that arrived shows within a few
// turns of the loop. Otherwise a byte to the port, which is closed by now, draws another.
async function pokeUnlessReset(socket: net.Socket) {
  for (let turns = 0; turns < 1000 && !socket.destroyed; turns++) await new Promise(resolve => setImmediate(resolve));
  if (!socket.destroyed) socket.write("?");
}

// The peer stops reading before the server writes, so most of the 4 MB is still unsent when the server leaves.
// The relay sees how the TCP connection to the server ends.
describe("a Bun.listen() TLS connection with unsent data", () => {
  it.concurrent.each([
    { name: "is reset by stop(true)", leaves: "stop(true)" },
    { name: "is reset when its Worker ends", leaves: "worker" },
  ])("$name", async ({ leaves }) => {
    using dir = tempDir("leaves-with-unsent-data", {
      "server.mjs": `
        import { setSocketOptions } from "bun:internal-for-testing";
        import { isMainThread, parentPort } from "node:worker_threads";
        const say = line => (isMainThread ? console.log(line) : parentPort.postMessage(line));
        export const listener = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          tls: ${JSON.stringify(COMMON_CERT_)},
          socket: {
            data(socket) {
              setSocketOptions(socket, 1, ${kernelBuffer});
              socket.write(Buffer.alloc(4 << 20, "b"));
              say("written");
              // Until terminate(): a later turn can hand the kernel all that write() accepted.
              if (!isMainThread) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
            },
          },
        });
        say("port " + listener.port);
      `,
      "main.mjs": `
        import { Worker } from "node:worker_threads";
        let leave;
        if (process.argv[2] === "stop(true)") {
          const { listener } = await import("./server.mjs");
          leave = () => listener.stop(true);
        } else {
          const worker = new Worker(new URL("./server.mjs", import.meta.url));
          worker.on("message", line => console.log(line));
          leave = () => worker.terminate();
        }
        process.stdin.once("data", async () => {
          await leave();
          console.log("left");
        });
        process.stdin.on("end", () => process.exit(0));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs", leaves],
      env: bunEnv,
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const said = {
      port: Promise.withResolvers<string>(),
      written: Promise.withResolvers<string>(),
      left: Promise.withResolvers<string>(),
    };
    const stdout = (async () => {
      let text = "";
      for await (const chunk of proc.stdout) {
        text += Buffer.from(chunk).toString();
        for (const line of text.split("\n").slice(0, -1)) {
          const [name, value] = line.split(" ");
          said[name as keyof typeof said]?.resolve(value);
        }
      }
      return text;
    })();

    const port = Number(await step("the port", said.port.promise));
    const upstream = Promise.withResolvers<net.Socket>();
    const closed = Promise.withResolvers<string[]>();
    await using relay = net.createServer(client => {
      const events: string[] = [];
      const server = net.connect(port, "127.0.0.1");
      client.on("error", () => {});
      client.on("data", chunk => server.write(chunk));
      server.on("data", chunk => void client.write(chunk));
      server.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      server.on("end", () => events.push("end"));
      server.on("close", hadError => {
        events.push(`close ${hadError}`);
        client.destroy();
        closed.resolve(events);
      });
      server.once("connect", () => setSocketOptions(server, 2, kernelBuffer));
      upstream.resolve(server);
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");

    const client = tls.connect({
      port: (relay.address() as AddressInfo).port,
      host: "127.0.0.1",
      servername: "localhost",
      ca: COMMON_CERT_.cert,
    });
    client.on("error", () => {});
    // Ahead of the relay's close(), which waits for its connections: a step that fails reports itself.
    using connections = {
      [Symbol.dispose]() {
        client.destroy();
        upstream.promise.then(server => server.destroy());
      },
    };
    await step("the handshake", once(client, "secureConnect"));
    const server = await upstream.promise;
    server.pause();
    client.write("go");
    await step("the server to write", said.written.promise);
    proc.stdin.write("leave\n");
    await step("the server to leave", said.left.promise);
    server.resume();
    await pokeUnlessReset(server);

    expect(await step("the connection to close", closed.promise)).toEqual(["error ECONNRESET", "close true"]);
    proc.stdin.end();
    const [, stderr, exitCode] = await Promise.all([stdout, proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

// A close_notify says that the stream is whole. The server queues megabytes for a peer that isn't reading, then its thread
// stands still while the peer reads what the kernel holds, so the kernel has room again when the connection is closed. A
// TLS 1.2 record shows its type to the relay: 23 is data, 21 is an alert.
describe("a TLS connection with queued data gets no close_notify", () => {
  const threadEnds = { leaves: "process.exit(0)", events: ["error ECONNRESET", "close true"], lastRecord: 23 };
  // A reset drops what the kernel hasn't sent yet, so only a peer that reads on would get an alert ahead of it.
  const stopped = {
    leaves: "listener.stop(true)",
    events: ["error ECONNRESET", "close true"],
    lastRecord: 23,
    readsOn: true,
  };
  const timedOut = { leaves: "sweepSocketTimers(40)", events: ["end", "close false"], lastRecord: 23 };
  // The control: write() took a part of the data, which is all that's queued, and end() sends the alert behind it.
  const ended = { leaves: "socket.end()", events: ["end", "close false"], lastRecord: 21 };
  it.concurrent.each([
    { server: "tls.createServer()", call: "write(data)", ...threadEnds },
    { server: "tls.createServer()", call: "end(data)", ...threadEnds },
    { server: "https.createServer()", call: "end(data)", ...threadEnds },
    { server: "https.createServer()", call: "end(data)", ...timedOut, leaves: "listener.close()" },
    { server: "https.createServer()", call: "end(data)", ...timedOut, leaves: "listener.closeIdleConnections()" },
    { server: "Bun.listen()", call: "end(data)", ...threadEnds },
    { server: "Bun.serve()", call: "Response(data)", ...threadEnds },
    { server: "Bun.serve()", call: "Response(unfinished)", ...threadEnds },
    { server: "Bun.serve() WebSocket", call: "send(data)", ...threadEnds },
    { server: "Bun.listen()", call: "end(data)", ...stopped },
    { server: "Bun.serve()", call: "Response(data)", ...stopped },
    { server: "Bun.serve()", call: "Response(data)", ...timedOut },
    // Nothing is queued here: the rest of the body doesn't exist yet.
    { server: "Bun.serve()", call: "Response(unfinished)", ...timedOut },
    { server: "Bun.serve()", call: "Response(unfinished)", ...stopped },
    { server: "Bun.listen()", call: "end(data)", ...stopped, leaves: timedOut.leaves },
    // The timeout, and the one that the tail gets.
    {
      server: "Bun.listen()",
      call: "write(data)",
      leaves: "endInTimeout(socket); sweepSocketTimers(6)",
      events: stopped.events,
      lastRecord: 23,
    },
    { server: "Bun.listen()", call: "write(data)", ...ended },
  ])("$server, $call, then $leaves in its Worker", async row => {
    const { server: kind, call, leaves, events, lastRecord } = row;
    // A plain Bun.serve() response has no socket whose send buffer could be made small.
    const size = kind === "Bun.serve()" ? 16 << 20 : 4 << 20;
    using dir = tempDir("closes-with-queued-data", {
      "server.mjs": `
        import { setSocketOptions, sweepSocketTimers } from "bun:internal-for-testing";
        import https from "node:https";
        import tls from "node:tls";
        import { parentPort, workerData } from "node:worker_threads";
        const options = { ...${JSON.stringify(COMMON_CERT_)}, maxVersion: "TLSv1.2" };
        const at = { hostname: "127.0.0.1", port: 0, tls: options };
        const data = Buffer.alloc(${size}, "b");
        let listener;
        let endsInTimeout = false;
        function endInTimeout(socket) {
          endsInTimeout = true;
          socket.timeout(4);
        }
        function leave(socket) {
          parentPort.postMessage("queued");
          Atomics.wait(workerData.gate, 0, 0);
          ${leaves};
          parentPort.postMessage("left");
        }
        const servers = {
          "tls.createServer()": () =>
            tls.createServer(options, socket =>
              socket.on("error", () => {}).once("data", () => {
                setSocketOptions(socket, 1, ${kernelBuffer});
                socket.${call};
                leave(socket);
              }),
            ),
          "https.createServer()": () =>
            https.createServer(options, (req, res) => {
              setSocketOptions(req.socket, 1, ${kernelBuffer});
              res.${call};
              // The response is written from a tick.
              setImmediate(leave);
            }),
          "Bun.listen()": () =>
            Bun.listen({
              ...at,
              socket: {
                data(socket) {
                  setSocketOptions(socket, 1, ${kernelBuffer});
                  socket.${call};
                  leave(socket);
                },
                timeout(socket) {
                  if (endsInTimeout) socket.end(data);
                },
              },
            }),
          "Bun.serve()": () =>
            Bun.serve({
              ...at,
              idleTimeout: 8,
              fetch() {
                const unfinished = new ReadableStream({
                  type: "direct",
                  async pull(controller) {
                    controller.write(data.subarray(0, 1024));
                    await controller.flush();
                    // The chunk is on the wire once this turn is over.
                    setImmediate(leave);
                    await new Promise(() => {});
                  },
                });
                // The response is written once this returns.
                if (${JSON.stringify(call)} === "Response(data)") setImmediate(leave);
                return new ${call};
              },
            }),
          "Bun.serve() WebSocket": () =>
            Bun.serve({
              ...at,
              fetch: (request, server) => void server.upgrade(request),
              websocket: {
                backpressureLimit: 2 * data.length,
                message() {},
                open(socket) {
                  setSocketOptions(socket, 1, ${kernelBuffer});
                  socket.${call};
                  // The message is written once this returns.
                  setImmediate(leave);
                },
              },
            }),
        };
        listener = servers[${JSON.stringify(kind)}]();
        if (listener.port) parentPort.postMessage("port " + listener.port);
        else listener.listen(0, "127.0.0.1", () => parentPort.postMessage("port " + listener.address().port));
      `,
      "main.mjs": `
        import { Worker } from "node:worker_threads";
        const gate = new Int32Array(new SharedArrayBuffer(4));
        const worker = new Worker(new URL("./server.mjs", import.meta.url), { workerData: { gate } });
        worker.on("message", line => console.log(line));
        worker.on("exit", () => console.log("left"));
        process.stdin.once("data", () => {
          Atomics.store(gate, 0, 1);
          Atomics.notify(gate, 0);
        });
        process.stdin.on("end", () => process.exit(0));
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    const said = {
      port: Promise.withResolvers<string>(),
      queued: Promise.withResolvers<string>(),
      left: Promise.withResolvers<string>(),
    };
    const stdout = (async () => {
      let text = "";
      for await (const chunk of proc.stdout) {
        text += Buffer.from(chunk).toString();
        for (const line of text.split("\n").slice(0, -1)) {
          const [name, value] = line.split(" ");
          said[name as keyof typeof said]?.resolve(value);
        }
      }
      return text;
    })();

    const port = Number(await step("the port", said.port.promise));
    const upstream = Promise.withResolvers<net.Socket>();
    const closed = Promise.withResolvers<{ events: string[]; lastRecord: number }>();
    let length = 0;
    await using relay = net.createServer(client => {
      const events: string[] = [];
      const fromServer: Buffer[] = [];
      const server = net.connect(port, "127.0.0.1");
      client.on("error", () => {});
      client.on("data", chunk => server.write(chunk));
      server.on("data", (chunk: Buffer) => {
        fromServer.push(chunk);
        client.write(chunk);
        length += chunk.length;
      });
      server.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      server.on("end", () => events.push("end"));
      server.on("close", hadError => {
        events.push(`close ${hadError}`);
        client.end();
        const bytes = Buffer.concat(fromServer);
        let lastRecord = -1;
        for (let at = 0; at + 5 <= bytes.length; at += 5 + bytes.readUInt16BE(at + 3)) lastRecord = bytes[at];
        closed.resolve({ events, lastRecord });
      });
      server.once("connect", () => setSocketOptions(server, 2, kernelBuffer));
      upstream.resolve(server);
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");

    const client = tls.connect({
      port: (relay.address() as AddressInfo).port,
      host: "127.0.0.1",
      servername: "localhost",
      ca: COMMON_CERT_.cert,
    });
    // Ahead of the relay's close(), which waits for its connections: a step that fails reports itself.
    using connections = {
      [Symbol.dispose]() {
        client.destroy();
        upstream.promise.then(server => server.destroy());
      },
    };
    let received = 0;
    client.on("error", () => {});
    client.on("data", chunk => void (received += chunk.length));
    await step("the handshake", once(client, "secureConnect"));
    const server = await upstream.promise;
    server.pause();
    const upgrade =
      "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n";
    client.write(`GET / HTTP/1.1\r\nHost: localhost\r\n${kind.endsWith("WebSocket") ? upgrade : ""}\r\n`);
    await step("the server to queue the data", said.queued.promise);
    server.resume();
    // All that the kernel holds: nothing more comes while the server's thread stands still.
    const paused = length;
    const deadline = Date.now() + 60_000;
    for (let quietTurns = 0, before = length; quietTurns < 1000; before = length) {
      if (Date.now() > deadline) throw new Error("still waiting for the first data");
      await new Promise(resolve => setImmediate(resolve));
      quietTurns = length === before && length > paused ? quietTurns + 1 : 0;
    }
    // One write sends for as long as the kernel takes more, which would be all of the data with a peer that reads on.
    if (!("readsOn" in row)) server.pause();
    proc.stdin.write("leave\n");
    await step("the server to leave", said.left.promise);
    server.resume();
    if (events.includes("error ECONNRESET")) await pokeUnlessReset(server);

    expect(await step("the connection to close", closed.promise)).toEqual({ events, lastRecord });
    if (!client.closed) await step("the client to close", once(client, "close"));
    expect(received).toBeGreaterThan(0);
    expect(received).toBeLessThan(size);
    proc.stdin.end();
    const [, stderr, exitCode] = await Promise.all([stdout, proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

describe("a Bun.serve() response that the client cuts short gets no close_notify", () => {
  const options = { ...COMMON_CERT_, maxVersion: "TLSv1.2" } as const;
  const servers = {
    "Bun.serve()": async (ends: boolean) =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        tls: options,
        fetch: () =>
          new Response(
            new ReadableStream({
              type: "direct",
              async pull(controller) {
                controller.write("part");
                await controller.flush();
                if (!ends) await new Promise(() => {});
                controller.close();
              },
            }),
          ),
      }),
    "https.createServer()": async (ends: boolean) => {
      const server = https.createServer(options, (req, res) => (ends ? res.end("part") : res.write("part")));
      await once(server.listen(0, "127.0.0.1"), "listening");
      return { port: (server.address() as AddressInfo).port, [Symbol.asyncDispose]: async () => void server.close() };
    },
  };
  const get = "GET / HTTP/1.1\r\nHost: localhost\r\n\r\n";
  const post = "POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n1\r\na\r\n";
  it.each([
    { server: "Bun.serve()", request: get, cut: "a FIN", ends: false, lastRecord: 23 },
    { server: "Bun.serve()", request: post, cut: "a bad chunk", ends: false, lastRecord: 23 },
    // The controls.
    { server: "Bun.serve()", request: get, cut: "a FIN", ends: true, lastRecord: 21 },
    { server: "https.createServer()", request: get, cut: "a FIN", ends: true, lastRecord: 21 },
    { server: "Bun.serve()", request: get, cut: "a bad chunk", ends: true, lastRecord: 21 },
    // Node answers a FIN with socket.end().
    { server: "https.createServer()", request: get, cut: "a FIN", ends: false, lastRecord: 21 },
  ] as const)("$server, $cut, response ended: $ends", async ({ server: kind, request, cut, ends, lastRecord }) => {
    await using server = await servers[kind](ends);
    const raw = net.connect({ port: server.port!, host: "127.0.0.1", allowHalfOpen: true });
    const fromServer: Buffer[] = [];
    const transport = new Duplex({
      read() {},
      write: (chunk, encoding, done) => void (raw.writable ? raw.write(chunk, done) : done()),
    });
    raw.on("data", (chunk: Buffer) => (fromServer.push(chunk), transport.push(chunk)));
    const client = tls.connect({ socket: transport, servername: "localhost", ca: COMMON_CERT_.cert });
    try {
      client.on("error", () => {}).write(request);
      let response = "";
      while (!response.includes(ends && kind === "Bun.serve()" ? "0\r\n\r\n" : "part")) {
        response += (await once(client, "data"))[0];
      }
      client.resume();
      if (cut === "a FIN") raw.end();
      else client.write("?\r\n\r\n");
      // The client's answer to a close_notify lets the server close.
      await once(raw, "end");
      const bytes = Buffer.concat(fromServer);
      let last = -1;
      for (let at = 0; at + 5 <= bytes.length; at += 5 + bytes.readUInt16BE(at + 3)) last = bytes[at];
      expect(last).toBe(lastRecord);
    } finally {
      client.destroy();
      raw.destroy();
    }
  });
});

// The connections a server accepted end with its thread too, whichever kind of server it is.
// The relay sees how the TCP connection to the server ends, and what the server sent after its reply.
describe("an idle TLS connection of a server in a Worker", () => {
  const servers = {
    "Bun.listen()": `postMessage(Bun.listen({ ...at, socket: { data: socket => void socket.write("pong") } }).port)`,
    "Bun.serve()": `postMessage(Bun.serve({ ...at, fetch: () => new Response("pong") }).port)`,
    "tls.createServer()": `
      const server = require("node:tls").createServer(tls, socket => socket.on("data", () => socket.write("pong")));
      server.listen(0, "127.0.0.1", () => postMessage(server.address().port));`,
    "https.createServer()": `
      const server = require("node:https").createServer(tls, (req, res) => res.end("pong"));
      server.listen(0, "127.0.0.1", () => postMessage(server.address().port));`,
  };

  it.concurrent.each(Object.entries(servers))("%s: ends with a FIN when the Worker ends", async (_, listen) => {
    const url = URL.createObjectURL(
      new Blob([
        `const tls = ${JSON.stringify(COMMON_CERT_)}; const at = { hostname: "127.0.0.1", port: 0, tls }; ${listen}`,
      ]),
    );
    const worker = new Worker(url);
    const failed = Promise.withResolvers<never>();
    worker.addEventListener("error", event => failed.reject(event.error ?? new Error(event.message)));
    let client: TLSSocket | undefined;
    try {
      const [{ data: port }] = await Promise.race([once(worker, "message"), failed.promise]);

      const seen = Promise.withResolvers<{ events: string[]; sentLast: number[] }>();
      let replied = false;
      await using relay = net.createServer(downstream => {
        const events: string[] = [];
        const sentLast: Buffer[] = [];
        const server = net.connect(port, "127.0.0.1");
        downstream.on("error", () => {});
        downstream.on("data", chunk => server.write(chunk));
        server.on("data", (chunk: Buffer) => void (replied ? sentLast.push(chunk) : downstream.write(chunk)));
        server.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
        server.on("end", () => events.push("end"));
        server.on("close", hadError => {
          events.push(`close ${hadError}`);
          downstream.destroy();
          seen.resolve({ events, sentLast: tlsRecords(Buffer.concat(sentLast)).map(record => record.type) });
        });
      });
      await once(relay.listen(0, "127.0.0.1"), "listening");

      // A TLS 1.2 record shows its type.
      client = tls.connect({
        port: (relay.address() as AddressInfo).port,
        host: "127.0.0.1",
        servername: "localhost",
        ca: COMMON_CERT_.cert,
        maxVersion: "TLSv1.2",
      });
      client.on("error", () => {});
      client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
      // Once the reply is read, so is everything the client sent, and the kernel has no reason of its own to reset.
      let reply = "";
      const got = Promise.withResolvers<void>();
      client.on("data", chunk => {
        reply += chunk;
        if (reply.endsWith("pong")) got.resolve();
      });
      await got.promise;
      replied = true;

      worker.terminate();
      expect(await seen.promise).toEqual({ events: ["end", "close false"], sentLast: [] });
    } finally {
      client?.destroy();
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  });
});

// Runs report(mode, version) of a fixture module in node, for every row at
// once. Resolves with node's version and the reports in the order of the rows.
async function reportsFromNode(fixture: string, rows: (readonly [version: string, mode: string])[]) {
  const script = `
    import { report } from ${JSON.stringify(pathToFileURL(join(import.meta.dir, fixture)).href)};
    const rows = ${JSON.stringify(rows)};
    const reports = await Promise.all(rows.map(([version, mode]) => report(mode, version)));
    console.log(JSON.stringify({ reports }));
    process.exit(0);
  `;
  await using proc = Bun.spawn({
    cmd: [nodeExe()!, "--input-type=module", "-e", script],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const { reports } = JSON.parse(stdout) as { reports: unknown[] };
  expect(exitCode).toBe(0);
  return { reports };
}

// A TLS 1.3 client, and a client that resumes a TLS 1.2 session, finishes its
// handshake before it sends its final flight. The handshake callback runs in
// between. A client that destroys the socket there turns the server down, so
// that flight must not go out: under TLS 1.3 it carries the client
// certificate, and it lets the server report a connection that the client
// never used. node drops its pending output on destroy():
// https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1310-L1331
// The last test runs the same rows in node, so the reports are pinned to it.
describe("how a TLS client's way of closing reaches the server", () => {
  const delivered = (data: string, alerts: number, client = ["close:false"]) => ({
    client,
    server: { event: "secureConnection", peerCN: "agent3", data, error: null },
    sentAfterClientHello: true,
    alerts,
  });
  const turnedDown = (...client: string[]) => ({
    client,
    server: { event: "tlsClientError", code: "ECONNRESET" },
    sentAfterClientHello: false,
    alerts: 0,
  });
  const altnameInvalid = "error:ERR_TLS_CERT_ALTNAME_INVALID";

  const rows = [
    ["TLSv1.3", "checkServerIdentity", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "checkServerIdentity function", turnedDown("error:ERR_PINNED_KEY", "close:true")],
    ["TLSv1.3", "a junk record behind the server's Finished", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "a close_notify behind the server's Finished", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "application data behind the server's Finished", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "tls.connect({ socket })", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "tls.connect({ socket }) and a destroy() of that socket", turnedDown("close:false")],
    ["TLSv1.3", "tls.connect({ socket }) over a Duplex", turnedDown(altnameInvalid, "close:true")],
    ["TLSv1.3", "https.request", turnedDown(altnameInvalid)],
    ["TLSv1.3", "http2.connect", turnedDown(altnameInvalid)],
    ["TLSv1.3", "destroy()", turnedDown("close:false")],
    ["TLSv1.3", "destroy(error)", turnedDown("error:ERR_REFUSED", "close:true")],
    ["TLSv1.3", "destroy() from process.nextTick", turnedDown("close:false")],
    ["TLSv1.3", "destroy() from queueMicrotask", turnedDown("close:false")],
    ["TLSv1.3", "destroy() on a resumed session", turnedDown("reused:true", "close:false")],
    ["TLSv1.2", "destroy() on a resumed session", turnedDown("reused:true", "close:false")],
    [
      "TLSv1.3",
      "checkServerIdentity function that writes to another TLS socket",
      turnedDown("error:ERR_PINNED_KEY", "close:true"),
    ],
    [
      "TLSv1.3",
      "checkServerIdentity function beside a stalled TLS socket",
      turnedDown("error:ERR_PINNED_KEY", "close:true"),
    ],
    ["TLSv1.3", "destroy() beside a stalled TLS socket", turnedDown("close:false")],

    // A graceful close still sends the flight.
    ["TLSv1.3", "end()", delivered("", 1)],
    ["TLSv1.3", "end(data)", delivered("hello", 1)],
    ["TLSv1.3", "destroySoon()", delivered("", 1)],

    // A server that resumes a TLS 1.2 session can ask for a renegotiation right
    // behind its Finished. The client reports the handshake and sends its own
    // Finished before it answers with a new ClientHello.
    [
      "TLSv1.2",
      "a HelloRequest behind the server's Finished",
      {
        client: ["reused:true", "ChangeCipherSpec", "Handshake", "Handshake", "close:false"],
        server: { event: "tlsClientError", code: "ECONNRESET" },
        sentAfterClientHello: true,
        alerts: 0,
      },
    ],

    // In a full TLS 1.2 handshake the client's flight leaves before the server's Finished.
    ["TLSv1.2", "checkServerIdentity function", delivered("", 0, ["error:ERR_PINNED_KEY", "close:true"])],
    ["TLSv1.2", "destroy()", delivered("", 0)],
  ] as const;

  // The built-in name check also runs inside the handshake, ahead of that flight. In node the certificate leaves.
  it("TLSv1.2 checkServerIdentity", async () => {
    expect(await closeReport("checkServerIdentity", "TLSv1.2")).toEqual(turnedDown(altnameInvalid, "close:true"));
  });

  it.each(rows)("%s %s", async (version, mode, expected) => {
    expect(await closeReport(mode, version)).toEqual<unknown>(expected);
  });

  // node gives this verdict too. It also reports the junk record as an error of the socket.
  it("TLSv1.3 a junk record behind the Finished does not change the verdict on the certificate", async () => {
    const mode = "a junk record behind the Finished of a server that the client does not verify";
    expect(await closeReport(mode, "TLSv1.3")).toEqual(
      turnedDown("authorized:false", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "close:false"),
    );
  });

  it.skipIf(!nodeExe())("node gives the same reports", async () => {
    const { reports } = await reportsFromNode(
      "tls-client-close-fixture.mjs",
      rows.map(([version, mode]) => [version, mode]),
    );
    expect(reports).toEqual(rows.map(([, , expected]) => expected));
  });
});

// The same rule from the server's side. In a full TLS 1.2 handshake the
// server's Finished is the last message, and the server's handshake callback
// runs before it is sent. A server that destroys the socket there turns the
// client down, so the Finished must not go out: the client then reports a
// connection that the server never had. In TLS 1.3 the server has nothing left
// to send at that point.
describe("a server that turns the client down once its handshake is done", () => {
  const turnedDown = { secureConnect: false, error: "ECONNRESET" };
  const connected = { secureConnect: true, error: null };

  const rows = [
    ["TLSv1.2", "requestCert and rejectUnauthorized", { client: turnedDown, server: "tlsClientError" }],
    ["TLSv1.2", "destroy() in 'secureConnection'", { client: turnedDown, server: "secureConnection" }],
    [
      "TLSv1.2",
      "destroy() in 'secureConnection' with a junk record behind the client's Finished",
      { client: turnedDown, server: "secureConnection" },
    ],
    [
      "TLSv1.2",
      "destroy() in 'secure' of a TLSSocket that wraps the connection",
      { client: turnedDown, server: "secure" },
    ],
    ["TLSv1.2", "end() in 'secureConnection'", { client: connected, server: "secureConnection" }],
    ["TLSv1.3", "requestCert and rejectUnauthorized", { client: connected, server: "tlsClientError" }],
    ["TLSv1.3", "destroy() in 'secureConnection'", { client: connected, server: "secureConnection" }],
  ] as const;

  it.each(rows)("%s %s", async (version, mode, expected) => {
    expect(await refuseReport(mode, version)).toEqual<unknown>(expected);
  });

  it.skipIf(!nodeExe())("node gives the same reports", async () => {
    const { reports } = await reportsFromNode(
      "tls-server-refuse-fixture.mjs",
      rows.map(([version, mode]) => [version, mode]),
    );
    expect(reports).toEqual(rows.map(([, , expected]) => expected));
  });
});

it.each(["TLSv1.3", "TLSv1.2"] as const)(
  "%s: re-checks server identity on a resumed session (cross-servername resume must not authorize)",
  async version => {
    // A resumed handshake sends no certificate, so a ticket alone says nothing
    // about the name the peer was verified for. BoringSSL keeps the peer chain
    // on the SSL_SESSION, and Bun re-checks that certificate against the current
    // servername. Without the check, any peer that can decrypt the ticket (a
    // vhost on the same context, a server that shares ticket keys) is authorized
    // under a name its certificate does not cover. Node had the same hole
    // (CVE-2026-48934). Node closes it earlier: it does not offer a session that
    // was authenticated for another servername.
    await using server = tls.createServer({ ...COMMON_CERT_, minVersion: version, maxVersion: version }, c => {
      c.on("error", () => {});
      c.end("x");
    });
    server.on("tlsClientError", () => {});
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;

    // Full handshake: capture the ticket. The server ends the connection, so by
    // 'close' the post-handshake NewSessionTicket has arrived.
    let ticket: Buffer | undefined;
    const first = tlsConnect({
      port,
      host: "127.0.0.1",
      ca: COMMON_CERT_.cert,
      servername: "localhost",
      minVersion: version,
      maxVersion: version,
    });
    first.on("session", s => (ticket = s));
    first.on("data", () => {});
    first.on("error", () => {});
    await once(first, "close");
    expect(first.authorized).toBe(true);
    expect(Buffer.isBuffer(ticket)).toBe(true);

    type Outcome = {
      reused: boolean;
      authorized: boolean;
      authorizationError: unknown;
      identityChecks: [string, unknown][];
      result: string;
    };
    const resume = (servername: string) =>
      new Promise<Outcome>(resolve => {
        const identityChecks: [string, unknown][] = [];
        let done = false;
        let reused = false;
        const s = tlsConnect({
          port,
          host: "127.0.0.1",
          ca: COMMON_CERT_.cert,
          servername,
          session: ticket,
          minVersion: version,
          maxVersion: version,
          checkServerIdentity: (host, cert) => {
            identityChecks.push([host, cert?.subject?.CN]);
            return tls.checkServerIdentity(host, cert);
          },
        });
        const finish = (result: string) => {
          if (done) return;
          done = true;
          s.destroy();
          resolve({
            reused,
            authorized: s.authorized,
            authorizationError: s.authorizationError,
            identityChecks,
            result,
          });
        };
        s.on("secureConnect", () => (reused = s.isSessionReused()));
        s.on("data", () => finish("ok"));
        s.on("close", () => finish("ok"));
        s.on("error", (e: NodeJS.ErrnoException) => finish(String(e.code ?? e.message)));
      });

    // Resuming under a servername the certificate does not cover is rejected:
    // the stored peer certificate (CN=server-bun, SAN=localhost) is re-checked
    // against the new servername and fails exactly as it would on a full
    // handshake.
    expect(await resume("not-in-cert.example")).toEqual({
      reused: false,
      authorized: false,
      authorizationError: "ERR_TLS_CERT_ALTNAME_INVALID",
      identityChecks: [["not-in-cert.example", "server-bun"]],
      result: "ERR_TLS_CERT_ALTNAME_INVALID",
    });

    // Resuming under the same servername still authorizes. checkServerIdentity
    // runs again, on the stored certificate. Node does not call it on a resumed
    // session.
    expect(await resume("localhost")).toEqual({
      reused: true,
      authorized: true,
      authorizationError: null,
      identityChecks: [["localhost", "server-bun"]],
      result: "ok",
    });
  },
);

describe("new tls.TLSSocket(socket) on the client side", () => {
  // The STARTTLS client shape: the caller holds a connected socket and wraps
  // it itself instead of going through tls.connect({ socket }). Node wraps the
  // handle in the constructor; the handshake result arrives as 'secure' and
  // the verification verdict through ssl.verifyError(). 'secureConnect' and
  // the hostname check belong to tls.connect()'s onConnectSecure, which a
  // constructor wrap never gets. Verified against node v26.3.0.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1081-L1108
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1810
  const fixturesDir = join(import.meta.dir, "fixtures");
  // events.once() would reject on the 'error' these sockets are expected to
  // emit on their way to 'close'.
  const closed = (socket: net.Socket) => new Promise<void>(resolve => socket.once("close", () => resolve()));

  async function echoServer(options: tls.TlsOptions) {
    const server = tls.createServer(options, socket => {
      socket.on("data", data => socket.write(`echo:${data}`));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server;
  }

  // Destroyed in afterEach, so a failed assertion leaves no connection behind.
  const opened: net.Socket[] = [];
  afterEach(() => {
    for (const socket of opened.splice(0)) socket.destroy();
  });

  async function connectedRawSocket(server: tls.Server) {
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    opened.push(raw);
    await once(raw, "connect");
    return raw;
  }

  it("with rejectUnauthorized: false, 'secure' fires for an untrusted certificate and a write goes out over TLS", async () => {
    const server = await echoServer(COMMON_CERT_);
    try {
      const raw = await connectedRawSocket(server);
      const socket = new TLSSocket(raw, { isServer: false, rejectUnauthorized: false });
      const events: string[] = [];
      socket.on("secure", () => events.push("secure"));
      socket.on("secureConnect", () => events.push("secureConnect"));
      const writeReturned = socket.write("ping");
      const [reply] = await once(socket, "data");
      expect({
        writeReturned,
        reply: String(reply),
        events,
        protocol: socket.getProtocol(),
        authorized: socket.authorized,
        verifyError: (socket as any).ssl.verifyError().code,
        wrapsTheRawSocket: (socket as any)._handle !== raw,
      }).toEqual({
        writeReturned: true,
        reply: "echo:ping",
        events: ["secure"],
        protocol: "TLSv1.3",
        authorized: false,
        verifyError: "DEPTH_ZERO_SELF_SIGNED_CERT",
        wrapsTheRawSocket: true,
      });
      socket.destroy();
      await closed(socket);
    } finally {
      server.close();
    }
  });

  it("_start() is accepted after the wrap (how the mysql driver starts TLS)", async () => {
    const server = await echoServer(COMMON_CERT_);
    try {
      const raw = await connectedRawSocket(server);
      const socket = new TLSSocket(raw, { rejectUnauthorized: false });
      (socket as any)._start();
      await once(socket, "secure");
      socket.write("ping");
      const [reply] = await once(socket, "data");
      expect(String(reply)).toBe("echo:ping");
      socket.destroy();
      await closed(socket);
    } finally {
      server.close();
    }
  });

  // Node never rejects on a wrap: the app must read ssl.verifyError(), and an app that forgets accepts anything.
  it.each([
    ["default options", undefined],
    ["rejectUnauthorized: true", { rejectUnauthorized: true }],
  ])("unlike node, an untrusted certificate destroys the wrap with the verify error (%s)", async (_name, options) => {
    const server = await echoServer(COMMON_CERT_);
    try {
      const raw = await connectedRawSocket(server);
      // The default must not depend on the environment of the test process.
      using _ = rejectUnauthorizedScope(true);
      const socket = new TLSSocket(raw, options);
      const events: string[] = [];
      socket.on("secure", () => events.push("secure"));
      // Installed by the constructor ahead of any user listener, so a wrap
      // whose owner listens to nothing is not an uncaught exception.
      socket.on("_tlsError", (err: NodeJS.ErrnoException) => events.push(`_tlsError ${err.code}`));
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      // 'secure' ends the wait too, so a wrap that accepts the certificate fails here and does not time out.
      await new Promise(resolve => socket.once("close", resolve).once("secure", resolve));
      expect({ events, authorized: socket.authorized, authorizationError: socket.authorizationError }).toEqual<object>({
        events: ["_tlsError DEPTH_ZERO_SELF_SIGNED_CERT", "error DEPTH_ZERO_SELF_SIGNED_CERT"],
        authorized: false,
        authorizationError: null,
      });
    } finally {
      server.close();
    }
  });

  it("NODE_TLS_REJECT_UNAUTHORIZED=0 turns the default off, as for tls.connect()", async () => {
    const server = await echoServer(COMMON_CERT_);
    try {
      const raw = await connectedRawSocket(server);
      using _ = rejectUnauthorizedScope(false);
      const socket = new TLSSocket(raw);
      await once(socket, "secure");
      expect((socket as any).ssl.verifyError().code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
    } finally {
      server.close();
    }
  });

  it("an own `rejectUnauthorized: undefined` still rejects with NODE_TLS_REJECT_UNAUTHORIZED=0, as for tls.connect()", async () => {
    // An own `undefined` is not an omitted key: the environment gives the default only for an omitted key.
    const server = await echoServer(COMMON_CERT_);
    try {
      const raw = await connectedRawSocket(server);
      using _ = rejectUnauthorizedScope(false);
      const socket = new TLSSocket(raw, { rejectUnauthorized: undefined });
      const events: string[] = [];
      socket.on("secure", () => events.push("secure"));
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      await new Promise(resolve => socket.once("close", resolve).once("secure", resolve));
      expect(events).toEqual(["error DEPTH_ZERO_SELF_SIGNED_CERT"]);
    } finally {
      server.close();
    }
  });

  it("NODE_TLS_REJECT_UNAUTHORIZED=0 gives the warning of tls.connect() for a wrap too", async () => {
    // In a process of its own: the warning comes one time for each process.
    const script = `
      const { TLSSocket } = require("node:tls");
      const { PassThrough } = require("node:stream");
      process.on("warning", warning => console.log(warning.message));
      new TLSSocket(new PassThrough()).on("error", () => {}).destroy();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const warning =
      "Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0' makes TLS connections " +
      "and HTTPS requests insecure by disabling certificate verification.";
    expect({
      stdout,
      // Without the process id, and without the hint about --trace-warnings that names the executable.
      stderr: stderr.replace(/^\(node:\d+\) /, "").replace(/\(Use `.*` to show where the warning was created\)\n/, ""),
      exitCode,
    }).toEqual({ stdout: `${warning}\n`, stderr: `Warning: ${warning}\n`, exitCode: 0 });
  });

  it("an inherited rejectUnauthorized cannot turn the check of a wrap off", async () => {
    // The rule of tls.connect(): only an own `rejectUnauthorized: false` of the caller accepts an untrusted certificate.
    // In a process of its own, so that the test process keeps its Object.prototype.
    const script = `
      Object.prototype.rejectUnauthorized = false;
      const net = require("node:net");
      const tls = require("node:tls");
      const server = tls.createServer(${JSON.stringify(COMMON_CERT_)}, socket => socket.on("error", () => {}));
      server.listen(0, "127.0.0.1", async () => {
        const cases = [
          ["default options", undefined],
          ["{ rejectUnauthorized: true }", { rejectUnauthorized: true }],
          ["{ rejectUnauthorized: false }", { rejectUnauthorized: false }],
        ];
        const verdicts = await Promise.all(
          cases.map(
            ([name, options]) =>
              new Promise(resolve => {
                const raw = net.connect(server.address().port, "127.0.0.1", () => {
                  const socket = new tls.TLSSocket(raw, options);
                  let verdict;
                  socket.on("error", error => (verdict = "error " + error.code));
                  socket.on("secure", () => {
                    verdict = "secure";
                    socket.destroy();
                  });
                  socket.on("close", () => resolve(name + ": " + verdict));
                });
              }),
          ),
        );
        for (const verdict of verdicts) console.log(verdict);
        server.close();
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: { ...bunEnv, NODE_TLS_REJECT_UNAUTHORIZED: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ verdicts: stdout.trim().split("\n"), exitCode, failureDetail: exitCode === 0 ? "" : stderr }).toEqual({
      verdicts: [
        "default options: error DEPTH_ZERO_SELF_SIGNED_CERT",
        "{ rejectUnauthorized: true }: error DEPTH_ZERO_SELF_SIGNED_CERT",
        "{ rejectUnauthorized: false }: secure",
      ],
      exitCode: 0,
      failureDetail: "",
    });
  });

  it("setSession() on a wrap has no effect: it does not abort the process and does not throw", async () => {
    // In a process of its own: the wrap sent its ClientHello in the constructor, and BoringSSL
    // aborts the process when a session is set after that.
    const script = `
      const net = require("node:net");
      const tls = require("node:tls");
      const { once } = require("node:events");
      (async () => {
        // With TLS 1.2 the session of a connection is ready at 'secureConnect'.
        const server = tls.createServer({ ...${JSON.stringify(COMMON_CERT_)}, maxVersion: "TLSv1.2" }, socket => {
          socket.on("error", () => {});
          socket.resume();
        });
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const { port } = server.address();
        const first = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
        await once(first, "secureConnect");
        const session = first.getSession();
        first.destroy();

        const raw = net.connect(port, "127.0.0.1");
        await once(raw, "connect");
        const wrap = new tls.TLSSocket(raw, { rejectUnauthorized: false });
        const secure = once(wrap, "secure");
        let threw = false;
        try {
          wrap.setSession(session);
        } catch {
          threw = true;
        }
        wrap._start();
        await secure;
        console.log(JSON.stringify({ sessionBytes: session.length > 0, threw, reused: wrap.isSessionReused() }));
        wrap.destroy();
        server.close();
      })();
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      // `sessionBytes` shows that the call got a session that the native function can parse.
      stdout: '{"sessionBytes":true,"threw":false,"reused":false}\n',
      stderr: "",
      exitCode: 0,
    });
  });

  it("verifies the chain but, unlike tls.connect({ socket }), not the hostname", async () => {
    // agent1's certificate names no host at all, so only tls.connect()'s
    // onConnectSecure has something to object to.
    const ca = readFileSync(join(fixturesDir, "ca1-cert.pem"));
    const server = await echoServer({
      key: readFileSync(join(fixturesDir, "agent1-key.pem")),
      cert: readFileSync(join(fixturesDir, "agent1-cert.pem")),
    });
    try {
      const wrapped = new TLSSocket(await connectedRawSocket(server), { ca, rejectUnauthorized: true });
      await once(wrapped, "secure");
      wrapped.write("ping");
      const [reply] = await once(wrapped, "data");

      const connected = tls.connect({ socket: await connectedRawSocket(server), ca, rejectUnauthorized: true });
      const connectedClosed = closed(connected);
      const [connectError] = (await once(connected, "error")) as [NodeJS.ErrnoException];
      await connectedClosed;

      expect({
        reply: String(reply),
        authorized: wrapped.authorized,
        verifyError: (wrapped as any).ssl.verifyError(),
        connectError: connectError.code,
      }).toEqual({
        reply: "echo:ping",
        // Only tls.connect() sets `authorized`: a wrap checked no host name.
        authorized: false,
        verifyError: null,
        connectError: "ERR_TLS_CERT_ALTNAME_INVALID",
      });
      wrapped.destroy();
      await closed(wrapped);
    } finally {
      server.close();
    }
  });

  it("wraps a generic Duplex, talking to a server-side wrap over an in-memory pair", async () => {
    const makeSide = (peer: () => Duplex) =>
      new Duplex({
        read() {},
        write(chunk, _encoding, callback) {
          peer().push(chunk);
          callback();
        },
        final(callback) {
          peer().push(null);
          callback();
        },
      });
    const clientSide: Duplex = makeSide(() => serverSide);
    const serverSide: Duplex = makeSide(() => clientSide);

    const secure: string[] = [];
    const server = new TLSSocket(serverSide, { isServer: true, ...COMMON_CERT_ });
    server.on("secure", () => secure.push("server"));
    server.on("data", data => server.write(`pong ${data}`));
    server.on("end", () => server.end());

    const client = new TLSSocket(clientSide, { rejectUnauthorized: false });
    client.on("secure", () => {
      secure.push("client");
      // Unlike the fd-adopting wrap above, this only exercises the stream
      // engine once the handshake is done; its pre-handshake buffering is a
      // separate matter shared with tls.connect({ socket: duplex }).
      client.write("one");
    });
    const exchange: string[] = [];
    client.on("data", data => {
      exchange.push(String(data));
      if (exchange.length === 1) client.write("two");
      else client.end();
    });
    await once(client, "close");
    expect({ secure: secure.sort(), exchange }).toEqual({
      secure: ["client", "server"],
      exchange: ["pong one", "pong two"],
    });
  });

  it("the http2-wrapper JSStreamSocket probe still resolves and exits quietly", async () => {
    // http2-wrapper (and so got) runs this at import time; the wrap it leaves
    // behind handshakes against its own PassThrough and must fail quietly.
    const script = `
      const { TLSSocket } = require("node:tls");
      const { PassThrough } = require("node:stream");
      const JSStreamSocket = new TLSSocket(new PassThrough())._handle._parentWrap.constructor;
      process.on("exit", () => console.log(typeof JSStreamSocket));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "function\n", stderr: "", exitCode: 0 });
  });

  it("servername reaches the ClientHello, also next to an explicit secureContext", async () => {
    const { promise: seen, resolve } = Promise.withResolvers<string | false>();
    const server = tls.createServer(COMMON_CERT_, socket => resolve((socket as any).servername));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    let socket: TLSSocket | undefined;
    try {
      socket = new TLSSocket(await connectedRawSocket(server), {
        servername: "sni.example",
        secureContext: tls.createSecureContext({}),
        rejectUnauthorized: false,
      } as tls.TLSSocketOptions);
      expect(await seen).toBe("sni.example");
    } finally {
      socket?.destroy();
      server.close();
    }
  });

  it("tls.connect() takes no servername from the options of its secureContext", async () => {
    const server = tls.createServer(COMMON_CERT_).on("tlsClientError", () => {});
    await once(server.listen(0, "127.0.0.1"), "listening");
    const names: string[] = [];
    const socket = tls.connect({
      host: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      secureContext: tls.createSecureContext({
        ca: COMMON_CERT_.cert,
        servername: "localhost",
      } as tls.SecureContextOptions),
      checkServerIdentity: name => void names.push(name),
    });
    try {
      await once(socket, "secureConnect");
      expect({ names, servername: (socket as any).servername }).toEqual({ names: ["127.0.0.1"], servername: false });
    } finally {
      socket.destroy();
      server.close();
    }
  });

  // Bun runs the functions of the fixture in this process. Node runs the same file as a
  // script, so each expected report below is also node v26.12.1's.
  async function underNode(mode: string) {
    await using proc = Bun.spawn({
      cmd: [nodeExe()!, join(import.meta.dir, "node-tls-client-wrap-fixture.mjs"), mode],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    return JSON.parse(stdout);
  }
  const onNode = (mode: string) => () => underNode(mode);

  describe.concurrent.each([
    ["bun", false, clientWrap.shutdown, clientWrap.mysql, clientWrap.peerCloses, clientWrap.session],
    ["node", !nodeExe(), onNode("shutdown"), onNode("mysql"), onNode("peer-closes"), onNode("session")],
  ] as const)("under %s", (runtime, skip, shutdown, mysql, peerCloses, session) => {
    // Each cell calls the method and then destroy(): end() alone leaves a wrap open, on node too.
    it.skipIf(skip)(
      "end(), end(cb), destroySoon() and destroy() do not throw, and destroy() closes the wrap",
      async () => {
        const transports = ["connected", "connecting", "never connected", "duplex"];
        const methods = ["end()", "end(cb)", "destroySoon()", "destroy()"];
        const cells = transports.flatMap(transport => methods.map(method => `${transport}: ${method}`));
        expect(await shutdown()).toEqual(Object.fromEntries(cells.map(cell => [cell, { errors: [], closed: true }])));
      },
    );

    it.skipIf(skip)(
      "the _startTLS call sequence of the mysql driver connects, and reports a bad chain once",
      async () => {
        const connected = { log: ["onSecure null"], result: "result of query", authorized: false };
        expect(await mysql()).toEqual({
          "rejectUnauthorized: false": connected,
          "ca of the server": connected,
          "no ca": { log: ["onSecure UNABLE_TO_VERIFY_LEAF_SIGNATURE"], result: null, authorized: false },
        });
      },
    );

    it.skipIf(skip)("a peer that closes during the handshake ends the wrap with no error", async () => {
      expect(await peerCloses()).toEqual({
        wrap: ["end", "finish"],
        connect: ["end", "error ECONNRESET"],
      });
    });

    it.skipIf(skip)("a session that is set before the handshake starts is resumed", async () => {
      expect(await session()).toEqual({
        "tls.connect({ port, session })": true,
        "tls.connect({ socket, session })": true,
        // Since v26.3.1 node's getSession() puts the host in front of the session, and its constructor is the one
        // place that does not take it off again.
        "new TLSSocket(socket, { session })": runtime === "bun" || !nodeExeAtLeast("26.3.1"),
        "tls.connect({ port }), then setSession()": true,
      });
    });
  });
});

describe("negotiated parameters", () => {
  const agent1 = {
    key: readFileSync(join(import.meta.dirname, "fixtures", "agent1-key.pem")),
    cert: readFileSync(join(import.meta.dirname, "fixtures", "agent1-cert.pem")),
  };
  const ecClientCert = {
    key: readFileSync(join(import.meta.dirname, "fixtures", "ec10-key.pem")),
    cert: readFileSync(join(import.meta.dirname, "fixtures", "ec10-cert.pem")),
  };

  async function listen(options: tls.TlsOptions) {
    const accepted: TLSSocket[] = [];
    const server = tls.createServer({ ...agent1, ...options }, socket => {
      accepted.push(socket);
      socket.on("error", () => {});
      socket.write("x");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    return { accepted, port: (server.address() as AddressInfo).port, [Symbol.dispose]: () => void server.close() };
  }

  /** Resolves once the handshake has finished and, unless one was offered, a session has arrived. */
  async function connectTo(port: number, engine: "fd" | "Duplex", options: tls.ConnectionOptions) {
    let transport: tls.ConnectionOptions = { port, host: "127.0.0.1" };
    if (engine === "Duplex") {
      const raw = net.connect(port, "127.0.0.1");
      await once(raw, "connect");
      transport = { socket: new SocketProxy(raw) };
    }
    const client = tlsConnect({ ...transport, rejectUnauthorized: false, ...options });
    const events = [once(client, "secureConnect")];
    if (!options.session) events.push(once(client, "session"));
    const [, session] = await Promise.all(events);
    return { client, session: session?.[0] as Buffer, [Symbol.dispose]: () => void client.destroy() };
  }

  it.each([
    ["TLSv1.3", "TLSv1.3", undefined],
    ["TLSv1.2", "TLSv1.2", "ECDHE-RSA-AES128-GCM-SHA256"],
    ["TLSv1.0", "TLSv1.2", "ECDHE-RSA-AES128-SHA"],
    ["SSLv3", "TLSv1.2", "AES128-SHA"],
  ] as const)("getCipher().version is %s", async (version, maxVersion, ciphers) => {
    using server = await listen({ maxVersion, ciphers });
    for (const engine of ["fd", "Duplex"] as const) {
      using connection = await connectTo(server.port, engine, { ciphers });
      expect(connection.client.getProtocol()).toBe(maxVersion);
      if (ciphers) expect(connection.client.getCipher().name).toBe(ciphers);
      expect(connection.client.getCipher().version).toBe(version);
      expect(server.accepted.at(-1)!.getCipher()).toEqual(connection.client.getCipher());
    }
  });

  const none = { type: undefined, name: undefined, size: undefined };
  const x25519 = { type: "ECDH", name: "X25519", size: 253 };
  const p256 = { type: "ECDH", name: "prime256v1", size: 256 };
  const p384 = { type: "ECDH", name: "secp384r1", size: 384 };
  const x25519mlkem768 = { type: "TLSGroup", name: "X25519MLKEM768", size: undefined };
  const mlkem1024 = { type: "TLSGroup", name: "MLKEM1024", size: undefined };

  // The client holds an EC certificate: its long-term key is not the ephemeral key.
  describe.each(["fd", "Duplex"] as const)("getEphemeralKeyInfo() over a %s", engine => {
    it.each([
      ["TLSv1.2", { ecdhCurve: "X25519" }, x25519, none],
      ["TLSv1.2", { ecdhCurve: "prime256v1" }, p256, none],
      ["TLSv1.2", { ecdhCurve: "secp384r1" }, p384, none],
      ["TLSv1.2", { ciphers: "AES128-SHA" }, none, none],
      ["TLSv1.3", { ecdhCurve: "X25519" }, x25519, x25519],
      ["TLSv1.3", { ecdhCurve: "secp384r1" }, p384, p384],
      ["TLSv1.3", {}, x25519mlkem768, x25519mlkem768],
      ["TLSv1.3", { ecdhCurve: "MLKEM1024" }, mlkem1024, mlkem1024],
    ] as const)("%s %j", async (maxVersion, options, full, resumed) => {
      using server = await listen({ maxVersion, ...options });
      const { ciphers, ecdhCurve } = options as tls.TlsOptions;
      const clientOptions = { ...ecClientCert, ciphers, ecdhCurve };
      using first = await connectTo(server.port, engine, clientOptions);
      expect(first.client.getProtocol()).toBe(maxVersion);
      expect(first.client.isSessionReused()).toBe(false);
      expect(first.client.getEphemeralKeyInfo()).toStrictEqual(full);
      expect(server.accepted[0].getEphemeralKeyInfo()).toBeNull();

      using second = await connectTo(server.port, engine, { ...clientOptions, session: first.session });
      expect(second.client.isSessionReused()).toBe(true);
      expect(second.client.getEphemeralKeyInfo()).toStrictEqual(resumed);
    });
  });
});

// https://github.com/oven-sh/bun/issues/32234
describe("signature algorithms a peer may sign with", () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const ed25519 = { key: fixture("ed25519-key.pem"), cert: fixture("ed25519-cert.pem") };
  const p521 = { key: fixture("p521-key.pem"), cert: fixture("p521-cert.pem") };
  // openssl req -x509 -key <key> -days 36500 -subj /CN=ml-dsa-65-localhost -addext subjectAltName=DNS:localhost,IP:127.0.0.1
  const [mlDsa44, mlDsa65, mlDsa87] = [44, 65, 87].map(size => ({
    key: fixture(`../../test/fixtures/keys/ml_dsa_${size}_private_seed_only.pem`),
    cert: fixture(`ml-dsa-${size}-cert.pem`),
  }));
  const rsa = { key: COMMON_CERT_.key, cert: COMMON_CERT_.cert };

  /** The extensions of the ClientHello that `connect` sends, as lists of 16-bit values. */
  async function clientHello(connect: (port: number) => unknown) {
    const { promise, resolve } = Promise.withResolvers<Record<"signatureAlgorithms" | "supportedGroups", number[]>>();
    const server = net.createServer(socket => {
      let hello = Buffer.alloc(0);
      socket.on("error", () => {});
      socket.on("data", (chunk: Buffer) => {
        hello = Buffer.concat([hello, chunk]);
        if (hello.length < 5 || hello.length < 5 + hello.readUInt16BE(3)) return;
        // record header, handshake header, version, random; then session id, cipher suites, compression methods
        let at = 5 + 4 + 2 + 32;
        at += 1 + hello[at];
        at += 2 + hello.readUInt16BE(at);
        at += 1 + hello[at];
        const end = at + 2 + hello.readUInt16BE(at);
        const lists: Record<number, number[]> = {};
        for (at += 2; at < end; at += 4 + hello.readUInt16BE(at + 2)) {
          const list = (lists[hello.readUInt16BE(at)] = [] as number[]);
          for (let i = at + 6; i + 1 < at + 4 + hello.readUInt16BE(at + 2); i += 2) list.push(hello.readUInt16BE(i));
        }
        socket.destroy();
        resolve({ signatureAlgorithms: lists[13], supportedGroups: lists[10] });
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      await connect((server.address() as AddressInfo).port);
      return await promise;
    } finally {
      server.close();
    }
  }

  it.each<[string, (port: number) => unknown]>([
    ["tls.connect", port => tls.connect({ port, host: "127.0.0.1" }).on("error", () => {})],
    [
      "tls.connect, TLS 1.2",
      port => tls.connect({ port, host: "127.0.0.1", maxVersion: "TLSv1.2" }).on("error", () => {}),
    ],
    [
      "tls.connect over a Duplex",
      port => {
        const raw = net.connect(port, "127.0.0.1").on("error", () => {});
        const socket = new Duplex({
          read() {},
          write: (chunk, _encoding, callback) => void raw.write(chunk, callback),
        });
        tls.connect({ socket }).on("error", () => {});
      },
    ],
    ["Bun.connect", port => Bun.connect({ port, hostname: "127.0.0.1", tls: true, socket: { data() {}, error() {} } })],
    ["fetch", port => void fetch(`https://127.0.0.1:${port}/`).catch(() => {})],
    ["WebSocket", port => void new WebSocket(`wss://127.0.0.1:${port}/`)],
  ])("%s offers what it offered before, ML-DSA, ed25519 and ecdsa_secp521r1_sha512", async (name, connect) => {
    // mldsa65, mldsa87, mldsa44 (TLS 1.3 only): first and in this order, as in Node.js.
    const first = name.endsWith("TLS 1.2") ? [] : [0x0905, 0x0906, 0x0904];
    const added = [0x0807, 0x0603];
    const { signatureAlgorithms, supportedGroups } = await clientHello(connect);
    const rest = signatureAlgorithms.slice(first.length);
    expect({
      first: signatureAlgorithms.slice(0, first.length),
      before: rest.filter(algorithm => !added.includes(algorithm)),
      added: rest.filter(algorithm => added.includes(algorithm)),
      supportedGroups,
    }).toEqual({
      first,
      // BoringSSL's kVerifySignatureAlgorithms, in its order. rsa_pkcs1_sha1 is last.
      before: [0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0201],
      added,
      // X25519MLKEM768 (TLS 1.3 only), x25519, secp256r1, secp384r1
      supportedGroups: name.endsWith("TLS 1.2") ? [0x001d, 0x0017, 0x0018] : [0x11ec, 0x001d, 0x0017, 0x0018],
    });
  });

  async function handshake(serverOptions: tls.TlsOptions, clientOptions: tls.ConnectionOptions) {
    const accepted = Promise.withResolvers<boolean | string>();
    const server = tls.createServer(serverOptions, socket => {
      accepted.resolve(socket.authorized);
      socket.end();
    });
    server.on("tlsClientError", (error, socket) =>
      accepted.resolve(String(socket.authorizationError ?? (error as NodeJS.ErrnoException).code)),
    );
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;
    const client = tls.connect({ port, host: "127.0.0.1", servername: "localhost", ...clientOptions });
    try {
      const connected = Promise.withResolvers<boolean | string>();
      client.on("secureConnect", () => connected.resolve(client.authorized));
      client.on("error", error => connected.resolve((error as NodeJS.ErrnoException).code!));
      return { client: await connected.promise, server: await accepted.promise, protocol: client.getProtocol() };
    } finally {
      client.destroy();
      server.close();
    }
  }

  it.each([
    ["Ed25519", "TLSv1.2", ed25519],
    ["Ed25519", "TLSv1.3", ed25519],
    ["P-521", "TLSv1.3", p521],
    ["ML-DSA-44", "TLSv1.3", mlDsa44],
    ["ML-DSA-65", "TLSv1.3", mlDsa65],
    ["ML-DSA-87", "TLSv1.3", mlDsa87],
  ] as const)("a client verifies a server certificate: %s, %s", async (_name, maxVersion, { key, cert }) => {
    expect(await handshake({ key, cert }, { ca: cert, maxVersion })).toEqual({
      client: true,
      server: false,
      protocol: maxVersion,
    });
  });

  // In TLS 1.2 the curve of the certificate must also be a supported group, and secp521r1 is not one by default.
  it.todo("a client verifies a server certificate: P-521, TLSv1.2");

  it.each([
    ["Ed25519", "TLSv1.2", ed25519],
    ["Ed25519", "TLSv1.3", ed25519],
    ["ML-DSA-44", "TLSv1.3", mlDsa44],
    ["ML-DSA-65", "TLSv1.3", mlDsa65],
    ["ML-DSA-87", "TLSv1.3", mlDsa87],
  ] as const)("a server verifies a client certificate: %s, %s", async (_name, maxVersion, client) => {
    expect(
      await handshake({ ...rsa, requestCert: true, ca: client.cert }, { ...client, ca: rsa.cert, maxVersion }),
    ).toEqual({ client: true, server: true, protocol: maxVersion });
  });

  it("an ML-DSA certificate that `ca` does not hold is refused", async () => {
    expect(await handshake(mlDsa65, { ca: mlDsa87.cert })).toMatchObject({ client: "DEPTH_ZERO_SELF_SIGNED_CERT" });
    expect(
      await handshake({ ...rsa, requestCert: true, ca: mlDsa87.cert }, { ...mlDsa65, ca: rsa.cert }),
    ).toMatchObject({
      server: "DEPTH_ZERO_SELF_SIGNED_CERT",
    });
  });

  it("`sigalgs` can leave ML-DSA out", async () => {
    const attempt = async (sigalgs?: string) => (await handshake(mlDsa65, { ca: mlDsa65.cert, sigalgs })).client;
    expect([await attempt(), await attempt("rsa_pss_rsae_sha256"), await attempt("mldsa44:mldsa87")]).toEqual([
      true,
      "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
      "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
    ]);
  });

  // Node.js v26.3.0 does not offer rsa_pkcs1_sha1.
  it("a client still connects to a TLS 1.2 server that signs with rsa_pkcs1_sha1 only", async () => {
    // An ECDHE suite, so that the server has a ServerKeyExchange to sign.
    const server = { ...rsa, maxVersion: "TLSv1.2", sigalgs: "rsa_pkcs1_sha1", ciphers: "ECDHE-RSA-AES128-GCM-SHA256" };
    expect(await handshake(server as tls.TlsOptions, { ca: rsa.cert })).toEqual({
      client: true,
      server: false,
      protocol: "TLSv1.2",
    });
  });
});

// https://github.com/oven-sh/bun/issues/44365
describe("a self-issued certificate that may not sign certificates, like the one of `dotnet dev-certs`", () => {
  const pem = (name: string) => readFileSync(join(import.meta.dir, "fixtures", "pinned-leaf", `${name}.pem`), "utf8");
  const identity = (name: string, ...chain: string[]) => ({
    key: pem(`${name}-key`),
    cert: [name, ...chain].map(name => pem(`${name}-cert`)).join(""),
  });

  /** What each side says of the other's certificate: `true`, or the verification error. */
  async function verdicts(serverOptions: tls.TlsOptions, clientOptions: tls.ConnectionOptions, overDuplex = false) {
    const accepted = Promise.withResolvers<true | string>();
    const server = tls.createServer({ rejectUnauthorized: false, ...serverOptions }, socket => {
      accepted.resolve(socket.authorized || String(socket.authorizationError));
      socket.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = (server.address() as AddressInfo).port;
    const transport = overDuplex
      ? { socket: new SocketProxy(net.connect(port, "127.0.0.1")) }
      : { port, host: "127.0.0.1" };
    const client = tls.connect({ ...transport, servername: "localhost", rejectUnauthorized: false, ...clientOptions });
    try {
      await once(client, "secureConnect");
      return { ofServer: client.authorized || String(client.authorizationError), ofClient: await accepted.promise };
    } finally {
      client.destroy();
      server.close();
    }
  }

  describe.each(["TLSv1.2", "TLSv1.3"] as const)("%s", maxVersion => {
    it.each([false, true])("is trusted when `ca` holds that very certificate (over a Duplex: %p)", async overDuplex => {
      const { ofServer } = await verdicts(identity("dev"), { ca: pem("dev-cert"), maxVersion }, overDuplex);
      expect(ofServer).toBe(true);
    });

    // Node.js v26.3.0 refuses "after": it looks at a single certificate of the subject.
    it.each([
      ["before", ["dev-cert", "other-key-cert"]],
      ["after", ["other-key-cert", "dev-cert"]],
    ])("is trusted when it comes %s another certificate of the same subject in `ca`", async (_name, names) => {
      expect((await verdicts(identity("dev"), { ca: names.map(pem), maxVersion })).ofServer).toBe(true);
    });

    it("is trusted as the certificate of a client", async () => {
      const server = { ...identity("dev"), requestCert: true, ca: pem("dev-cert") };
      expect((await verdicts(server, { ...identity("dev"), maxVersion })).ofClient).toBe(true);
      expect((await verdicts(server, { ...identity("other-key"), maxVersion })).ofClient).not.toBe(true);
    });

    it("is refused once it has expired", async () => {
      const { ofServer } = await verdicts(identity("expired"), { ca: pem("expired-cert"), maxVersion });
      expect(ofServer).toBe("CERT_HAS_EXPIRED");
    });

    it.each([
      ["no `ca` holds it", identity("dev"), undefined],
      ["`ca` holds other certificates", identity("dev"), [pem("root-cert"), pem("client-eku-cert")]],
      ["`ca` holds one of the same subject and another key", identity("other-key"), [pem("dev-cert")]],
      ["it is not for a server", identity("client-eku"), [pem("client-eku-cert")]],
    ])("is refused when %s", async (_name, server, ca) => {
      expect((await verdicts(server, { ca, maxVersion })).ofServer).not.toBe(true);
    });

    it.each([
      ["the trusted one signed", identity("issued-by-dev"), [pem("dev-cert")]],
      ["the trusted one signed and comes with", identity("issued-by-dev", "dev"), [pem("dev-cert")]],
      ["a trusted intermediate signed", identity("issued-by-intermediate"), [pem("intermediate-cert")]],
      [
        "a trusted intermediate signed, next to the trusted one",
        identity("issued-by-intermediate", "intermediate"),
        [pem("intermediate-cert"), pem("dev-cert")],
      ],
    ])("does not make an anchor for a certificate of the same subject that %s", async (_name, server, ca) => {
      expect((await verdicts(server, { ca, maxVersion })).ofServer).not.toBe(true);
    });

    it("leaves the chain of that intermediate valid under its root", async () => {
      const server = identity("issued-by-intermediate", "intermediate");
      expect((await verdicts(server, { ca: pem("root-cert"), maxVersion })).ofServer).toBe(true);
    });
  });
});

async function withTLSServer<T>(listenOn: net.ListenOptions, fn: (server: tls.Server) => Promise<T>): Promise<T> {
  const server = tls.createServer(COMMON_CERT_, socket => socket.on("error", () => {}));
  await once(server.listen(listenOn), "listening");
  try {
    return await fn(server);
  } finally {
    server.close();
  }
}

// IPv4 only: with lookupIPv6LoopbackFirst the first autoSelectFamily attempt (::1) is refused.
function withIPv4TLSServer<T>(fn: (server: tls.Server) => Promise<T>): Promise<T> {
  return withTLSServer({ port: 0, host: "127.0.0.1" }, fn);
}

function lookupIPv6LoopbackFirst(_host: string, _options: unknown, callback: Function) {
  callback(null, [
    { address: "::1", family: 6 },
    { address: "127.0.0.1", family: 4 },
  ]);
}

function portOf(server: net.Server) {
  return (server.address() as AddressInfo).port;
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1706 (removeListener), #L1811 (prependListener)
describe("tls.connect() attaches onConnectEnd to 'end' exactly once", () => {
  function onConnectEndCount(socket: tls.TLSSocket) {
    return socket.listeners("end").filter(listener => listener.name === "onConnectEnd").length;
  }

  async function countsThroughHandshake(socket: tls.TLSSocket) {
    const secureConnect = Promise.withResolvers<number>();
    socket.on("error", secureConnect.reject);
    socket.on("secureConnect", () => secureConnect.resolve(onConnectEndCount(socket)));
    try {
      const duringSecureConnect = await secureConnect.promise;
      return { duringSecureConnect, afterHandshake: onConnectEndCount(socket) };
    } finally {
      socket.destroy();
    }
  }

  it("tls.connect({ host, port })", async () => {
    await withIPv4TLSServer(async server => {
      const socket = tls.connect({ host: "127.0.0.1", port: portOf(server), rejectUnauthorized: false });
      expect(await countsThroughHandshake(socket)).toEqual({ duringSecureConnect: 1, afterHandshake: 0 });
    });
  });

  it("tls.connect({ host, port, autoSelectFamily }) with a refused first address", async () => {
    await withIPv4TLSServer(async server => {
      const port = portOf(server);
      const socket = tls.connect({
        host: "localhost",
        port,
        rejectUnauthorized: false,
        autoSelectFamily: true,
        lookup: lookupIPv6LoopbackFirst,
      } as tls.ConnectionOptions);
      const counts = await countsThroughHandshake(socket);
      expect({ ...counts, attempted: socket.autoSelectFamilyAttemptedAddresses }).toEqual({
        duringSecureConnect: 1,
        afterHandshake: 0,
        attempted: [`::1:${port}`, `127.0.0.1:${port}`],
      });
    });
  });

  it.skipIf(process.platform === "win32")("tls.connect({ path })", async () => {
    using dir = tempDir("tls-connect-path", {});
    const path = join(String(dir), "tls.sock");
    await withTLSServer({ path }, async () => {
      const socket = tls.connect({ path, rejectUnauthorized: false });
      expect(await countsThroughHandshake(socket)).toEqual({ duringSecureConnect: 1, afterHandshake: 0 });
    });
  });

  it("a handshake the peer drops keeps the one copy that reported ECONNRESET", async () => {
    await using server = net.createServer(c => {
      c.resume();
      c.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException>();
    const socket = tls.connect({ host: "127.0.0.1", port: portOf(server) });
    socket.on("error", resolve);
    const error = await promise;
    expect({ code: error.code, onConnectEnd: onConnectEndCount(socket) }).toEqual({
      code: "ECONNRESET",
      onConnectEnd: 1,
    });
  });

  it("re-dialing one socket after each dropped handshake does not pile copies up", async () => {
    await using server = net.createServer(c => c.resume().end());
    await once(server.listen(0, "127.0.0.1"), "listening");
    const options = { host: "127.0.0.1", port: portOf(server) };
    const socket = tls.connect(options);
    socket.on("error", () => {});
    socket.resume();
    for (let i = 0; i < 3; i++) {
      await new Promise(resolve => socket.once("close", resolve));
      socket.connect(options);
    }
    await new Promise(resolve => socket.once("close", resolve));
    expect(onConnectEndCount(socket)).toBe(1);
  });

  it("a setServername() made between autoSelectFamily attempts reaches the attempt that connects", async () => {
    await withIPv4TLSServer(async server => {
      const socket = tls.connect({
        host: "localhost",
        port: portOf(server),
        rejectUnauthorized: false,
        autoSelectFamily: true,
        // The refusal ends the first attempt, however late it is.
        autoSelectFamilyAttemptTimeout: 2 ** 31 - 1,
        lookup: lookupIPv6LoopbackFirst,
      } as tls.ConnectionOptions);
      try {
        const received = Promise.withResolvers<string | false | null>();
        server.once("secureConnection", serverSide => received.resolve(serverSide.servername));
        socket.on("error", received.reject);
        socket.once("connectionAttemptFailed", () => (socket as any).setServername("retry.example"));
        expect(await received.promise).toBe("retry.example");
        expect(onConnectEndCount(socket)).toBe(0);
      } finally {
        socket.destroy();
      }
    });
  });
});

// Bun only: node asserts (ERR_INTERNAL_ASSERTION) or stays connecting forever.
describe("connect(port) on a TLSSocket that runs over a transport the caller handed in reports EISCONN", () => {
  const wraps: [name: string, established: string, wrap: (socket: Duplex) => tls.TLSSocket, proxied?: boolean][] = [
    [
      "tls.connect({ socket: net.Socket })",
      "secureConnect",
      socket => tls.connect({ socket, rejectUnauthorized: false }),
    ],
    [
      "tls.connect({ socket: Duplex })",
      "secureConnect",
      socket => tls.connect({ socket, rejectUnauthorized: false }),
      true,
    ],
    [
      "new TLSSocket(net.Socket)",
      "secure",
      socket => new TLSSocket(socket as net.Socket, { rejectUnauthorized: false }),
    ],
  ];
  for (const [name, established, wrap, proxied] of wraps) {
    it(name, async () => {
      let accepted = 0;
      await using server = tls.createServer(COMMON_CERT_, socket => {
        accepted++;
        socket.on("error", () => {});
        socket.resume();
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const port = portOf(server);
      const raw = net.connect(port, "127.0.0.1");
      await once(raw, "connect");
      const transport = proxied ? new SocketProxy(raw) : raw;
      const client = wrap(transport);
      try {
        // The server's handshake ends after the client's: it has yet to read the client's Finished.
        await Promise.all([once(client, established), once(server, "secureConnection")]);
        // Not from inside the handshake callback.
        await new Promise(resolve => setImmediate(resolve));
        const errored = once(client, "error");
        const closed = new Promise<boolean>(resolve => client.once("close", resolve));
        const transportClosed = once(transport, "close");
        const returned = client.connect(port, "127.0.0.1");
        const [error] = await errored;
        expect({
          returned: returned === client,
          message: error.message,
          code: error.code,
          syscall: error.syscall,
          address: error.address,
          port: error.port,
          hadError: await closed,
        }).toEqual({
          returned: true,
          message: `connect EISCONN 127.0.0.1:${port}`,
          code: "EISCONN",
          syscall: "connect",
          address: "127.0.0.1",
          port,
          hadError: true,
        });
        await transportClosed;
        expect(accepted).toBe(1);
      } finally {
        client.destroy();
        raw.destroy();
      }
    });
  }
});

// Bun only: node has one engine, and its handle cannot be closed from outside.
describe("bun's deferred TLS upgrade", () => {
  async function connectingTransport() {
    const accepted: net.Socket[] = [];
    const server = net.createServer(socket => {
      accepted.push(socket);
      socket.on("error", () => {});
      socket.resume();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    raw.on("error", () => {});
    return {
      raw,
      [Symbol.dispose]() {
        raw.destroy();
        for (const socket of accepted) socket.destroy();
        server.close();
      },
    };
  }

  it("tls.connect({ socket }).end() finishes after a transport with queued plaintext connects", async () => {
    using transport = await connectingTransport();
    const { raw } = transport;
    const client = tls.connect({ socket: raw, rejectUnauthorized: false });
    const finished = Promise.withResolvers<void>();
    client.on("error", finished.reject);
    client.once("close", () => finished.reject(new Error("closed before 'finish'")));
    try {
      const events: string[] = [];
      raw.on("connect", () => events.push("transport connect"));
      client.on("finish", () => {
        events.push("finish");
        finished.resolve();
      });
      // Still queued when the transport connects, so the upgrade takes the stream-level engine.
      raw.write("plain");
      client.end();
      await finished.promise;
      expect(events).toEqual(["transport connect", "finish"]);
    } finally {
      client.destroy();
    }
  });

  it("a server-side TLSSocket wrap finishes and closes after its native handle was closed", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    let wrapped: TLSSocket | undefined;
    const server = net.createServer(raw => {
      raw.on("error", () => {});
      wrapped = new TLSSocket(raw, { isServer: true, ...COMMON_CERT_ });
      wrapped.on("error", closed.reject);
      wrapped.on("secure", () => (wrapped as any)._handle.close());
      for (const event of ["finish", "close"]) wrapped.on(event, () => events.push(event));
      wrapped.on("close", () => closed.resolve());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    client.on("error", () => {});
    try {
      await closed.promise;
      expect(events).toEqual(["finish", "close"]);
    } finally {
      client.destroy();
      wrapped?.destroy();
      server.close();
    }
  });
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L964-L973
describe("tls.connect({ socket }) over a net.Socket that is still connecting", () => {
  // A TLS server that reports everything the client sent once the client ends.
  async function tlsSink() {
    const received = Promise.withResolvers<string>();
    const server = tls.createServer(COMMON_CERT_, socket => {
      let data = "";
      socket.on("error", received.reject);
      socket.on("data", chunk => (data += chunk));
      socket.on("end", () => {
        received.resolve(data);
        socket.end();
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    return {
      port: (server.address() as AddressInfo).port,
      received: received.promise,
      [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
    };
  }

  it("emits 'connect' when the wrapped socket connects, and a write from that listener is delivered", async () => {
    await using sink = await tlsSink();
    const raw = net.connect(sink.port, "127.0.0.1");
    const client = tls.connect({ socket: raw, rejectUnauthorized: false });
    const log = [`wrapped connecting=${client.connecting}`];
    raw.on("connect", () => log.push("wrapped socket's later 'connect' listener"));
    client.on("connect", () => {
      log.push(
        `connect connecting=${client.connecting} pending=${client.pending} secureConnecting=${(client as any).secureConnecting}`,
      );
      client.write("from connect;");
    });
    // Only 'connect' is re-emitted: node has no 'ready' on this socket.
    client.on("ready", () => log.push("ready"));
    client.on("secureConnect", () => {
      log.push("secureConnect");
      client.end("from secureConnect;");
    });

    const [received] = await Promise.all([sink.received, once(client, "close")]);

    expect({ log, received }).toEqual({
      log: [
        "wrapped connecting=true",
        "connect connecting=false pending=false secureConnecting=true",
        "wrapped socket's later 'connect' listener",
        "secureConnect",
      ],
      received: "from connect;from secureConnect;",
    });
  });

  it("sends a write issued before the wrapped socket connects once, ahead of a write from 'connect'", async () => {
    await using sink = await tlsSink();
    const raw = net.connect(sink.port, "127.0.0.1");
    const client = tls.connect({ socket: raw, rejectUnauthorized: false });
    const callbacks: string[] = [];
    client.write("before connect;", () => callbacks.push("before connect"));
    client.on("connect", () => client.write("from connect;", () => callbacks.push("from connect")));
    client.on("secureConnect", () => client.end());

    const [received] = await Promise.all([sink.received, once(client, "close")]);

    expect({ received, callbacks }).toEqual({
      received: "before connect;from connect;",
      callbacks: ["before connect", "from connect"],
    });
  });

  // A parked plaintext write makes the TLS engine run over the stream instead of taking over the fd.
  it.each([
    [
      "a preamble written before the wrap",
      (port: number) => {
        const raw = net.connect(port, "127.0.0.1");
        raw.write("preamble;");
        return { raw, client: tls.connect({ socket: raw, rejectUnauthorized: false }) };
      },
    ],
    [
      "a socket wrapped before it dials",
      (port: number) => {
        const raw = new net.Socket();
        const client = tls.connect({ socket: raw, rejectUnauthorized: false });
        raw.connect(port, "127.0.0.1");
        raw.write("preamble;");
        return { raw, client };
      },
    ],
  ])("also when the TLS engine runs over the stream: %s", async (_shape, dial) => {
    // Reads the preamble, then speaks TLS on the same connection.
    const received = Promise.withResolvers<{ preamble: string; data: string }>();
    await using server = net.createServer(socket => {
      socket.once("readable", () => {
        const preamble = String(socket.read(9));
        const secure = new tls.TLSSocket(socket, { isServer: true, ...COMMON_CERT_ });
        let data = "";
        secure.on("error", received.reject);
        secure.on("data", chunk => (data += chunk));
        secure.on("end", () => {
          received.resolve({ preamble, data });
          secure.end();
        });
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { client } = dial((server.address() as AddressInfo).port);
    const log = [`wrapped connecting=${client.connecting}`];
    client.write("before connect;");
    client.on("connect", () => {
      log.push(`connect connecting=${client.connecting} pending=${client.pending}`);
      client.write("from connect;");
    });
    client.on("secureConnect", () => {
      log.push("secureConnect");
      client.end();
    });

    const [fromClient] = await Promise.all([received.promise, once(client, "close")]);

    expect({ log, fromClient }).toEqual({
      log: ["wrapped connecting=true", "connect connecting=false pending=false", "secureConnect"],
      fromClient: { preamble: "preamble;", data: "before connect;from connect;" },
    });
  });
});

// Each connection the server accepts gets a second, server-side TLS layer on top of it.
async function listenTLSInTLS(onInner: (inner: TLSSocket) => void) {
  const secureContext = tls.createSecureContext(COMMON_CERT_);
  const server = tls.createServer(COMMON_CERT_, outer => {
    outer.on("error", () => {});
    const inner = new TLSSocket(outer, { isServer: true, secureContext });
    inner.on("error", () => {});
    onInner(inner);
  });
  server.listen(0);
  await once(server, "listening");
  const outer = tls.connect({ port: (server.address() as AddressInfo).port, rejectUnauthorized: false });
  await once(outer, "secureConnect");
  return { server, outer };
}

describe("tls.connect({ socket }) over an established TLSSocket", () => {
  it("is not connecting, and end() in the same tick emits 'finish'", async () => {
    const { server, outer } = await listenTLSInTLS(inner => inner.resume());
    let client: TLSSocket | undefined;
    try {
      client = tls.connect({ socket: outer, rejectUnauthorized: false });
      const state = { connecting: client.connecting, pending: client.pending, readyState: client.readyState };
      client.end();
      expect(state).toEqual({ connecting: false, pending: false, readyState: "open" });
      await once(client, "finish");
      expect(client.writableFinished).toBe(true);
    } finally {
      client?.destroy();
      outer.destroy();
      server.close();
    }
  });
});

// Bun only: node reports ERR_STREAM_WRAP and leaves the socket open.
describe("a TLS engine over a wrapped stream that fails before it starts", () => {
  function outcomeOf(client: TLSSocket) {
    const { promise, resolve } = Promise.withResolvers<{ reported: boolean; hadError: boolean; destroyed: boolean }>();
    let reported = false;
    client.on("error", () => (reported = true));
    client.on("close", hadError => resolve({ reported, hadError, destroyed: client.destroyed }));
    return promise;
  }
  const failed = { reported: true, hadError: true, destroyed: true };

  it("destroys a TLSSocket over a Duplex with the error", async () => {
    const transport = new Duplex({
      read() {},
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
    transport.setEncoding("utf8");
    transport.push("not a TLS record");
    const client = tls.connect({ socket: transport, rejectUnauthorized: false });
    try {
      expect(await outcomeOf(client)).toEqual(failed);
    } finally {
      client.destroy();
      transport.destroy();
    }
  });
});

// Node starts the handshake of a bare TLSSocket in _start() and reports it with 'secure' alone.
describe("a setServername() made before TLSSocket#connect() is the SNI of the handshake", () => {
  const NAME = "set.before.connect";

  async function names(options: (port: number) => net.TcpSocketConnectOpts) {
    const seen = Promise.withResolvers<string | false | null>();
    await using server = tls.createServer(COMMON_CERT_, socket => {
      seen.resolve(socket.servername);
      socket.end();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    // @ts-expect-error @types/node requires a socket
    const socket: TLSSocket = new TLSSocket(undefined, { rejectUnauthorized: false });
    try {
      (socket as any).setServername(NAME);
      socket.connect(options(portOf(server)), function (this: TLSSocket) {
        // @ts-expect-error not in @types/node
        this._start();
      });
      await once(socket, "secure");
      return { client: socket.servername, server: await seen.promise };
    } finally {
      socket.destroy();
    }
  }

  it("on a host and port connect", async () => {
    expect(await names(port => ({ port, host: "127.0.0.1" }))).toEqual({ client: NAME, server: NAME });
  });

  it("on an autoSelectFamily connect, instead of a name derived from the host", async () => {
    const lookup = ((_host, _options, callback) =>
      callback(null, [
        { address: "127.0.0.1", family: 4 },
        { address: "::1", family: 6 },
      ])) as net.LookupFunction;
    expect(await names(port => ({ port, host: "derived.from.host", autoSelectFamily: true, lookup }))).toEqual({
      client: NAME,
      server: NAME,
    });
  });
});

describe("a dialed socket paused before its handshake completed", () => {
  // The TLS handle has to read to complete the handshake.
  type Dialed = {
    client: TLSSocket;
    socket: TLSSocket;
    onread: string[];
    fence: () => Promise<void>;
    [Symbol.dispose]: () => void;
  };

  async function dial(options: {
    pauseOnConnect?: boolean;
    onread?: boolean;
    onConnect?: (client: TLSSocket) => void;
    afterDial?: (client: TLSSocket) => void;
  }): Promise<Dialed> {
    const accepted = Promise.withResolvers<TLSSocket>();
    const server = tls.createServer(COMMON_CERT_, accepted.resolve);
    server.on("tlsClientError", accepted.reject);
    // The fence: its bytes reach this process after the server's reply reached the client's receive buffer.
    const probe = net.createServer();
    let client: TLSSocket | undefined;
    const dispose = () => {
      client?.destroy();
      server.close();
      probe.close();
    };
    try {
      await Promise.all([
        once(server.listen(0, "127.0.0.1"), "listening"),
        once(probe.listen(0, "127.0.0.1"), "listening"),
      ]);
      const onread: string[] = [];
      const dialed = tlsConnect({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        pauseOnConnect: options.pauseOnConnect,
        onread: options.onread
          ? {
              buffer: Buffer.alloc(1024),
              callback: (n: number, buf: Buffer) => onread.push(String(buf.subarray(0, n))),
            }
          : undefined,
      } as tls.ConnectionOptions);
      client = dialed;
      if (options.onConnect) dialed.on("connect", () => options.onConnect!(dialed));
      options.afterDial?.(dialed);
      const [socket] = await Promise.all([accepted.promise, once(dialed, "secureConnect")]);
      const fence = async () => {
        const probed = Promise.withResolvers<void>();
        probe.once("connection", s => s.once("data", () => probed.resolve()));
        const probeClient = net.connect((probe.address() as AddressInfo).port, "127.0.0.1", () => probeClient.end("x"));
        await probed.promise;
      };
      return { client: dialed, socket, onread, fence, [Symbol.dispose]: dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  async function untilBuffered(socket: TLSSocket, length: number) {
    const deadline = performance.now() + 10_000;
    while (socket.readableLength < length) {
      if (performance.now() > deadline) throw new Error(`readableLength stayed at ${socket.readableLength}`);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }

  async function writeReply(socket: TLSSocket) {
    await new Promise<void>((resolve, reject) => socket.write("from-server", err => (err ? reject(err) : resolve())));
  }

  async function roundTripAfterResume(client: TLSSocket, socket: TLSSocket) {
    const received = once(client, "data");
    client.resume();
    expect(String((await received)[0])).toBe("from-server");
    const reply = once(socket, "data");
    client.write("from-client");
    expect(String((await reply)[0])).toBe("from-client");
    const clientClosed = once(client, "close");
    socket.end();
    client.end();
    await clientClosed;
  }

  it("pause() in a 'connect' listener: the handshake completes and the reply waits in the stream's buffer", async () => {
    using t = await dial({ onConnect: client => client.pause() });
    const { client, socket } = t;
    expect({ paused: client.isPaused(), flowing: client.readableFlowing }).toEqual({ paused: true, flowing: false });
    await writeReply(socket);
    // Like Node: the handle reads, the decrypted bytes wait in the paused stream.
    await untilBuffered(client, "from-server".length);
    expect({ paused: client.isPaused(), readableLength: client.readableLength }).toEqual({
      paused: true,
      readableLength: "from-server".length,
    });
    await roundTripAfterResume(client, socket);
  });

  it("pause() in a 'connect' listener of an onread socket: the handshake still completes", async () => {
    using t = await dial({ onread: true, onConnect: client => client.pause() });
    const { client, socket } = t;
    expect(client.isPaused()).toBe(true);
    await writeReply(socket);
    await t.fence();
    expect(t.onread).toEqual(["from-server"]);
    const reply = once(socket, "data");
    client.write("from-client");
    expect(String((await reply)[0])).toBe("from-client");
    // Node's handle keeps reading here. Ours stops after a delivery to a paused stream.
    client.resume();
    const clientClosed = once(client, "close");
    socket.end();
    client.end();
    await clientClosed;
  });

  // Bun only: node ignores pauseOnConnect on a dialed socket.
  it("pauseOnConnect: the handshake completes, then the socket reads nothing until resume()", async () => {
    using t = await dial({ pauseOnConnect: true });
    const { client, socket } = t;
    expect({ paused: client.isPaused(), flowing: client.readableFlowing }).toEqual({ paused: true, flowing: false });
    await writeReply(socket);
    await t.fence();
    // The handle stopped reading once the handshake completed, so the reply stays in the kernel.
    expect({ paused: client.isPaused(), bytesRead: client.bytesRead }).toEqual({ paused: true, bytesRead: 0 });
    await roundTripAfterResume(client, socket);
  });

  it("pauseOnConnect: resume() starts reading after a read(0) in the 'connect' listener", async () => {
    using t = await dial({ pauseOnConnect: true, onConnect: client => client.read(0) });
    const { client, socket } = t;
    expect(client.isPaused()).toBe(true);
    await writeReply(socket);
    await roundTripAfterResume(client, socket);
  });

  it("pauseOnConnect: a resume() before 'secureConnect' is not undone by the handshake", async () => {
    const received = Promise.withResolvers<string>();
    using t = await dial({
      pauseOnConnect: true,
      afterDial: client => {
        client.resume();
        client.once("data", chunk => received.resolve(String(chunk)));
      },
    });
    const { client, socket } = t;
    expect(client.isPaused()).toBe(false);
    await writeReply(socket);
    expect(await received.promise).toBe("from-server");
    const clientClosed = once(client, "close");
    socket.end();
    client.end();
    await clientClosed;
  });
});

// The peer resets the connection while the client's loop is blocked. On Linux the failed send()
// consumes the socket's pending error, so it is the only report of the reset.
describe.concurrent("a write that is the first to observe the peer's reset fails with a write error", () => {
  it.each([
    ["tls.connect({ port })", "0"],
    ["tls.connect({ socket })", "1"],
  ])("%s", async (_name, overSocket) => {
    using dir = tempDir("tls-write-sees-reset", {});
    const resetDoneFile = join(String(dir), "reset-done");

    // The raw TCP socket under the server's TLSSocket: resetting it sends the
    // RST with no TLS alert in front of it.
    let raw: net.Socket | undefined;
    const server = tls.createServer({ key: COMMON_CERT_.key, cert: COMMON_CERT_.cert }, socket => {
      socket.on("error", () => {});
      socket.write("hello");
    });
    server.on("connection", socket => {
      raw = socket;
      socket.on("error", () => {});
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");

    const script = `
      const tlsMod = require("node:tls");
      const netMod = require("node:net");
      const fs = require("node:fs");
      const port = Number(process.env.TLS_PEER_PORT);
      const events = [];
      let write;
      let reported = false;
      function report(hadError) {
        if (reported) return;
        reported = true;
        fs.writeSync(1, JSON.stringify({ write, events, hadError }) + "\\n");
        process.exit(0);
      }
      // Report whatever happened if 'close' never fires.
      setTimeout(report, 20000, "no close");
      function run(socket) {
        socket.on("error", function onError(err) {
          events.push("error:" + err.code + ":" + err.syscall);
        });
        socket.on("end", function onEnd() {
          events.push("end");
        });
        socket.on("close", report);
        socket.once("data", function onData() {
          // Block the loop until the parent has reset the connection. Nothing
          // is polled in between, so the write below meets the reset first.
          fs.writeSync(1, "busy\\n");
          const cell = new Int32Array(new SharedArrayBuffer(4));
          const deadline = Date.now() + 30000;
          while (!fs.existsSync(process.env.RESET_DONE_FILE) && Date.now() < deadline) {
            Atomics.wait(cell, 0, 0, 5);
          }
          // The kernel can apply the RST after the peer's close() returns. _handle.remotePort calls getpeername(),
          // which fails on POSIX once the socket is reset.
          while (process.platform !== "win32" && socket._handle.remotePort !== undefined && Date.now() < deadline) {
            Atomics.wait(cell, 0, 0, 1);
          }
          socket.write("ping", function onWritten(err) {
            write = err ? { code: err.code, syscall: err.syscall } : "ok";
          });
        });
      }
      if (process.env.TLS_OVER_SOCKET === "1") {
        const transport = netMod.connect({ port, host: "127.0.0.1" }, function onConnect() {
          run(tlsMod.connect({ socket: transport, rejectUnauthorized: false }));
        });
      } else {
        run(tlsMod.connect({ port, host: "127.0.0.1", rejectUnauthorized: false }));
      }
    `;

    try {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: {
          ...bunEnv,
          TLS_PEER_PORT: String((server.address() as AddressInfo).port),
          TLS_OVER_SOCKET: overSocket,
          RESET_DONE_FILE: resetDoneFile,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const stderrText = proc.stderr.text();
      let stdout = "";
      let reset = false;
      for await (const chunk of proc.stdout) {
        stdout += Buffer.from(chunk).toString();
        if (!reset && stdout.includes("busy\n")) {
          reset = true;
          const rawClosed = once(raw!, "close");
          raw!.resetAndDestroy();
          await rawClosed;
          await Bun.write(resetDoneFile, "");
        }
      }
      const [stderr, exitCode] = await Promise.all([stderrText, proc.exited]);
      const lines = stdout.trim().split("\n");
      // Debug builds may write benign diagnostics to stderr, so it is only
      // shown when the fixture failed.
      expect({
        reset,
        result: JSON.parse(lines[lines.length - 1]),
        failureDetail: exitCode === 0 ? "" : stderr,
      }).toEqual({
        reset: true,
        result: {
          write: { code: expect.stringMatching(/^(ECONNRESET|EPIPE)$/), syscall: "write" },
          events: [expect.stringMatching(/^error:(ECONNRESET|EPIPE):write$/)],
          hadError: true,
        },
        failureDetail: "",
      });
      expect(exitCode).toBe(0);
    } finally {
      server.close();
    }
  });
});

describe("over a duplex, 'session' is emitted before the data that followed it on the wire", () => {
  // Same contract as the tls.connect() test above, on the tls.connect({ socket })
  // path: there the TLS engine is the SSLWrapper rather than usockets, and it
  // has to hand over the sessions parked during a read pass before the
  // application data decrypted in that same pass. A 'data' handler that
  // destroys the socket tears the engine down, together with anything still
  // parked in it, so delivering the sessions afterwards is too late. Node and
  // the plain tls.connect() path both emit 'session' first in every variant
  // below.

  // Transport for the TLSSocket. With `holdUntilEnd` set, everything the raw
  // socket receives from then on is delivered as one chunk once the peer has
  // ended, so the engine sees the whole response in a single read pass.
  class Transport extends Duplex {
    held: Buffer[] | null = null;
    constructor(readonly raw: net.Socket) {
      super();
      raw.on("data", (chunk: Buffer) => {
        if (this.held) this.held.push(chunk);
        else this.push(chunk);
      });
      raw.on("end", () => {
        if (this.held) this.push(Buffer.concat(this.held));
        this.push(null);
      });
    }
    holdUntilEnd() {
      this.held = [];
    }
    _read() {}
    _write(chunk: Buffer, encoding: BufferEncoding, callback: (error?: Error | null) => void) {
      this.raw.write(chunk, encoding, callback);
    }
    _final(callback: (error?: Error | null) => void) {
      this.raw.end();
      callback();
    }
  }

  async function eventOrder(
    serverOptions: tls.TlsOptions,
    onConnection: (socket: TLSSocket) => void,
    { holdResponse = false, request = true, destroyOn = "data" } = {},
  ): Promise<string[]> {
    await using server = tls.createServer({ ...COMMON_CERT_, ...serverOptions }, socket => {
      // The client tears its side down without a close_notify; whatever the
      // server side makes of that is not what is being observed here.
      socket.on("error", () => {});
      onConnection(socket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;

    const raw = net.connect(port, "127.0.0.1");
    try {
      await once(raw, "connect");
      const transport = new Transport(raw);
      const client = tls.connect({ socket: transport, rejectUnauthorized: false });
      const events: string[] = [];
      client.on("secureConnect", () => {
        events.push("secureConnect");
        if (holdResponse) transport.holdUntilEnd();
        if (request) client.write("x");
      });
      for (const event of ["session", "data"]) {
        client.on(event, () => {
          events.push(event);
          if (event === destroyOn) client.destroy();
        });
      }
      await once(client, "close");
      return events;
    } finally {
      raw.destroy();
    }
  }

  // BoringSSL issues more than one TLS 1.3 ticket per connection and each is
  // its own 'session' event, so the expected sequence is "every session, then
  // the data" for however many tickets arrived. Nothing may follow the data:
  // the handler destroyed the socket.
  function expectSessionsThenData(events: string[]) {
    const sessions = events.filter(event => event === "session").length;
    expect(sessions).toBeGreaterThan(0);
    expect(events).toEqual(["secureConnect", ...Array(sessions).fill("session"), "data"]);
  }

  it("response written after the request", async () => {
    const events = await eventOrder({}, socket => {
      socket.on("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
    });
    expectSessionsThenData(events);
  });

  it("response and close_notify in the same flight", async () => {
    const events = await eventOrder({}, socket => {
      socket.on("data", () => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
    });
    expectSessionsThenData(events);
  });

  it("response larger than the engine's 64 KiB read buffer, delivered in one pass", async () => {
    // The first 64 KiB are dispatched from inside the read loop to make room
    // for the rest; destroying the socket there must not lose the tickets.
    const events = await eventOrder(
      {},
      socket => {
        socket.on("data", () => socket.end(Buffer.alloc(160 * 1024, "r")));
      },
      { holdResponse: true },
    );
    expectSessionsThenData(events);
  });

  it("TLS 1.2 session established by the same flight as a server banner", async () => {
    // TLS 1.2 hands the session over while the handshake completes; the
    // server's Finished and its banner arrive in one read pass.
    const events = await eventOrder(
      { maxVersion: "TLSv1.2" },
      socket => {
        socket.write("220 ready\r\n");
        socket.on("data", () => {});
      },
      { request: false },
    );
    expectSessionsThenData(events);
  });

  it("a 'session' listener that destroys the socket gets no data", async () => {
    const events = await eventOrder(
      {},
      socket => void socket.on("data", () => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")),
      { destroyOn: "session" },
    );
    // Node still emits the second ticket of the read.
    expect([...new Set(events)]).toEqual(["secureConnect", "session"]);
  });
});

it("an HTTP/2 request completes over a Duplex that emits 'drain' in its _write()", async () => {
  const server = http2.createSecureServer(COMMON_CERT_);
  server.on("stream", (stream: http2.ServerHttp2Stream) => {
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
  await once(raw, "connect");
  const transport = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      this.emit("drain");
      raw.write(chunk, callback);
    },
  });
  raw.on("data", chunk => transport.push(chunk));

  const { promise, resolve, reject } = Promise.withResolvers<{ status: unknown; body: string }>();
  raw.on("error", reject);
  raw.on("close", () => reject(new Error("the connection closed before the response ended")));
  // A second copy of the client preface reaches the server as a protocol error.
  server.on("sessionError", reject);
  const session = http2.connect("https://localhost", {
    createConnection: () => tls.connect({ socket: transport, ALPNProtocols: ["h2"], rejectUnauthorized: false }),
  });
  try {
    session.on("error", reject);
    const request = session.request({ ":path": "/" });
    request.on("error", reject);
    request.on("close", () => reject(new Error("the request closed before its response ended")));
    request.setEncoding("utf8");
    request.on("response", headers => {
      let body = "";
      request.on("data", chunk => (body += chunk));
      request.on("end", () => resolve({ status: headers[":status"], body }));
    });
    request.end();
    expect(await promise).toEqual({ status: 200, body: "ok" });
  } finally {
    session.destroy();
    raw.destroy();
    server.close();
  }
});

describe("large writes and reads of a TLS socket over a Duplex", () => {
  const pattern = Buffer.from(Array.from({ length: 251 }, (_, i) => i));

  // A client and a server TLSSocket joined in memory. `wire` sees every chunk of
  // ciphertext the named side writes and returns what to deliver to the peer.
  function connectedPair(wire: (from: "client" | "server", chunk: Buffer) => Buffer | null = (_, chunk) => chunk) {
    const makeSide = (name: "client" | "server", peer: () => Duplex) =>
      new Duplex({
        read() {},
        write(chunk: Buffer, _encoding, callback) {
          const forwarded = wire(name, chunk);
          if (forwarded !== null) peer().push(forwarded);
          callback();
        },
        final(callback) {
          peer().push(null);
          callback();
        },
      });
    const clientSide: Duplex = makeSide("client", () => serverSide);
    const serverSide: Duplex = makeSide("server", () => clientSide);
    const server = new TLSSocket(serverSide, { isServer: true, secureContext: tls.createSecureContext(COMMON_CERT_) });
    server.on("error", () => {});
    server.on("end", () => server.end());
    const client = tls.connect({ socket: clientSide, rejectUnauthorized: false });
    return {
      client,
      server,
      clientSide,
      [Symbol.dispose]() {
        client.destroy();
        server.destroy();
      },
    };
  }

  // Resolves with the next `length` bytes `socket` emits.
  function receive(socket: TLSSocket, length: number) {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const chunks: Buffer[] = [];
    let received = 0;
    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received < length) return;
      socket.off("data", onData);
      socket.off("error", reject);
      resolve(Buffer.concat(chunks));
    };
    socket.on("data", onData);
    socket.once("error", reject);
    return promise;
  }

  // The ciphertext of `payload`, which the server's transport keeps from the client.
  async function seal(pair: ReturnType<typeof connectedPair>, hold: (held: Buffer[] | null) => void, payload: Buffer) {
    const held: Buffer[] = [];
    hold(held);
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    pair.server.write(payload, err => (err ? reject(err) : resolve()));
    await promise;
    hold(null);
    return Buffer.concat(held);
  }
  function holdingPair() {
    let held: Buffer[] | null = null;
    const pair = connectedPair((from, chunk) => {
      if (held === null || from === "client") return chunk;
      held.push(chunk);
      return null;
    });
    return { pair, hold: (to: Buffer[] | null) => void (held = to) };
  }

  it("one write() reaches the Duplex in a few chunks, not one for each 64 KiB", async () => {
    const payload = Buffer.alloc(1024 * 1024, pattern);
    const transportWrites: number[] = [];
    let recording = false;
    using pair = connectedPair((from, chunk) => {
      if (recording && from === "client") transportWrites.push(chunk.length);
      return chunk;
    });
    const { client, server } = pair;
    await once(client, "secureConnect");

    const received = receive(server, payload.length);
    recording = true;
    client.write(payload);
    const plaintext = await received;
    recording = false;

    expect(plaintext.equals(payload)).toBe(true);
    // Node v26.3.0: 3.
    expect(transportWrites.length).toBeLessThanOrEqual(3);
  });

  // process.cpuUsage() advances in ticks of about 15.6 ms on Windows.
  it.skipIf(isWindows)(
    "one large chunk from the Duplex costs the CPU time of the same bytes in small chunks",
    async () => {
      const payload = Buffer.alloc(8 * 1024 * 1024, pattern);
      const { pair, hold } = holdingPair();
      using _ = pair;
      const { client, clientSide } = pair;
      await once(client, "secureConnect");

      async function cpuTimeToReceive(pieceSize: number) {
        const ciphertext = await seal(pair, hold, payload);
        const received = receive(client, payload.length);
        const before = process.cpuUsage();
        for (let offset = 0; offset < ciphertext.length; offset += pieceSize) {
          clientSide.push(ciphertext.subarray(offset, offset + pieceSize));
        }
        const plaintext = await received;
        const { user, system } = process.cpuUsage(before);
        expect(plaintext.equals(payload)).toBe(true);
        return user + system;
      }

      // Added up: a run takes about 10 ms, and Linux may count in ticks of 4.
      let small = 0;
      let large = 0;
      for (let run = 0; run < 5; run++) {
        small += await cpuTimeToReceive(64 * 1024);
        large += await cpuTimeToReceive(Infinity);
      }
      // About 1 when the cost is linear in the chunk, 16 and up when it is quadratic.
      expect(large / small).toBeLessThan(4);
    },
  );

  it("writes made from 'data' and from the write() of the Duplex keep both streams in order", async () => {
    const fromServer = Buffer.alloc(320 * 1024, pattern);
    const fromData = Buffer.alloc(200 * 1024, pattern.subarray(7));
    const fromTransportWrite = Buffer.alloc(150 * 1024, pattern.subarray(13));

    let writeFromTransport = false;
    using pair = connectedPair((from, chunk) => {
      if (from === "client" && writeFromTransport) {
        writeFromTransport = false;
        client.write(fromTransportWrite);
      }
      return chunk;
    });
    const { client, server } = pair;
    await once(client, "secureConnect");

    server.once("data", () => server.write(fromServer));
    const atServer = receive(server, 2 + fromData.length + fromTransportWrite.length);

    const chunks: Buffer[] = [];
    let depth = 0;
    let nestedDataEvents = 0;
    let received = 0;
    let repliedFromData = false;
    const allAtClient = Promise.withResolvers<void>();
    client.on("data", (chunk: Buffer) => {
      depth++;
      if (depth > 1) nestedDataEvents++;
      chunks.push(chunk);
      received += chunk.length;
      if (!repliedFromData) {
        repliedFromData = true;
        writeFromTransport = true;
        client.write(fromData);
      }
      if (received >= fromServer.length) allAtClient.resolve();
      depth--;
    });
    client.on("error", allAtClient.reject);
    client.write("go");

    const [serverGot] = await Promise.all([atServer, allAtClient.promise]);
    expect({
      nestedDataEvents,
      clientGotAll: Buffer.concat(chunks).equals(fromServer),
      serverGotAll: serverGot.equals(Buffer.concat([Buffer.from("go"), fromData, fromTransportWrite])),
    }).toEqual({ nestedDataEvents: 0, clientGotAll: true, serverGotAll: true });
  });

  it("ciphertext that arrives from inside 'data' queues behind what is not decrypted yet", async () => {
    const payload = Buffer.alloc(1024 * 1024, pattern);
    const { pair, hold } = holdingPair();
    using _ = pair;
    const { client, clientSide } = pair;
    await once(client, "secureConnect");
    const wire = await seal(pair, hold, payload);

    // What starts it ends with its first record of data (node's session tickets come first): node feeds a
    // chunk to its engine in pieces, and a chunk pushed from a 'data' event between two of them overtakes the rest.
    let first = 0;
    for (let length = 0; length < 16384; first += length) length = 5 + wire.readUInt16BE(first + 3);
    const pieces: Buffer[] = [];
    for (let offset = first; offset < wire.length; offset += 7001) pieces.push(wire.subarray(offset, offset + 7001));

    const received = receive(client, payload.length);
    let next = 0;
    // More than one pass of the engine decrypts, so the next event finds some of it still queued.
    client.on("data", () => {
      for (let pushed = 0; pushed < 20 && next < pieces.length; pushed++) clientSide.push(pieces[next++]);
    });
    clientSide.push(wire.subarray(0, first));
    const plaintext = await received;

    expect({ length: plaintext.length, intact: plaintext.equals(payload) }).toEqual({
      length: payload.length,
      intact: true,
    });
  });
});

it("unref() of a TLSSocket over a TLSSocket lets the process exit", async () => {
  const inner = tls.createServer(COMMON_CERT_, socket => socket.on("error", () => {}).write("hello"));
  await using outer = tls.createServer(COMMON_CERT_, socket =>
    inner.emit(
      "connection",
      socket.on("error", () => {}),
    ),
  );
  await once(outer.listen(0, "127.0.0.1"), "listening");
  const source = `
    const tls = require("node:tls");
    const socket = tls.connect({ host: "127.0.0.1", port: ${(outer.address() as AddressInfo).port}, rejectUnauthorized: false }, () => {
      const inner = tls.connect({ socket, rejectUnauthorized: false });
      inner.once("data", data => (console.log(String(data)), inner.unref()));
    });`;
  expect(await bunRun(["-e", source])).toSpawn("hello");
});

it.each(["client", "server"])("what a %s writes until the event loop turns leaves as one record", async writer => {
  const { promise, resolve, reject } = Promise.withResolvers<string[]>();
  async function write(socket: tls.TLSSocket) {
    socket.write("a");
    await new Promise(tick => process.nextTick(tick));
    socket.write("b");
    await new Promise(tick => process.nextTick(tick));
    socket.write("c");
    await Promise.resolve();
    socket.end("d");
  }
  function read(socket: tls.TLSSocket) {
    const chunks: string[] = [];
    socket.on("data", chunk => chunks.push(String(chunk))).on("end", () => resolve(chunks));
  }
  await using server = tls.createServer(COMMON_CERT_, socket => {
    socket.on("error", reject);
    (writer === "server" ? write : read)(socket);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const client = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
    (writer === "client" ? write : read)(client);
  });
  client.on("error", reject);
  try {
    expect(await promise).toEqual(["a", "bcd"]);
  } finally {
    client.destroy();
  }
});
