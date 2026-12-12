import { RedisClient, SQL, type Subprocess } from "bun";
import { afterAll, beforeAll, expect, it } from "bun:test";
import { readFileSync } from "fs";
import { bunEnv, bunExe, isIPv6, tls } from "harness";
import type { IncomingMessage } from "http";
import { connect as netConnect } from "net";
import { join } from "path";
import { Duplex } from "stream";
import { connect as tlsConnect } from "tls";
import {
  MYSQL_CLIENT_SSL,
  MYSQL_DEFAULT_CAPABILITIES,
  mysqlHandshakeV10,
  mysqlOkPacket,
  mysqlTextResultSet,
  pgAuthenticationOk,
  pgCommandComplete,
  pgReadyForQuery,
} from "../../sql/wire-frames";
import { startRecordingProxy } from "../../web/websocket/proxy-test-utils";
let url: URL;
let process: Subprocess<"ignore", "pipe", "inherit"> | null = null;
beforeAll(async () => {
  process = Bun.spawn(["node", join(import.meta.dir, "renegotiation-feature.js")], {
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: {
      ...bunEnv,
      SERVER_CERT: tls.cert,
      SERVER_KEY: tls.key,
    },
  });
  const { value } = await process.stdout.getReader().read();
  url = new URL(new TextDecoder().decode(value));
});

afterAll(() => {
  process?.kill();
});

it("allow renegotiation in fetch", async () => {
  const body = await fetch(url, {
    verbose: true,
    keepalive: false,
    tls: { rejectUnauthorized: false },
  }).then(res => res.text());
  expect(body).toBe("Hello World");
});

