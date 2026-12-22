import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, expectMaxObjectTypeCount, isWindows, tempDir, tls } from "harness";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { connect, createSecureContext, createServer, TLSSocket } from "node:tls";
import { decodeErrorAlert, startMalformedServerHelloServer } from "./tls-handshake-alert-utils";

it.if(isWindows)("should work with named pipes and tls", async () => {
  await expectMaxObjectTypeCount(expect, "TLSSocket", 0);
  async function test(pipe_name: string) {
    const { promise: messageReceived, resolve: resolveMessageReceived } = Promise.withResolvers();
    const { promise: clientReceived, resolve: resolveClientReceived } = Promise.withResolvers();
    let client: ReturnType<typeof connect> | null = null;
    let server: ReturnType<typeof createServer> | null = null;
    try {
      server = createServer(tls, socket => {
        socket.on("data", data => {
          const message = data.toString();
          socket.write("Goodbye World!");
          resolveMessageReceived(message);
        });
      });

      server.listen(pipe_name);
      await once(server, "listening");

      client = connect({ path: pipe_name, ca: tls.cert }).on("data", data => {
        const message = data.toString();
        resolveClientReceived(message);
      });

      client?.write("Hello World!");
      const message = await messageReceived;
      expect(message).toBe("Hello World!");
      const client_message = await clientReceived;
      expect(client_message).toBe("Goodbye World!");
    } finally {
      client?.destroy();
      server?.close();
    }
  }

  const batch: Promise<void>[] = [];

  for (let i = 0; i < 200; i++) {
    batch.push(test(`\\\\.\\pipe\\test\\${randomUUID()}`));
    batch.push(test(`\\\\?\\pipe\\test\\${randomUUID()}`));
    if (i % 50 === 0) {
      await Promise.all(batch);
      batch.length = 0;
    }
  }
  await Promise.all(batch);
  // Allow one extra straggler — server.close() resolves before the last
  // accepted socket's finalizer runs on Windows ARM64.
  await expectMaxObjectTypeCount(expect, "TLSSocket", 3);
});

it.if(isWindows)("a write larger than 64 KiB round-trips over a TLS named pipe", async () => {
  // The TLS engine over a pipe hands the pipe all the ciphertext of one write at once.
  const payload = Buffer.alloc(1024 * 1024, Buffer.from(Array.from({ length: 251 }, (_, i) => i)));
  // Resolves with the first `payload.length` bytes `socket` emits.
  const receive = (socket: ReturnType<typeof connect>) => {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    const chunks: Buffer[] = [];
    let received = 0;
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      received += chunk.length;
      if (received >= payload.length) resolve(Buffer.concat(chunks));
    });
    socket.on("error", reject);
    return promise;
  };

  const atServer = Promise.withResolvers<Buffer>();
  let client: ReturnType<typeof connect> | null = null;
  const server = createServer(tls, socket => {
    receive(socket).then(all => {
      socket.write(all);
      atServer.resolve(all);
    }, atServer.reject);
  });
  server.on("tlsClientError", atServer.reject);
  try {
    const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
    server.listen(pipeName);
    await once(server, "listening");

    const socket = connect({ path: pipeName, ca: tls.cert });
    client = socket;
    const atClient = receive(socket);
    socket.on("secureConnect", () => socket.write(payload));

    const [serverGot, clientGot] = await Promise.all([atServer.promise, atClient]);
    expect({ serverGotPayload: serverGot.equals(payload), clientGotPayload: clientGot.equals(payload) }).toEqual({
      serverGotPayload: true,
      clientGotPayload: true,
    });
  } finally {
    client?.destroy();
    server.close();
  }
});

