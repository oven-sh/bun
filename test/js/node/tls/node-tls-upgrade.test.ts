import { expect, test } from "bun:test";
import { spawn } from "child_process";
import { EventEmitter, once } from "events";
import { bunEnv, bunExe, tls as certs, isLinux } from "harness";
import http from "http";
import http2 from "http2";
import net from "net";
import { Duplex } from "stream";
import tls from "tls";
import { reservedPort } from "../../../_util/reserved-port";

test("should be able to upgrade a paused socket and also have backpressure on it #15438", async () => {
  // enought to trigger backpressure
  const payload = Buffer.alloc(16 * 1024 * 4, "b").toString("utf8");

  const server = tls.createServer(certs, socket => {
    // echo
    socket.on("data", data => {
      socket.write(data);
    });
  });

  await once(server.listen(0, "127.0.0.1"), "listening");

  const socket = net.connect({
    port: (server.address() as net.AddressInfo).port,
    host: "127.0.0.1",
  });
  await once(socket, "connect");

  // pause raw socket
  socket.pause();

  const tlsSocket = tls.connect({
    ca: certs.cert,
    servername: "localhost",
    socket,
  });
  await once(tlsSocket, "secureConnect");

  // do http request using tls socket
  async function doWrite(socket: net.Socket) {
    let downloadedBody = 0;
    const { promise, resolve, reject } = Promise.withResolvers();
    function onData(data: Buffer) {
      downloadedBody += data.byteLength;
      if (downloadedBody === payload.length * 2) {
        resolve();
      }
    }
    socket.pause();
    socket.write(payload);
    socket.write(payload, () => {
      socket.on("data", onData);
      socket.resume();
    });

    await promise;
    socket.off("data", onData);
  }
  for (let i = 0; i < 100; i++) {
    // upgrade the tlsSocket
    await doWrite(tlsSocket);
  }

  expect().pass();
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L723-L727
test.each([
  ["readable: false", () => ({ readable: false })],
  [
    "an onread buffer",
    (saw: string[]) => ({ onread: { buffer: Buffer.alloc(64), callback: (n: number) => saw.push(`onread ${n}`) } }),
  ],
  ["no reader", () => ({})],
])(
  "tls.connect({ socket }) over a net.Socket with %s keeps the TLS bytes off the wrapped socket",
  async (_, options) => {
    const server = tls.createServer(certs, socket => {
      socket.on("error", () => {});
      socket.write("banner");
      socket.on("data", data => socket.write("echo:" + data));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const saw: string[] = [];
      const raw = net.connect({
        port: (server.address() as net.AddressInfo).port,
        host: "127.0.0.1",
        ...options(saw),
      });
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      raw.on("error", reject);
      await once(raw, "connect");
      const tlsSocket = tls.connect({ socket: raw, ca: certs.cert, servername: "localhost" });
      const closed = once(tlsSocket, "close");
      let got = "";
      tlsSocket.on("error", reject);
      tlsSocket.on("close", () => reject(new Error(`closed after ${JSON.stringify(got)}`)));
      tlsSocket.on("secureConnect", () => tlsSocket.write("hi"));
      tlsSocket.on("data", data => {
        got += data;
        if (got.endsWith("echo:hi")) resolve(got);
      });
      expect(await promise).toBe("bannerecho:hi");
      expect(saw).toEqual([]);
      expect(raw.readableLength).toBe(0);
      tlsSocket.destroy();
      await closed;
    } finally {
      server.close();
    }
  },
);

// Both peers keep their plaintext 'data' listener across the upgrade.
test("a STARTTLS exchange hands no TLS bytes to the 'data' listeners of the wrapped sockets (#32239)", async () => {
  const saw: string[] = [];
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = net.createServer(socket => {
    socket.on("error", reject);
    let wrapped = false;
    socket.on("data", data => {
      if (wrapped) return void saw.push(`server data ${data.length}`);
      wrapped = true;
      socket.write("GO", () => {
        const tlsSocket = new tls.TLSSocket(socket, { isServer: true, secureContext: tls.createSecureContext(certs) });
        tlsSocket.on("error", reject);
        tlsSocket.on("data", data => tlsSocket.write("echo:" + data));
      });
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const raw = net.connect({ port: (server.address() as net.AddressInfo).port, host: "127.0.0.1" });
    raw.on("error", reject);
    let tlsSocket: tls.TLSSocket | undefined;
    raw.on("data", data => {
      if (tlsSocket) return void saw.push(`client data ${data.length}`);
      tlsSocket = tls.connect({ socket: raw, ca: certs.cert, servername: "localhost" });
      tlsSocket.on("error", reject);
      tlsSocket.on("secureConnect", () => tlsSocket!.write("hi"));
      tlsSocket.on("data", data => resolve(String(data)));
    });
    raw.write("STARTTLS");
    expect(await promise).toBe("echo:hi");
    expect(saw).toEqual([]);
    const closed = once(tlsSocket!, "close");
    tlsSocket!.destroy();
    await closed;
  } finally {
    server.close();
  }
});

function duplexOver(raw: net.Socket) {
  const duplex = new Duplex({
    read() {},
    write(chunk, encoding, callback) {
      raw.write(chunk, encoding, callback);
    },
    final(callback) {
      raw.end(callback);
    },
  });
  raw.on("data", chunk => duplex.push(chunk));
  raw.on("end", () => duplex.push(null));
  return duplex;
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L596
test.each([
  ["tls.connect({ socket: connected })", true, (socket: net.Socket, o: object) => tls.connect({ socket, ...o })],
  ["tls.connect({ socket: connecting })", false, (socket: net.Socket, o: object) => tls.connect({ socket, ...o })],
  [
    "tls.connect({ socket: Duplex })",
    true,
    (raw: net.Socket, o: object) => tls.connect({ socket: duplexOver(raw), ...o }),
  ],
  [
    "new tls.TLSSocket(socket)",
    true,
    (raw: net.Socket, o: object) => {
      const socket = new tls.TLSSocket(raw, o);
      // @ts-expect-error node starts the handshake of a constructor wrap here
      socket._start();
      return socket;
    },
  ],
] as const)("%s ignores onread and emits 'data' (#42419)", async (_name, waitForConnect, wrap) => {
  const server = tls.createServer(certs, socket => {
    socket.on("error", () => {});
    socket.end("hello");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const raw = net.connect({ port: (server.address() as net.AddressInfo).port, host: "127.0.0.1" });
  try {
    if (waitForConnect) await once(raw, "connect");
    const log: string[] = [];
    const tlsSocket = wrap(raw, {
      rejectUnauthorized: false,
      onread: { buffer: Buffer.alloc(16), callback: (n: number) => log.push(`onread ${n}`) },
    });
    tlsSocket.on("data", data => log.push(`data ${data.length}`));
    await once(tlsSocket, "end");
    expect(log).toEqual(["data 5"]);
  } finally {
    raw.destroy();
    server.close();
  }
});

// server.close() leaves live connections open, and a failed assertion must not leave one behind.
function closeAll(server: net.Server, sockets: net.Socket[]) {
  for (const socket of sockets) socket.destroy();
  server.close();
}

// The wrap takes the fd over one tick after the constructor, the tick the wrapped socket's end() shuts it down in.
test.each<[string, (raw: net.Socket, tlsSocket: tls.TLSSocket) => void]>([
  ["end()", raw => raw.end()],
  ["destroySoon()", raw => raw.destroySoon()],
  [
    "end() before the TLSSocket's end()",
    (raw, tlsSocket) => {
      raw.end();
      tlsSocket.end();
    },
  ],
])(
  "the wrapped socket's %s in the tick of new tls.TLSSocket(socket, { isServer: true }) sends the FIN",
  async (_, endWrapped) => {
    const sockets: net.Socket[] = [];
    const server = net.createServer(raw => {
      raw.on("error", () => {});
      const tlsSocket = new tls.TLSSocket(raw, { isServer: true, ...certs });
      tlsSocket.on("error", () => {});
      sockets.push(raw, tlsSocket);
      endWrapped(raw, tlsSocket);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const client = tls.connect({
        port: (server.address() as net.AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
      });
      sockets.push(client);
      const events: string[] = [];
      const { promise, resolve } = Promise.withResolvers<string[]>();
      // Reached only when the FIN never arrives: the handshake completes and the connection stays open.
      client.on("secureConnect", () => {
        events.push("secureConnect");
        client.destroy();
      });
      client.on("end", () => events.push("end"));
      client.on("error", err => events.push(`error ${(err as NodeJS.ErrnoException).code}`));
      client.on("close", () => resolve(events));
      expect(await promise).toEqual(["end", "error ECONNRESET"]);
    } finally {
      closeAll(server, sockets);
    }
  },
);

// Only Linux delivers over loopback within the call that sends.
test.skipIf(!isLinux).each<[string, (fn: () => void) => void]>([
  ["in the tick of", fn => fn()],
  ["a tick after", process.nextTick],
])("the wrapped socket's destroySoon() %s the wrap sends no reset", async (_, schedule) => {
  const raws: net.Socket[] = [];
  const clients: net.Socket[] = [];
  const server = net.createServer({ pauseOnConnect: true }, raw => raws.push(raw));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const write = (client: net.Socket) =>
    new Promise((resolve, reject) =>
      client.write(Buffer.alloc(17_000), error => (error ? reject(error) : resolve("written"))),
    );
  try {
    // More than the loop reads of handshaking sockets in one turn.
    for (let i = 0; i < 8; i++) {
      clients.push(net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }).on("error", () => {}));
      await Promise.all([once(server, "connection"), write(clients[i])]);
    }
    for (const raw of raws) {
      new tls.TLSSocket(raw, { isServer: true, ...certs }).on("error", () => {});
      schedule(() => raw.destroySoon());
    }
    await Promise.all(raws.map(raw => once(raw, "close")));
    expect(await Promise.all(clients.map(write))).toEqual(Array(8).fill("written"));
  } finally {
    closeAll(server, [...raws, ...clients]);
  }
});

// A TCP connection. What is written to `wire` goes to `raw`, until hold().
async function heldConnection(options: Partial<net.TcpNetConnectOpts> = {}) {
  const server = net.createServer({ noDelay: true });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const raw = net.connect({ ...options, port, host: "127.0.0.1" });
  const [[peer]] = await Promise.all([once(server, "connection"), once(raw, "connect")]);
  let held: Buffer[] | undefined;
  const wire = new Duplex({
    read() {},
    write(chunk, _, callback) {
      if (held) held.push(chunk);
      else peer.write(chunk);
      callback();
      this.emit("wrote");
    },
  });
  peer.on("error", () => {}).on("data", chunk => wire.push(chunk));
  return {
    raw,
    wire,
    hold: () => void (held = []),
    async destroyThenFlushAndReset() {
      await new Promise(setImmediate);
      raw.destroy();
      peer.write(Buffer.concat(held!));
      peer.resetAndDestroy();
      await once(raw, "close");
    },
    [Symbol.dispose]: () => closeAll(server, [raw, peer]),
  };
}
const wrapAsServer = (socket, options = {}) =>
  new tls.TLSSocket(socket, { isServer: true, ...certs, ...options }).on("error", () => {});
const wrapAsClient = (socket, options = {}) =>
  tls.connect({ socket, servername: "localhost", rejectUnauthorized: false, ...options }).on("error", () => {});

test("a ClientHello behind the wrapped socket's destroy() reaches no callback", async () => {
  using connection = await heldConnection();
  const names: string[] = [];
  wrapAsServer(connection.raw, { SNICallback: name => names.push(name) });
  connection.hold();
  const wrote = once(connection.wire, "wrote");
  wrapAsClient(connection.wire);
  await wrote;
  await connection.destroyThenFlushAndReset();
  expect(names).toEqual([]);
});

test("a handshake does not finish behind the wrapped socket's destroy()", async () => {
  using connection = await heldConnection();
  const events: string[] = [];
  wrapAsServer(connection.raw).on("secure", () => events.push("secure"));
  connection.wire.once("wrote", connection.hold);
  const client = wrapAsClient(connection.wire);
  await once(client, "secureConnect");
  await new Promise(resolve => client.write("request", resolve));
  await connection.destroyThenFlushAndReset();
  expect(events).toEqual([]);
});

test.each([
  ["server", wrapAsServer, wrapAsClient, {}],
  ["client", wrapAsClient, wrapAsServer, {}],
  ["client over onread", wrapAsClient, wrapAsServer, { onread: { buffer: Buffer.alloc(64), callback: () => true } }],
])("a %s gets no data behind the wrapped socket's destroy()", async (_, wrapOver, peerOver, options) => {
  using connection = await heldConnection(options);
  const chunks: string[] = [];
  const wrap = wrapOver(connection.raw).on("data", chunk => chunks.push(`${chunk}`));
  const peer = peerOver(connection.wire);
  peer.write("first");
  await once(wrap, "data");
  connection.hold();
  await new Promise(resolve => peer.write("second", resolve));
  await connection.destroyThenFlushAndReset();
  expect(chunks).toEqual(["first"]);
});

test("the wrapped socket's destroy() in a 'data' listener leaves neither data nor 'end'", async () => {
  using connection = await heldConnection();
  const events: string[] = [];
  const wrap = wrapAsServer(connection.raw);
  const client = wrapAsClient(connection.wire);
  await once(wrap, "secure");
  wrap.on("data", chunk => events.push(`${chunk}`)).on("end", () => events.push("end"));
  wrap.once("data", () => {
    connection.raw.destroy();
    client.end("second");
  });
  client.write("first");
  await once(connection.raw, "close");
  expect(events).toEqual(["first"]);
});

test("an HTTP/2 request behind the wrapped socket's destroy() is not served", async () => {
  using connection = await heldConnection();
  const paths: string[] = [];
  const server = http2.createSecureServer(certs, request => paths.push(request.url));
  server.emit("connection", connection.raw);
  const client = wrapAsClient(connection.wire, { ALPNProtocols: ["h2"] });
  const session = http2.connect("https://localhost", { createConnection: () => client }).on("error", () => {});
  try {
    session.request({ ":path": "/first" }).on("error", () => {});
    await once(server, "request");
    connection.hold();
    const wrote = once(connection.wire, "wrote");
    session.request({ ":path": "/second" }).on("error", () => {});
    await wrote;
    await connection.destroyThenFlushAndReset();
    expect(paths).toEqual(["/first"]);
  } finally {
    session.destroy();
  }
});

// The takeover lands between end() and the shutdown that end() deferred.
test.each(["connected", "connecting"])(
  "end() on a %s socket before tls.connect({ socket }) in the same tick sends the FIN",
  async state => {
    const sockets: net.Socket[] = [];
    const { promise, resolve } = Promise.withResolvers<string>();
    // Reached only when the FIN never arrives.
    const server = tls.createServer(certs, () => resolve("secureConnection"));
    server.on("connection", socket => {
      socket.on("error", () => {});
      sockets.push(socket);
    });
    server.on("tlsClientError", err => resolve(`tlsClientError ${(err as NodeJS.ErrnoException).code}`));
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const raw = net.connect({ port: (server.address() as net.AddressInfo).port, host: "127.0.0.1" });
      raw.on("error", () => {});
      sockets.push(raw);
      if (state === "connected") await once(raw, "connect");
      raw.end();
      const tlsSocket = tls.connect({ socket: raw, rejectUnauthorized: false });
      tlsSocket.on("error", () => {});
      sockets.push(tlsSocket);
      expect(await promise).toBe("tlsClientError ECONNRESET");
    } finally {
      closeAll(server, sockets);
    }
  },
);

// A "ping" round trip over tls.connect({ socket }) with a peer that echoes.
function pingOverTLS(socket: Duplex) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const tlsSocket = tls.connect({ socket, rejectUnauthorized: false }, () => tlsSocket.write("ping"));
  tlsSocket.on("error", reject);
  tlsSocket.on("close", () => reject(new Error("closed before the echo arrived")));
  tlsSocket.on("data", chunk => resolve(chunk.toString()));
  return promise;
}

function wrapAndEcho(transport: Duplex) {
  const secure = new tls.TLSSocket(transport as net.Socket, { isServer: true, ...certs });
  secure.on("error", () => {});
  secure.on("data", chunk => secure.write(chunk));
  return secure;
}

test("new TLSSocket(accepted, { isServer: true }) hands over a ClientHello buffered in several chunks", async () => {
  // Protocol sniffing: read(1) and unshift() leave the ClientHello in the readable buffer as two chunks.
  const server = net.createServer(accepted => {
    accepted.once("readable", () => {
      accepted.unshift(accepted.read(1));
      wrapAndEcho(accepted);
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  try {
    expect(await pingOverTLS(socket)).toBe("ping");
  } finally {
    socket.destroy();
    server.close();
  }
});

test("new TLSSocket(accepted, { isServer: true }) hands an already buffered ClientHello over once", async () => {
  const surfaced = Promise.withResolvers<{ handedOver: number; emitted: number; buffered: number }>();
  const server = net.createServer(accepted => {
    accepted.once("readable", () => {
      const handedOver = accepted.readableLength;
      const secure = wrapAndEcho(accepted);
      let emitted = 0;
      accepted.on("data", chunk => (emitted += chunk.length));
      secure.once("data", () => surfaced.resolve({ handedOver, emitted, buffered: accepted.readableLength }));
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  try {
    expect(await pingOverTLS(socket)).toBe("ping");
    const { handedOver, ...rest } = await surfaced.promise;
    expect(handedOver).toBeGreaterThan(0);
    expect(rest).toEqual({ emitted: handedOver, buffered: 0 });
  } finally {
    socket.destroy();
    server.close();
  }
});

test("a Duplex that is paused with the ClientHello buffered when it is wrapped still handshakes", async () => {
  const pipeTo = (peer: () => Duplex) =>
    new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        peer().push(chunk);
        callback();
      },
    });
  const serverSide: Duplex = pipeTo(() => clientSide);
  const clientSide: Duplex = pipeTo(() => serverSide);
  const echoed = pingOverTLS(clientSide);
  await once(serverSide, "readable");
  serverSide.pause();
  const secure = wrapAndEcho(serverSide);
  try {
    expect(await echoed).toBe("ping");
  } finally {
    secure.destroy();
    clientSide.destroy();
  }
});

test("TLS over TLS: an outer socket that is paused with the inner ClientHello unshifted still handshakes", async () => {
  const server = tls.createServer(certs, outer => {
    outer.on("error", () => {});
    outer.once("data", (chunk: Buffer) => {
      outer.pause();
      if (chunk.length > 8) outer.unshift(chunk.subarray(8));
      wrapAndEcho(outer);
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const outer = tls.connect({
    port: (server.address() as net.AddressInfo).port,
    host: "127.0.0.1",
    rejectUnauthorized: false,
  });
  try {
    await once(outer, "secureConnect");
    outer.cork();
    outer.write("STARTTLS");
    const echoed = pingOverTLS(outer);
    outer.uncork();
    expect(await echoed).toBe("ping");
  } finally {
    outer.destroy();
    server.close();
  }
});

// Node has one handle under both sockets, so the last call on either decides.
test.each(["socket.unref();", "socket.ref(); tlsSocket.unref();"])(
  "after the upgrade, %s lets the process exit",
  async calls => {
    const server = net.createServer(accepted => wrapAndEcho(accepted));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const script = `
      const net = require("net"), tls = require("tls");
      // A process that cannot exit must not outlive the test.
      setTimeout(() => process.exit(3), 10_000).unref();
      const socket = net.connect(${(server.address() as net.AddressInfo).port}, "127.0.0.1", () => {
        const tlsSocket = tls.connect({ socket, rejectUnauthorized: false }, () => {
          tlsSocket.resume();
          ${calls}
        });
      });`;
    const child = spawn(bunExe(), ["-e", script], { env: bunEnv, stdio: ["ignore", "inherit", "inherit"] });
    try {
      expect(await once(child, "exit")).toEqual([0, null]);
    } finally {
      child.kill();
      server.close();
    }
  },
);

test("connect({ socket }) from the 'connectionAttempt' event of an earlier connect() detaches the wrapped socket", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const { once } = require("events"), net = require("net"), tls = require("tls");
        const server = tls.createServer(${JSON.stringify(certs)}, socket => socket.on("error", () => {}));
        server.on("tlsClientError", () => {});
        await once(server.listen(0, "127.0.0.1"), "listening");
        const { port } = server.address();

        const socket = net.connect(port, "127.0.0.1");
        await once(socket, "connect");
        const tlsSocket = new tls.TLSSocket();
        tlsSocket.once("connectionAttempt", () => tlsSocket.connect({ socket, rejectUnauthorized: false }));
        tlsSocket.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
        await once(tlsSocket, "secureConnect");

        socket.setNoDelay(true);
        console.log(socket.destroyed, socket._handle.readyState);
        process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "false -1\n", stderr: "", exitCode: 0 });
});

test("upgradeTLS() refuses a socket that is still connecting", async () => {
  await using server = net.createServer(accepted => accepted.end());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  try {
    await once(socket, "connectionAttempt");
    const handle: Bun.Socket = (socket as any)._handle;
    expect(() => handle.upgradeTLS({ tls: true, socket: { data() {} } })).toThrow(
      "upgradeTLS requires an established socket",
    );
    await once(socket, "connect");
  } finally {
    socket.destroy();
  }
});

test("connect({ socket }) from the 'connectionAttempt' event of a connect() that fails closes the wrapped socket", async () => {
  const server = tls.createServer(certs).on("tlsClientError", () => {});
  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const port = await reservedPort();

    const socket = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    await once(socket, "connect");
    const events: string[] = [];
    socket.on("close", () => events.push("wrapped close"));
    // @ts-expect-error
    const tlsSocket = new tls.TLSSocket();
    tlsSocket.on("error", (error: NodeJS.ErrnoException) => events.push(error.code!));
    // @ts-expect-error
    tlsSocket.once("connectionAttempt", () => tlsSocket.connect({ socket, rejectUnauthorized: false }));
    tlsSocket.connect({ port, host: "127.0.0.1" });
    await new Promise(resolve => socket.once("close", resolve));
    expect(events).toEqual(["ECONNREFUSED", "wrapped close"]);
  } finally {
    server.close();
  }
});

test("_parent is the wrapped net.Socket", async () => {
  const server = net.createServer(socket => socket.on("error", () => {}));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const sockets: net.Socket[] = [];
  const parentOf = (wrap: (raw: net.Socket) => tls.TLSSocket) => {
    const raw = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    const tlsSocket = wrap(raw).on("error", () => {});
    sockets.push(raw, tlsSocket);
    // @ts-expect-error not in @types/node
    return tlsSocket._parent === raw;
  };
  try {
    expect({
      "tls.connect({ socket })": parentOf(socket => tls.connect({ socket })),
      "new TLSSocket(socket)": parentOf(socket => new tls.TLSSocket(socket)),
      "new TLSSocket(socket, { isServer })": parentOf(
        socket => new tls.TLSSocket(socket, { isServer: true, ...certs }),
      ),
    }).toEqual({
      "tls.connect({ socket })": true,
      "new TLSSocket(socket)": true,
      "new TLSSocket(socket, { isServer })": true,
    });
  } finally {
    closeAll(server, sockets);
  }
});

test("a STARTTLS upgrade doesn't reset the wrapped socket's bytesRead and bytesWritten", async () => {
  const server = net.createServer(socket => {
    socket.on("error", () => {});
    socket.once("data", () => {
      socket.write("GO", () => {
        const tlsSocket = new tls.TLSSocket(socket, { isServer: true, ...certs });
        tlsSocket.on("error", () => {});
        tlsSocket.on("data", data => tlsSocket.end("echo:" + data));
      });
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const raw = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    raw.write("STARTTLS");
    await once(raw, "data");
    const tlsSocket = tls.connect({ socket: raw, ca: certs.cert, servername: "localhost" });
    expect([raw.bytesRead, raw.bytesWritten]).toEqual([2, 8]);
    tlsSocket.on("secureConnect", () => tlsSocket.write("hi"));
    tlsSocket.resume();
    await once(tlsSocket, "close");
    expect([tlsSocket.bytesRead, tlsSocket.bytesWritten]).toEqual([7, 2]);
    // The wrapped socket also counts the TLS records it read.
    expect(raw.bytesRead).toBeGreaterThan(2 + 7);
    expect(raw.bytesWritten).toBeGreaterThanOrEqual(8);
  } finally {
    server.close();
  }
});

// Sends CONNECT to an http server and resolves once the answer's head arrived. Bytes after the head stay readable.
async function openTunnel(proxy: http.Server) {
  const raw = net.connect((proxy.address() as net.AddressInfo).port, "127.0.0.1");
  raw.write("CONNECT example.test:443 HTTP/1.1\r\nHost: example.test:443\r\n\r\n");
  const { promise, resolve, reject } = Promise.withResolvers<net.Socket>();
  let head = Buffer.alloc(0);
  raw.on("error", reject);
  raw.on("data", function readAnswer(chunk: Buffer) {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf("\r\n\r\n");
    if (end === -1) return;
    raw.removeListener("data", readAnswer);
    raw.pause();
    raw.unshift(head.subarray(end + 4));
    resolve(raw);
  });
  return promise;
}

test("a server-side TLSSocket over an http 'connect' socket isn't connecting after the handshake", async () => {
  const atSecure = Promise.withResolvers<object>();
  const proxy = http.createServer();
  proxy.on("connect", (_request, socket) => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    const secure = wrapAndEcho(socket);
    secure.once("secure", () => atSecure.resolve({ connecting: secure.connecting, readyState: secure.readyState }));
    secure.once("close", () => atSecure.reject(new Error("closed before 'secure'")));
  });
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const raw = await openTunnel(proxy);
  try {
    expect(await pingOverTLS(raw)).toBe("ping");
    expect(await atSecure.promise).toEqual({ connecting: false, readyState: "open" });
  } finally {
    raw.destroy();
    proxy.closeAllConnections();
    proxy.close();
  }
});

test("tls.connect({ socket }) completes the handshake over an http server's 'connect' socket", async () => {
  const echoed = Promise.withResolvers<string>();
  const proxy = http.createServer();
  proxy.on("connect", (_request, socket) => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    pingOverTLS(socket).then(echoed.resolve, echoed.reject);
  });
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const raw = await openTunnel(proxy);
  try {
    wrapAndEcho(raw);
    expect(await echoed.promise).toBe("ping");
  } finally {
    raw.destroy();
    proxy.closeAllConnections();
    proxy.close();
  }
});

// Like a Duplex from another streams implementation: it has a stream's methods but isn't a stream.Duplex.
class EmitterDuplex extends EventEmitter {
  #socket: net.Socket;
  constructor(socket: net.Socket) {
    super();
    this.#socket = socket;
    for (const event of ["data", "end", "close", "error"]) socket.on(event, (...args) => this.emit(event, ...args));
  }
  pause() {
    this.#socket.pause();
    return this;
  }
  resume() {
    this.#socket.resume();
    return this;
  }
  cork() {}
  uncork() {}
  write(chunk: Buffer, ...rest: any[]) {
    return this.#socket.write(chunk, ...rest);
  }
  end(...args: any[]) {
    this.#socket.end(...args);
    return this;
  }
  destroy(err?: Error) {
    this.#socket.destroy(err);
    return this;
  }
}

test.each([
  ["an EventEmitter with a stream's methods", (socket: net.Socket) => new EmitterDuplex(socket)],
  // Only a net.Socket's handle has an fd the TLS layer can adopt.
  ["a Duplex with its own _handle", (socket: net.Socket) => Object.assign(duplexOver(socket), { _handle: {} })],
])("wraps %s on both sides", async (_name, streamOver) => {
  const sockets: net.Socket[] = [];
  const server = net.createServer(accepted => {
    sockets.push(accepted);
    wrapAndEcho(streamOver(accepted) as unknown as Duplex);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const raw = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
  sockets.push(raw);
  try {
    await once(raw, "connect");
    expect(await pingOverTLS(streamOver(raw) as unknown as Duplex)).toBe("ping");
  } finally {
    closeAll(server, sockets);
  }
});

test("throws a TypeError for a socket that isn't a stream", () => {
  const server = tls.createServer(certs);
  const values = [{}, [], 42, "text", () => {}, new EventEmitter(), { pause: 1 }];
  const errorNames = (wrap: (value: any) => unknown) =>
    values.map(value => {
      try {
        wrap(value);
      } catch (err) {
        return (err as Error).name;
      }
    });
  const everyTime = values.map(() => "TypeError");
  expect(errorNames(value => new tls.TLSSocket(value, { isServer: true, ...certs }))).toEqual(everyTime);
  expect(errorNames(value => server.emit("connection", value))).toEqual(everyTime);
  expect(errorNames(value => tls.connect({ socket: value }))).toEqual(everyTime);
});

test("tls.Server starts a TLS session inside its own TLSSocket when that socket is emitted again", async () => {
  let sessions = 0;
  const server = tls.createServer(certs, socket => {
    socket.on("error", () => {});
    if (++sessions === 1) server.emit("connection", socket);
    else socket.on("data", chunk => socket.write(chunk));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const outer = tls.connect({ port, host: "127.0.0.1", ca: certs.cert });
  try {
    await once(outer, "secureConnect");
    expect(await pingOverTLS(outer)).toBe("ping");
  } finally {
    outer.destroy();
    server.close();
  }
});

test.each(["tls.connect({ socket })", "new TLSSocket(socket, { isServer: true })"])(
  "%s sends a pre-handshake write once over a stream that emits 'drain' in write()",
  async writer => {
    const drainsInWrite = (raw: net.Socket) => {
      const duplex = duplexOver(raw);
      const write = duplex.write;
      duplex.write = function (this: Duplex, ...args: Parameters<Duplex["write"]>) {
        const result = write.apply(this, args);
        this.emit("drain");
        return result;
      } as Duplex["write"];
      return duplex;
    };
    const payload = Buffer.alloc(256 * 1024, "a");
    const received = Promise.withResolvers<number>();
    const countBytes = (socket: tls.TLSSocket) => {
      let bytes = 0;
      socket.on("data", chunk => (bytes += chunk.length));
      socket.on("end", () => received.resolve(bytes));
      socket.on("error", received.reject);
    };
    const sockets: net.Socket[] = [];
    const server = net.createServer(accepted => {
      sockets.push(accepted);
      const isWriter = writer !== "tls.connect({ socket })";
      const secure = new tls.TLSSocket(isWriter ? drainsInWrite(accepted) : accepted, { isServer: true, ...certs });
      if (isWriter) secure.on("error", received.reject).end(payload);
      else countBytes(secure);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const raw = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1");
    sockets.push(raw);
    try {
      await once(raw, "connect");
      const isWriter = writer === "tls.connect({ socket })";
      const client = tls.connect({ socket: isWriter ? drainsInWrite(raw) : raw, ca: certs.cert });
      if (isWriter) client.on("error", received.reject).end(payload);
      else countBytes(client);
      expect(await received.promise).toBe(payload.length);
    } finally {
      closeAll(server, sockets);
    }
  },
);

test("sends a write made before the wrapped net.Socket connects once", async () => {
  const backlog = Buffer.alloc(64 * 1024, "x");
  const received = Promise.withResolvers<string>();
  const sockets: net.Socket[] = [];
  const peer = net.createServer(accepted => {
    sockets.push(accepted);
    let skipped = 0;
    accepted.on("data", function skipBacklog(chunk: Buffer) {
      skipped += chunk.length;
      if (skipped < backlog.length) return;
      accepted.removeListener("data", skipBacklog);
      accepted.pause();
      accepted.unshift(chunk.subarray(chunk.length - (skipped - backlog.length)));
      let text = "";
      tls
        .connect({ socket: accepted, ca: certs.cert })
        .on("data", data => (text += data))
        .on("end", () => received.resolve(text))
        .on("error", received.reject);
    });
  });
  await once(peer.listen(0, "127.0.0.1"), "listening");
  const raw = net.connect((peer.address() as net.AddressInfo).port, "127.0.0.1");
  sockets.push(raw);
  try {
    raw.write(backlog);
    const secure = new tls.TLSSocket(raw, { isServer: true, ...certs });
    secure.on("error", received.reject);
    secure.end("hello");
    expect({ received: await received.promise, bytesWritten: secure.bytesWritten }).toEqual({
      received: "hello",
      bytesWritten: 5,
    });
  } finally {
    closeAll(peer, sockets);
  }
});

test("_write() and _writeGeneric() of a subclass run once for a write in the tick that wraps the socket", async () => {
  class Framed extends tls.TLSSocket {
    _write(chunk: string, encoding: BufferEncoding, callback: () => void) {
      super._write(`[${chunk}]`, encoding, callback);
    }
    _writeGeneric(writev: boolean, chunk: string, ...rest: unknown[]) {
      // @ts-expect-error
      super._writeGeneric(writev, `(${chunk})`, ...rest);
    }
  }
  await using server = net.createServer(socket => {
    new Framed(socket, { isServer: true, secureContext: tls.createSecureContext(certs) }).resume().end("banner");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as net.AddressInfo;
  const client = tls.connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
  expect((await Array.fromAsync(client)).join("")).toBe("([banner])");
});