it("should fail if renegotiation fails using fetch", async () => {
  try {
    await fetch(url, {
      verbose: true,
      keepalive: false,
      tls: { rejectUnauthorized: true },
    }).then(res => res.text());
    expect.unreachable();
  } catch (e: any) {
    expect(e.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
  }
});

it("allow renegotiation in https module", async () => {
  const { promise, resolve, reject } = Promise.withResolvers();
  const req = require("https").request(
    {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: "GET",
      keepalive: false,
      rejectUnauthorized: false,
    },
    (res: IncomingMessage) => {
      res.setEncoding("utf8");
      let data = "";

      res.on("data", (chunk: string) => {
        data += chunk;
      });

      res.on("error", reject);
      res.on("end", () => resolve(data));
    },
  );
  req.on("error", reject);
  req.end();

  const body = await promise;
  expect(body).toBe("Hello World");
});

it("should fail if renegotiation fails using https", async () => {
  const { promise, resolve, reject } = Promise.withResolvers();
  const req = require("https").request(
    {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: "GET",
      keepalive: false,
      rejectUnauthorized: true,
    },
    (res: IncomingMessage) => {
      res.setEncoding("utf8");
      let data = "";

      res.on("data", (chunk: string) => {
        data += chunk;
      });

      res.on("error", reject);
      res.on("end", () => resolve(data));
    },
  );
  req.on("error", reject);
  req.end();

  try {
    await promise;
    expect.unreachable();
  } catch (e: any) {
    expect(e.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
  }
});
it("allow renegotiation in tls module", async () => {
  const { promise, resolve, reject } = Promise.withResolvers();

  const socket = require("tls").connect({
    rejectUnauthorized: false,
    host: url.hostname,
    port: url.port,
  });
  let data = "";
  socket.on("data", (chunk: Buffer) => {
    data += chunk.toString();
    if (data.indexOf("0\r\n\r\n") !== -1) {
      const result = data.split("\r\n\r\n")[1].split("\r\n")[1];
      resolve(result);
    }
  });
  socket.on("error", reject);
  socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  const body = await promise;
  expect(body).toBe("Hello World");
});

it("pauseOnConnect acts on the first handshake only, not on a renegotiation", async () => {
  // The client reports a renegotiation through a second handshake callback when the
  // first application data after it arrives ("first", still delivered by that same
  // read). A client that pauseOnConnect paused again there would never read "second",
  // which the server only sends once the client acknowledged "first".
  await using server = Bun.spawn({
    cmd: [
      "node",
      "-e",
      `
        const tls = require("tls");
        const server = tls.createServer(
          { cert: process.env.SERVER_CERT, key: process.env.SERVER_KEY, minVersion: "TLSv1.2", maxVersion: "TLSv1.2" },
          socket => {
            socket.on("error", () => {});
            socket.on("data", () => socket.end("second"));
            socket.renegotiate({ rejectUnauthorized: false }, err => {
              if (err) socket.destroy(err);
              else socket.write("first");
            });
          },
        );
        server.listen(0, "127.0.0.1", () => console.log(server.address().port));
      `,
    ],
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const { value } = await server.stdout.getReader().read();
  const port = Number(new TextDecoder().decode(value).trim());

  const outcome = Promise.withResolvers<{ handshakes: number; received: string }>();
  let handshakes = 0;
  let received = "";
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    tls: { rejectUnauthorized: false },
    pauseOnConnect: true,
    socket: {
      handshake(socket) {
        if (++handshakes === 1) socket.resume();
      },
      data(socket, chunk) {
        received += chunk.toString();
        if (received === "first") socket.write("ack");
        else if (received === "firstsecond") outcome.resolve({ handshakes, received });
      },
      error(_socket, error) {
        outcome.reject(error);
      },
      close() {
        outcome.reject(new Error(`closed after ${handshakes} handshake(s) with ${JSON.stringify(received)}`));
      },
    },
  } as Bun.TCPSocketConnectOptions);
  try {
    expect(await outcome.promise).toEqual({ handshakes: 2, received: "firstsecond" });
  } finally {
    socket.end();
  }
});

it("should not crash when socket is closed inside the renegotiation handshake callback", async () => {
  // When a TLS 1.2 server initiates renegotiation and then sends application data, the
  // client-side SSL_read loop fires the on_handshake callback once the renegotiated
  // handshake completes. If user code closes the socket inside that callback, the SSL*
  // is freed (s->ssl = NULL) and the loop must not continue into SSL_read(NULL, ...).
  // Run in a subprocess so a NULL-deref SIGSEGV shows up as a non-zero exit instead of
  // taking down the test runner.
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", renegotiationCloseInHandshakeFixture],
    env: {
      ...bunEnv,
      SERVER_HOST: url.hostname,
      SERVER_PORT: url.port,
      // If the subprocess segfaults in an ASAN build, symbolizing a ~1 GB
      // binary can take longer than the test timeout. We only need the exit
      // code / signal to assert that it did not crash.
      ASAN_OPTIONS: ((bunEnv.ASAN_OPTIONS ?? "") + ":symbolize=0").replace(/^:/, ""),
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode, stderr }).toEqual({
    stdout: "ok",
    exitCode: 0,
    signalCode: null,
    stderr: expect.any(String),
  });
});

const renegotiationCloseInHandshakeFixture = /* js */ `
const { promise: done, resolve } = Promise.withResolvers();
let handshakes = 0;
const socket = await Bun.connect({
  hostname: process.env.SERVER_HOST,
  port: Number(process.env.SERVER_PORT),
  tls: { rejectUnauthorized: false },
  socket: {
    open() {},
    data() {},
    error() {
      resolve();
    },
    close() {
      resolve();
    },
    handshake(socket) {
      handshakes++;
      if (handshakes === 1) {
        // Trigger the server's request handler so it initiates renegotiation
        // and writes application data once the renegotiated handshake completes.
        socket.write("GET / HTTP/1.1\\r\\nHost: localhost\\r\\n\\r\\n");
      } else {
        // Second handshake = renegotiation completed. Closing here used to NULL
        // s->ssl while ssl_on_data's SSL_read loop was still running.
        socket.terminate();
        resolve();
      }
    },
  },
});
await done;
if (handshakes < 2) {
  throw new Error("expected renegotiation handshake callback to fire, got " + handshakes + " handshake(s)");
}
console.log("ok");
`;

it("should terminate the connection when the peer exceeds the renegotiation limit over a duplex socket", async () => {
  // tls.connect({ socket: <Duplex> }) is encrypted by the SSLWrapper path
  // (UpgradedDuplex) rather than the uSockets C path. It must apply the same
  // per-connection renegotiation cap: a malicious TLS 1.2 server that spams
  // HelloRequest messages otherwise forces a full handshake each time
  // (unbounded CPU per connection).
  await using attacker = Bun.spawn({
    cmd: [
      "node",
      "-e",
      `
        const tls = require("tls");
        let renegs = 0;
        const server = tls.createServer(
          {
            cert: process.env.SERVER_CERT,
            key: process.env.SERVER_KEY,
            minVersion: "TLSv1.2",
            maxVersion: "TLSv1.2",
          },
          socket => {
            socket.on("error", () => {});
            const again = () => {
              if (renegs >= 10) {
                socket.write("DONE");
                return;
              }
              socket.renegotiate({ rejectUnauthorized: false }, err => {
                if (err) return;
                renegs++;
                again();
              });
            };
            again();
          },
        );
        server.listen(0, () => console.log(server.address().port));
      `,
    ],
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const { value } = await attacker.stdout.getReader().read();
  const port = Number(new TextDecoder().decode(value).trim());

  const net = require("net");
  const { Duplex } = require("stream");
  const raw = net.connect(port, "127.0.0.1");
  const duplex = new Duplex({
    read() {},
    write(chunk, encoding, callback) {
      raw.write(chunk, encoding, callback);
    },
    final(callback) {
      raw.end();
      callback();
    },
  });
  raw.on("data", (chunk: Buffer) => duplex.push(chunk));
  raw.on("end", () => duplex.push(null));
  raw.on("close", () => duplex.destroy());

  const { promise: outcome, resolve } = Promise.withResolvers<string>();
  let received = "";
  const socket = require("tls").connect({ socket: duplex, rejectUnauthorized: false });
  socket.on("data", (chunk: Buffer) => {
    received += chunk.toString();
    if (received.includes("DONE")) resolve("got-response");
  });
  socket.on("error", () => {});
  socket.on("close", () => resolve("closed"));

  // The SSLWrapper must tear the connection down once the peer exceeds the
  // renegotiation limit, before the attacker finishes its 10 renegotiations
  // and delivers the response.
  expect(await outcome).toBe("closed");
});

// The server starts a renegotiation only when the client sends data, and writes "done N" when renegotiation N
// completed. So each handshake report sits between two pieces of data, and request 4 is the one that the client
// refuses (the limit is 3 in 600 s). For the message "data first" the server writes "before N" ahead of request N.
// Two TCP proxies in front of the server shape what each side reads. The process prints three ports:
// 1. The server.
// 2. A proxy that gives the client "before 4" and request 4 in one write, so one read holds both.
// 3. A proxy that gives the server the client's first message only after the client's close_notify, and nothing
//    after that message. So the request reaches a client that already ended its write side.
const pingPongRenegotiationServer = /* js */ `
  const net = require("net");
  const tls = require("tls");
  // The server counts handshakes too. Only the limit of the client is under test.
  tls.CLIENT_RENEG_LIMIT = 100;
  const server = tls.createServer(
    { cert: process.env.SERVER_CERT, key: process.env.SERVER_KEY, minVersion: "TLSv1.2", maxVersion: "TLSv1.2" },
    socket => {
      socket.on("error", () => {});
      let asked = 0;
      socket.on("data", chunk => {
        const n = ++asked;
        if (String(chunk) === "data first") socket.write("before " + n);
        socket.renegotiate({ rejectUnauthorized: false }, err => {
          if (!err) socket.write("done " + n);
        });
      });
    },
  );

  const APPLICATION_DATA = 23;
  const HANDSHAKE = 22;
  const ALERT = 21;
  // Takes the complete TLS records off the front of a buffer.
  function takeRecords(buffer) {
    const records = [];
    while (buffer.length >= 5 && buffer.length >= 5 + buffer.readUInt16BE(3)) {
      const length = 5 + buffer.readUInt16BE(3);
      records.push(buffer.subarray(0, length));
      buffer = buffer.subarray(length);
    }
    return { records, rest: buffer };
  }
  function proxy(allowHalfOpen, shape) {
    return net.createServer({ allowHalfOpen }, client => {
      const upstream = net.connect(server.address().port, "127.0.0.1");
      client.on("error", () => {});
      upstream.on("error", () => {});
      client.on("close", () => upstream.destroy());
      upstream.on("close", () => client.destroy());
      shape(client, upstream);
    });
  }

  const sameRead = proxy(false, (client, upstream) => {
    let fromClient = Buffer.alloc(0);
    let messages = 0;
    let held = Buffer.alloc(0);
    let released = false;
    client.on("data", chunk => {
      const { records, rest } = takeRecords(Buffer.concat([fromClient, chunk]));
      fromClient = rest;
      messages += records.filter(record => record[0] === APPLICATION_DATA).length;
      upstream.write(chunk);
    });
    upstream.on("data", chunk => {
      if (messages < 4 || released) return void client.write(chunk);
      held = Buffer.concat([held, chunk]);
      const { records, rest } = takeRecords(held);
      const types = records.map(record => record[0]);
      if (rest.length === 0 && types.length === 2 && types[0] === APPLICATION_DATA && types[1] === HANDSHAKE) {
        released = true;
        client.write(held);
      }
    });
  });

  // Half-open: the FIN of the client must not come back to it ahead of the request.
  const afterEnd = proxy(true, (client, upstream) => {
    let fromClient = Buffer.alloc(0);
    let firstMessage;
    client.on("data", chunk => {
      const { records, rest } = takeRecords(Buffer.concat([fromClient, chunk]));
      fromClient = rest;
      for (const record of records) {
        if (!firstMessage) {
          if (record[0] === APPLICATION_DATA) firstMessage = record;
          else upstream.write(record);
        } else if (record[0] === ALERT) {
          upstream.write(firstMessage);
        }
      }
    });
    upstream.on("data", chunk => client.write(chunk));
  });

  server.listen(0, "127.0.0.1", () =>
    sameRead.listen(0, "127.0.0.1", () =>
      afterEnd.listen(0, "127.0.0.1", () =>
        console.log(server.address().port, sameRead.address().port, afterEnd.address().port),
      ),
    ),
  );
`;

// Renegotiates 4 times in a row when the first request arrives, so the client refuses the last one while it waits
// for an answer. An HTTP request gets its response after the 4 renegotiations. A RESP command (Valkey) gets none.
// For "/response-first" a complete keep-alive response leaves ahead of request 4. The process prints two ports:
// 1. The server.
// 2. A TCP relay to the server. It forwards whole records, and it gives the client that response and request 4 in
//    one write, so one read holds both.
const backToBackRenegotiationServer = /* js */ `
  const net = require("net");
  const tls = require("tls");
  tls.CLIENT_RENEG_LIMIT = 100;
  const server = tls.createServer(
    { cert: process.env.SERVER_CERT, key: process.env.SERVER_KEY, minVersion: "TLSv1.2", maxVersion: "TLSv1.2" },
    socket => {
      socket.on("error", () => {});
      let head = "";
      socket.on("data", function onHead(chunk) {
        head += chunk.toString("latin1");
        const isHttp = !head.startsWith("*");
        if (isHttp && !head.includes("\\r\\n\\r\\n")) return;
        socket.off("data", onHead);
        socket.resume();
        const responseFirst = head.startsWith("GET /response-first ");
        let asked = 0;
        let answered = false;
        (function ask() {
          // Since Node.js 26.10 a write() made in a handshake callback waits a turn of the loop, and renegotiate() does not.
          if (asked === 3 && responseFirst && !answered) {
            answered = true;
            return socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok", ask);
          }
          if (asked === 4) {
            if (isHttp) socket.end("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\nok");
            return;
          }
          asked++;
          socket.renegotiate({ rejectUnauthorized: false }, err => {
            if (!err) ask();
          });
        })();
      });
    },
  );

  const APPLICATION_DATA = 23;
  const CHANGE_CIPHER_SPEC = 20;
  const relay = net.createServer(client => {
    const upstream = net.connect(server.address().port, "127.0.0.1");
    client.on("error", () => {});
    upstream.on("error", () => {});
    client.on("close", () => upstream.destroy());
    upstream.on("close", () => client.destroy());
    client.on("data", chunk => upstream.write(chunk));
    // The server finished 4 handshakes when its 4th ChangeCipherSpec passed. The application data record after
    // that is the response. It waits here for the record behind it.
    let fromServer = Buffer.alloc(0);
    let handshakes = 0;
    let held;
    upstream.on("data", chunk => {
      fromServer = Buffer.concat([fromServer, chunk]);
      while (fromServer.length >= 5 && fromServer.length >= 5 + fromServer.readUInt16BE(3)) {
        const record = fromServer.subarray(0, 5 + fromServer.readUInt16BE(3));
        fromServer = fromServer.subarray(record.length);
        if (record[0] === CHANGE_CIPHER_SPEC) handshakes++;
        if (held) {
          client.write(Buffer.concat([held, record]));
          held = undefined;
          handshakes = 0;
        } else if (handshakes === 4 && record[0] === APPLICATION_DATA) {
          held = record;
        } else {
          client.write(record);
        }
      }
    });
  });

  server.listen(0, "127.0.0.1", () =>
    relay.listen(0, "127.0.0.1", () => console.log(server.address().port, relay.address().port)),
  );
`;

// Each server keeps its state for each connection, so every test below uses the same two processes.
let pingPongPort: number;
let sameReadPort: number;
let afterEndPort: number;
let backToBackPort: number;
let responseFirstRelayPort: number;
const refusalServers: Subprocess[] = [];
beforeAll(async () => {
  [[pingPongPort, sameReadPort, afterEndPort], [backToBackPort, responseFirstRelayPort]] = await Promise.all(
    [pingPongRenegotiationServer, backToBackRenegotiationServer].map(async source => {
      const server = Bun.spawn({
        cmd: ["node", "-e", source],
        stdout: "pipe",
        stderr: "inherit",
        stdin: "ignore",
        env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
      });
      refusalServers.push(server);
      const { value, done } = await server.stdout.getReader().read();
      if (done) throw new Error("the server exited before it printed its ports");
      return new TextDecoder().decode(value).trim().split(" ").map(Number);
    }),
  );
});
afterAll(() => {
  for (const server of refusalServers) server.kill();
});

// A node:tls client over TCP, or over a Duplex in front of a TCP socket.
function connectOver(transport: string, port: number, options: { rejectUnauthorized?: boolean; ca?: string }) {
  if (transport === "TCP") {
    return { socket: tlsConnect({ ...options, servername: "localhost", port, host: "127.0.0.1" }), raw: undefined };
  }
  const raw = netConnect(port, "127.0.0.1");
  raw.on("error", () => {});
  const duplex = new Duplex({
    read() {},
    write(chunk: Buffer, encoding: string, callback: () => void) {
      raw.write(chunk, callback);
    },
    final(callback: () => void) {
      raw.end();
      callback();
    },
  });
  raw.on("data", (chunk: Buffer) => duplex.push(chunk));
  raw.on("end", () => duplex.push(null));
  raw.on("close", () => duplex.destroy());
  return { socket: tlsConnect({ ...options, servername: "localhost", socket: duplex }), raw };
}

// Every refusal is BoringSSL's own, past the limit too.
const NO_RENEGOTIATION = "error:100000b6:SSL routines:OPENSSL_internal:NO_RENEGOTIATION";

// A refusal is not the result of a handshake: no 'secureConnect' reports it. With `sameRead`, one read of the client
// holds "before 4" and, behind it, the request that the client refuses. That data came first, so it arrives first,
// and its handler runs before the refusal: `call` is what the handler does to the socket. The request came before an
// end() from that handler, so it is still refused. After a destroy() there is no socket to report to.
it.concurrent.each([
  { transport: "TCP", trusted: false, sameRead: false, call: "nothing" },
  { transport: "TCP", trusted: true, sameRead: false, call: "nothing" },
  { transport: "a Duplex", trusted: false, sameRead: false, call: "nothing" },
  { transport: "a Duplex", trusted: true, sameRead: false, call: "nothing" },
  { transport: "TCP", trusted: false, sameRead: true, call: "nothing" },
  { transport: "a Duplex", trusted: false, sameRead: true, call: "nothing" },
  { transport: "TCP", trusted: false, sameRead: true, call: "end" },
  { transport: "a Duplex", trusted: false, sameRead: true, call: "end" },
  { transport: "TCP", trusted: false, sameRead: true, call: "destroy" },
  { transport: "a Duplex", trusted: false, sameRead: true, call: "destroy" },
] as const)(
  "a renegotiation that the client refuses is an 'error' and no 'secureConnect' over $transport (trusted chain: $trusted, data in the same read: $sameRead, its handler calls: $call)",
  async ({ transport, trusted, sameRead, call }) => {
    const { socket, raw } = connectOver(transport, sameRead ? sameReadPort : pingPongPort, {
      rejectUnauthorized: false,
      ...(trusted && { ca: tls.cert }),
    });
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    let sent = 0;
    const send = () => socket.write(sameRead && ++sent === 4 ? "data first" : "go");
    socket.on("secureConnect", () => {
      if (events.push(`secureConnect authorized=${socket.authorized}`) === 1) send();
    });
    socket.on("data", (chunk: Buffer) => {
      events.push(`data ${chunk}`);
      if (String(chunk).startsWith("done")) send();
      else if (call !== "nothing") socket[call]();
    });
    socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}: ${err.message}`));
    socket.on("close", (hadError: boolean) => {
      events.push(`close hadError=${hadError}`);
      closed.resolve();
    });
    try {
      await closed.promise;
      expect(events).toEqual([
        `secureConnect authorized=${trusted}`,
        `secureConnect authorized=${trusted}`,
        "data done 1",
        `secureConnect authorized=${trusted}`,
        "data done 2",
        `secureConnect authorized=${trusted}`,
        "data done 3",
        ...(sameRead ? ["data before 4"] : []),
        ...(call === "destroy"
          ? ["close hadError=false"]
          : [`error ERR_SSL_NO_RENEGOTIATION: ${NO_RENEGOTIATION}`, "close hadError=false"]),
      ]);
    } finally {
      socket.destroy();
      raw?.destroy();
    }
  },
);

// After its own close_notify the client cannot answer the request. That is the end of the client's own close, not an
// error, and no second 'secureConnect'. With an untrusted chain the session keeps its handshake's verify error, which
// must not be reported as the result of a second handshake.
it.concurrent.each([
  { transport: "TCP", trusted: true },
  { transport: "a Duplex", trusted: true },
  { transport: "TCP", trusted: false },
  { transport: "a Duplex", trusted: false },
] as const)(
  "a request for a renegotiation after the client's own end() is not an 'error' over $transport (trusted chain: $trusted)",
  async ({ transport, trusted }) => {
    const { socket, raw } = connectOver(
      transport,
      afterEndPort,
      trusted ? { ca: tls.cert } : { rejectUnauthorized: false },
    );
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    socket.on("secureConnect", () => {
      events.push(`secureConnect authorized=${socket.authorized} authError=${socket.authorizationError}`);
      socket.end("go");
    });
    socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}: ${err.message}`));
    socket.on("close", (hadError: boolean) => {
      events.push(`close hadError=${hadError} authError=${socket.authorizationError}`);
      closed.resolve();
    });
    socket.resume();
    try {
      await closed.promise;
      const authError = trusted ? null : "DEPTH_ZERO_SELF_SIGNED_CERT";
      expect(events).toEqual([
        `secureConnect authorized=${trusted} authError=${authError}`,
        `close hadError=false authError=${authError}`,
      ]);
    } finally {
      socket.destroy();
      raw?.destroy();
    }
  },
);