describe("an answer after the client's end()", () => {
  // More than a pipe holds, so most of it is still to be written when the client's close_notify arrives.
  const answer = Buffer.alloc(4 * 1024 * 1024, "answer ");
  const newPath = (dir: string) => (isWindows ? `\\\\.\\pipe\\test\\${randomUUID()}` : join(dir, "answer.sock"));

  it("arrives in full, also at a client that pauses", async () => {
    using dir = tempDir("tls-pipe-answer", {});
    const path = newPath(String(dir));
    const { promise: failed, reject } = Promise.withResolvers<never>();
    const answered = Promise.withResolvers<void>();
    await using server = createServer(tls, socket => {
      socket.on("error", reject);
      socket.on("data", () => {
        socket.end(answer);
        answered.resolve();
      });
    });
    server.on("tlsClientError", reject);
    await once(server.listen(path), "listening");

    const chunks: Buffer[] = [];
    const client = connect({ path, ca: tls.cert }, () => {
      client.pause();
      client.end("question");
    });
    client.on("error", reject);
    client.on("data", chunk => chunks.push(chunk));
    await Promise.race([answered.promise, failed]);
    await new Promise(resolve => setImmediate(resolve));
    client.resume();
    await Promise.race([once(client, "close"), failed]);
    const received = Buffer.concat(chunks);
    expect({ length: received.length, isSame: received.equals(answer) }).toEqual({
      length: answer.length,
      isSame: true,
    });
  });

  // Without reading it: "end" says nothing more, and "write" could.
  it.each([
    ["node:tls", "end"],
    ["node:tls", "write"],
    ["node:net", "write"],
  ] as const)("does not keep a %s server after destroy() (the client has called %s())", async (module, method) => {
    using dir = tempDir("tls-pipe-destroy", {
      "server.js": `
        const { createServer } = require("${module}");
        const server = createServer(JSON.parse(process.env.TLS), socket => {
          socket.on("close", () => console.log("closed"));
          socket.on("data", () => {
            socket.end(Buffer.alloc(${answer.length}));
            server.close();
            setTimeout(() => socket.destroy(), 100);
          });
        });
        server.listen(process.argv[2], () => console.log("listening"));
      `,
    });
    const path = newPath(String(dir));
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(String(dir), "server.js"), path],
      env: { ...bunEnv, TLS: JSON.stringify({ key: tls.key, cert: tls.cert }) },
      stderr: "inherit",
    });
    const output = proc.stdout.getReader();
    const { value: first } = await output.read();
    expect(new TextDecoder().decode(first)).toBe("listening\n");
    const open = module === "node:tls" ? connect : net.connect;
    const client = open({ path, ca: tls.cert }, () => {
      client.pause();
      client[method]("question");
    });
    client.on("error", () => {});
    try {
      expect(await proc.exited).toBe(0);
      const { value: rest } = await output.read();
      expect(new TextDecoder().decode(rest)).toBe("closed\n");
    } finally {
      client.destroy();
    }
  });

  it.each(["node:tls", "node:net"] as const)("is written before 'finish' (%s)", async module => {
    using dir = tempDir("tls-pipe-finish", {});
    const path = newPath(String(dir));
    const { promise: failed, reject } = Promise.withResolvers<never>();
    const answered = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const events: string[] = [];
    const onConnection = (socket: net.Socket) => {
      socket.on("error", reject);
      socket.on("finish", () => events.push("finish"));
      socket.on("close", () => {
        events.push("close");
        closed.resolve();
      });
      socket.once("data", () => {
        socket.write(answer, () => events.push("written"));
        // As node:http ends a connection.
        socket.destroySoon();
        answered.resolve();
      });
    };
    await using server = module === "node:tls" ? createServer(tls, onConnection) : net.createServer(onConnection);
    await once(server.listen(path), "listening");

    const chunks: Buffer[] = [];
    const open = module === "node:tls" ? connect : net.connect;
    const client = open({ path, ca: tls.cert }, () => {
      client.pause();
      client.write("question");
    });
    client.on("error", reject);
    client.on("data", chunk => chunks.push(chunk));
    await Promise.race([answered.promise, failed]);
    await new Promise(resolve => setImmediate(resolve));
    expect(events).toEqual([]);
    client.resume();
    await Promise.race([Promise.all([once(client, "close"), closed.promise]), failed]);
    const received = Buffer.concat(chunks);
    expect({ events, length: received.length, isSame: received.equals(answer) }).toEqual({
      events: ["written", "finish", "close"],
      length: answer.length,
      isSame: true,
    });
  });
});