// The session was established, so the refusal is an `error` and no result of a handshake. With no `error` handler the
// socket only closes: what a peer sends must not raise an uncaught exception.
it.concurrent.each([
  { withErrorHandler: true, sameRead: false, call: "nothing" },
  { withErrorHandler: false, sameRead: false, call: "nothing" },
  { withErrorHandler: true, sameRead: true, call: "nothing" },
  { withErrorHandler: true, sameRead: true, call: "end" },
  { withErrorHandler: true, sameRead: true, call: "terminate" },
] as const)(
  "Bun.connect reports a renegotiation that the client refuses to its error handler (error handler: $withErrorHandler, data in the same read: $sameRead, its handler calls: $call)",
  async ({ withErrorHandler, sameRead, call }) => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const describe = (error: Error | null | undefined) =>
      error ? `${(error as NodeJS.ErrnoException).code}: ${error.message}` : `${error}`;
    let sent = 0;
    const send = (socket: Bun.Socket) => socket.write(sameRead && ++sent === 4 ? "data first" : "go");
    await Bun.connect({
      hostname: "127.0.0.1",
      port: sameRead ? sameReadPort : pingPongPort,
      tls: { ca: tls.cert, serverName: "localhost" },
      socket: {
        data(socket, chunk) {
          events.push(`data ${chunk}`);
          if (String(chunk).startsWith("done")) send(socket);
          else if (call !== "nothing") socket[call]();
        },
        handshake(socket, success, error) {
          if (events.push(`handshake ${success} ${describe(error)}`) === 1) send(socket);
        },
        ...(withErrorHandler && {
          error(_socket: Bun.Socket, error: Error) {
            events.push(`error ${describe(error)}`);
          },
        }),
        close(socket, error) {
          events.push(`close ${describe(error)} authorized=${socket.authorized}`);
          closed.resolve();
        },
      },
    });
    await closed.promise;

    expect(events).toEqual([
      "handshake true null",
      "handshake true null",
      "data done 1",
      "handshake true null",
      "data done 2",
      "handshake true null",
      "data done 3",
      ...(sameRead ? ["data before 4"] : []),
      ...(call === "terminate"
        ? ["close undefined authorized=true"]
        : [...(withErrorHandler ? [`error EPROTO: ${NO_RENEGOTIATION}`] : []), "close undefined authorized=false"]),
    ]);
  },
);

it("https.request fails with the protocol error when the client refuses a renegotiation", async () => {
  const outcome = Promise.withResolvers<string>();
  const req = require("https").request(
    { host: "localhost", port: backToBackPort, path: "/", agent: false, ca: tls.cert },
    (res: IncomingMessage) => {
      res.resume();
      res.on("end", () => outcome.resolve(`status ${res.statusCode}`));
    },
  );
  req.on("error", (err: NodeJS.ErrnoException) => outcome.resolve(`${err.code}: ${err.message}`));
  req.end();
  expect(await outcome.promise).toBe(`ERR_SSL_NO_RENEGOTIATION: ${NO_RENEGOTIATION}`);
});

// The chain is not trusted and the client accepts that. The refusal must not come back as that certificate verdict.
it("fetch does not report a certificate error when the client refuses a renegotiation", async () => {
  const outcome = await fetch(`https://localhost:${backToBackPort}/`, {
    keepalive: false,
    tls: { rejectUnauthorized: false },
  }).then(
    res => `status ${res.status}`,
    (err: NodeJS.ErrnoException) => `${err.name} ${err.code}`,
  );
  expect(outcome).toBe("TypeError EPROTO");
});

// The response of "/response-first" and request 4 arrive in one read. The response is complete, so each fetch
// succeeds. The refusal then closes the connection: it must not serve the next fetch from the pool, so the proxy sees
// one CONNECT for each fetch. Direct is the path of a socket, the proxy is the path of a tunnel. In a child process:
// a report to a tunnel in the pool uses freed memory, which only a sanitizer build shows.
it.concurrent.each(["direct", "through a CONNECT proxy"])(
  "fetch (%s) gets the response that arrives in the same read as a refused renegotiation",
  async route => {
    using proxy = route === "direct" ? undefined : await startRecordingProxy();
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          // The environment must not choose the route.
          const proxy = process.env.PROXY_PORT
            ? { url: "http://127.0.0.1:" + process.env.PROXY_PORT, respectNoProxy: false }
            : false;
          for (let i = 0; i < 2; i++) {
            const res = await fetch("https://localhost:" + process.env.SERVER_PORT + "/response-first", {
              tls: { ca: process.env.SERVER_CERT },
              proxy,
            });
            console.log(res.status, await res.text());
          }
        `,
      ],
      env: {
        ...bunEnv,
        SERVER_PORT: String(responseFirstRelayPort),
        PROXY_PORT: proxy ? String(proxy.port) : "",
        SERVER_CERT: tls.cert,
        ASAN_OPTIONS: ((bunEnv.ASAN_OPTIONS ?? "") + ":symbolize=0").replace(/^:/, ""),
      },
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const connect = `CONNECT localhost:${responseFirstRelayPort} HTTP/1.1`;
    expect({
      stdout,
      exitCode,
      signalCode: proc.signalCode,
      tunnels: proxy?.requests.map(request => request.requestLine),
      stderr,
    }).toEqual({
      stdout: "200 ok\n200 ok\n",
      exitCode: 0,
      signalCode: null,
      tunnels: proxy && [connect, connect],
      stderr: expect.any(String),
    });
  },
);

// In a child process: with no error to report, an assert-enabled build aborts when it makes an Error with no message.
it("a Valkey client fails its command with the protocol error when the client refuses a renegotiation", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const client = new Bun.RedisClient("rediss://localhost:" + process.env.SERVER_PORT, {
          tls: { ca: process.env.SERVER_CERT },
          autoReconnect: false,
        });
        const outcome = await client.get("key").then(
          value => "value " + value,
          err => err.code + ": " + err.message,
        );
        console.log(outcome);
        client.close();
      `,
    ],
    env: {
      ...bunEnv,
      SERVER_PORT: String(backToBackPort),
      SERVER_CERT: tls.cert,
      // An abort of an ASAN build must not spend the test's time on symbols.
      ASAN_OPTIONS: ((bunEnv.ASAN_OPTIONS ?? "") + ":symbolize=0").replace(/^:/, ""),
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode, stderr }).toEqual({
    stdout: `EPROTO: ${NO_RENEGOTIATION}`,
    exitCode: 0,
    signalCode: null,
    stderr: expect.any(String),
  });
});

// A second HELLO draws a reply too, and every later command then gets the reply to the one before it.
it.concurrent.each(["HELLO", "GET a"])(
  "a Valkey client sends HELLO once when the server renegotiates before it answers %s",
  async renegotiateAt => {
    await using server = Bun.spawn({
      cmd: [
        "node",
        "-e",
        `
        const { SERVER_CERT: cert, SERVER_KEY: key, RENEGOTIATE_AT } = process.env;
        const server = require("tls").createServer({ cert, key, maxVersion: "TLSv1.2" }, socket => {
          const received = [];
          socket.on("error", () => {});
          socket.on("close", () => console.log(received.join()));
          let pending = "";
          socket.on("data", chunk => {
            pending += chunk;
            for (let match; (match = /HELLO|GET\\r\\n\\$1\\r\\n(.)/.exec(pending)); ) {
              pending = pending.slice(match.index + match[0].length);
              const name = match[1];
              const command = name ? "GET " + name : "HELLO";
              const answer = () => socket.write("+" + (name ?? "OK") + "\\r\\n");
              if (command === RENEGOTIATE_AT && !received.includes(command)) socket.renegotiate({}, answer);
              else answer();
              received.push(command);
            }
          });
        });
        server.listen(0, "127.0.0.1", () => console.log(server.address().port));
        `,
      ],
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
      env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key, RENEGOTIATE_AT: renegotiateAt },
    });
    const output = lines(server.stdout);
    const port = Number((await output.next()).value);
    const client = new RedisClient(`rediss://localhost:${port}`, { tls: { ca: tls.cert }, autoReconnect: false });
    const values: unknown[] = [];
    try {
      for (const key of ["a", "b", "c"]) values.push(await client.get(key));
    } finally {
      client.close();
    }
    expect({ values, received: (await output.next()).value }).toEqual({
      values: ["a", "b", "c"],
      received: "HELLO,GET a,GET b,GET c",
    });
  },
);

// Scripted SQL servers. Each starts in plaintext and moves to TLS 1.2 after the client asked for it. REPLIES holds the
// bytes to answer with, by what the client sent. The server renegotiates when it has read the message in
// RENEGOTIATE_AT and answers that message when the renegotiation has finished. When the connection closes it prints
// what it received.
const sqlServerPrelude = /* js */ `
  const net = require("net");
  const replies = JSON.parse(process.env.REPLIES);
  const received = [];
  const reply = (socket, message) => {
    received.push(message);
    const answer = () => socket.write(Buffer.from(replies[message] ?? replies.other, "hex"));
    if (message === process.env.RENEGOTIATE_AT) socket.renegotiate({}, err => (err ? socket.destroy(err) : answer()));
    else answer();
  };
  const secure = require("tls").createServer(
    { cert: process.env.SERVER_CERT, key: process.env.SERVER_KEY, maxVersion: "TLSv1.2" },
    socket => {
      let pending = Buffer.alloc(0);
      socket.on("error", () => {});
      socket.on("close", () => console.log(JSON.stringify(received)));
      socket.on("data", chunk => {
        pending = Buffer.concat([pending, chunk]);
        for (let length; (length = messageLength(pending)) <= pending.length; pending = pending.subarray(length)) {
          const message = describe(pending.subarray(0, length));
          if (message) reply(socket, message);
        }
      });
    },
  );
  secure.listen(0, "127.0.0.1");
  // Reads the client's request for TLS, which is requestLength(pending) bytes long, in however many reads it
  // arrives. Then hands the connection to the TLS server, with what the client sent behind the request.
  const secureAfter = (plain, requestLength, accept) => {
    let pending = Buffer.alloc(0);
    plain.on("data", function onData(chunk) {
      pending = Buffer.concat([pending, chunk]);
      if (requestLength(pending) > pending.length) return;
      plain.off("data", onData);
      plain.pause();
      const inner = net.connect(secure.address().port, "127.0.0.1", () => {
        if (accept) plain.write(accept);
        inner.write(pending.subarray(requestLength(pending)));
        plain.pipe(inner).pipe(plain);
      });
      // Without the TLS server the client would wait for nothing: close its connection, so that its query rejects.
      inner.on("error", () => plain.destroy());
    });
  };
  const listen = onPlain => {
    const server = net.createServer(plain => {
      plain.on("error", () => {});
      onPlain(plain);
    });
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  };
`;

// A packet is the length of its payload in 3 bytes, a sequence id, and the payload. The server greets first. The
// client answers with an SSLRequest packet, and everything after that packet is TLS. The first packet over TLS is the
// login. A query is the byte 0x03 (COM_QUERY) and its text, and 0x01 (COM_QUIT) ends the session.
const renegotiatingMySQLServer = /* js */ `
  const messageLength = pending => (pending.length < 4 ? Infinity : 4 + pending.readUIntLE(0, 3));
  const describe = packet => {
    if (received.length === 0) return "login";
    if (packet[4] === 0x03) return packet.toString("latin1", 5);
    return packet[4] === 0x01 ? "" : "not a query";
  };
  listen(plain => {
    plain.write(Buffer.from(replies.greeting, "hex"));
    secureAfter(plain, messageLength);
  });
`;

// The client asks for TLS with an SSLRequest of 8 bytes. The answer is the byte "S", and everything after it is TLS.
// The first message over TLS is the startup message: its length, then its content. Every later message has a type
// byte in front of the length. "Q" is a query and its text, and "X" ends the session.
const renegotiatingPostgresServer = /* js */ `
  const typed = pending => received.length > 0 && pending[0] !== 0;
  const messageLength = pending =>
    pending.length < 5 ? Infinity : typed(pending) ? 1 + pending.readUInt32BE(1) : pending.readUInt32BE(0);
  const describe = message => {
    if (!typed(message)) return "startup";
    if (message[0] === 0x51) return message.toString("latin1", 5, message.length - 1);
    return message[0] === 0x58 ? "" : "not a query";
  };
  listen(plain => secureAfter(plain, () => 8, "S"));
`;

const words = ["first", "second", "third", "fourth"];
const hex = (replies: Record<string, Buffer>) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(replies).map(([message, bytes]) => [message, bytes.toString("hex")])),
  );

const sqlDrivers = [
  {
    name: "MySQL",
    server: renegotiatingMySQLServer,
    url: (port: number) => `mysql://user:secret@127.0.0.1:${port}/db`,
    query: (word: string) => `select '${word}'`,
    replies: {
      greeting: mysqlHandshakeV10({ capabilities: MYSQL_DEFAULT_CAPABILITIES | MYSQL_CLIENT_SSL }),
      // The login packet is number 2 of its exchange: the greeting is 0 and the SSLRequest is 1.
      login: mysqlOkPacket(3),
      other: mysqlOkPacket(1),
      ...Object.fromEntries(
        words.map(word => [`select '${word}'`, mysqlTextResultSet(1, [{ name: "word", type: 0xfd }], [[word]])]),
      ),
    },
    value: (result: any) => result[0]?.word,
    session: ["login", "SET time_zone = '+00:00'"],
  },
  {
    name: "Postgres",
    server: renegotiatingPostgresServer,
    url: (port: number) => `postgres://user:secret@127.0.0.1:${port}/db`,
    query: (word: string) => `update ${word}`,
    replies: {
      startup: Buffer.concat([pgAuthenticationOk(), pgReadyForQuery()]),
      other: Buffer.concat([pgCommandComplete("SET"), pgReadyForQuery()]),
      ...Object.fromEntries(
        words.map((word, index) => [
          `update ${word}`,
          Buffer.concat([pgCommandComplete(`UPDATE ${index + 1}`), pgReadyForQuery()]),
        ]),
      ),
    },
    value: (result: any) => words[result.count - 1],
    session: ["startup"],
  },
];