describe.each(["TLSv1.2", "TLSv1.3"] as const)(
  "%s over a named pipe: write() issued before the handshake completes",
  version => {
    // Same contract as the Duplex transport tests in node-tls-connect.test.ts:
    // the write stays pending through 'secureConnect' and is delivered right
    // after the handshake. TLS 1.2 is the interesting half: a 1.2 client
    // finishes the handshake on the server's Finished without sending
    // anything of its own, so no pipe write completion follows it.
    it.if(isWindows)("is delivered after the handshake", async () => {
      const received = Promise.withResolvers<string>();
      const written = Promise.withResolvers<void>();
      const log: string[] = [];
      let client: ReturnType<typeof connect> | null = null;
      const server = createServer({ ...tls, minVersion: version, maxVersion: version }, socket => {
        socket.on("data", data => received.resolve(`${data} (${socket.getProtocol()})`));
        socket.on("error", received.reject);
      });
      server.on("tlsClientError", received.reject);
      try {
        const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
        server.listen(pipeName);
        await once(server, "listening");

        const socket = connect({ path: pipeName, ca: tls.cert, minVersion: version, maxVersion: version });
        client = socket;
        socket.on("error", received.reject);
        socket.on("secureConnect", () => log.push(`secureConnect writableLength=${socket.writableLength}`));
        socket.write("Hello World!", err => {
          log.push(`write callback err=${err}`);
          written.resolve();
        });

        const [data] = await Promise.all([received.promise, written.promise]);
        expect({ received: data, log }).toEqual({
          received: `Hello World! (${version})`,
          log: ["secureConnect writableLength=12", "write callback err=null"],
        });
      } finally {
        client?.destroy();
        server.close();
      }
    });

    it.if(isWindows)("is failed, not delivered, when a 'secureConnect' listener destroys the socket", async () => {
      // Settles once the server is done with the connection, whichever way the
      // client's teardown lands there (clean close of the accepted socket, or a
      // handshake it could no longer finish); either way every byte the client
      // sent has been consumed by then.
      const serverDone = Promise.withResolvers<void>();
      const writeOutcome = Promise.withResolvers<string>();
      const received: Buffer[] = [];
      let client: ReturnType<typeof connect> | null = null;
      const server = createServer({ ...tls, minVersion: version, maxVersion: version }, socket => {
        socket.on("data", (chunk: Buffer) => received.push(chunk));
        socket.on("error", () => {});
        socket.on("close", () => serverDone.resolve());
      });
      server.on("tlsClientError", () => serverDone.resolve());
      try {
        const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
        server.listen(pipeName);
        await once(server, "listening");

        const socket = connect({ path: pipeName, ca: tls.cert, minVersion: version, maxVersion: version });
        client = socket;
        socket.on("error", serverDone.reject);
        socket.write("parked", err => writeOutcome.resolve(err ? "failed" : "succeeded"));
        socket.on("secureConnect", () => socket.destroy());

        const [outcome] = await Promise.all([writeOutcome.promise, serverDone.promise]);
        expect({ outcome, serverReceived: Buffer.concat(received).toString() }).toEqual({
          outcome: "failed",
          serverReceived: "",
        });
      } finally {
        client?.destroy();
        server.close();
      }
    });
  },
);