// The driver checks the server's identity and starts its session when the TLS handshake is reported. The report of a
// renegotiation must do neither again: a server answers a second login too, and every later query then gets the reply
// to the query before it. The server renegotiates before it answers the first message of the session, when the driver
// still waits for its login to be accepted, or before it answers a query.
it.concurrent.each(
  sqlDrivers.flatMap(driver =>
    [driver.session[0], driver.query("second")].map(renegotiateAt => ({ ...driver, renegotiateAt })),
  ),
)(
  "Bun.SQL starts its $name session once when the server renegotiates before it answers $renegotiateAt",
  async ({ server: script, url, query, replies, value, session, renegotiateAt }) => {
    await using server = Bun.spawn({
      cmd: ["node", "-e", sqlServerPrelude + script],
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
      env: {
        ...bunEnv,
        SERVER_CERT: tls.cert,
        SERVER_KEY: tls.key,
        REPLIES: hex(replies),
        RENEGOTIATE_AT: renegotiateAt,
      },
    });
    const output = lines(server.stdout);
    const port = Number((await output.next()).value);
    const values: unknown[] = [];
    let identityChecks = 0;
    {
      await using sql = new SQL(url(port), {
        max: 1,
        tls: { ca: tls.cert, checkServerIdentity: () => void identityChecks++ },
      });
      for (const word of words) values.push(value(await sql.unsafe(query(word)).simple()));
    }
    expect({ values, identityChecks, received: JSON.parse((await output.next()).value!) }).toEqual({
      values: words,
      identityChecks: 1,
      received: [...session, ...words.map(query)],
    });
  },
);

// A renegotiation reports the certificate check of its own handshake. The client ends its write side while the first
// handshake still runs, which sends nothing but marks the TLS session as shut down. That state must not turn the
// failed check of the renegotiated handshake into a pass. Runs the client over a Duplex, the SSLWrapper path.
// Node cannot be the client here: its own end() mid-handshake fails the connection with ERR_STREAM_WRITE_AFTER_END.
it.concurrent.each([false, true])(
  "a renegotiation keeps the failed certificate check (end() mid-handshake: %p)",
  async end => {
    await using server = Bun.spawn({
      cmd: [
        "node",
        "-e",
        `
        const tls = require("tls");
        const server = tls.createServer(
          {
            cert: process.env.SERVER_CERT,
            key: process.env.SERVER_KEY,
            minVersion: "TLSv1.2",
            maxVersion: "TLSv1.2",
            allowHalfOpen: true,
          },
          socket => {
            socket.on("error", () => {});
            socket.renegotiate({ rejectUnauthorized: false }, err => {
              if (err) socket.destroy(err);
              else socket.write("after-reneg");
            });
          },
        );
        server.listen(0, "127.0.0.1", () => console.log(server.address().port));
      `,
      ],
      stdout: "pipe",
      stderr: "inherit",
      stdin: "ignore",
      env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
    });
    const { value } = await server.stdout.getReader().read();
    const port = Number(new TextDecoder().decode(value).trim());

    const raw = netConnect(port, "127.0.0.1");
    raw.on("error", () => {});
    let firstWrite = true;
    const duplex = new Duplex({
      read() {},
      write(chunk: Buffer, encoding: string, callback: () => void) {
        raw.write(chunk, callback);
        if (end && firstWrite) {
          firstWrite = false;
          setImmediate(() => socket.end());
        }
      },
    });
    // The TLS socket's write side ends locally. The transport stays open, so the renegotiation can still run.
    duplex.end = () => duplex;
    raw.on("data", (chunk: Buffer) => duplex.push(chunk));
    raw.on("end", () => duplex.push(null));
    raw.on("close", () => duplex.destroy());

    const outcome = Promise.withResolvers<string[]>();
    const events: string[] = [];
    const check = (event: string) =>
      events.push(`${event} authorized=${socket.authorized} authError=${socket.authorizationError}`);
    const socket = tlsConnect({ socket: duplex, servername: "localhost", rejectUnauthorized: false });
    socket.on("secureConnect", () => check("secureConnect"));
    socket.on("data", (chunk: Buffer) => {
      check(`data ${chunk}`);
      outcome.resolve(events);
    });
    socket.on("error", (err: NodeJS.ErrnoException) => {
      events.push(`error ${err.code}`);
      outcome.resolve(events);
    });
    socket.on("close", () => outcome.resolve(events));
    try {
      // Two handshakes, then the data the server sends once the renegotiation completed. Every observation of the
      // client reports the self-signed certificate of the server.
      expect(await outcome.promise).toEqual([
        "secureConnect authorized=false authError=DEPTH_ZERO_SELF_SIGNED_CERT",
        "secureConnect authorized=false authError=DEPTH_ZERO_SELF_SIGNED_CERT",
        "data after-reneg authorized=false authError=DEPTH_ZERO_SELF_SIGNED_CERT",
      ]);
    } finally {
      socket.destroy();
      raw.destroy();
    }
  },
);

it("should fail if renegotiation fails using tls module", async () => {
  const { promise, resolve, reject } = Promise.withResolvers();

  const socket = require("tls").connect({
    rejectUnauthorized: true,
    host: url.hostname,
    port: url.port,
  });
  let data = "";
  socket.on("data", (chunk: Buffer) => {
    data += chunk.toString();
    if (data.indexOf("0\r\n\r\n") !== -1) {
      const result = data.split("\r\n\r\n")[1].split("\r\n")[1];
      resolve(result);
    }
  });
  socket.on("error", reject);
  socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
  try {
    await promise;
    expect.unreachable();
  } catch (e: any) {
    expect(e.code).toBe("DEPTH_ZERO_SELF_SIGNED_CERT");
  }
});

// Plays a WebSocket server by hand and renegotiates when the client's first frame arrives.
// By then the connected WebSocket client owns the socket, not the upgrade client that
// verified the certificate. After the renegotiation it sends a text frame and a Close frame
// with code 1000. It answers a CONNECT request first, so it can also play an HTTPS proxy in
// front of a ws:// target. With OTHER_CERT it presents that certificate in the renegotiation.
// Its second line of output says how the renegotiation ended, so that a broken fixture
// does not pass for a client that refused the renegotiation.
const renegotiatingWebSocketServer = /* js */ `
  const tls = require("tls");
  const crypto = require("crypto");
  const server = tls.createServer(
    { cert: process.env.SERVER_CERT, key: process.env.SERVER_KEY, minVersion: "TLSv1.2", maxVersion: "TLSv1.2" },
    socket => {
      socket.on("error", err => {
        const alert = /SSL alert number (\\d+)/.exec(err.message);
        console.log(alert ? "client sent alert " + alert[1] : "error " + err.code);
      });
      let head = "";
      socket.on("data", function onHead(chunk) {
        head += chunk.toString("latin1");
        if (!head.includes("\\r\\n\\r\\n")) return;
        if (head.startsWith("CONNECT ")) {
          head = "";
          socket.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
          return;
        }
        socket.off("data", onHead);
        const key = /sec-websocket-key:\\s*(\\S+)/i.exec(head)[1];
        const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        socket.write(
          "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n" +
            "Sec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n",
        );
        socket.once("data", () => {
          if (process.env.OTHER_CERT) {
            socket.setKeyCert(tls.createSecureContext({ cert: process.env.OTHER_CERT, key: process.env.OTHER_KEY }));
          }
          socket.renegotiate({ rejectUnauthorized: false }, err => {
            if (err) return socket.destroy(err);
            console.log("renegotiated");
            const text = Buffer.from("after renegotiation");
            socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text, Buffer.from([0x88, 0x02, 0x03, 0xe8])]));
          });
        });
      });
    },
  );
  server.listen(0, () => console.log(server.address().port));
`;

// A second self-signed certificate for the same names as the harness certificate.
const otherCertificate = {
  cert: readFileSync(join(import.meta.dir, "..", "..", "bun", "http", "fixtures", "cert.pem"), "utf8"),
  key: readFileSync(join(import.meta.dir, "..", "..", "bun", "http", "fixtures", "cert.key"), "utf8"),
};

async function webSocketAcrossRenegotiation(
  url: (port: number) => string,
  options: { proxy?: (port: number) => string; changeCertificate?: boolean } = {},
): Promise<{ client: string[]; server: string | undefined }> {
  await using server = Bun.spawn({
    cmd: ["node", "-e", renegotiatingWebSocketServer],
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: {
      ...bunEnv,
      SERVER_CERT: tls.cert,
      SERVER_KEY: tls.key,
      ...(options.changeCertificate && { OTHER_CERT: otherCertificate.cert, OTHER_KEY: otherCertificate.key }),
    },
  });
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  // Line `index` of the server's output, or undefined when the server exits before it prints that line.
  async function serverLine(index: number): Promise<string | undefined> {
    while (output.split("\n").length < index + 2) {
      const { value, done } = await reader.read();
      if (done) return undefined;
      output += decoder.decode(value, { stream: true });
    }
    return output.split("\n")[index].trim();
  }
  const port = Number(await serverLine(0));

  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  const ws = new WebSocket(url(port), {
    tls: { ca: [tls.cert, otherCertificate.cert] },
    ...(options.proxy && { proxy: options.proxy(port) }),
  });
  ws.onopen = () => {
    events.push("open");
    ws.send("renegotiate now");
  };
  ws.onmessage = event => events.push(`message: ${event.data}`);
  ws.onclose = event => {
    events.push(`close ${event.code}`);
    closed.resolve();
  };
  await closed.promise;
  return { client: events, server: await serverLine(1) };
}

// An IP address host sends no SNI, so the name for the certificate check of the
// renegotiation cannot come from the TLS session.
it.concurrent.each(["localhost", "127.0.0.1", ...(isIPv6() ? ["[::1]"] : [])])(
  "WebSocket to %s stays open when the server renegotiates",
  async host => {
    expect(await webSocketAcrossRenegotiation(port => `wss://${host}:${port}/`)).toEqual({
      client: ["open", "message: after renegotiation", "close 1000"],
      server: "renegotiated",
    });
  },
);

// The TLS peer is the proxy, so the certificate is checked against the name of the proxy,
// not against the host in the WebSocket URL.
it.concurrent.each(["localhost", "127.0.0.1"])(
  "WebSocket through an HTTPS proxy at %s stays open when the proxy renegotiates",
  async host => {
    const result = await webSocketAcrossRenegotiation(() => "ws://target.invalid/", {
      proxy: port => `https://${host}:${port}`,
    });
    expect(result).toEqual({
      client: ["open", "message: after renegotiation", "close 1000"],
      server: "renegotiated",
    });
  },
);

// The client trusts both certificates and both are valid for the host. The second one is
// refused only because a renegotiation must present the certificate of the first handshake.
// Alert 47 is illegal_parameter, which BoringSSL sends for a changed certificate.
it.concurrent.each(["localhost", "127.0.0.1"])(
  "WebSocket to %s closes when the server changes its certificate in a renegotiation",
  async host => {
    const result = await webSocketAcrossRenegotiation(port => `wss://${host}:${port}/`, {
      changeCertificate: true,
    });
    expect(result).toEqual({ client: ["open", "close 1006"], server: "client sent alert 47" });
  },
);

// A server can ask for the client certificate in a renegotiation only (IIS, Apache per-location SSLVerifyClient).
const nodeKeys = join(import.meta.dir, "..", "test", "fixtures", "keys");
const agent3 = {
  cert: readFileSync(join(nodeKeys, "agent3-cert.pem"), "utf8"),
  key: readFileSync(join(nodeKeys, "agent3-key.pem"), "utf8"),
};

it("fetch sends the client certificate a renegotiation asks for", async () => {
  const res = await fetch(url, { keepalive: false, tls: { ca: tls.cert, ...agent3 } });
  expect({ body: await res.text(), peerCN: res.headers.get("x-peer-cn") }).toEqual({
    body: "Hello World",
    peerCN: "agent3",
  });
});

it("fetch through a CONNECT proxy sends the client certificate a renegotiation asks for", async () => {
  // An ambient NO_PROXY applies to an explicit `proxy` option too and would send this request direct.
  const noProxyKeys = ["NO_PROXY", "no_proxy"];
  const saved = noProxyKeys.map(key => [key, Bun.env[key]] as const);
  for (const key of noProxyKeys) Bun.env[key] = "";
  try {
    using proxy = await startRecordingProxy();
    const res = await fetch(url, {
      keepalive: false,
      tls: { ca: tls.cert, ...agent3 },
      proxy: `http://127.0.0.1:${proxy.port}`,
    });
    expect({ body: await res.text(), peerCN: res.headers.get("x-peer-cn") }).toEqual({
      body: "Hello World",
      peerCN: "agent3",
    });
    expect(proxy.requests.map(r => r.requestLine)).toEqual([`CONNECT localhost:${url.port} HTTP/1.1`]);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete Bun.env[key];
      else Bun.env[key] = value;
    }
  }
});

// The server renegotiates once for each request, which the default budget (3 in 600 s) allows. A limit of 0 counts
// only next to a window, since 0 for both means the default. Direct is the path of a socket, the proxy is the path of
// a tunnel.
it.each(["direct", "through a CONNECT proxy"])(
  "fetch (%s) refuses a renegotiation when the tls options allow none",
  async route => {
    using proxy = route === "direct" ? undefined : await startRecordingProxy();
    const outcome = await fetch(url, {
      keepalive: false,
      tls: { ca: tls.cert, ...agent3, clientRenegotiationLimit: 0, clientRenegotiationWindow: 600 },
      // The environment must not choose the route.
      proxy: proxy ? { url: `http://127.0.0.1:${proxy.port}`, respectNoProxy: false } : false,
    }).then(
      res => `status ${res.status}`,
      (err: NodeJS.ErrnoException) => `${err.name} ${err.code}`,
    );
    expect(outcome).toBe("TypeError EPROTO");
  },
);

it("Bun.connect sends the client certificate a renegotiation asks for", async () => {
  const response = Promise.withResolvers<string>();
  let received = "";
  const socket = await Bun.connect({
    hostname: url.hostname,
    port: Number(url.port),
    tls: { ca: tls.cert, ...agent3 },
    socket: {
      open: socket => void socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"),
      data(_socket, chunk) {
        received += chunk.toString();
        if (received.includes("0\r\n\r\n")) response.resolve(received);
      },
      error: (_socket, error) => response.reject(error),
      close: () => response.reject(new Error("closed before the response: " + received)),
    },
  });
  try {
    expect(await response.promise).toContain("X-Peer-CN: agent3\r\n");
  } finally {
    socket.end();
  }
});