describe("a peer that ends the handshake with close_notify over a named pipe", () => {
  // Same contract as the Duplex transport tests in node-tls-duplex-end-verify.test.ts and node-tls-connect.test.ts.
  // The peer keeps the pipe open behind the alert, so only the alert says that no session will come.
  const closeNotify = Buffer.from([0x15, 0x03, 0x03, 0x00, 0x02, 0x01, 0x00]);

  it.if(isWindows)("fails the client's connection with ECONNRESET", async () => {
    const peer = net.createServer(socket => {
      socket.on("error", () => {});
      // The alert is the answer to the ClientHello.
      socket.once("data", () => socket.write(closeNotify));
    });
    let client: ReturnType<typeof connect> | null = null;
    try {
      const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
      peer.listen(pipeName);
      await once(peer, "listening");

      const socket = connect({ path: pipeName, rejectUnauthorized: false });
      client = socket;
      const events: string[] = [];
      const closed = Promise.withResolvers<void>();
      socket.on("secureConnect", () => events.push("secureConnect"));
      socket.on("end", () => events.push("end"));
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.code}`));
      socket.on("close", hadError => {
        events.push(`close ${hadError}`);
        closed.resolve();
      });
      await closed.promise;
      expect(events).toEqual(["end", "error ECONNRESET", "close true"]);
    } finally {
      client?.destroy();
      peer.close();
    }
  });

  it.if(isWindows)("is reported by a tls.Server as 'tlsClientError'", async () => {
    const server = createServer(tls);
    const reported = once(server, "tlsClientError");
    let client: ReturnType<typeof net.connect> | null = null;
    try {
      const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
      server.listen(pipeName);
      await once(server, "listening");

      // The alert is the first record. No ClientHello comes.
      const socket = net.connect(pipeName, () => socket.write(closeNotify));
      client = socket;
      socket.on("error", () => {});
      const [err] = await reported;
      expect({ code: err.code, message: err.message }).toEqual({ code: "ECONNRESET", message: "socket hang up" });
    } finally {
      client?.destroy();
      server.close();
    }
  });
});

it.if(isWindows)("a client over a named pipe sends its fatal alert when the handshake fails", async () => {
  // Same contract as the Duplex transport test in node-tls-connect.test.ts.
  const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
  using server = await startMalformedServerHelloServer(pipeName);
  const client = connect({ path: pipeName, rejectUnauthorized: false });
  client.on("error", () => {});
  try {
    expect(await server.afterClientHello).toEqual(decodeErrorAlert);
  } finally {
    client.destroy();
  }
});

it.if(isWindows)("setSecureContext() rotates the certificate of a server listening on a named pipe", async () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent1 = { key: fixture("agent1-key.pem"), cert: fixture("agent1-cert.pem") };
  const agent3 = { key: fixture("agent3-key.pem"), cert: fixture("agent3-cert.pem") };
  const pipe = `\\\\.\\pipe\\test\\${randomUUID()}`;
  const server = createServer({ ...agent1 }, socket => socket.end("hello"));
  // The common name of the certificate one fresh client is presented with.
  const presented = () =>
    new Promise<string>((resolve, reject) => {
      const client = connect({ path: pipe, rejectUnauthorized: false });
      client.on("error", reject);
      client.on("close", () => reject(new Error("the pipe closed before the server sent anything")));
      client.on("data", () => {
        resolve(client.getPeerCertificate().subject.CN as string);
        client.destroy();
      });
    });
  try {
    server.listen(pipe);
    await once(server, "listening");
    expect(await presented()).toBe("agent1");
    server.setSecureContext({ ...agent3 });
    expect(await presented()).toBe("agent3");
  } finally {
    server.close();
  }
});

// Elsewhere the path is a unix socket, which has its own TLS engine: both have to give the same answers.
describe.each(["a synchronous", "an asynchronous"])("%s SNICallback of a server listening on a pipe path", kind => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent1 = { key: fixture("agent1-key.pem"), cert: fixture("agent1-cert.pem") };
  const agent3 = { key: fixture("agent3-key.pem"), cert: fixture("agent3-cert.pem") };

  async function outcomeOf(answer: () => [Error | null, ReturnType<typeof createSecureContext>?]) {
    using dir = tempDir("tls-pipe-sni", {});
    const path = isWindows ? `\\\\.\\pipe\\test\\${randomUUID()}` : join(String(dir), "sni.sock");
    const asked: string[] = [];
    const server = createServer(
      {
        ...agent1,
        SNICallback(name, callback) {
          asked.push(name);
          if (kind === "a synchronous") callback(...answer());
          else setImmediate(() => callback(...answer()));
        },
      },
      socket => socket.end("hello"),
    );
    server.on("tlsClientError", () => {});
    try {
      await once(server.listen(path), "listening");
      const presented = await new Promise<string>(resolve => {
        const client = connect({ path, servername: "agent3.example", rejectUnauthorized: false });
        client.on("error", err => resolve(`error ${(err as NodeJS.ErrnoException).code}`));
        client.on("close", () => resolve("closed"));
        client.on("data", () => {
          resolve(client.getPeerCertificate().subject.CN as string);
          client.destroy();
        });
      });
      return { asked, presented };
    } finally {
      server.close();
    }
  }

  it("selects the certificate", async () => {
    expect(await outcomeOf(() => [null, createSecureContext(agent3)])).toEqual({
      asked: ["agent3.example"],
      presented: "agent3",
    });
  });

  it("keeps the default certificate when it gives no context", async () => {
    expect(await outcomeOf(() => [null])).toEqual({ asked: ["agent3.example"], presented: "agent1" });
  });

  it("drops the connection when it reports an error", async () => {
    expect(await outcomeOf(() => [new Error("no such name")])).toEqual({
      asked: ["agent3.example"],
      presented: "error ECONNRESET",
    });
  });
});

it.if(isWindows)("should be able to upgrade a named pipe connection to TLS", async () => {
  await expectMaxObjectTypeCount(expect, "TLSSocket", 3);
  const { promise: messageReceived, resolve: resolveMessageReceived } = Promise.withResolvers();
  const { promise: clientReceived, resolve: resolveClientReceived } = Promise.withResolvers();
  let client: ReturnType<typeof net.connect> | ReturnType<typeof connect> | null = null;
  let server: ReturnType<typeof createServer> | null = null;
  async function test(pipe_name: string) {
    try {
      server = createServer(tls, socket => {
        socket.on("data", data => {
          const message = data.toString();
          socket.write("Goodbye World!");
          resolveMessageReceived(message);
        });
      });

      server.listen(pipe_name);
      await once(server, "listening");

      const nonTLSClient = net.connect(pipe_name);
      client = connect({ socket: nonTLSClient, ca: tls.cert }).on("data", data => {
        const message = data.toString();
        resolveClientReceived(message);
      });
      await once(client, "secureConnect");
      client?.write("Hello World!");
      const message = await messageReceived;
      expect(message).toBe("Hello World!");
      const client_message = await clientReceived;
      expect(client_message).toBe("Goodbye World!");
    } finally {
      client?.destroy();
      server?.close();
    }
  }
  await test(`\\\\.\\pipe\\test\\${randomUUID()}`);
  await expectMaxObjectTypeCount(expect, "TLSSocket", 3);
});

// A pipe has no fd for the native upgrade to adopt.
type ServerWrap = (accepted: net.Socket, echo: (secure: TLSSocket) => void, fail: (err: Error) => void) => void;

async function serverWrapRoundTrip(wrap: ServerWrap) {
  const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
  const echoed = Promise.withResolvers<string>();
  const server = net.createServer(accepted => {
    accepted.on("error", echoed.reject);
    wrap(
      accepted,
      secure => {
        secure.on("error", echoed.reject);
        secure.on("data", chunk => secure.end(`echo:${chunk}`));
      },
      echoed.reject,
    );
  });
  server.on("error", echoed.reject);
  let client: TLSSocket | undefined;
  try {
    server.listen(pipeName);
    await once(server, "listening");
    client = connect({ socket: net.connect(pipeName), rejectUnauthorized: false }, () => client!.write("ping"));
    client.on("error", echoed.reject);
    // A pipe write completes once the peer has read it: read through to the server's close_notify.
    let received = "";
    client.on("data", chunk => (received += chunk));
    client.on("end", () => echoed.resolve(received));
    expect(await echoed.promise).toBe("echo:ping");
  } finally {
    client?.destroy();
    server.close();
  }
}

it.if(isWindows)("new TLSSocket(pipeSocket, { isServer: true }) completes a handshake over a named pipe", async () => {
  await serverWrapRoundTrip((accepted, echo) => echo(new TLSSocket(accepted, { isServer: true, ...tls })));
});

it.if(isWindows)("tls.Server wraps a named-pipe connection handed in via emit('connection')", async () => {
  const tlsServer = createServer(tls);
  try {
    await serverWrapRoundTrip((accepted, echo, fail) => {
      tlsServer.once("secureConnection", echo);
      tlsServer.once("tlsClientError", fail);
      tlsServer.emit("connection", accepted);
    });
  } finally {
    tlsServer.close();
  }
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L964-L973
it.if(isWindows)("a TLSSocket over a named pipe that is still connecting emits 'connect'", async () => {
  const received = Promise.withResolvers<string>();
  let client: ReturnType<typeof connect> | null = null;
  const server = createServer(tls, socket => {
    let data = "";
    socket.on("error", received.reject);
    socket.on("data", chunk => (data += chunk));
    socket.on("end", () => {
      received.resolve(data);
      socket.end();
    });
  });
  try {
    const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
    server.listen(pipeName);
    await once(server, "listening");

    const socket = connect({ socket: net.connect(pipeName), ca: tls.cert });
    client = socket;
    const log = [`wrapped connecting=${socket.connecting}`];
    socket.write("before connect;");
    socket.on("connect", () => {
      log.push(`connect connecting=${socket.connecting} pending=${socket.pending}`);
      socket.write("from connect;");
    });
    socket.on("secureConnect", () => {
      log.push("secureConnect");
      socket.end();
    });

    const [fromClient] = await Promise.all([received.promise, once(socket, "close")]);

    expect({ log, fromClient }).toEqual({
      log: ["wrapped connecting=true", "connect connecting=false pending=false", "secureConnect"],
      fromClient: "before connect;from connect;",
    });
  } finally {
    client?.destroy();
    server.close();
  }
});

describe("tls.connect({ socket }) over a named pipe that is already connected", () => {
  async function connectedPipe(onConnection: (socket: TLSSocket) => void) {
    const server = createServer(tls, socket => {
      socket.on("error", () => {});
      onConnection(socket);
    });
    server.on("tlsClientError", () => {});
    const pipeName = `\\\\.\\pipe\\test\\${randomUUID()}`;
    server.listen(pipeName);
    await once(server, "listening");
    const pipe = net.connect(pipeName);
    await once(pipe, "connect");
    return { server, pipe };
  }

  it.if(isWindows)("is not connecting, and end() in the same tick emits 'finish'", async () => {
    const { server, pipe } = await connectedPipe(socket => socket.resume());
    let client: TLSSocket | undefined;
    try {
      client = connect({ socket: pipe, rejectUnauthorized: false });
      const state = { connecting: client.connecting, pending: client.pending, readyState: client.readyState };
      client.end();
      expect(state).toEqual({ connecting: false, pending: false, readyState: "open" });
      await once(client, "finish");
      expect(client.writableFinished).toBe(true);
    } finally {
      client?.destroy();
      pipe.destroy();
      server.close();
    }
  });
});

// Same contract as "tls.connect over a Duplex reports a fatal post-handshake
// SSL error" in node-tls-connect.test.ts, with both TLS peers on a named pipe.
// A plain pipe proxy between them injects a record that cannot authenticate
// once the handshake has completed on both sides.
describe("a fatal post-handshake SSL error over a named pipe", () => {
  const BAD_RECORD = Buffer.concat([Buffer.from([0x17, 0x03, 0x03, 0x00, 0x20]), Buffer.alloc(32, 0x42)]);
  // BoringSSL and OpenSSL 3 name the bad_record_mac alert differently.
  const ALERT_BAD_RECORD_MAC = (process.features as { openssl_is_boringssl?: boolean }).openssl_is_boringssl
    ? "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC"
    : "ERR_SSL_SSL/TLS_ALERT_BAD_RECORD_MAC";

  type Outcome = { event: string; code?: string; library?: string };
  // Settles on the 'error' (expected), or on a 'close' with no 'error' before it (the bug).
  function firstErrorOrClose(socket: net.Socket): Promise<Outcome> {
    return new Promise(resolve => {
      socket.once("error", (err: NodeJS.ErrnoException & { library?: string }) =>
        resolve({ event: "error", code: err.code, library: err.library }),
      );
      socket.once("close", () => resolve({ event: "close" }));
    });
  }

  async function run(inject: (toClient: net.Socket, toServer: net.Socket) => void) {
    let toClient: net.Socket | undefined;
    let toServer: net.Socket | undefined;
    let client: ReturnType<typeof connect> | undefined;
    let serverSocket: ReturnType<typeof connect> | undefined;
    const serverPipe = `\\\\.\\pipe\\test\\${randomUUID()}`;
    const proxyPipe = `\\\\.\\pipe\\test\\${randomUUID()}`;
    const server = createServer(tls);
    const serverOutcome = Promise.withResolvers<Outcome>();
    server.on("secureConnection", s => firstErrorOrClose(s).then(serverOutcome.resolve));
    const proxy = net.createServer(c => {
      toClient = c;
      toServer = net.connect(serverPipe);
      c.pipe(toServer);
      toServer.pipe(c);
      c.on("error", () => {});
      toServer.on("error", () => {});
    });
    try {
      await once(server.listen(serverPipe), "listening");
      const serverSecure = once(server, "secureConnection");
      await once(proxy.listen(proxyPipe), "listening");

      client = connect({ path: proxyPipe, rejectUnauthorized: false });
      const clientOutcome = firstErrorOrClose(client);
      await once(client, "secureConnect");
      [serverSocket] = await serverSecure;

      inject(toClient!, toServer!);
      return { client: await clientOutcome, server: await serverOutcome.promise };
    } finally {
      for (const s of [client, serverSocket, toClient, toServer]) s?.destroy();
      proxy.close();
      server.close();
    }
  }

  it.if(isWindows)("a record that fails to decrypt on the client", async () => {
    expect(await run(toClient => void toClient.write(BAD_RECORD))).toEqual({
      client: { event: "error", code: "ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", library: "SSL routines" },
      // The client's bad_record_mac alert reaches the server as its own error.
      server: { event: "error", code: ALERT_BAD_RECORD_MAC, library: "SSL routines" },
    });
  });

  it.if(isWindows)("a record that fails to decrypt on the server", async () => {
    expect(await run((_toClient, toServer) => void toServer.write(BAD_RECORD))).toEqual({
      client: { event: "error", code: ALERT_BAD_RECORD_MAC, library: "SSL routines" },
      server: { event: "error", code: "ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", library: "SSL routines" },
    });
  });
});

it.if(isWindows)("unref() does not let the process exit before the connect has a result", async () => {
  const script = `require("tls").connect({ path: process.argv[1] }).on("error", error => console.log(error.code)).unref();`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script, `\\\\.\\pipe\\${randomUUID()}`],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("ENOENT\n");
  expect(await proc.exited).toBe(0);
});

// On Windows, the second write waits until the first one is reported, and the program exits before that.
describe.each(["node:net", "node:tls"] as const)("a %s client that exits at 'close'", module => {
  it("has sent all that it wrote in one turn", async () => {
    using dir = tempDir("pipe-exit-at-close", {});
    const path = isWindows ? `\\\\.\\pipe\\test\\${randomUUID()}` : join(String(dir), "s.sock");
    let connection = Promise.withResolvers<string>();
    const onConnection = (socket: net.Socket) => {
      let text = "";
      socket.on("data", chunk => (text += chunk));
      // The client may be gone before the handshake's last records.
      socket.on("error", () => {});
      socket.on("close", () => connection.resolve(text));
    };
    await using server = module === "node:tls" ? createServer(tls, onConnection) : net.createServer(onConnection);
    await once(server.listen(path), "listening");

    const script = `
      let callbacks = 0;
      const socket = require(process.env.MODULE).connect({ path: process.env.PIPE_PATH, rejectUnauthorized: false });
      socket.once(process.env.MODULE === "node:tls" ? "secureConnect" : "connect", () => {
        socket.write("first ", () => callbacks++);
        socket.write("second ", () => callbacks++);
        socket.write("third", () => callbacks++);
        socket.destroySoon();
      });
      socket.on("close", () => {
        console.log(callbacks, socket.bytesWritten >= "first second third".length);
        process.exit();
      });
    `;
    for (let i = 0; i < 10; i++) {
      connection = Promise.withResolvers<string>();
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, MODULE: module, PIPE_PATH: path },
        stdout: "pipe",
        stderr: "inherit",
      });
      const [text, stdout, exitCode] = await Promise.all([connection.promise, proc.stdout.text(), proc.exited]);
      expect({ text, stdout, exitCode }).toEqual({ text: "first second third", stdout: "3 true\n", exitCode: 0 });
    }
  });
});