it("getCertificate() stays the one that was sent when a renegotiation asks for none", async () => {
  await using server = Bun.spawn({
    cmd: [
      "node",
      "-e",
      `const server = require("tls").createServer({
        cert: process.env.SERVER_CERT,
        key: process.env.SERVER_KEY,
        maxVersion: "TLSv1.2",
        requestCert: true,
        rejectUnauthorized: false,
        sigalgs: "rsa_pss_rsae_sha256",
        secureOptions: require("crypto").constants.SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION,
      }, socket => {
        const received = socket.getPeerCertificate().subject.CN;
        socket.on("error", () => {});
        socket.once("data", () => socket.renegotiate({ requestCert: false }, err => socket.end(err ? err.code : received)));
      }).listen(0, "127.0.0.1", () => console.log(server.address().port));`,
    ],
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const { value } = await server.stdout.getReader().read();
  const client = tlsConnect({
    port: Number(new TextDecoder().decode(value)),
    host: "127.0.0.1",
    ca: tls.cert,
    key: [agent3.key, readFileSync(join(nodeKeys, "ec10-key.pem"), "utf8")],
    cert: [agent3.cert, readFileSync(join(nodeKeys, "ec10-cert.pem"), "utf8")],
  });
  const reported = () => (client.getCertificate() as { subject: { CN: string } }).subject.CN;
  const { promise, resolve, reject } = Promise.withResolvers<Record<string, string>>();
  let before: string;
  client.once("secureConnect", () => {
    before = reported();
    client.write("renegotiate");
  });
  client.once("data", received => resolve({ received: String(received), before, after: reported() }));
  client.on("error", reject).on("close", () => reject(new Error("closed before the answer")));
  try {
    expect(await promise).toEqual({ received: "agent3", before: "agent3", after: "agent3" });
  } finally {
    client.destroy();
  }
});

// TLS 1.2 servers that renegotiate at a moment when no application data follows, so only the end of the renegotiation
// itself can report it. The process prints the ports of:
// 1. "ends": renegotiates right after the handshake, then ends the connection.
// 2. "stays open": the same, then sends nothing and keeps the connection open.
// 3, 4. A relay to 1 and to 2 that gives the client the server's Finished and the HelloRequest in one write.
// 5. A relay to 1 that gives the client the Finished of the renegotiation and the close_notify in one write.
// 6. A relay to 2 that answers the ClientHello of the renegotiation with a FIN.
// 7. An HTTP origin that renegotiates when a request arrived, then answers it. For an Upgrade request it answers 101, a
//    text frame and a Close frame. When a connection closes it prints the path and how many request lines it got.
const quietRenegotiationServers = /* js */ `
  const crypto = require("crypto");
  const net = require("net");
  const tls = require("tls");
  const options = {
    cert: process.env.SERVER_CERT,
    key: process.env.SERVER_KEY,
    minVersion: "TLSv1.2",
    maxVersion: "TLSv1.2",
    // A full handshake each time, so the server's Finished is the last message for every client.
    secureOptions: crypto.constants.SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION,
  };
  const quiet = then =>
    tls.createServer(options, socket => {
      socket.on("error", () => {});
      socket.resume();
      socket.renegotiate({ rejectUnauthorized: false }, err => err || then(socket));
    });
  const ends = quiet(socket => socket.end());
  const staysOpen = quiet(() => {});

  const CHANGE_CIPHER_SPEC = 20;
  // Calls shape(record, from, to) for each whole TLS record, in both directions.
  const relay = (target, shape) =>
    net.createServer(client => {
      const upstream = net.connect(target.address().port, "127.0.0.1");
      for (const [from, to] of [[client, upstream], [upstream, client]]) {
        let pending = Buffer.alloc(0);
        from.on("error", () => {});
        from.on("close", () => to.destroy());
        from.on("end", () => to.end());
        const state = {};
        from.on("data", chunk => {
          pending = Buffer.concat([pending, chunk]);
          while (pending.length >= 5 && pending.length >= 5 + pending.readUInt16BE(3)) {
            const record = pending.subarray(0, 5 + pending.readUInt16BE(3));
            pending = pending.subarray(record.length);
            shape(record, from === client, to, state, client);
          }
        });
      }
    });
  // Gives the client the server's ChangeCipherSpec number \`nth\` and the two records behind it in one write.
  const coalesce = nth => (record, fromClient, to, state) => {
    if (fromClient || state.released) return void to.write(record);
    if (!state.held && (record[0] !== CHANGE_CIPHER_SPEC || (state.seen = (state.seen ?? 0) + 1) !== nth)) {
      return void to.write(record);
    }
    (state.held ??= []).push(record);
    if (state.held.length < 3) return;
    state.released = true;
    to.write(Buffer.concat(state.held));
  };
  // Behind the client's first ChangeCipherSpec come its Finished and the ClientHello of the renegotiation.
  const cut = (record, fromClient, to, state, client) => {
    if (!fromClient) return void to.write(record);
    if (state.behind === 1) return void client.end();
    if (state.behind === 0 || record[0] === CHANGE_CIPHER_SPEC) state.behind = state.behind === 0 ? 1 : 0;
    to.write(record);
  };

  const origin = tls.createServer(options, socket => {
    let received = "";
    let asked = false;
    socket.on("error", () => {});
    socket.on("data", chunk => {
      received += chunk.toString("latin1");
      if (asked || !received.includes("\\r\\n\\r\\n")) return;
      asked = true;
      socket.renegotiate({ rejectUnauthorized: false }, err => {
        if (err) return socket.destroy();
        const key = /sec-websocket-key:\\s*(\\S+)/i.exec(received)?.[1];
        if (!key) return socket.write("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\nConnection: close\\r\\n\\r\\nok");
        const accept = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        socket.write(
          "HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n" +
            "Sec-WebSocket-Accept: " + accept + "\\r\\n\\r\\n",
        );
        socket.end(Buffer.from([0x81, 0x02, 0x68, 0x69, 0x88, 0x02, 0x03, 0xe8]));
      });
    });
    socket.on("close", () => {
      const lines = received.match(/(GET|POST) \\S+ HTTP\\/1\\.1\\r\\n/g) ?? [];
      console.log(lines[0]?.split(" ")[1] + " " + lines.length);
    });
  });

  const servers = [
    ends,
    staysOpen,
    relay(ends, coalesce(1)),
    relay(staysOpen, coalesce(1)),
    relay(ends, coalesce(2)),
    relay(staysOpen, cut),
    origin,
  ];
  let listening = 0;
  for (const server of servers) {
    server.listen(0, "127.0.0.1", () => {
      if (++listening === servers.length) console.log(servers.map(server => server.address().port).join(" "));
    });
  }
`;

let quiet: Record<"ends" | "staysOpen" | "endsCoalesced" | "staysOpenCoalesced" | "closeCoalesced" | "cut", number>;
let renegotiatingOrigin: number;
let quietServers: Subprocess<"ignore", "pipe", "inherit">;
// Resolves with the number of request lines that the origin got on the connection that asked for `path`.
const requestLines = new Map<string, PromiseWithResolvers<number>>();
function requestLinesFor(path: string) {
  if (!requestLines.has(path)) requestLines.set(path, Promise.withResolvers<number>());
  return requestLines.get(path)!;
}
beforeAll(async () => {
  quietServers = Bun.spawn({
    cmd: ["node", "-e", quietRenegotiationServers],
    stdout: "pipe",
    stderr: "inherit",
    stdin: "ignore",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const ports = Promise.withResolvers<number[]>();
  (async () => {
    let output = "";
    for await (const chunk of quietServers.stdout.pipeThrough(new TextDecoderStream())) {
      output += chunk;
      const lines = output.split("\n");
      output = lines.pop()!;
      for (const line of lines) {
        const [path, count] = line.split(" ");
        if (path.startsWith("/")) requestLinesFor(path).resolve(Number(count));
        else ports.resolve(line.split(" ").map(Number));
      }
    }
    ports.reject(new Error("the servers exited before they printed their ports"));
  })();
  const [ends, staysOpen, endsCoalesced, staysOpenCoalesced, closeCoalesced, cut, origin] = await ports.promise;
  quiet = { ends, staysOpen, endsCoalesced, staysOpenCoalesced, closeCoalesced, cut };
  renegotiatingOrigin = origin;
});
afterAll(() => quietServers?.kill());

// A node:tls client over TCP, or over a Duplex in front of a TCP socket. Resolves with its events at 'close', or at
// handshake report number `until`. Without `forwardEnd` the Duplex only closes when the TCP socket does.
async function nodeTlsEvents(transport: "TCP" | "a Duplex", port: number, until = Infinity, forwardEnd = true) {
  const events: string[] = [];
  const done = Promise.withResolvers<void>();
  let raw: ReturnType<typeof netConnect> | undefined;
  let duplex: Duplex | undefined;
  if (transport === "a Duplex") {
    const tcp = (raw = netConnect(port, "127.0.0.1"));
    tcp.on("error", () => {});
    duplex = new Duplex({
      read() {},
      write(chunk: Buffer, _encoding: string, callback: () => void) {
        tcp.write(chunk, callback);
      },
      final(callback: () => void) {
        tcp.end();
        callback();
      },
    });
    tcp.on("data", (chunk: Buffer) => duplex!.push(chunk));
    tcp.on("end", () => forwardEnd && duplex!.push(null));
    tcp.on("close", () => duplex!.destroy());
  }
  const socket = tlsConnect({
    ca: tls.cert,
    servername: "localhost",
    ...(duplex ? { socket: duplex } : { port, host: "127.0.0.1" }),
  });
  socket.on("secureConnect", () => events.push("secureConnect"));
  socket.on("secure", () => events.push("secure") === until * 2 && done.resolve());
  socket.on("data", (chunk: Buffer) => events.push(`data ${chunk}`));
  socket.on("end", () => events.push("end"));
  socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
  socket.on("close", (hadError: boolean) => {
    events.push(`close ${hadError}`);
    done.resolve();
  });
  try {
    await done.promise;
    return events;
  } finally {
    socket.destroy();
    raw?.destroy();
  }
}

const twoHandshakes = ["secureConnect", "secure", "secureConnect", "secure"];

it.concurrent.each(["TCP", "a Duplex"] as const)(
  "a renegotiation with no data behind it is reported when it ends, over %s",
  async transport => {
    expect(await nodeTlsEvents(transport, quiet.staysOpen, 2)).toEqual(twoHandshakes);
  },
);

it.concurrent.each(["ends", "closeCoalesced"] as const)(
  "a renegotiation that the server's close follows is reported before the close (%s)",
  async server => {
    expect(await nodeTlsEvents("TCP", quiet[server])).toEqual([...twoHandshakes, "end", "close false"]);
  },
);

it.concurrent(
  "a HelloRequest in the same read as the server's Finished does not hide the first handshake",
  async () => {
    expect(await nodeTlsEvents("TCP", quiet.staysOpenCoalesced, 2)).toEqual(twoHandshakes);
    expect(await nodeTlsEvents("TCP", quiet.endsCoalesced)).toEqual([...twoHandshakes, "end", "close false"]);
  },
);

const duplexes = ["a Duplex", "a Duplex that emits 'drain' in its write()"] as const;
it.concurrent.each(duplexes)("sends a write made in the middle of a renegotiation once, over %s", async duplexKind => {
  const tcp = netConnect(quiet.staysOpen, "127.0.0.1");
  tcp.on("error", () => {});
  const APPLICATION_DATA = 23;
  const sent: number[] = [];
  // The first thing an established session writes here is the ClientHello of the renegotiation.
  const clientHello = Promise.withResolvers<() => void>();
  let established = false;
  const duplex = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding: string, callback: () => void) {
      if (duplexKind !== "a Duplex") this.emit("drain");
      const forward = () => void tcp.write(chunk, callback);
      if (!established) return forward();
      if (sent.push(chunk[0]) === 1) clientHello.resolve(forward);
      else forward();
    },
  });
  tcp.on("data", (chunk: Buffer) => duplex.push(chunk));
  const socket = tlsConnect({ ca: tls.cert, servername: "localhost", socket: duplex });
  try {
    const failed = Promise.withResolvers<never>();
    socket.on("error", failed.reject);
    socket.once("secureConnect", () => (established = true));
    const forward = await Promise.race([clientHello.promise, failed.promise]);
    const written = Promise.withResolvers<void>();
    socket.write("parked", err => (err ? written.reject(err) : written.resolve()));
    forward();
    await Promise.race([written.promise, failed.promise]);
    expect({ last: sent.at(-1), applicationData: sent.filter(type => type === APPLICATION_DATA).length }).toEqual({
      last: APPLICATION_DATA,
      applicationData: 1,
    });
  } finally {
    socket.destroy();
    tcp.destroy();
  }
});

it.concurrent("a transport that closes in the middle of a renegotiation is no report over a Duplex", async () => {
  const events = await nodeTlsEvents("a Duplex", quiet.cut, Infinity, false);
  // Bun also emits 'end'.
  expect(events.filter(event => event !== "end")).toEqual(["secureConnect", "secure", "close false"]);
});

it.concurrent.each([
  { server: "ends", reports: ["handshake true null", "handshake true null"] },
  { server: "cut", reports: ["handshake true null"] },
] as const)("Bun.connect gets one report for each handshake that finished ($server)", async ({ server, reports }) => {
  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  await Bun.connect({
    hostname: "127.0.0.1",
    port: quiet[server],
    tls: { ca: tls.cert, serverName: "localhost" },
    socket: {
      data() {},
      handshake: (_socket, success, error) => void events.push(`handshake ${success} ${error && (error as any).code}`),
      error: (_socket, error) => void events.push(`error ${(error as any).code}`),
      close: () => closed.resolve(),
    },
  });
  await closed.promise;
  expect(events).toEqual([...reports]);
});

// The repeat report must not restart the request: the tunnel rewound to the request headers, and a JS
// checkServerIdentity parked a request that was already waiting for its response.
it.concurrent.each([
  { route: "direct", checkServerIdentity: true },
  { route: "a CONNECT proxy", checkServerIdentity: false },
  { route: "a CONNECT proxy", checkServerIdentity: true },
])(
  "fetch over $route sends its request once when the origin renegotiates (checkServerIdentity: $checkServerIdentity)",
  async ({ route, checkServerIdentity }) => {
    using proxy = route === "direct" ? undefined : await startRecordingProxy();
    const path = `/${route === "direct" ? "direct" : "proxied"}-${checkServerIdentity}`;
    const outcome = await fetch(`https://localhost:${renegotiatingOrigin}${path}`, {
      method: "POST",
      body: "0123456789",
      keepalive: false,
      tls: { ca: tls.cert, ...(checkServerIdentity && { checkServerIdentity: () => undefined }) },
      proxy: proxy ? { url: `http://127.0.0.1:${proxy.port}`, respectNoProxy: false } : false,
    }).then(
      async response => `${response.status} ${await response.text()}`,
      e => e.code,
    );
    expect({ outcome, requestLines: await requestLinesFor(path).promise }).toEqual({
      outcome: "200 ok",
      requestLines: 1,
    });
  },
);

it.concurrent(
  "WebSocket through a CONNECT proxy opens when the origin renegotiates before it answers 101",
  async () => {
    using proxy = await startRecordingProxy();
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const ws = new WebSocket(`wss://localhost:${renegotiatingOrigin}/upgrade`, {
      tls: { ca: tls.cert },
      proxy: `http://127.0.0.1:${proxy.port}`,
    });
    ws.onopen = () => events.push("open");
    ws.onmessage = event => events.push(`message: ${event.data}`);
    ws.onclose = event => {
      events.push(`close ${event.code}`);
      closed.resolve();
    };
    await closed.promise;
    expect({ events, requestLines: await requestLinesFor("/upgrade").promise }).toEqual({
      events: ["open", "message: hi", "close 1000"],
      requestLines: 1,
    });
  },
);

async function* lines(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return;
    buffered += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buffered.indexOf("\n")) >= 0) {
      yield buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
    }
  }
}

// A node TLS 1.2 server that reads and renegotiates only when told to, shared
// by the tests below: see renegotiation-backpressure-fixture.js.
async function startBackpressureServer() {
  const server = Bun.spawn(["node", join(import.meta.dir, "renegotiation-backpressure-fixture.js")], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const output = lines(server.stdout);
  const ready = await output.next();
  return {
    port: Number(String(ready.value).slice("READY ".length)),
    kill: () => server.kill(),
    // The server's side of the connection that was opened last. Its reports
    // come without the connection number; reports of earlier connections are
    // skipped.
    async accepted() {
      let prefix = "";
      const nextLine = async () => {
        while (true) {
          const line = await output.next();
          if (line.done) return "the server exited";
          if (!prefix && / OPEN /.test(line.value)) prefix = line.value.slice(0, line.value.indexOf(" ") + 1);
          if (prefix && line.value.startsWith(prefix)) return line.value.slice(prefix.length);
        }
      };
      expect(await nextLine()).toBe("OPEN mismatchAt=-1");
      return {
        nextLine,
        say(command: string) {
          server.stdin.write(command + "\n");
          server.stdin.flush();
        },
      };
    },
  };
}
let backpressureServer: ReturnType<typeof startBackpressureServer> | undefined;
afterAll(async () => {
  (await backpressureServer)?.kill();
});

// byte[i] === i % 251. The fixture checks every byte it reads against this, so
// it also catches a splice that the cipher accepts.
const uploadPattern = Buffer.alloc(251 * 262);
for (let i = 0; i < uploadPattern.length; i++) uploadPattern[i] = i % 251;

// Upload until a write comes back short, let the server open room for one
// record, then take the HelloRequest. Resolves to what the server saw.
async function renegotiateAgainstAParkedUpload() {
  const server = await (backpressureServer ??= startBackpressureServer());
  let parked = Promise.withResolvers<void>();
  let sent = 0;
  let drains = 0;
  let writing = true;
  const pump = (socket: { write(chunk: Uint8Array): number }) => {
    while (writing) {
      const start = sent % 251;
      const chunk = uploadPattern.subarray(start, start + 64 * 1024);
      const written = socket.write(chunk);
      sent += Math.max(0, written);
      if (written < chunk.length) {
        parked.resolve();
        return;
      }
    }
  };

  using socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    tls: { rejectUnauthorized: false },
    socket: {
      handshake: pump,
      drain(socket) {
        drains++;
        pump(socket);
      },
      data() {},
    },
  });
  const peer = await server.accepted();

  // The server reads nothing, so the upload fills the connection and parks.
  // usockets now holds ciphertext for this socket in its spill buffer.
  await parked.promise;
  // The server reads a little, which gives the client room for one more
  // record. The read must not make the client writable, or the spill drains
  // before the HelloRequest arrives. It does on the first try where the kernel
  // still grows the send buffer, so repeat until a read leaves the upload
  // parked.
  for (let round = 0; round < 6; round++) {
    const drainsBefore = drains;
    parked = Promise.withResolvers<void>();
    peer.say(`A ${256 * 1024}`);
    expect(await peer.nextLine()).toBe("READ mismatchAt=-1");
    // Two loop turns, so a writable event that the read caused has run.
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    if (drains === drainsBefore) break;
    await parked.promise;
  }
  writing = false;
  peer.say("R");
  expect(await peer.nextLine()).toBe("RENEG_REQUEST mismatchAt=-1");
  // Let the server read the rest, so the renegotiation can finish.
  peer.say("D");
  return await peer.nextLine();
}

// A HelloRequest that arrives while the upload is parked on backpressure used
// to put the renegotiation ClientHello in the middle of an application record
// that usockets still held in its spill buffer. The server then failed the MAC
// on that record. Three connections, because about one in eight does not reach
// that state on an unfixed build.
it("keeps sealed ciphertext in order when a renegotiation starts under write backpressure", async () => {
  const seen: string[] = [];
  for (let connection = 0; connection < 3; connection++) {
    seen.push(await renegotiateAgainstAParkedUpload());
  }
  expect(seen).toEqual([
    "RENEG_DONE err=null mismatchAt=-1",
    "RENEG_DONE err=null mismatchAt=-1",
    "RENEG_DONE err=null mismatchAt=-1",
  ]);
});

// After a renegotiation that the server follows with no data, the socket used
// to get no writable event again: an upload that ran into backpressure, or a
// write that landed while the renegotiation was still running, waited for
// 'drain' for ever.
it("delivers drain to an upload that hits backpressure after a renegotiation", async () => {
  const server = await (backpressureServer ??= startBackpressureServer());
  const secure = Promise.withResolvers<void>();
  const parked = Promise.withResolvers<void>();
  let sent = 0;
  let total = Infinity;
  let uploading = false;
  const pump = (socket: { write(chunk: Uint8Array): number }) => {
    while (uploading && sent < total) {
      const start = sent % 251;
      const chunk = uploadPattern.subarray(start, start + Math.min(64 * 1024, total - sent));
      const written = socket.write(chunk);
      sent += Math.max(0, written);
      if (written < chunk.length) {
        if (total === Infinity) {
          // The first short write. One more megabyte has to follow it, and
          // that needs a 'drain'.
          total = sent + 1024 * 1024;
          parked.resolve();
        }
        return;
      }
    }
  };

  using socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: server.port,
    tls: { rejectUnauthorized: false },
    socket: {
      handshake(socket) {
        secure.resolve();
        pump(socket);
      },
      drain: pump,
      data() {},
    },
  });
  const peer = await server.accepted();

  // Wait for the first handshake report, so the HelloRequest cannot arrive in
  // the same read as the server's Finished.
  await secure.promise;
  peer.say("R");
  expect(await peer.nextLine()).toBe("RENEG_REQUEST mismatchAt=-1");
  expect(await peer.nextLine()).toBe("RENEG_DONE err=null mismatchAt=-1");

  // The server reads nothing, so the upload parks: on the full connection, or
  // at once when the client has not yet read the end of the renegotiation.
  uploading = true;
  pump(socket);
  await parked.promise;
  peer.say(`E ${total}`);
  peer.say("D");
  expect(await peer.nextLine()).toBe("GOT_ALL mismatchAt=-1");
});

// A resumed session asked for no key, so its renegotiation has none to use again.
it.concurrent.each([
  ["PSK", "ERR_SSL_NO_CIPHERS_AVAILABLE"],
  ["PSK:ECDHE-RSA-AES128-GCM-SHA256", "ERR_SSL_SERVER_CERT_CHANGED"],
])("a renegotiation doesn't call pskCallback (ciphers: %s)", async (ciphers, afterResumption) => {
  const script = `
    const server = tls.createServer({
      key: process.env.SERVER_KEY,
      cert: process.env.SERVER_CERT,
      ciphers: "PSK-AES128-CBC-SHA:ECDHE-RSA-AES128-GCM-SHA256",
      maxVersion: "TLSv1.2",
      pskCallback(socket, identity) {
        (socket.identities ??= []).push(identity);
        return Buffer.alloc(512, 1);
      },
    }, socket => {
      socket.on("error", () => {});
      socket.once("data", () => socket.renegotiate({}, () => socket.end(String(socket.identities))));
    });
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
  `;
  await using server = Bun.spawn(["node", "-e", script], {
    stdout: "pipe",
    stderr: "inherit",
    env: { ...bunEnv, SERVER_CERT: tls.cert, SERVER_KEY: tls.key },
  });
  const port = Number((await lines(server.stdout).next()).value);
  const identity = Buffer.alloc(256, "a").toString();
  for (const transport of ["dialed", "over a Duplex"]) {
    let session: Buffer | undefined;
    for (const expected of [
      { calls: 1, seen: [`${identity},${identity}`] },
      { calls: 0, seen: [afterResumption] },
    ]) {
      let calls = 0;
      const key = Buffer.alloc(512, 1);
      const seen: string[] = [];
      const raw = transport === "dialed" ? undefined : netConnect(port, "127.0.0.1");
      const client = tlsConnect({
        ...(raw ? { socket: Duplex.from({ readable: raw, writable: raw }) } : { host: "127.0.0.1", port }),
        ca: tls.cert,
        ciphers,
        maxVersion: "TLSv1.2",
        session,
        checkServerIdentity: () => undefined,
        pskCallback: () => (calls++, { psk: key, identity }),
      });
      client.once("secureConnect", () => {
        key.fill(0);
        session = Buffer.from(client.getSession()!);
        client.write("go");
      });
      client.on("data", chunk => seen.push(String(chunk)));
      client.on("error", (error: NodeJS.ErrnoException) => {
        seen.push(error.code!);
        client.destroy();
      });
      await new Promise(resolve => client.on("close", resolve));
      expect({ transport, calls, seen }).toEqual({ transport, ...expected });
    }
  }
});
