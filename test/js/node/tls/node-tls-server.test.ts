import cluster from "cluster";
import crypto from "crypto";
import { readFileSync, realpathSync } from "fs";
import {
  bunEnv,
  bunExe,
  tls as cert1,
  expectToEndAtThrow,
  isASAN,
  isDebug,
  isLinux,
  isWindows,
  nodeExe,
  tempDir,
} from "harness";
import http from "http";
import http2 from "http2";
import https from "https";
import net, { AddressInfo } from "net";
import { createTest } from "node-harness";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter, once } from "node:events";
import { Duplex, duplexPair } from "node:stream";
import { tmpdir } from "os";
import { join } from "path";
import type { PeerCertificate } from "tls";
import tls, { connect, createServer, rootCertificates, Server, TLSSocket } from "tls";

const { describe, expect, it, createCallCheckCtx } = createTest(import.meta.path);

const passKeyFile = join(import.meta.dir, "fixtures", "rsa_private_encrypted.pem");
const passKey = readFileSync(passKeyFile);
const rawKeyFile = join(import.meta.dir, "fixtures", "rsa_private.pem");
const rawKey = readFileSync(rawKeyFile);
const certFile = join(import.meta.dir, "fixtures", "rsa_cert.crt");
const cert = readFileSync(certFile);

const COMMON_CERT = { ...cert1 };

const socket_domain = join(realpathSync(tmpdir()), "node-tls-server.sock");

describe("tls.createServer listen", () => {
  it("should throw when no port or path when using options", done => {
    expect(() => createServer(COMMON_CERT).listen({ exclusive: true })).toThrow(
      'The argument \'options\' must have the property "port" or "path". Received { exclusive: true }',
    );
    done();
  });

  it("should listen on IPv6 by default", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);
    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      0,
      mustCall(() => {
        const address = server.address() as AddressInfo;
        expect(address.address).toStrictEqual("::");
        //system should provide an port when 0 or no port is passed
        expect(address.port).toBeGreaterThan(100);
        expect(address.family).toStrictEqual("IPv6");
        server.close();
        done();
      }),
    );
  });

  it("should listen on IPv4", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      0,
      "0.0.0.0",
      mustCall(() => {
        const address = server.address() as AddressInfo;
        expect(address.address).toStrictEqual("0.0.0.0");
        //system should provide an port when 0 or no port is passed
        expect(address.port).toBeGreaterThan(100);
        expect(address.family).toStrictEqual("IPv4");
        server.close();
        done();
      }),
    );
  });

  it("should call listening", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };

    server.on("error", closeAndFail).on(
      "listening",
      mustCall(() => {
        server.close();
        done();
      }),
    );

    server.listen(0, "0.0.0.0");
  });

  it("should listen on localhost", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      0,
      "::1",
      mustCall(() => {
        const address = server.address() as AddressInfo;
        expect(address.address).toStrictEqual("::1");
        //system should provide an port when 0 or no port is passed
        expect(address.port).toBeGreaterThan(100);
        expect(address.family).toStrictEqual("IPv6");
        server.close();
        done();
      }),
    );
  });

  it("should listen on localhost", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      0,
      "::1",
      mustCall(() => {
        const address = server.address() as AddressInfo;
        expect(address.address).toStrictEqual("::1");
        expect(address.family).toStrictEqual("IPv6");
        server.close();
        done();
      }),
    );
  });

  it("should listen without port or host", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      mustCall(() => {
        const address = server.address() as AddressInfo;
        expect(address.address).toStrictEqual("::");
        //system should provide an port when 0 or no port is passed
        expect(address.port).toBeGreaterThan(100);
        expect(address.family).toStrictEqual("IPv6");
        server.close();
        done();
      }),
    );
  });

  it("should listen on unix domain socket", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const server: Server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      server.close();
      mustNotCall()();
    };
    server.on("error", closeAndFail);

    server.listen(
      socket_domain,
      mustCall(() => {
        const address = server.address();
        expect(address).toStrictEqual(socket_domain);
        server.close();
        done();
      }),
    );
  });

  // Node decrypts the key while tls.createServer() builds the SecureContext, so
  // a wrong or missing passphrase throws synchronously from the constructor
  // instead of surfacing later on the 'error' event of listen().
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1383
  it("should throw from createServer with wrong password", () => {
    expect(() =>
      createServer({
        key: passKey,
        passphrase: "invalid",
        cert: cert,
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_OSSL_BAD_DECRYPT" }));
  });

  it("should reject passphrase longer than PEM_BUFSIZE without crashing", () => {
    // BoringSSL invokes the passphrase callback with a 1024-byte stack buffer.
    // A longer passphrase must fail key decryption rather than overflow that buffer.
    expect(() =>
      createServer({
        key: passKey,
        passphrase: Buffer.alloc(2000, "A").toString(),
        cert: cert,
      }),
    ).toThrow(expect.objectContaining({ code: expect.stringMatching(/^ERR_OSSL_/) }));
  });

  it("should throw from createServer with wrong password and no cert", () => {
    expect(() =>
      createServer({
        key: passKey,
        passphrase: "invalid",
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_OSSL_BAD_DECRYPT" }));
  });

  it("should throw from createServer without password", () => {
    expect(() =>
      createServer({
        key: passKey,
        cert: cert,
      }),
    ).toThrow(expect.objectContaining({ code: "ERR_OSSL_BAD_DECRYPT" }));
  });
});

describe("tls.createServer", () => {
  it("should work with getCertificate", done => {
    let timeout: Timer;
    let client: TLSSocket | null = null;
    const server: Server = createServer(COMMON_CERT, socket => {
      // The handshake is complete by the time the connection listener runs;
      // accepted server sockets emit no 'secure' in node (its socket-level
      // 'secure' fires before the user can hold the socket).
      {
        try {
          expect(socket).toBeDefined();
          const cert = socket.getCertificate() as PeerCertificate;
          expect(cert).toBeDefined();
          expect(cert.subject).toBeDefined();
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

          expect(cert.ca).toBe(true);
          expect(cert.bits).toBe(2048);
          expect(cert.modulus).toBe(
            "E5633A2C8118171CBEAF321D55D0444586CBE566BB51A234B0EAD69FAF7490069854EFDDFFAC68986652FF949F472252E4C7D24C6EE4E3366E54D9E4701E24D021E583E1A088112C0F96475A558B42F883A3E796C937CC4D6BB8791B227017B3E73DEB40B0AC84F033019F580A3216888ACEC71CE52D938FCADD8E29794E38774E33D323EDE89B58E526EF8B513BA465FA4FFD9CF6C1EC7480DE0DCB569DEC295D7B3CCE40256B428D5907E90E7A52E77C3101F4AD4C0E254AB03D75AC42EE1668A5094BC4521B264FB404B6C4B17B6B279E13E6282E1E4FB6303540CB830EA8FF576CA57B7861E4EF797AF824B0987C870718780A1C5141E4F904FD0C5139F5",
          );
          expect(cert.exponent).toBe("0x10001");
          expect(cert.pubkey).toBeInstanceOf(Buffer);
          // yes these spaces are intentional
          expect(cert.valid_from).toBe("Sep  6 03:00:49 2025 GMT");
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
          client?.end();
          server.close();
          done();
        } catch (err) {
          client?.end();
          server.close();
          done(err);
        }
      }
    });

    const closeAndFail = (err: any) => {
      clearTimeout(timeout);
      server.close();
      client?.end();
      done(err || "Timeout");
    };
    server.on("error", closeAndFail);
    timeout = setTimeout(closeAndFail, 1000);

    server.listen(0, () => {
      const address = server.address() as AddressInfo;
      client = connect({
        port: address.port,
        host: address.address,
        secureContext: tls.createSecureContext(COMMON_CERT),
        rejectUnauthorized: false,
      });
    });
  });
});

describe("tls.createServer events", () => {
  it("should receive data", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);
    let timeout: Timer;
    let client: any = null;
    let is_done = false;
    const onData = mustCall(data => {
      is_done = true;
      clearTimeout(timeout);
      server.close();
      expect(data.byteLength).toBe(5);
      expect(data.toString("utf8")).toBe("Hello");
      done();
    });

    const server: Server = createServer(COMMON_CERT, (socket: TLSSocket) => {
      socket.on("data", onData);
    });

    const closeAndFail = () => {
      if (is_done) return;
      clearTimeout(timeout);
      server.close();
      client?.end();
      mustNotCall("no data received")();
    };

    server.on("error", closeAndFail);

    timeout = setTimeout(closeAndFail, isDebug ? 2000 : 500);

    server.listen(
      mustCall(async () => {
        const address = server.address() as AddressInfo;
        client = await Bun.connect({
          tls: { ca: COMMON_CERT.cert, serverName: "localhost" },
          hostname: address.address,
          port: address.port,
          socket: {
            data(socket) {},
            handshake(socket, success, verifyError) {
              if (socket.write("Hello")) {
                socket.end();
              }
            },
            connectError: closeAndFail, // connection failed
          },
        }).catch(closeAndFail);
      }),
    );
  });

  it("should call end", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);
    let timeout: Timer;
    let is_done = false;
    const onEnd = mustCall(() => {
      is_done = true;
      clearTimeout(timeout);
      server.close();
      done();
    });

    const server: Server = createServer(COMMON_CERT, (socket: TLSSocket) => {
      socket.on("end", onEnd);
      socket.end();
    });

    const closeAndFail = () => {
      if (is_done) return;
      clearTimeout(timeout);
      server.close();
      mustNotCall("end not called")();
    };
    server.on("error", closeAndFail);

    timeout = setTimeout(closeAndFail, isDebug ? 2000 : 500);

    server.listen(
      mustCall(async () => {
        const address = server.address() as AddressInfo;
        await Bun.connect({
          tls: { ca: COMMON_CERT.cert, serverName: "localhost" },
          hostname: address.address,
          port: address.port,
          socket: {
            data(socket) {},
            open(socket) {},
            connectError: closeAndFail, // connection failed
          },
        }).catch(closeAndFail);
      }),
    );
  });

  it("should call close", async () => {
    const { promise, reject, resolve } = Promise.withResolvers();
    const server: Server = createServer(COMMON_CERT);
    server.listen().on("close", resolve).on("error", reject);
    server.close();
    await promise;
  });

  it("should call connection and drop", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    let timeout: Timer;
    let is_done = false;
    const server = createServer(COMMON_CERT);
    let maxClients = 2;
    server.maxConnections = maxClients - 1;

    const closeAndFail = () => {
      if (is_done) return;
      clearTimeout(timeout);
      server.close();
      mustNotCall("drop not called")();
    };

    //should be faster than 100ms (debug + asan needs more headroom for the cold listen)
    timeout = setTimeout(closeAndFail, isDebug ? 2000 : 100);
    let connection_called = false;
    server
      .on(
        "connection",
        mustCall(() => {
          connection_called = true;
        }),
      )
      .on(
        "drop",
        mustCall(data => {
          is_done = true;
          server.close();
          clearTimeout(timeout);
          expect(data.localPort).toBeDefined();
          expect(data.remotePort).toBeDefined();
          expect(data.remoteFamily).toBeDefined();
          expect(data.localFamily).toBeDefined();
          expect(data.localAddress).toBeDefined();
          expect(connection_called).toBe(true);
          done();
        }),
      )
      .listen(async () => {
        const address = server.address() as AddressInfo;

        async function spawnClient() {
          await Bun.connect({
            tls: { ca: COMMON_CERT.cert, serverName: "localhost" },
            port: address?.port,
            hostname: address?.address,
            socket: {
              data(socket) {},
              handshake(socket, success, verifyError) {},
              open(socket) {
                socket.end();
              },
            },
          });
        }

        const promises: Promise<void>[] = [];
        for (let i = 0; i < maxClients; i++) {
          promises.push(spawnClient());
        }
        await Promise.all(promises).catch(closeAndFail);
      });
  });

  it("should error on an invalid port", () => {
    const server = createServer(COMMON_CERT);

    expect(() => server.listen(123456)).toThrow(
      expect.objectContaining({
        code: "ERR_SOCKET_BAD_PORT",
      }),
    );
  });

  it("should call abort with signal", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);

    const controller = new AbortController();
    let timeout: Timer;
    const server = createServer(COMMON_CERT);

    const closeAndFail = () => {
      clearTimeout(timeout);
      server.close();
      mustNotCall("close not called")();
    };

    //should be faster than 100ms
    timeout = setTimeout(closeAndFail, 100);

    server
      .on(
        "close",
        mustCall(() => {
          clearTimeout(timeout);
          done();
        }),
      )
      .listen({ port: 0, signal: controller.signal }, () => {
        controller.abort();
      });
  });

  it("should echo data", done => {
    const { mustCall, mustNotCall } = createCallCheckCtx(done);
    let timeout: Timer;
    let client: any = null;
    const server: Server = createServer(COMMON_CERT, (socket: TLSSocket) => {
      socket.pipe(socket);
    });
    let is_done = false;
    const closeAndFail = () => {
      if (is_done) return;
      clearTimeout(timeout);
      server.close();
      client?.end();
      mustNotCall("no data received")();
    };

    server.on("error", closeAndFail);

    timeout = setTimeout(closeAndFail, isDebug ? 2000 : 500);

    server.listen(
      mustCall(async () => {
        const address = server.address() as AddressInfo;
        client = await Bun.connect({
          tls: { ca: COMMON_CERT.cert, serverName: "localhost" },
          hostname: address.address,
          port: address.port,
          socket: {
            error(socket, err) {
              closeAndFail();
            },
            drain(socket) {
              socket.write("Hello");
            },
            data(socket, data) {
              is_done = true;
              clearTimeout(timeout);
              server.close();
              socket.end();
              expect(data.byteLength).toBe(5);
              expect(data.toString("utf8")).toBe("Hello");
              done();
            },
            handshake(socket) {
              socket.write("Hello");
            },
            connectError: closeAndFail, // connection failed
          },
        }).catch(closeAndFail);
      }),
    );
  });
});

it("tls.rootCertificates should exists", () => {
  expect(tls.rootCertificates).toBeDefined();
  expect(tls.rootCertificates).toBeInstanceOf(Array);
  expect(tls.rootCertificates.length).toBeGreaterThan(0);
  expect(typeof tls.rootCertificates[0]).toBe("string");

  expect(rootCertificates).toBeDefined();
  expect(rootCertificates).toBeInstanceOf(Array);
  expect(rootCertificates.length).toBeGreaterThan(0);
  expect(typeof rootCertificates[0]).toBe("string");
});

// https://github.com/oven-sh/bun/issues/40917
it("createServer registers the callback as a regular 'secureConnection' listener", () => {
  const cb = () => {};
  const withOptions = createServer(COMMON_CERT, cb);
  expect(withOptions.listenerCount("secureConnection")).toBe(1);
  expect(withOptions.listeners("secureConnection")).toContain(cb);
  withOptions.close();

  const withoutOptions = createServer(cb);
  expect(withoutOptions.listenerCount("secureConnection")).toBe(1);
  expect(withoutOptions.listeners("secureConnection")).toContain(cb);
  withoutOptions.close();
});

it("connectionListener should emit the right amount of times, and with alpnProtocol available", async () => {
  let count = 0;
  let accepted = 0;
  // What became of a connection that the listener never got.
  const problems: string[] = [];
  const promises: Promise<unknown>[] = [];
  await using server: Server = createServer(
    {
      ...COMMON_CERT,
      ALPNProtocols: ["bun"],
    },
    socket => {
      count++;
      socket.on("error", (err: NodeJS.ErrnoException) => problems.push(`server socket 'error': ${err.code}`));
      expect(socket.alpnProtocol).toBe("bun");
      socket.end();
    },
  );
  server.setMaxListeners(100);
  server.on("connection", () => accepted++);
  server.on("tlsClientError", (err: NodeJS.ErrnoException, socket: TLSSocket) =>
    problems.push(`'tlsClientError' from port ${socket.remotePort}: ${err.message}`),
  );

  server.listen(0);
  await once(server, "listening");
  for (let i = 0; i < 50; i++) {
    const { promise, resolve } = Promise.withResolvers();
    promises.push(promise);
    const socket = connect(
      {
        ca: COMMON_CERT.cert,
        rejectUnauthorized: false,
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        ALPNProtocols: ["bun"],
      },
      () => {
        secured = true;
        socket.resume();
        socket.end();
      },
    );
    let secured = false;
    let port: number | undefined;
    socket.on("connect", () => (port = socket.localPort));
    socket.on("error", (err: NodeJS.ErrnoException) =>
      problems.push(
        `'error' of the client on port ${port}, ${secured ? "after" : "before"} 'secureConnect': ${err.message}`,
      ),
    );
    socket.on("close", resolve);
  }

  await Promise.all(promises);
  expect({ accepted, count, problems }).toEqual({ accepted: 50, count: 50, problems: [] });
});

it("destroying the socket from inside SNICallback or ALPNCallback does not crash the process", async () => {
  // Both callbacks run synchronously from inside the native handshake; a
  // destroy() there must defer the SSL teardown until the handshake call
  // unwinds instead of freeing it out from under BoringSSL.
  const connections: Array<{ destroy(): void }> = [];
  for (const extra of [
    {
      ALPNCallback(this: unknown, { protocols }: { protocols: string[] }) {
        (this as { destroy(): void }).destroy();
        return protocols[0];
      },
    },
    {
      SNICallback(_name: string, cb: (err: Error | null, ctx?: tls.SecureContext) => void) {
        connections.at(-1)?.destroy();
        cb(null, undefined);
      },
    },
  ]) {
    // Declared above the for-of's iterable so the SNICallback closure (built
    // once when the array literal is evaluated) captures it; reset per case.
    connections.length = 0;
    const server = tls.createServer({ key: cert1.key, cert: cert1.cert, ...extra }, socket => socket.end());
    server.on("connection", socket => connections.push(socket));
    server.on("tlsClientError", () => {});
    await new Promise<void>(resolve => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    await new Promise<void>(resolve => {
      const client = tls.connect(
        {
          port,
          rejectUnauthorized: false,
          ALPNProtocols: ["x/1"],
          servername: "x.test",
          checkServerIdentity: () => undefined,
        },
        () => {
          client.end();
          resolve();
        },
      );
      client.on("error", () => resolve());
      client.on("close", () => resolve());
    });
    server.close();
  }
  // Reaching here without an abort/ASAN report is the assertion.
  expect(true).toBe(true);
});

it("a handle terminated inside ALPNCallback does not dial until it has closed", async () => {
  const failed = Promise.withResolvers<NodeJS.ErrnoException>();
  await using server = tls.createServer({
    ...COMMON_CERT,
    ALPNCallback(this: any, { protocols }: { protocols: string[] }) {
      this.on("error", failed.resolve);
      this._handle.terminate();
      this.connect(options);
      return protocols[0];
    },
  });
  server.on("tlsClientError", () => {});
  await once(server.listen(0, "127.0.0.1"), "listening");
  const options = { port: (server.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false };
  const client = tls.connect({ ...options, ALPNProtocols: ["x/1"] }).on("error", () => {});
  expect((await failed.promise).code).toBe("EISCONN");
  client.destroy();
});

describe.each(["TLSv1.3", "TLSv1.2"])("an ALPNCallback over a Duplex can drop its connection (%s)", maxVersion => {
  it.concurrent.each([
    ["emit", 'server.emit("connection", duplex)'],
    ["wrap", "new TLSSocket(duplex, { isServer: true })"],
    ["staged", "new TLSSocket(duplex, { isServer: true }) after the ClientHello"],
  ])("%s: %s", async door => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "tls-alpn-callback-over-duplex-fixture.mjs"), door, maxVersion],
      env: { ...bunEnv, TLS_KEY: cert1.key, TLS_CERT: cert1.cert },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      "destroy()": ["client error ECONNRESET"],
      "destroy() and refuse": ["client error ECONNRESET"],
      "destroy(err)": ["server error boom", "client error ECONNRESET"],
      "destroy() the client": [],
      "destroy() the transport": ["client error ECONNRESET"],
      // The refusal's alert goes out, as on a real socket. Node v26.3.0 sends none: its client gets ECONNRESET.
      "throw":
        door === "staged"
          ? ["client error ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL", "server error boom"]
          : ["server error boom", "client error ERR_SSL_TLSV1_ALERT_NO_APPLICATION_PROTOCOL"],
      "select": ["client secureConnect h2"],
    });
    expect(exitCode).toBe(0);
  });
});

it.concurrent.each(["tls", "https"])("a Worker can end inside the ALPNCallback of its %s server", async module => {
  using dir = tempDir("tls-alpn-worker-exit", {
    "main.mjs": `
      import { once } from "node:events";
      import tls from "node:tls";
      import { Worker } from "node:worker_threads";
      const worker = new Worker(new URL("./server.mjs", import.meta.url));
      const exited = once(worker, "exit");
      const [port] = await once(worker, "message");
      const client = tls.connect({ port, host: "127.0.0.1", ALPNProtocols: ["a"], rejectUnauthorized: false });
      client.on("secureConnect", () => console.log("secureConnect")).on("error", () => {});
      await new Promise(closed => client.on("close", closed));
      console.log("exit", ...(await exited));
    `,
    "server.mjs": `
      import { createServer } from "node:${module}";
      import { parentPort } from "node:worker_threads";
      const server = createServer({ ...${JSON.stringify(COMMON_CERT)}, ALPNCallback: () => process.exit(7) });
      server.listen(0, "127.0.0.1", () => parentPort.postMessage(server.address().port));
    `,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "exit 7\n", stderr: "", exitCode: 0 });
});

describe("an SNICallback over a Duplex can drop its connection", () => {
  it.concurrent.each([
    ["emit", "TLSv1.3", 'server.emit("connection", duplex)'],
    ["emit", "TLSv1.2", 'server.emit("connection", duplex)'],
    ["staged", "TLSv1.3", "new TLSSocket(duplex, { isServer: true }) after the ClientHello"],
  ])("%s, %s: %s", async (door, maxVersion) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "tls-sni-callback-over-duplex-fixture.mjs"), door, maxVersion],
      env: { ...bunEnv, TLS_KEY: cert1.key, TLS_CERT: cert1.cert },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      "answer": ["client secureConnect"],
      // The first answer wins. Node destroys the socket instead: "Callback called multiple times".
      "answer twice": ["client secureConnect"],
      "answer, then fail": ["client secureConnect"],
      "destroy(), then answer": ["client error ECONNRESET"],
      "destroy(err), then answer": ["server error boom", "client error ECONNRESET"],
      "destroy() the transport, then answer": ["client error ECONNRESET"],
      "destroy() the client, then answer": [],
      "throw": ["server error boom", "client error ECONNRESET"],
      "answer later": ["client secureConnect"],
      "answer later, twice": ["client secureConnect"],
      "destroy(), then answer later": ["client error ECONNRESET"],
      "destroy() later, then answer": ["client error ECONNRESET"],
      "destroy() the client, then answer later": [],
      "end(), then answer later": ["client error ECONNRESET"],
    });
    expect(exitCode).toBe(0);
  });
});

it("writing to the socket from inside SNICallback or ALPNCallback delivers the data after the handshake", async () => {
  // Same callbacks as above: they run from inside the native read that is
  // processing the ClientHello. A write issued there has to be held until that
  // call unwinds and the handshake completes; encrypting it on the spot
  // re-enters the TLS engine mid-handshake and the client gets
  // TLSV1_ALERT_INTERNAL_ERROR instead of a connection.
  const cases: Array<[string, tls.TlsOptions, string | false]> = [
    [
      "ALPNCallback",
      {
        ALPNCallback(this: TLSSocket, { protocols }) {
          this.write("from-callback;");
          return protocols[0];
        },
      },
      "x/1",
    ],
    [
      "SNICallback",
      {
        SNICallback(this: TLSSocket, _name, cb) {
          this.write("from-callback;");
          cb(null, undefined);
        },
      },
      false,
    ],
  ];
  for (const [label, extra, expectedAlpn] of cases) {
    const tlsClientErrors: Error[] = [];
    const server = createServer({ ...COMMON_CERT, ...extra }, socket => socket.end("after-handshake;"));
    server.on("tlsClientError", err => tlsClientErrors.push(err));
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    const { promise, resolve } = Promise.withResolvers<string>();
    let received = "";
    const client = connect({
      port,
      host: "127.0.0.1",
      ca: COMMON_CERT.cert,
      servername: "localhost",
      ALPNProtocols: ["x/1"],
    });
    client.setEncoding("utf8");
    client.on("data", chunk => (received += chunk));
    client.on("end", () => resolve(received));
    client.on("error", err => resolve(`client error: ${err.message}`));
    const data = await promise;
    client.end();
    server.close();
    await once(server, "close");

    expect({ label, data, alpn: client.alpnProtocol, tlsClientErrors: tlsClientErrors.map(e => e.message) }).toEqual({
      label,
      data: "from-callback;after-handshake;",
      alpn: expectedAlpn,
      tlsClientErrors: [],
    });
  }
});

describe.each(["tls", "https", "h2", "allowHTTP1"])("%s: the socket ahead of the handshake", kind => {
  // More than the kernel takes in one send.
  const PAGE = Buffer.alloc(8 << 20, "x");
  // The preface, empty SETTINGS, and HEADERS for GET https://x/.
  const H2 = "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n\0\0\0\x04\0\0\0\0\0\0\0\x06\x01\x05\0\0\0\x01\x82\x87\x84\x01\x01x";
  const refused = { events: ["tlsClientError"], received: "" };
  const served = { events: ["secureConnection", "request"], received: expect.stringContaining("secret") };
  const ignore = () => {};

  async function visit(onConnection: (socket: net.Socket) => unknown, options: tls.TlsOptions = {}) {
    const events: string[] = [];
    const respond = (_req: unknown, res: { end(data: string): unknown }) => (events.push("request"), res.end("secret"));
    options = { ...COMMON_CERT, ...options };
    const server: Server =
      kind === "tls"
        ? createServer(options, socket => socket.on("error", ignore).once("data", data => respond(data, socket)))
        : kind === "https"
          ? https.createServer(options, respond)
          : http2.createSecureServer({ ...options, allowHTTP1: kind === "allowHTTP1" }, respond);
    const decided = new Promise(resolve => {
      for (const event of ["secureConnection", "tlsClientError"]) server.on(event, () => resolve(events.push(event)));
    });
    server.on("connection", socket => onConnection(socket.on("error", ignore)));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = connect({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      servername: "localhost",
      ALPNProtocols: [kind === "h2" ? "h2" : "http/1.1"],
      rejectUnauthorized: false,
    });
    try {
      // Over TLS 1.3 it leaves with the client's last flight of the handshake.
      client.write(kind === "h2" ? H2 : "GET / HTTP/1.1\r\nHost: x\r\n\r\n", "latin1");
      let received = "";
      await new Promise(resolve => {
        client.on("error", ignore).on("close", resolve);
        client.on("data", chunk => (received += chunk).includes("secret") && resolve(undefined));
      });
      await decided;
      return { events, received };
    } finally {
      client.destroy();
      server.close();
    }
  }

  it.each<[string, (socket: net.Socket) => unknown]>([
    ["write(data)", socket => socket.write("denied")],
    ["end()", socket => socket.end()],
    ["end(data)", socket => socket.end("denied")],
    ["end(page)", socket => socket.end(PAGE)],
    ["resetAndDestroy()", socket => socket.resetAndDestroy()],
    ["write(data, destroy)", socket => socket.write("denied", () => socket.destroy())],
    [
      "write(data, write(page, destroy))",
      socket => socket.write("denied", () => socket.write(PAGE, () => socket.destroy())),
    ],
    [
      "write(data, setImmediate(destroy))",
      socket => socket.write("denied", () => setImmediate(() => socket.destroy())),
    ],
  ])("never becomes secure after %s in 'connection'", async (_, turnAway) => {
    expect(await visit(turnAway, { maxVersion: "TLSv1.3" })).toEqual(refused);
    expect(await visit(turnAway, { maxVersion: "TLSv1.2" })).toEqual(refused);
  });

  it.each<[string, (socket: net.Socket) => unknown]>([
    ["writes nothing", socket => socket.setNoDelay()],
    ["writes an empty chunk", socket => socket.write("")],
  ])("is served if 'connection' %s", async (_, onConnection) => {
    expect(await visit(onConnection)).toEqual(served);
  });

  it("is served if SNICallback writes to `this` a tick later, beside a 'connection' listener", async () => {
    function SNICallback(this: TLSSocket, _name: string, callback: (error: null) => void) {
      process.nextTick(() => (this.write("hello"), callback(null)));
    }
    expect(await visit(ignore, { SNICallback })).toEqual(served);
  });
});

describe("a write to the socket of 'connection' that the kernel does not take whole", () => {
  const page = crypto.randomBytes(32 << 20);
  const ignore = () => {};
  async function accept(server: Server, onConnection: (socket: net.Socket) => unknown = ignore) {
    server.on("connection", socket => onConnection(socket.on("error", ignore)));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1").on("error", ignore);
    const [socket] = await once(server, "connection");
    return {
      client,
      socket: socket as net.Socket,
      [Symbol.dispose]: () => void (client.destroy(), socket.destroy(), server.close()),
    };
  }
  /** Reads `length` bytes of plaintext, and leaves what follows them. */
  function skip(client: net.Socket, length: number) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const onClose = () => reject(new Error(`closed with ${length} bytes to go`));
    client.once("close", onClose).on("data", function onData(chunk) {
      if ((length -= chunk.length) > 0) return;
      client.off("data", onData).off("close", onClose).pause();
      resolve();
    });
    return promise;
  }

  it.each<[string, () => Server]>([
    ["tls", () => createServer(COMMON_CERT)],
    ["https", () => https.createServer(COMMON_CERT)],
    ["http2", () => http2.createSecureServer(COMMON_CERT)],
    ["tls without its own listener", () => createServer(COMMON_CERT).removeAllListeners("connection")],
    ["https without its own listener", () => https.createServer(COMMON_CERT).removeAllListeners("connection")],
  ])("arrives in full and in order: %s", async (_, create) => {
    using peer = await accept(create(), socket => (socket.write(page), socket.end("tail")));
    const received = Buffer.concat(await peer.client.toArray());
    expect([received.length, received.indexOf(page), String(received.subarray(-4))]).toEqual([
      page.length + 4,
      0,
      "tail",
    ]);
  });

  it.each<[string, (socket: net.Socket) => unknown, string]>([
    ["write(page)", socket => socket.write(page), "secret"],
    ["end(page)", socket => socket.end(page), ""],
    ["write(page, destroy)", socket => socket.write(page, () => socket.destroy()), ""],
  ])("a client that starts its handshake behind the bytes of %s", async (_, onConnection, expected) => {
    using peer = await accept(
      https.createServer(COMMON_CERT, (_req, res) => res.end("secret")),
      onConnection,
    );
    // Behind destroy(), the kernel of Windows does not send what it still holds.
    await skip(peer.client, page.length).catch(error => expected && Promise.reject(error));
    const secure = connect({ socket: peer.client, rejectUnauthorized: false }).on("error", ignore);
    let received = "";
    secure.on("data", chunk => (received += chunk)).write("GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n");
    await new Promise(resolve => secure.on("close", resolve));
    expect(received.slice(-6)).toBe(expected);
  });

  /** A TLS 1.3 client over `client` that sends its ClientHello and keeps what it writes after that. */
  function createHelloOnlyClient(client: net.Socket) {
    const kept: Buffer[] = [];
    let hasSentHello = false;
    const wire = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        if (hasSentHello) kept.push(chunk);
        else client.write(chunk);
        hasSentHello = true;
        callback();
      },
    });
    const secure = connect({ socket: wire, minVersion: "TLSv1.3", rejectUnauthorized: false }).on("error", ignore);
    return { wire, secure, kept };
  }

  it.each<[string, () => Server]>([
    ["tls", () => createServer(COMMON_CERT)],
    ["https", () => https.createServer(COMMON_CERT)],
    ["http2", () => http2.createSecureServer(COMMON_CERT)],
  ])("leaves a plain socket to a program that keeps it from the %s server", async (_, create) => {
    using peer = await accept(create().removeAllListeners("connection"), socket => socket.write(page));
    // One part is there while the write waits, and the other comes after it.
    peer.client.write("ping");
    await skip(peer.client, page.length);
    peer.client.end("pong");
    expect(Buffer.concat(await peer.socket.toArray()).toString()).toBe("pingpong");
  });

  it.each<[string, (socket: net.Socket) => unknown, "resume" | "resetAndDestroy"]>([
    ["end(page)", socket => socket.end(page), "resume"],
    ["end(page), and resets,", socket => socket.end(page), "resetAndDestroy"],
    ["write(page, destroy), and resets,", socket => socket.write(page, () => socket.destroy()), "resetAndDestroy"],
  ])("a client that sends its last flight behind %s is not let in", async (_, turnAway, next) => {
    let wasAccepted = false;
    using peer = await accept(createServer(COMMON_CERT, socket => ((wasAccepted = true), socket.destroy())));
    const { wire, secure, kept } = createHelloOnlyClient(peer.client);
    peer.client.on("data", chunk => wire.push(chunk));
    await once(secure, "secureConnect");
    await new Promise(resolve => secure.write("request", resolve));
    peer.client.removeAllListeners("data").pause();
    const closed = new Promise(resolve => peer.socket.on("close", resolve));
    // Winsock takes a send of any size whole until its buffers are full.
    for (let i = 0; isWindows && i < 1024 && !peer.socket.writableLength; i++)
      peer.socket.write(page.subarray(0, 1 << 20));
    turnAway(peer.socket);
    expect(peer.socket.writableLength).toBeGreaterThan(0);
    peer.client.write(Buffer.concat(kept), () => peer.client[next]());
    await closed;
    expect(wasAccepted).toBe(false);
  });

  // Winsock takes the page in one send.
  it.skipIf(isWindows).each<[string, (peer: { client: net.Socket; socket: net.Socket }) => unknown, RegExp]>([
    ["the server destroys the socket", peer => peer.socket.destroy(), /^ECANCELED$/],
    ["the client resets the connection", peer => peer.client.resetAndDestroy(), /^(ECANCELED|EPIPE|ECONNRESET)$/],
  ])("fails when %s", async (_, close, code) => {
    const written = Promise.withResolvers<NodeJS.ErrnoException>();
    using peer = await accept(createServer(COMMON_CERT), socket => socket.write(page, written.resolve as any));
    if (peer.client.connecting) await once(peer.client, "connect");
    close(peer);
    expect((await written.promise)?.code).toMatch(code);
  });

  it.skipIf(isWindows)("fails once the handshake is over", async () => {
    const server = createServer(COMMON_CERT, socket => socket.on("error", ignore));
    using peer = await accept(server);
    const secure = connect({ socket: peer.client, rejectUnauthorized: false }).on("error", ignore);
    await once(server, "secureConnection");
    const error: any = await new Promise(resolve => peer.socket.write(page, resolve));
    secure.destroy();
    expect(error?.code).toBe("ENOBUFS");
  });
});

describe.each<[string, (options: tls.TlsOptions) => Server]>([
  ["tls", options => tls.createServer(options)],
  ["https", options => https.createServer(options)],
  ["http2", options => http2.createSecureServer(options)],
])("%s: a client that is kept from the server's own 'connection' listener", (_, create) => {
  const ignore = () => {};
  function replaceListener(server: Server, listener: (socket: net.Socket, forward: () => void) => unknown) {
    const [own] = server.listeners("connection");
    server
      .removeAllListeners("connection")
      .on("connection", socket => listener(socket, () => own.call(server, socket)));
  }
  async function start(prepare: (server: Server) => unknown, options: tls.TlsOptions = {}) {
    const server = create({ ...COMMON_CERT, ...options });
    const { promise: outcome, resolve } = Promise.withResolvers();
    server.on("secureConnection", socket => resolve((socket.on("error", ignore), "secureConnection")));
    server.on("tlsClientError", (error: NodeJS.ErrnoException) => resolve(error.code));
    prepare(server);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false }).on("error", ignore);
    client.on("close", () => resolve("closed"));
    return { server, port, client, outcome, [Symbol.dispose]: () => void (client.destroy(), server.close()) };
  }

  it.each<[string, (server: Server, keep: (socket: net.Socket) => void) => unknown]>([
    ["a replaced listener", replaceListener],
    ["a once() listener", (server, keep) => server.removeAllListeners("connection").once("connection", keep)],
    [
      "an own emit()",
      (server, keep) => {
        const { emit } = server;
        server.emit = (event: string, ...args: any[]) =>
          event === "connection" ? (keep(args[0]), true) : emit.call(server, event, ...args);
      },
    ],
  ])("by %s gets no handshake, and is counted until it closes", async (_, withhold) => {
    const kept = Promise.withResolvers<net.Socket & { server?: Server }>();
    using t = await start(server => withhold(server, kept.resolve));
    const socket = await kept.promise;
    await Promise.race([once(socket, "readable"), t.outcome]);
    expect([socket.read()?.[0], socket.server === t.server]).toEqual([22, true]);

    t.server.maxConnections = 1;
    net.connect(t.port, "127.0.0.1").on("error", ignore);
    await once(t.server, "drop");

    const closed = new Promise(resolve => t.server.close(() => resolve(socket.destroyed)));
    socket.on("error", ignore).resume();
    t.client.destroy();
    expect([await t.outcome, await closed]).toEqual(["closed", true]);
  });

  it.each([["denied"], [undefined]])("is closed behind end(%p)", async data => {
    using t = await start(server => replaceListener(server, socket => socket.on("error", ignore).resume().end(data!)));
    expect(await t.outcome).toBeOneOf(["closed", "ECONNRESET"]);
    await new Promise(resolve => t.server.close(resolve));
  });

  it("gets its handshake once it is forwarded", async () => {
    using t = await start(server => replaceListener(server, (_, forward) => setImmediate(forward)));
    expect(await t.outcome).toBe("secureConnection");
  });

  describe.each(["readable", "data"])("by a listener that waits for '%s'", event => {
    function sniff(decide: (socket: net.Socket, bytes: Buffer, forward: () => void) => unknown) {
      return (server: Server) =>
        replaceListener(server, (socket, forward) =>
          socket.on("error", ignore).once(event, bytes => decide(socket.pause(), bytes ?? socket.read(), forward)),
        );
    }

    it("gets no handshake if it is destroyed then", async () => {
      using t = await start(sniff(socket => socket.destroy()));
      expect(await t.outcome).toBe("closed");
    });

    it("gets no handshake while a later client gets one", async () => {
      const kept = Promise.withResolvers<net.Socket>();
      let clients = 0;
      using t = await start(
        sniff((socket, bytes, forward) => (socket.unshift(bytes), clients++ ? forward() : kept.resolve(socket))),
      );
      const socket = await Promise.race([kept.promise, t.outcome]);
      expect(socket).toBeInstanceOf(net.Socket);
      const later = connect({ port: t.port, host: "127.0.0.1", rejectUnauthorized: false }).on("error", ignore);
      try {
        expect((await once(t.server, "secureConnection"))[0].remotePort).toBe(later.localPort);
      } finally {
        later.destroy();
        (socket as net.Socket).destroy();
      }
    });

    it("shows its ClientHello, and gets its handshake once that is put back", async () => {
      let recordType: number | undefined;
      using t = await start(
        sniff((socket, bytes, forward) => ((recordType = bytes[0]), socket.unshift(bytes), forward())),
      );
      expect([await t.outcome, recordType]).toEqual(["secureConnection", 22]);
    });
  });

  it("shows bytes that come in pieces once each", async () => {
    const server = create(COMMON_CERT);
    replaceListener(server, ignore);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1").on("error", ignore);
    const [socket] = await once(server, "connection");
    try {
      for (const piece of ["first", "second"]) {
        client.write(piece);
        expect(String(await once(socket, "data"))).toBe(piece);
      }
    } finally {
      socket.destroy();
      client.destroy();
      server.close();
    }
  });

  it("gets its handshake if the listener waits for the first bytes", async () => {
    using t = await start(server => replaceListener(server, (socket, forward) => socket.once("readable", forward)));
    expect(await t.outcome).toBe("secureConnection");
  });

  it.each(["end", "destroySoon"] as const)("gets no handshake behind %s() right after it is forwarded", async close => {
    const server = create(COMMON_CERT);
    replaceListener(server, (socket, forward) => socket.once("readable", () => (forward(), socket[close]())));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    try {
      const outcome = await new Promise(resolve => {
        client.on("secureConnect", () => resolve("secureConnect"));
        client.on("error", ignore).on("close", () => resolve("closed"));
      });
      expect(outcome).toBe("closed");
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("does not finish its handshake behind destroy() once it is forwarded", async () => {
    const server = create(COMMON_CERT);
    let secured = false;
    server.on("secureConnection", socket => ((secured = true), socket.on("error", ignore)));
    replaceListener(server, (socket, forward) => socket.once("readable", forward));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const tcp = net.connect({ port: (server.address() as AddressInfo).port, host: "127.0.0.1", noDelay: true });
    const [socket] = await once(server, "connection");
    const wire = new Duplex({
      read() {},
      write(chunk, _, callback) {
        tcp.write(chunk);
        // The client's last flight is on its way, and the server has not read it.
        if (tcp.bytesRead > 0) socket.destroy();
        callback();
      },
    });
    tcp.on("error", ignore).on("data", chunk => wire.push(chunk));
    const client = connect({ socket: wire, rejectUnauthorized: false }).on("error", ignore);
    try {
      await once(socket, "close");
      expect(secured).toBe(false);
    } finally {
      client.destroy();
      tcp.destroy();
      server.close();
    }
  });

  it("is asked for its certificate once it is forwarded", async () => {
    using t = await start(server => replaceListener(server, (_, forward) => setImmediate(forward)), {
      requestCert: true,
    });
    expect(await t.outcome).toBe("ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE");
  });

  it("has a handshakeTimeout once it is forwarded", async () => {
    const server = create({ ...COMMON_CERT, handshakeTimeout: 1 });
    replaceListener(server, (socket, forward) => socket.once("readable", forward));
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1").on("error", ignore);
    try {
      client.write("\x16");
      const [error, socket] = await once(server, "tlsClientError");
      socket.destroy();
      expect(error.code).toBe("ERR_TLS_HANDSHAKE_TIMEOUT");
    } finally {
      client.destroy();
      server.close();
    }
  });

  describe.each<[string, (fn: () => void) => unknown]>([
    ["at once", fn => fn()],
    ["later", setImmediate],
  ])("and handed over %s", (_, when) => {
    it.each(["https", "http"] as const)("uploads to another %s server, without a handshakeTimeout", async protocol => {
      const { createServer, request } = { http, https }[protocol] as typeof https;
      const other = createServer(protocol === "https" ? COMMON_CERT : {}, async (req, res) =>
        res.end(String(Buffer.concat(await req.toArray()).length)),
      );
      const server = create({ ...COMMON_CERT, handshakeTimeout: 1 });
      replaceListener(server, socket => when(() => other.emit("connection", socket)));
      await once(server.listen(0, "127.0.0.1"), "listening");
      const { port } = server.address() as AddressInfo;
      const req = request({ port, host: "127.0.0.1", method: "POST", agent: false, rejectUnauthorized: false });
      try {
        const [res] = await once(req.end(Buffer.alloc(200_000)), "response");
        expect(String(await res.toArray())).toBe("200000");
      } finally {
        req.destroy();
        server.close();
      }
    });
  });
});

it("https.Server accepts a client that has sent nothing ahead of a later one", async () => {
  await using server = https.createServer(COMMON_CERT);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const first = once(server, "connection");
  const silent = net.connect(port, "127.0.0.1").on("error", () => {});
  await once(silent, "connect");
  const later = connect({ port, host: "127.0.0.1", rejectUnauthorized: false }).on("error", () => {});
  try {
    expect((await first)[0].remotePort).toBe(silent.localPort);
  } finally {
    silent.destroy();
    later.destroy();
  }
});

it("leaves socket.authorized false unless a client certificate was requested and verified", async () => {
  // A server that never requested a client certificate must not report the
  // connection as authorized (matches Node.js fail-closed semantics).
  {
    const { promise, resolve, reject } = Promise.withResolvers<boolean>();
    const server: Server = createServer(COMMON_CERT, socket => {
      resolve(socket.authorized);
      socket.end();
    });
    server.on("error", reject);
    server.listen(0);
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const client = connect({
      port: address.port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
    });
    client.on("error", reject);
    try {
      expect(await promise).toBe(false);
    } finally {
      client.end();
      server.close();
    }
  }

  // The legitimate mutual-TLS case still works: when the server requests a
  // certificate and the client presents one that verifies against the
  // server's CA, the socket is reported as authorized.
  {
    const fixtures = join(import.meta.dir, "fixtures");
    const agent1Key = readFileSync(join(fixtures, "agent1-key.pem"), "utf8");
    const agent1Cert = readFileSync(join(fixtures, "agent1-cert.pem"), "utf8");
    const ca1 = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");

    const { promise, resolve, reject } = Promise.withResolvers<boolean>();
    const server: Server = createServer(
      {
        key: agent1Key,
        cert: agent1Cert,
        ca: [ca1],
        requestCert: true,
        rejectUnauthorized: false,
      },
      socket => {
        resolve(socket.authorized);
        socket.end();
      },
    );
    server.on("error", reject);
    server.listen(0);
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const client = connect({
      port: address.port,
      host: "127.0.0.1",
      key: agent1Key,
      cert: agent1Cert,
      ca: [ca1],
      rejectUnauthorized: false,
    });
    client.on("error", reject);
    try {
      expect(await promise).toBe(true);
    } finally {
      client.end();
      server.close();
    }
  }
});

it("keeps socket.authorized false when a client without a certificate resumes a TLSv1.3 session", async () => {
  type Verdict = { reused: boolean; authorized: boolean; authorizationError: unknown };
  const verdicts: Verdict[] = [];
  const twoConnections = Promise.withResolvers<void>();
  await using server = createServer(
    { ...COMMON_CERT, requestCert: true, rejectUnauthorized: false, minVersion: "TLSv1.3", maxVersion: "TLSv1.3" },
    socket => {
      verdicts.push({
        reused: socket.isSessionReused(),
        authorized: socket.authorized,
        authorizationError: socket.authorizationError,
      });
      if (verdicts.length === 2) twoConnections.resolve();
      socket.on("data", () => {});
      socket.write("x");
    },
  );
  server.on("error", twoConnections.reject);
  server.on("tlsClientError", twoConnections.reject);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const opts = {
    port,
    host: "127.0.0.1",
    servername: "localhost",
    ca: COMMON_CERT.cert,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  } as const;

  const first = connect(opts);
  first.on("error", twoConnections.reject);
  first.on("data", () => {});
  const [session] = await once(first, "session");
  const firstProtocol = first.getProtocol();
  first.destroy();
  await once(first, "close");
  expect(firstProtocol).toBe("TLSv1.3");
  expect(Buffer.isBuffer(session)).toBe(true);

  const second = connect({ ...opts, session });
  second.on("error", twoConnections.reject);
  second.on("data", () => {});
  await once(second, "secureConnect");
  const clientReused = second.isSessionReused();
  await twoConnections.promise;
  second.destroy();
  await once(second, "close");

  expect(clientReused).toBe(true);
  expect(verdicts).toEqual([
    { reused: false, authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" },
    { reused: true, authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" },
  ]);
});

it("keeps socket.authorized false when a client without a certificate resumes a TLSv1.3 session against an https server", async () => {
  type Verdict = { authorized: boolean | undefined; authorizationError: unknown };
  const verdicts: Verdict[] = [];
  await using server = https.createServer(
    { ...COMMON_CERT, requestCert: true, rejectUnauthorized: false },
    (req, res) => {
      const socket = req.socket as TLSSocket;
      verdicts.push({ authorized: socket.authorized, authorizationError: socket.authorizationError });
      const body = String(socket.authorized);
      res.writeHead(200, { "Connection": "close", "Content-Length": String(body.length) });
      res.end(body);
    },
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const opts = {
    port,
    host: "127.0.0.1",
    servername: "localhost",
    ca: COMMON_CERT.cert,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  } as const;

  async function request(session?: Buffer) {
    const socket = connect(session ? { ...opts, session } : opts);
    const gotSession = session ? Promise.resolve([session]) : once(socket, "session");
    const closed = once(socket, "close");
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    await once(socket, "secureConnect");
    const protocol = socket.getProtocol();
    const reused = socket.isSessionReused();
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    const [ticket] = await gotSession;
    await closed;
    const body = Buffer.concat(chunks).toString("latin1").split("\r\n\r\n")[1];
    return { protocol, reused, ticket: ticket as Buffer, body };
  }

  const first = await request();
  expect(first.protocol).toBe("TLSv1.3");
  expect(first.reused).toBe(false);
  expect(first.body).toBe("false");
  expect(Buffer.isBuffer(first.ticket)).toBe(true);

  const second = await request(first.ticket);
  expect(second.protocol).toBe("TLSv1.3");
  expect(second.reused).toBe(true);
  expect(second.body).toBe("false");

  expect(verdicts).toEqual([
    { authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" },
    { authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" },
  ]);
});

it("completes a write that fails inside the TLS layer after the handshake instead of leaving the socket open", async () => {
  // The server's first write carries its NewSessionTickets, each with the client's ~48 KiB chain:
  // BoringSSL fails that SSL_write until #38120 lands, Node sends it.
  const fixtures = join(import.meta.dir, "fixtures");
  const agent1Key = readFileSync(join(fixtures, "agent1-key.pem"), "utf8");
  const agent1Cert = readFileSync(join(fixtures, "agent1-cert.pem"), "utf8");
  const ca1 = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");
  // agent1 still verifies against ca1; the 52 extra copies of ca1 only pad
  // the chain the client sends.
  const paddedChain = agent1Cert + Buffer.alloc(ca1.length * 52, ca1).toString();

  const serverEvents: string[] = [];
  const serverSocketDone = Promise.withResolvers<{ writeError: NodeJS.ErrnoException | null | undefined }>();
  await using server = createServer(
    { key: agent1Key, cert: agent1Cert, ca: [ca1], requestCert: true, minVersion: "TLSv1.3", maxVersion: "TLSv1.3" },
    socket => {
      socket.on("error", err => serverEvents.push(`error:${(err as NodeJS.ErrnoException).code}`));
      socket.on("close", hadError => serverEvents.push(`close:${hadError}`));
      socket.on("data", () => {
        socket.write("pong", writeError => {
          if (writeError) {
            socket.once("close", () => serverSocketDone.resolve({ writeError }));
          } else {
            serverSocketDone.resolve({ writeError });
          }
        });
      });
    },
  );
  server.on("tlsClientError", serverSocketDone.reject);
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;

  const client = connect({ port, host: "127.0.0.1", key: agent1Key, cert: paddedChain, rejectUnauthorized: false });
  client.on("error", () => {});
  const clientClosed = new Promise<void>(resolve => client.on("close", () => resolve()));
  const clientReply = new Promise<string>(resolve => client.once("data", chunk => resolve(String(chunk))));
  await once(client, "secureConnect");
  client.write("ping");

  const { writeError } = await serverSocketDone.promise;
  if (writeError) {
    expect({ code: writeError.code, syscall: writeError.syscall, serverEvents }).toEqual({
      code: "EPROTO",
      syscall: "write",
      serverEvents: ["error:EPROTO", "close:true"],
    });
  } else {
    expect(await clientReply).toBe("pong");
    client.end();
  }
  // In both outcomes the connection itself is gone afterwards.
  await clientClosed;
});

it("keeps req.socket.authorized false for an unverified client after the server socket shuts down", async () => {
  type Verdict = [boolean | undefined, string | null | undefined];
  const { promise, resolve, reject } = Promise.withResolvers<{ before: Verdict; after: Verdict }>();
  const server = https.createServer({ ...COMMON_CERT, requestCert: true, rejectUnauthorized: false }, req => {
    const socket = req.socket as TLSSocket;
    const before: Verdict = [socket.authorized, socket.authorizationError as unknown as string | null];
    socket.end(() => {
      resolve({ before, after: [socket.authorized, socket.authorizationError as unknown as string | null] });
    });
  });
  server.on("error", reject);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const clientRequest = https.get({ port, host: "127.0.0.1", rejectUnauthorized: false });
  clientRequest.on("error", () => {});
  try {
    const { before, after } = await promise;
    expect(before).toEqual([false, "UNABLE_TO_GET_ISSUER_CERT"]);
    expect(after).toEqual([false, "UNABLE_TO_GET_ISSUER_CERT"]);
  } finally {
    clientRequest.destroy();
    server.close();
  }
});

it("createServer({pfx, requestCert}) verifies client certificates against the pfx-embedded CA", async () => {
  // agent1.pfx bundles agent1's key/cert plus ca1; a server built from it must
  // be able to verify a client certificate signed by that embedded CA.
  const fixtures = join(import.meta.dir, "../test/fixtures/keys");
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  const server: Server = createServer(
    {
      pfx: readFileSync(join(fixtures, "agent1.pfx")),
      passphrase: "sample",
      requestCert: true,
      rejectUnauthorized: false,
    },
    socket => {
      resolve(socket.authorized);
      socket.end();
    },
  );
  server.on("error", reject);
  server.listen(0);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  const client = connect({
    port: address.port,
    host: "127.0.0.1",
    key: readFileSync(join(fixtures, "agent1-key.pem"), "utf8"),
    cert: readFileSync(join(fixtures, "agent1-cert.pem"), "utf8"),
    rejectUnauthorized: false,
  });
  client.on("error", reject);
  try {
    expect(await promise).toBe(true);
  } finally {
    client.end();
    server.close();
  }
});

it("SNICallback errors abort the handshake and surface as tlsClientError", async () => {
  // Node drops the connection before the handshake completes (no TLS alert is
  // sent) and emits 'tlsClientError' on the server with the callback's error.
  const cases: [string, NonNullable<tls.TlsOptions["SNICallback"]>, string][] = [
    ["cb(error)", (_name, cb) => cb(new Error("sni rejected")), "sni rejected"],
    ["invalid context", (_name, cb) => cb(null, {} as any), "Invalid SNI context"],
    [
      "throw",
      () => {
        throw new Error("sni threw");
      },
      "sni threw",
    ],
  ];
  for (const [label, SNICallback, expectedMessage] of cases) {
    const server: Server = createServer({ ...COMMON_CERT, SNICallback });
    const tlsClientErrors: Error[] = [];
    server.on("tlsClientError", err => tlsClientErrors.push(err));
    server.on("secureConnection", () => {
      throw new Error(`secureConnection must not fire (${label})`);
    });
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = connect({ port, host: "127.0.0.1", servername: "a.example.com", rejectUnauthorized: false });
    const [clientErr] = (await once(client, "error")) as [Error];
    // The server dropped the connection before the handshake completed - the
    // client must NOT see a TLS alert error.
    expect(clientErr.message).toMatch(/disconnected before secure TLS connection was established|ECONNRESET/);
    expect(tlsClientErrors.length).toBe(1);
    expect(tlsClientErrors[0].message).toBe(expectedMessage);
    server.close();
    await once(server, "close");
  }
});

// Node only rejects an object that isn't a SecureContext.
it.each([null, false, 0, 5, "x", { context: 5 }])(
  "SNICallback answering %j keeps the default context",
  async answer => {
    const server: Server = createServer(
      { ...COMMON_CERT, SNICallback: (_name, cb) => cb(null, answer as any) },
      socket => {
        socket.end();
      },
    );
    server.on("tlsClientError", err => {
      throw err;
    });
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = connect({
      port,
      host: "127.0.0.1",
      servername: "a.example.com",
      ca: COMMON_CERT.cert,
      checkServerIdentity: () => undefined,
    });
    await once(client, "secureConnect");
    client.end();
    server.close();
    await once(server, "close");
  },
);

it("calls SNICallback with the connection's TLSSocket as `this`", async () => {
  const receiver = Promise.withResolvers<unknown>();
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback(_name, cb) {
      receiver.resolve(this);
      cb(null);
    },
  });
  const secureConnection = once(server, "secureConnection");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "localhost", ca: COMMON_CERT.cert });
  const [[socket]] = await Promise.all([secureConnection, once(client, "secureConnect")]);
  expect(await receiver.promise).toBe(socket);
  expect(socket.server).toBe(server);
  client.end();
  server.close();
  await once(server, "close");
});

it("ALPNCallback errors refuse the connection and surface as tlsClientError", async () => {
  const cases: [
    string,
    (arg: { servername: string; protocols: string[] }) => string | undefined,
    RegExp | undefined,
    RegExp,
  ][] = [
    [
      "invalid result",
      () => "not-offered",
      /ERR_TLS_ALPN_CALLBACK_INVALID_RESULT/,
      /did not match any of the client's offered protocols/,
    ],
    [
      "throw",
      () => {
        throw new Error("alpn threw");
      },
      undefined,
      /alpn threw/,
    ],
  ];
  for (const [label, ALPNCallback, codeRe, msgRe] of cases) {
    const server: Server = createServer({ ...COMMON_CERT, ALPNCallback });
    const tlsClientErrors: (Error & { code?: string })[] = [];
    server.on("tlsClientError", err => tlsClientErrors.push(err));
    server.on("secureConnection", () => {
      throw new Error(`secureConnection must not fire (${label})`);
    });
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = connect({
      port,
      host: "127.0.0.1",
      ALPNProtocols: ["http/1.1", "h2"],
      rejectUnauthorized: false,
    });
    // The client gets the fatal no_application_protocol alert (or sees the
    // connection drop) - either way the connection must fail.
    await once(client, "error");
    expect(tlsClientErrors.length).toBe(1);
    if (codeRe) expect(String(tlsClientErrors[0].code)).toMatch(codeRe);
    expect(tlsClientErrors[0].message).toMatch(msgRe);
    server.close();
    await once(server, "close");
  }
});

it("ALPNCallback returning an offered protocol completes the handshake with it", async () => {
  const server: Server = createServer({ ...COMMON_CERT, ALPNCallback: () => "h2" }, socket => {
    expect((socket as TLSSocket).alpnProtocol).toBe("h2");
    socket.end();
  });
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", ALPNProtocols: ["http/1.1", "h2"], rejectUnauthorized: false });
  await once(client, "secureConnect");
  expect(client.alpnProtocol).toBe("h2");
  client.end();
  server.close();
  await once(server, "close");
});

it("an asynchronous SNICallback suspends the handshake and resumes with the selected context", async () => {
  // The callback resolves on a later tick - the handshake must wait for it
  // (BoringSSL select-certificate retry) instead of falling through to the
  // default context.
  const sniCert = { ...COMMON_CERT };
  let callbackRan = false;
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (name, cb) => {
      setTimeout(() => {
        callbackRan = true;
        expect(name).toBe("async.example.com");
        cb(null, tls.createSecureContext(sniCert));
      }, 50);
    },
  });
  server.on("secureConnection", socket => {
    expect((socket as TLSSocket).servername).toBe("async.example.com");
    socket.end();
  });
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "async.example.com", rejectUnauthorized: false });
  await once(client, "secureConnect");
  expect(callbackRan).toBe(true);
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

it("an asynchronous SNICallback error aborts the suspended handshake with tlsClientError", async () => {
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (_name, cb) => {
      setTimeout(() => cb(new Error("async sni rejected")), 50);
    },
  });
  const tlsClientErrors: Error[] = [];
  server.on("tlsClientError", err => tlsClientErrors.push(err));
  server.on("secureConnection", () => {
    throw new Error("secureConnection must not fire");
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "rejected.example.com", rejectUnauthorized: false });
  await once(client, "error");
  expect(tlsClientErrors.length).toBe(1);
  expect(tlsClientErrors[0].message).toBe("async sni rejected");
  server.close();
  await once(server, "close");
});

it("a socket that end()s while an asynchronous SNICallback is pending reports tlsClientError, then 'close'", async () => {
  const events: string[] = [];
  const sniCalled = Promise.withResolvers<void>();
  const sawServerFin = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  let answerSni: (() => void) | undefined;
  let serverSocket: net.Socket | undefined;
  const server: Server = createServer({
    ...COMMON_CERT,
    requestCert: true,
    rejectUnauthorized: true,
    SNICallback: (_name, cb) => {
      answerSni = () => cb(null, tls.createSecureContext({ ...COMMON_CERT }));
      sniCalled.resolve();
    },
  });
  server.on("secureConnection", () => events.push("secureConnection"));
  server.on("tlsClientError", err => events.push(`tlsClientError ${(err as NodeJS.ErrnoException).code}`));
  server.on("connection", socket => {
    serverSocket = socket;
    socket.on("error", () => {});
    socket.on("close", hadError => {
      events.push(`close hadError=${hadError}`);
      closed.resolve();
    });
  });
  server.listen(0);
  await once(server, "listening");
  // The proxy does not pass the server's FIN on, so the client stays connected.
  const proxied: net.Socket[] = [];
  const proxy = net.createServer({ allowHalfOpen: true }, downstream => {
    const upstream = net.connect({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      allowHalfOpen: true,
    });
    proxied.push(downstream, upstream);
    downstream.on("data", chunk => upstream.write(chunk));
    upstream.on("data", chunk => downstream.write(chunk));
    upstream.on("end", () => sawServerFin.resolve());
    downstream.on("error", () => {});
    upstream.on("error", () => {});
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const client = connect({
    port: (proxy.address() as AddressInfo).port,
    host: "127.0.0.1",
    servername: "pending.example.com",
    rejectUnauthorized: false,
  });
  client.on("error", () => {});
  try {
    await sniCalled.promise;
    serverSocket!.end();
    await sawServerFin.promise;
    // The handshake fails inside this call: the socket is shut down.
    answerSni!();
    await closed.promise;
    expect(events).toEqual(["tlsClientError ECONNRESET", "close hadError=false"]);
  } finally {
    client.destroy();
    for (const socket of proxied) socket.destroy();
    proxy.close();
    server.close();
  }
});

it("destroying the connection while an asynchronous SNICallback is pending does not crash", async () => {
  let resolveLater: (() => void) | undefined;
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (_name, cb) => {
      // Resolve only after the client is long gone.
      resolveLater = () => cb(null, tls.createSecureContext({ ...COMMON_CERT }));
    },
  });
  server.on("tlsClientError", () => {});
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "gone.example.com", rejectUnauthorized: false });
  client.on("error", () => {});
  // Give the ClientHello time to reach the server and suspend, then kill the client.
  await new Promise(r => setTimeout(r, 100));
  client.destroy();
  await new Promise(r => setTimeout(r, 100));
  // The late resolution must be a harmless no-op.
  resolveLater?.();
  await new Promise(r => setTimeout(r, 100));
  server.close();
  await once(server, "close");
  expect(true).toBe(true);
});

// A socket and a stream have a TLS engine each.
describe.each(["a socket", "a stream"])("bytes after the ClientHello while an SNICallback is pending, over %s", via => {
  // The first flight of `openssl s_client -tls1_3 -servername tenant.test -sess_in <ticket> -early_data <file>` with
  // another server's ticket: a ClientHello that offers early data, a ChangeCipherSpec and one record of early data.
  const earlyDataFlight = Buffer.from(
    "FgMBARoBAAEWAwMp/weGICAnVv6gna1l+hYJJDOR/uveVHfyZMyACByW+SDukwa2UAhxzUMX/p4+BpXCVKPwDpOLt3RL0hiC" +
      "VjNvfgACEwEBAADLAAAAEAAOAAALdGVuYW50LnRlc3QACwAEAwABAgAKAAQAAgAdACMAAAAWAAAAFwAAAA0ABAACCAQAKwAD" +
      "AgMEAC0AAgEBADMAJgAkAB0AIG764hLgXSrMocOZIRBBSk9FIlSy0FEMKRF8e1CcLPR7ABsABQQAAQADACoAAAApAEsAJgAg" +
      "rv5EtHqOrOlVIMYna7UDgQ+pTU5eLNBffIHaxG8v5bJA3WbjACEgAN9iwNXMohPDEizBBbsalVq2bV786wKfvZM5Dqa0nc8U" +
      "AwMAAQEXAwMAFquXcyETB0c8UhVSieBFIYMrt1pVWyA=",
    "base64",
  );

  /** Writes `flight`, answers the SNICallback once it's asked, and resolves to what the server does next. */
  async function answerTo(flight: Buffer, { staysPending = false } = {}) {
    const asked = Promise.withResolvers<(err: null) => void>();
    const server: Server = createServer({ ...COMMON_CERT, SNICallback: (_, cb) => asked.resolve(cb) });
    server.on("tlsClientError", () => {});
    let raw: Duplex;
    if (via === "a socket") {
      await once(server.listen(0, "127.0.0.1"), "listening");
      raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    } else {
      const [near, far] = duplexPair();
      server.emit("connection", far);
      raw = near;
    }
    try {
      const answered = Promise.withResolvers<string>();
      let received = Buffer.alloc(0);
      raw.on("data", chunk => {
        received = Buffer.concat([received, chunk]);
        if (received.length >= 6) answered.resolve(received[0] === 0x16 && received[5] === 0x02 ? "ServerHello" : "?");
      });
      raw.on("error", () => {});
      raw.on("end", () => answered.resolve("closed"));
      raw.on("close", () => answered.resolve("closed"));
      raw.write(flight);
      const answer = await asked.promise;
      if (!staysPending) answer(null);
      return await answered.promise;
    } finally {
      raw.destroy();
      server.close();
    }
  }

  it("skips a client's early data after the answer", async () => {
    expect(await answerTo(earlyDataFlight)).toBe("ServerHello");
  });

  // The flight already has 27 bytes of early data behind its ChangeCipherSpec. 16384 bytes may wait there.
  const earlyData = (wireLength: number) => {
    const record = Buffer.alloc(wireLength);
    record.set([0x17, 0x03, 0x03]);
    record.writeUInt16BE(wireLength - 5, 3);
    return record;
  };

  it("holds as much as BoringSSL would skip", async () => {
    expect(await answerTo(Buffer.concat([earlyDataFlight, earlyData(16384 - 27)]))).toBe("ServerHello");
  });

  it("closes a client that sends more than BoringSSL would skip", async () => {
    // More than a segment, so the rest can come in a later read.
    const flight = Buffer.concat([earlyDataFlight, earlyData(16384 - 27 + 1)]);
    expect(await answerTo(flight, { staysPending: true })).toBe("closed");
  });
});

// The callbacks run inside the handshake, and what they catch is theirs alone.
describe.each(["a socket", "a stream"])(
  "an error that a TLS callback caught stays out of its handshake, over %s",
  via => {
    const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
    const agent = (n: number) => ({ key: fixture(`agent${n}-key.pem`), cert: fixture(`agent${n}-cert.pem`) });
    const failures = {
      "a context that can't be built": () => {
        expect(() => tls.createSecureContext({ key: "not a key", cert: "not a cert" })).toThrow();
      },
      "a key that can't be imported": () => {
        const algorithm = { name: "RSA-PSS", hash: "SHA-256" };
        globalThis.crypto.subtle.importKey("pkcs8", new Uint8Array(16), algorithm, false, ["sign"]).catch(() => {});
      },
    };
    const answerLater: NonNullable<tls.TlsOptions["SNICallback"]> = (_name, cb) => {
      setImmediate(() => cb(null, tls.createSecureContext(agent(3))));
    };

    it.each(
      (Object.keys(failures) as (keyof typeof failures)[]).flatMap(failure => [
        ["SNICallback", failure] as const,
        ["ALPNCallback", failure] as const,
      ]),
    )("%s: %s", async (callback, failure) => {
      const inALPNCallback = callback === "ALPNCallback";
      const callbacks: tls.TlsOptions = {
        SNICallback: (name, cb) => {
          if (!inALPNCallback) failures[failure]();
          answerLater(name, cb);
        },
        ALPNCallback: inALPNCallback ? () => (failures[failure](), "h2") : undefined,
      };
      const alpnProtocol = inALPNCallback && "h2";
      const clientErrors: string[] = [];
      const server: Server = createServer({ ...agent(1), ...callbacks }, socket => socket.on("error", () => {}).end());
      server.on("tlsClientError", err => clientErrors.push((err as NodeJS.ErrnoException).code ?? err.message));
      let target: tls.ConnectionOptions;
      if (via === "a socket") {
        await once(server.listen(0, "127.0.0.1"), "listening");
        target = { host: "127.0.0.1", port: (server.address() as AddressInfo).port };
      } else {
        const [near, far] = duplexPair();
        server.emit("connection", far);
        target = { socket: near };
      }
      const secured = Promise.withResolvers<object>();
      const options = { ca: fixture("ca2-cert.pem"), servername: "agent3", ALPNProtocols: ["h2"] };
      const client = connect({ ...target, ...options, checkServerIdentity: () => undefined }, () => {
        secured.resolve({
          authorized: client.authorized,
          served: (client.getPeerCertificate() as PeerCertificate).subject.CN,
          alpnProtocol: client.alpnProtocol,
        });
      });
      client.on("error", secured.reject);
      try {
        expect({ ...(await secured.promise), clientErrors }).toEqual({
          authorized: true,
          served: "agent3",
          alpnProtocol,
          clientErrors: [],
        });
      } finally {
        client.destroy();
        server.close();
      }
    });
  },
);

it("SNICallback accepts a raw native context (Node's context.context || context)", async () => {
  // cb(null, secureContext.context) - passing the unwrapped native context -
  // must select it, same as passing the wrapper.
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (_name, cb) => {
      cb(null, (tls.createSecureContext(COMMON_CERT) as any).context);
    },
  });
  server.on("secureConnection", socket => socket.end());
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "raw.example.com", rejectUnauthorized: false });
  await once(client, "secureConnect");
  expect(client.authorized).toBe(false); // self-signed, but the handshake completed
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

it("SNICallback runs even when the requested servername matches the bind hostname", async () => {
  // Node calls a user SNICallback for every SNI; the listener's own bind
  // hostname being pre-registered internally must not shadow it. The callback
  // selects a DIFFERENT certificate (the RSA fixture) than the server's own
  // (COMMON_CERT), and the client must actually receive the callback's pick -
  // not just observe that the callback ran while the internal entry's cert
  // got presented anyway.
  let sniCalls = 0;
  const sniCert = tls.createSecureContext({ key: rawKey, cert: cert });
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (name, cb) => {
      sniCalls++;
      expect(name).toBe("localhost");
      cb(null, sniCert);
    },
  });
  server.on("secureConnection", socket => socket.end());
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0, "localhost");
  await once(server, "listening");
  const { port, address } = server.address() as AddressInfo;
  // Dial the address listen() bound: "localhost" has both an A and an AAAA
  // record on a dual-stack host and connect() need not pick the same one.
  // servername stays "localhost" - the bind hostname.
  const client = connect({ port, host: address, servername: "localhost", rejectUnauthorized: false });
  await once(client, "secureConnect");
  expect(sniCalls).toBe(1);
  // The peer certificate must be the SNICallback's RSA cert, not COMMON_CERT.
  const peerCert = client.getPeerCertificate();
  const expectedCert = new crypto.X509Certificate(cert);
  expect(peerCert.fingerprint256).toBe(expectedCert.fingerprint256);
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

it("setSecureContext() clears omitted options instead of keeping stale values", async () => {
  const server: Server = createServer({
    ...COMMON_CERT,
    ca: [COMMON_CERT.cert],
    ciphers: "TLS_AES_256_GCM_SHA384",
  });
  expect((server as any).ca).toEqual([COMMON_CERT.cert]);
  expect((server as any).ciphers).toBe("TLS_AES_256_GCM_SHA384");
  // Replacing the context without ca/ciphers must clear them (Node resets
  // omitted fields), not silently keep the previous call's values.
  server.setSecureContext({ ...COMMON_CERT });
  expect((server as any).ca).toBeUndefined();
  expect((server as any).ciphers).toBeUndefined();
  expect((server as any).cert).toBe(COMMON_CERT.cert);
  expect((server as any).key).toBe(COMMON_CERT.key);
});

// Live rotation (ACME renew hooks, secret reloads): the listening socket's
// context is built in listen(), so setSecureContext() has to replace it for the
// handshakes that follow. Connections already accepted keep theirs.
describe("setSecureContext() on a listening server", () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent1 = { key: fixture("agent1-key.pem"), cert: fixture("agent1-cert.pem") }; // issued by ca1
  const agent3 = { key: fixture("agent3-key.pem"), cert: fixture("agent3-cert.pem") }; // issued by ca2
  const agent2 = { key: fixture("agent2-key.pem"), cert: fixture("agent2-cert.pem") };
  const ca1 = fixture("ca1-cert.pem");
  const ca2 = fixture("ca2-cert.pem");

  const listen = async (server: Server, host = "127.0.0.1") => {
    server.listen(0, host);
    await once(server, "listening");
    return server.address() as AddressInfo;
  };

  // What one fresh client sees: the certificate the server presented and the
  // ALPN protocol it picked, or how the server judged the client.
  async function handshake(options: Record<string, unknown>) {
    const client = connect({ rejectUnauthorized: false, ...options } as any);
    try {
      await once(client, "secureConnect");
      return { cn: (client.getPeerCertificate() as PeerCertificate).subject.CN, alpn: client.alpnProtocol };
    } finally {
      client.destroy();
    }
  }

  it("serves the replacement certificate, with and without the bind hostname as SNI", async () => {
    const server: Server = createServer({ ...agent1 });
    try {
      // A client that names the bind hostname gets the default context, like
      // one that sends no SNI: no SNI entry may pin that name to the old one.
      const { port, address } = await listen(server, "localhost");
      const viaSNI = { port, host: address, servername: "localhost" };
      expect(await handshake(viaSNI)).toMatchObject({ cn: "agent1" });

      server.setSecureContext({ ...agent3 });
      expect(await handshake(viaSNI)).toMatchObject({ cn: "agent3" });
      expect(await handshake({ port, host: address })).toMatchObject({ cn: "agent3" });
    } finally {
      server.close();
    }
  });

  // How the server judges each client, one verdict per connection: the peer
  // and socket.authorized from 'secureConnection', or the 'tlsClientError' code.
  function judge(server: Server) {
    const verdicts: string[] = [];
    server.on("secureConnection", socket => {
      const cn = (socket.getPeerCertificate() as PeerCertificate).subject?.CN ?? "none";
      verdicts.push(`${cn} authorized=${socket.authorized} reused=${socket.isSessionReused()}`);
      socket.end();
    });
    server.on("tlsClientError", err => verdicts.push(`refused ${(err as NodeJS.ErrnoException).code}`));
    return async (port: number, client: { key?: string; cert?: string }, session?: Buffer) => {
      const seen = verdicts.length;
      const socket = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...client, session });
      socket.on("error", () => {});
      let saved: Buffer | undefined;
      socket.on("session", s => (saved = s));
      socket.resume();
      // Not once(): it rejects on the 'error' of a client that a TLS 1.3 server refuses after the handshake.
      await new Promise(closed => socket.once("close", closed));
      expect(verdicts.length).toBe(seen + 1);
      return { verdict: verdicts[seen], session: saved };
    };
  }

  it("replaces the client-CA store: a removed CA stops authorizing clients", async () => {
    const server: Server = createServer({ ...agent1, ca: ca1, requestCert: true, rejectUnauthorized: true });
    const judged = judge(server);
    try {
      const { port } = await listen(server);
      const before = await judged(port, agent1);
      expect(before.verdict).toBe("agent1 authorized=true reused=false");
      expect(before.session).toBeDefined();

      // The operator drops ca1 and trusts ca2 from now on.
      server.setSecureContext({ ...agent1, ca: ca2 });
      expect({
        removedCA: (await judged(port, agent1)).verdict,
        addedCA: (await judged(port, agent3)).verdict,
        // A session saved under the retired context must not resume: a
        // resumed handshake skips client authentication.
        resumed: (await judged(port, agent1, before.session)).verdict,
      }).toEqual({
        removedCA: "refused ECONNRESET",
        addedCA: "agent3 authorized=true reused=false",
        resumed: "refused ECONNRESET",
      });
    } finally {
      server.close();
    }
  });

  it("a server that requests but does not reject reports authorized against the replaced CA store", async () => {
    const server: Server = createServer({ ...agent1, ca: ca1, requestCert: true, rejectUnauthorized: false });
    const judged = judge(server);
    try {
      const { port } = await listen(server);
      const before = await judged(port, agent1);
      expect(before.verdict).toBe("agent1 authorized=true reused=false");
      expect(before.session).toBeDefined();

      // The shape @grpc/grpc-js passes on every reload: the flags ride along.
      server.setSecureContext({ ...agent1, ca: ca2, requestCert: true, rejectUnauthorized: false } as any);
      expect({
        removedCA: (await judged(port, agent1)).verdict,
        addedCA: (await judged(port, agent3)).verdict,
        resumed: (await judged(port, agent1, before.session)).verdict,
        // Still admitted: this server never rejected, and a swap must not start to.
        certless: (await judged(port, {})).verdict,
      }).toEqual({
        removedCA: "agent1 authorized=false reused=false",
        addedCA: "agent3 authorized=true reused=false",
        resumed: "agent1 authorized=false reused=false",
        certless: "none authorized=false reused=false",
      });
    } finally {
      server.close();
    }
  });

  // requestCert and rejectUnauthorized are constructor-only in node: the
  // options of a later setSecureContext() cannot flip them.
  it.each([
    {
      name: "a strict server asked to stop requesting certificates",
      ctor: { requestCert: true, rejectUnauthorized: true },
      rotation: { requestCert: false, rejectUnauthorized: false },
      certless: "refused ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE",
    },
    {
      name: "a server that never requested certificates asked to require them",
      ctor: {},
      rotation: { requestCert: true, rejectUnauthorized: true },
      certless: "none authorized=false reused=false",
    },
    {
      name: "a non-rejecting server asked to reject",
      ctor: { requestCert: true, rejectUnauthorized: false },
      rotation: { rejectUnauthorized: true },
      certless: "none authorized=false reused=false",
    },
  ])("$name judges a certificate-less client as before", async ({ ctor, rotation, certless }) => {
    const server: Server = createServer({ ...agent1, ca: ca1, ...ctor });
    const judged = judge(server);
    try {
      const { port } = await listen(server);
      expect((await judged(port, {})).verdict).toBe(certless);
      server.setSecureContext({ ...agent1, ca: ca1, ...rotation });
      expect((await judged(port, {})).verdict).toBe(certless);
    } finally {
      server.close();
    }
  });

  it("leaves addContext() entries and ALPN negotiation in place", async () => {
    const server: Server = createServer({ ...agent1, ALPNProtocols: ["h2", "http/1.1"] });
    try {
      const { port, address } = await listen(server, "localhost");
      const base = { port, host: address, ALPNProtocols: ["h2"] };
      // An entry under the bind hostname is the caller's like any other: the
      // swap replaces the default context only.
      server.addContext("localhost", { ...agent2 });

      server.setSecureContext({ ...agent3 });
      expect(await handshake(base)).toEqual({ cn: "agent3", alpn: "h2" });
      expect(await handshake({ ...base, servername: "localhost" })).toMatchObject({ cn: "agent2" });
    } finally {
      server.close();
    }
  });

  it("leaves addContext() entries, SNICallback and ALPN negotiation in place", async () => {
    let sniCalls = 0;
    const viaCallback = tls.createSecureContext({ ...agent2 });
    const server: Server = createServer({
      ...agent1,
      ALPNProtocols: ["h2", "http/1.1"],
      SNICallback: (name, cb) => {
        sniCalls++;
        cb(null, name === "callback.example" ? viaCallback : undefined);
      },
    });
    try {
      const { port, address } = await listen(server, "localhost");
      const base = { port, host: address, ALPNProtocols: ["h2"] };
      // An entry under the bind hostname is the caller's like any other: the
      // swap replaces the default context only.
      server.addContext("localhost", { ...agent2 });

      server.setSecureContext({ ...agent3 });
      expect(await handshake(base)).toEqual({ cn: "agent3", alpn: "h2" });
      expect(await handshake({ ...base, servername: "localhost" })).toMatchObject({ cn: "agent2" });
      expect(await handshake({ ...base, servername: "callback.example" })).toMatchObject({ cn: "agent2" });
      expect(sniCalls).toBe(2);
    } finally {
      server.close();
    }
  });

  it("keeps accepting certificate-less clients when the server never set requestCert", async () => {
    const server: Server = createServer({ ...agent1, ca: ca1 });
    const clientErrors: unknown[] = [];
    server.on("tlsClientError", err => clientErrors.push(err));
    server.on("secureConnection", socket => socket.end());
    try {
      const { port } = await listen(server);
      server.setSecureContext({ ...agent3, ca: ca1 });
      expect(await handshake({ port, host: "127.0.0.1" })).toMatchObject({ cn: "agent3" });
      expect(clientErrors).toEqual([]);
    } finally {
      server.close();
    }
  });

  it("throws on an unusable certificate and stays on the previous credentials", async () => {
    const server: Server = createServer({ ...agent1 });
    try {
      const { port } = await listen(server);
      expect(() =>
        server.setSecureContext({
          key: agent3.key,
          cert: "-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----",
        }),
      ).toThrow(expect.objectContaining({ code: "ERR_OSSL_ASN1_DECODE_ERROR" }));
      expect(await handshake({ port, host: "127.0.0.1" })).toMatchObject({ cn: "agent1" });
      // A later listen() builds from these fields.
      expect({ key: (server as any).key, cert: (server as any).cert }).toEqual(agent1);

      server.close();
      await once(server, "close");
      const relistened = await listen(server);
      expect(await handshake({ port: relistened.port, host: "127.0.0.1" })).toMatchObject({ cn: "agent1" });
    } finally {
      server.close();
    }
  });

  it("does not disturb a connection accepted before the swap", async () => {
    const server: Server = createServer({ ...agent1 }, socket => socket.on("data", d => socket.write(d)));
    try {
      const { port } = await listen(server);
      const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
      await once(client, "secureConnect");
      server.setSecureContext({ ...agent3 });
      client.write("still here");
      const [echoed] = await once(client, "data");
      expect(String(echoed)).toBe("still here");
      expect((client.getPeerCertificate() as PeerCertificate).subject.CN).toBe("agent1");
      client.destroy();
    } finally {
      server.close();
    }
  });

  // The context is picked when the connection is accepted, like node's
  // tlsConnectionListener: a ClientHello that arrives after the swap still
  // handshakes against the previous one, ALPN included.
  it.each([
    ["tls.Server", () => createServer({ ...agent1, ALPNProtocols: ["h2"] })],
    ["Http2SecureServer", () => http2.createSecureServer({ ...agent1 })],
  ] as const)("%s: a connection accepted before the swap handshakes with the previous context", async (_, create) => {
    const server = create() as Server;
    let raw: net.Socket | undefined;
    try {
      const { port, address } = await listen(server, "localhost");
      const accepted = once(server, "connection");
      raw = net.connect({ port, host: address });
      await Promise.all([once(raw, "connect"), accepted]);

      server.setSecureContext({ ...agent3 });
      expect(await handshake({ socket: raw, servername: "localhost", ALPNProtocols: ["h2"] })).toEqual({
        cn: "agent1",
        alpn: "h2",
      });
    } finally {
      raw?.destroy();
      server.close();
    }
  });

  it("rotates an Http2SecureServer, which keeps speaking h2 after close() and listen()", async () => {
    const server = http2.createSecureServer({ ...agent1 }, (_req, res) => res.end("ok"));
    // One request over `session`: the certificate it was served over and the status.
    const request = async (session: http2.ClientHttp2Session) => {
      const stream = session.request({ ":path": "/" });
      const [headers] = await once(stream, "response");
      stream.resume();
      return {
        cn: ((session.socket as TLSSocket).getPeerCertificate() as PeerCertificate).subject.CN,
        status: headers[":status"],
      };
    };
    const fresh = async (port: number) => {
      const session = http2.connect(`https://127.0.0.1:${port}`, { rejectUnauthorized: false });
      try {
        return await request(session);
      } finally {
        session.destroy();
      }
    };
    let live: http2.ClientHttp2Session | undefined;
    try {
      const { port } = await listen(server as unknown as Server);
      live = http2.connect(`https://127.0.0.1:${port}`, { rejectUnauthorized: false });
      expect(await request(live)).toEqual({ cn: "agent1", status: 200 });

      // grpc-js reloads credentials this way, with the key and certificate only.
      server.setSecureContext({ ...agent3 });
      expect(await fresh(port)).toEqual({ cn: "agent3", status: 200 });
      expect(await request(live)).toEqual({ cn: "agent1", status: 200 });
      live.destroy();

      // listen() builds its ALPN list from the server's ALPNProtocols, which
      // setSecureContext() has to leave alone.
      server.close();
      await once(server, "close");
      const relistened = await listen(server as unknown as Server);
      expect(await fresh(relistened.port)).toEqual({ cn: "agent3", status: 200 });
    } finally {
      live?.destroy();
      server.close();
    }
  });

  // node reads ALPNProtocols in the Server constructor only.
  it("ignores an ALPNProtocols option: the constructor's list stays", async () => {
    const server: Server = createServer({ ...agent1, ALPNProtocols: ["h2"] });
    try {
      const { port } = await listen(server);
      const offer = { host: "127.0.0.1", ALPNProtocols: ["http/1.1", "h2"] };

      server.setSecureContext({ ...agent3, ALPNProtocols: ["http/1.1"] } as tls.SecureContextOptions);
      expect(await handshake({ ...offer, port })).toEqual({ cn: "agent3", alpn: "h2" });

      server.close();
      await once(server, "close");
      const relistened = await listen(server);
      expect(await handshake({ ...offer, port: relistened.port })).toEqual({ cn: "agent3", alpn: "h2" });
    } finally {
      server.close();
    }
  });

  // In a process of its own: a count taken here would include what earlier tests left for the GC.
  it("frees the context it replaces", async () => {
    const script = `
      const { sslCtxLiveCount } = require("bun:internal-for-testing");
      const tls = require("node:tls"), { once } = require("node:events");
      const [agent1, agent3] = ${JSON.stringify([agent1, agent3])};
      const before = sslCtxLiveCount();

      // The wrapper of a replaced context dies on GC, so wait for the condition.
      async function settled(expected) {
        for (let i = 0; i < 10 && sslCtxLiveCount() - before !== expected; i++) {
          Bun.gc(true);
          await new Promise(resolve => setImmediate(resolve));
        }
        return sslCtxLiveCount() - before;
      }

      // Nothing here outlives the call.
      async function swap() {
        const server = tls.createServer(agent1);
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const listening = sslCtxLiveCount() - before;

        for (let i = 0; i < 20; i++) server.setSecureContext(i % 2 ? agent1 : agent3);
        let threw = false;
        try {
          server.setSecureContext({ key: agent3.key, cert: "-----BEGIN CERTIFICATE-----\\nnope\\n-----END CERTIFICATE-----" });
        } catch {
          threw = true;
        }
        // A reference the listener kept outlives the wrapper: one more live SSL_CTX per call.
        const swapped = await settled(1);
        server.close();
        await once(server, "close");
        return { threw, listening, swapped };
      }

      const result = await swap();
      console.log(JSON.stringify({ ...result, left: await settled(0) }));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, result: JSON.parse(stdout || "null") }).toEqual({
      stderr: "",
      // One context per server, whatever it went through: listen() builds none.
      result: { threw: true, listening: 1, swapped: 1, left: 0 },
    });
    expect(exitCode).toBe(0);
  });

  it("a rejected call changes neither the listener nor the context injected sockets get", async () => {
    const server: Server = createServer({ ...agent1 });
    const front = net.createServer(raw => server.emit("connection", raw));
    try {
      const { port } = await listen(server);
      front.listen(0, "127.0.0.1");
      await once(front, "listening");
      // agent3's key does not belong to agent2's certificate.
      expect(() => server.setSecureContext({ key: agent3.key, cert: agent2.cert })).toThrow(
        expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
      );
      expect({
        accepted: await handshake({ port, host: "127.0.0.1" }),
        injected: await handshake({ port: (front.address() as AddressInfo).port, host: "127.0.0.1" }),
      }).toMatchObject({ accepted: { cn: "agent1" }, injected: { cn: "agent1" } });
    } finally {
      front.close();
      server.close();
    }
  });

  // A cluster worker's listen() completes when the primary answers. A call
  // made before that has to reach the listener the worker then creates.
  it("counts in a cluster worker when called before 'listening'", async () => {
    // This process is the primary, so the test starts one process and not two.
    const settings = cluster.settings;
    cluster.setupPrimary({ exec: join(import.meta.dir, "tls-cluster-set-secure-context-fixture.mjs"), execArgv: [] });
    const worker = cluster.fork(bunEnv);
    (cluster as any).settings = settings;
    const exited = once(worker, "exit");
    try {
      const served = await Promise.race([
        once(worker, "message").then(([message]) => message),
        exited.then(([code, signal]) => {
          throw new Error(`the worker exited before it reported: code ${code}, signal ${signal}`);
        }),
      ]);
      expect(served).toEqual({ handleAfterListen: "none", default: "agent3", viaAddContext: "agent2" });
    } finally {
      worker.kill();
      await exited;
    }
  });
});

it("an addContext() wildcard covers the hostname the server is bound to", async () => {
  // node matches every SNI name against the addContext() entries. Nothing is
  // registered for the bind hostname itself, which would shadow a wildcard.
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const server: Server = createServer({ key: fixture("agent1-key.pem"), cert: fixture("agent1-cert.pem") });
  try {
    server.listen(0, "localhost");
    await once(server, "listening");
    const { port, address } = server.address() as AddressInfo;
    server.addContext("*", { key: fixture("agent2-key.pem"), cert: fixture("agent2-cert.pem") });

    const client = connect({ port, host: address, servername: "localhost", rejectUnauthorized: false });
    try {
      await once(client, "secureConnect");
      expect((client.getPeerCertificate() as PeerCertificate).subject.CN).toBe("agent2");
    } finally {
      client.destroy();
    }
  } finally {
    server.close();
  }
});

it("setSecureContext() with material the native loader rejects throws synchronously before listen()", async () => {
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1520-L1542
  const server: Server = createServer(COMMON_CERT);
  expect(() => server.setSecureContext({ key: "garbage", cert: "garbage" })).toThrow(
    expect.objectContaining({ code: "ERR_OSSL_PEM_NO_START_LINE" }),
  );
  // rsa_private.pem is not the key of the harness certificate.
  expect(() => server.setSecureContext({ key: rawKey, cert: COMMON_CERT.cert })).toThrow(
    expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
  );

  const errors: Error[] = [];
  server.on("error", err => errors.push(err));
  server.on("secureConnection", socket => socket.end());
  const listening = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", () => listening.resolve());
  server.once("error", listening.reject);
  await listening.promise;
  let client: TLSSocket | undefined;
  try {
    const connected = Promise.withResolvers<void>();
    client = connect(
      {
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
      },
      () => connected.resolve(),
    );
    client.on("error", connected.reject);
    await connected.promise;
    const expectedCert = new crypto.X509Certificate(COMMON_CERT.cert);
    expect(client.getPeerCertificate().fingerprint256).toBe(expectedCert.fingerprint256);
    expect(errors).toEqual([]);
  } finally {
    client?.destroy();
    server.close();
  }
});

it("SNICallback rejecting with a non-Error value drops the connection (no hang)", async () => {
  // cb(true) / cb("reason"): Node treats any truthy err as an abort. The
  // boolean form must not be confused with internal sentinels - the
  // connection is dropped, not suspended.
  for (const rejection of [true, "rejected", "throw"] as const) {
    const server: Server = createServer({
      ...COMMON_CERT,
      SNICallback: (_name, cb) => {
        // "throw" exercises the synchronous-throw path (throw true), which
        // must be normalized the same way as cb(non-Error).
        if (rejection === "throw") throw true;
        cb(rejection as any);
      },
    });
    const clientErrors: Error[] = [];
    server.on("tlsClientError", err => clientErrors.push(err));
    server.listen(0);
    await once(server, "listening");
    const port = (server.address() as AddressInfo).port;
    const client = connect({ port, host: "127.0.0.1", servername: "reject.example.com", rejectUnauthorized: false });
    const [err] = await once(client, "error");
    expect((err as Error).message).toMatch(/disconnected before secure|ECONNRESET/);
    expect(clientErrors.length).toBe(1);
    server.close();
    await once(server, "close");
  }
});

it("an asynchronous SNICallback resolving cb(null, null) falls back like the synchronous form", async () => {
  // Async null selection must take the same fallback path as sync null - the
  // handshake completes with the server's own certificate.
  const server: Server = createServer({
    ...COMMON_CERT,
    SNICallback: (_name, cb) => {
      setTimeout(() => cb(null, null as any), 30);
    },
  });
  server.on("secureConnection", socket => socket.end());
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "fallback.example.com", rejectUnauthorized: false });
  await once(client, "secureConnect");
  const expectedCert = new crypto.X509Certificate(COMMON_CERT.cert);
  expect(client.getPeerCertificate().fingerprint256).toBe(expectedCert.fingerprint256);
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

// Bun only: in Node a user SNICallback replaces the addContext() entries.
it.each([
  ["a synchronous", (cb: Function) => cb(null, null)],
  ["an asynchronous", (cb: Function) => void setImmediate(cb, null, null)],
])("%s SNICallback that selects nothing still honors addContext() entries", async (_, answer) => {
  const altCert = { key: rawKey, cert: cert };
  const server: Server = createServer({ ...COMMON_CERT, SNICallback: (_name, cb) => answer(cb) });
  server.addContext("alt.example.com", altCert);
  server.on("secureConnection", socket => socket.end());
  server.on("tlsClientError", err => {
    throw err;
  });
  server.listen(0);
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const client = connect({ port, host: "127.0.0.1", servername: "alt.example.com", rejectUnauthorized: false });
  await once(client, "secureConnect");
  const expectedCert = new crypto.X509Certificate(cert);
  expect(client.getPeerCertificate().fingerprint256).toBe(expectedCert.fingerprint256);
  client.end();
  await once(client, "close");
  server.close();
  await once(server, "close");
});

describe.each(["tls", "https", "a stream"])("a context selected by server name, over %s", kind => {
  const altCert = { key: rawKey, cert };
  const altFingerprint = new crypto.X509Certificate(cert).fingerprint256;
  const aes128 = "ECDHE-RSA-AES128-GCM-SHA256";
  const aes256 = "ECDHE-RSA-AES256-GCM-SHA384";
  const chacha = "ECDHE-RSA-CHACHA20-POLY1305";
  const refused = "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE";

  /** The cipher that each of `clients` gets along with the selected context's certificate, or the code of its error. */
  async function negotiate(
    by: string,
    serverOptions: tls.TlsOptions,
    contextOptions: tls.SecureContextOptions,
    clients: tls.ConnectionOptions[],
  ) {
    const context = tls.createSecureContext({ ...altCert, ...contextOptions });
    const options: tls.TlsOptions = { ...COMMON_CERT, ...serverOptions };
    if (by === "SNICallback") options.SNICallback = (_name, cb) => cb(null, context);
    const server = kind === "https" ? https.createServer(options) : createServer(options);
    if (by === "addContext") server.addContext("alt.example.com", context);
    if (kind !== "a stream") await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      return await Promise.all(
        clients.map(async clientOptions => {
          let transport: tls.ConnectionOptions;
          if (kind === "a stream") {
            const [serverSide, socket] = duplexPair();
            server.emit("connection", serverSide);
            transport = { socket };
          } else {
            transport = { port: (server.address() as AddressInfo).port, host: "127.0.0.1" };
          }
          const client = connect({
            ...transport,
            servername: "alt.example.com",
            rejectUnauthorized: false,
            maxVersion: "TLSv1.2",
            ...clientOptions,
          });
          try {
            await once(client, "secureConnect");
            expect(client.getPeerCertificate().fingerprint256).toBe(altFingerprint);
            return client.getCipher().name;
          } catch (err) {
            return (err as NodeJS.ErrnoException).code ?? err;
          } finally {
            client.destroy();
          }
        }),
      );
    } finally {
      server.close();
    }
  }

  describe.each(["SNICallback", "addContext"])("%s", by => {
    it("has the server's ciphers, in the server's order", async () => {
      const clients = [{ ciphers: aes128 }, { ciphers: aes256 }, { ciphers: `${aes128}:${aes256}:${chacha}` }];
      expect(await negotiate(by, { ciphers: `${chacha}:${aes256}` }, {}, clients)).toEqual([refused, aes256, chacha]);
    });

    // Node ignores the context's own.
    it("has the ciphers that it names itself", async () => {
      const clients = [{ ciphers: aes128 }, { ciphers: aes256 }, { ciphers: chacha }];
      expect({
        "no list on the server": await negotiate(by, {}, { ciphers: aes256 }, clients),
        "some in both": await negotiate(
          by,
          { ciphers: `${aes128}:${aes256}` },
          { ciphers: `${aes256}:${chacha}` },
          clients,
        ),
        "none in both": await negotiate(by, { ciphers: aes128 }, { ciphers: aes256 }, clients),
      }).toEqual({
        "no list on the server": [refused, aes256, refused],
        "some in both": [refused, aes256, chacha],
        "none in both": [refused, aes256, refused],
      });
    });

    it("has the server's sigalgs", async () => {
      const clients = [
        { ciphers: aes256, sigalgs: "RSA-PSS+SHA256" },
        { ciphers: aes256, sigalgs: "RSA-PSS+SHA512" },
      ];
      expect(await negotiate(by, { sigalgs: "RSA-PSS+SHA512" }, {}, clients)).toEqual([refused, aes256]);
    });
  });
});

describe("addContext with a name of more than 10 labels", () => {
  // The native SNI tree used to cap lookups and removals at 10 labels while
  // accepting any number on insert, so such a name was registered but never
  // selected at the handshake and could not be replaced.
  const longName = "a.b.c.d.e.f.g.h.i.j.k.example";
  const altCert = { key: rawKey, cert: cert };
  const altFingerprint = new crypto.X509Certificate(cert).fingerprint256;

  // Connects with the long servername and returns the certificate the server
  // presented. A server-side handshake failure rejects instead of throwing
  // from the event callback.
  async function peerFingerprint(server: Server): Promise<string> {
    const port = (server.address() as AddressInfo).port;
    const serverError = new Promise<never>((_, reject) => server.once("tlsClientError", reject));
    const client = connect({ port, host: "127.0.0.1", servername: longName, rejectUnauthorized: false });
    await Promise.race([once(client, "secureConnect"), serverError]);
    const fingerprint = client.getPeerCertificate().fingerprint256;
    client.end();
    await once(client, "close");
    return fingerprint;
  }

  it.concurrent("selects the addContext certificate at the handshake", async () => {
    const server: Server = createServer(COMMON_CERT, socket => socket.end());
    server.addContext(longName, altCert);
    server.listen(0);
    await once(server, "listening");
    expect(await peerFingerprint(server)).toBe(altFingerprint);
    server.close();
    await once(server, "close");
  });

  it.concurrent("a second addContext for the same name replaces the first", async () => {
    // After listen() each addContext goes straight to the native tree, which
    // removes the old entry and adds the new one. The removal used to miss,
    // so the add saw a duplicate and addContext threw "Failed to register SNI".
    const server: Server = createServer(COMMON_CERT, socket => socket.end());
    server.listen(0);
    await once(server, "listening");
    server.addContext(longName, COMMON_CERT);
    server.addContext(longName, altCert);
    expect(await peerFingerprint(server)).toBe(altFingerprint);
    server.close();
    await once(server, "close");
  });
});

describe("addContext() entries apply to every listen()", () => {
  // tls.Server keeps every entry, like node's server._contexts, and loads them into each listener it creates.
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent1 = { key: fixture("agent1-key.pem"), cert: fixture("agent1-cert.pem") };
  const agent2 = { key: fixture("agent2-key.pem"), cert: fixture("agent2-cert.pem") };
  const agent3 = { key: fixture("agent3-key.pem"), cert: fixture("agent3-cert.pem") };

  async function listen(server: Server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server.address() as AddressInfo;
  }

  async function relisten(server: Server) {
    server.close();
    await once(server, "close");
    return listen(server);
  }

  // The CN of the certificate the server presents for `servername`.
  async function servedCN({ address, port }: AddressInfo, servername: string) {
    const client = connect({ host: address, port, servername, rejectUnauthorized: false });
    try {
      await once(client, "secureConnect");
      return client.getPeerCertificate().subject.CN;
    } finally {
      client.destroy();
    }
  }

  it("an entry added while listening is still there after close() and listen()", async () => {
    const server: Server = createServer(agent1, socket => socket.end());
    try {
      const first = await listen(server);
      server.addContext("added.example", agent2);
      const whileListening = await servedCN(first, "added.example");
      const second = await relisten(server);
      expect({
        whileListening,
        afterRelisten: await servedCN(second, "added.example"),
        otherName: await servedCN(second, "other.example"),
      }).toEqual({
        whileListening: "agent2",
        afterRelisten: "agent2",
        otherName: "agent1",
      });
    } finally {
      server.close();
    }
  });

  it("an entry replaced while listening stays replaced after close() and listen()", async () => {
    const server: Server = createServer(agent1, socket => socket.end());
    server.addContext("rotated.example", agent2);
    try {
      const first = await listen(server);
      const beforeReplace = await servedCN(first, "rotated.example");
      server.addContext("rotated.example", agent3);
      const afterReplace = await servedCN(first, "rotated.example");
      const second = await relisten(server);
      expect({
        beforeReplace,
        afterReplace,
        afterRelisten: await servedCN(second, "rotated.example"),
      }).toEqual({
        beforeReplace: "agent2",
        afterReplace: "agent3",
        afterRelisten: "agent3",
      });
    } finally {
      server.close();
    }
  });

  it("addContext() without a servername throws ERR_TLS_REQUIRED_SERVER_NAME and keeps no entry", async () => {
    // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1571-L1574
    const required = expect.objectContaining({
      name: "Error",
      code: "ERR_TLS_REQUIRED_SERVER_NAME",
      message: '"servername" is required parameter for Server.addContext',
    });
    const server: Server = createServer(agent1, socket => socket.end());
    try {
      // A kept empty name would make every listen() fail.
      for (const servername of ["", undefined, null]) {
        expect(() => server.addContext(servername as any, agent2)).toThrow(required);
      }
      await listen(server);
      expect(() => server.addContext("", agent2)).toThrow(required);
      expect(await servedCN(await relisten(server), "added.example")).toBe("agent1");
    } finally {
      server.close();
    }
  });

  it("listen() loads the entries in addContext() call order", async () => {
    // "ordered.example." and "ordered.example" land on the same native SNI
    // entry, so the order a listener receives them in decides what it serves.
    const server: Server = createServer(agent1, socket => socket.end());
    server.addContext("ordered.example", agent2);
    server.addContext("ordered.example.", agent2);
    server.addContext("ordered.example", agent3);
    try {
      expect(await servedCN(await listen(server), "ordered.example")).toBe("agent3");
    } finally {
      server.close();
    }
  });
});

describe("tls.Server socket destroySoon", () => {
  // destroySoon() after end(big) must deliver every byte even when the TLS write
  // batcher's final flush spills (#31584). The spill/kernel-buffer race hits ~4% of
  // connections at this payload, so loop (mirrors test-tls-client-destroy-soon.js).
  // Under debug/ASAN each connection costs ~50-150ms (connection setup and teardown,
  // not the payload), so 64 of them overran the 5s default timeout.
  const connections = isDebug || isASAN ? 8 : 64;
  it("delivers the whole stream when destroySoon follows end", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, "Y");
    for (let i = 0; i < connections; i++) {
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      const server = createServer(COMMON_CERT, socket => {
        socket.on("error", reject);
        socket.end(big);
        socket.destroySoon();
      });
      server.on("error", reject);
      let client: TLSSocket | undefined;
      server.listen(0, () => {
        const c = connect({ port: (server.address() as AddressInfo).port, rejectUnauthorized: false }, () => {
          let bytesRead = 0;
          c.on("readable", () => {
            let d;
            while ((d = c.read()) !== null) bytesRead += d.length;
          });
          c.on("end", () => resolve(bytesRead));
        });
        c.on("error", reject);
        client = c;
      });
      try {
        expect({ iteration: i, bytesRead: await promise }).toEqual({ iteration: i, bytesRead: big.length });
      } finally {
        client?.destroy();
        server.close();
      }
    }
  });
});

it("tls.createServer honors secureOptions when negotiating the protocol version", async () => {
  const server: Server = createServer({ ...COMMON_CERT, secureOptions: crypto.constants.SSL_OP_NO_TLSv1_3 });
  const accepted = Promise.withResolvers<void>();
  server.on("secureConnection", socket => {
    accepted.resolve();
    socket.end();
  });
  server.on("tlsClientError", accepted.reject);
  server.listen(0);
  await once(server, "listening");
  let client: TLSSocket | undefined;
  try {
    const port = (server.address() as AddressInfo).port;
    client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    await once(client, "secureConnect");
    await accepted.promise;
    expect(client.getProtocol()).toBe("TLSv1.2");
  } finally {
    client?.destroy();
    server.close();
  }
  await once(server, "close");
});

it("tls.connect honors secureOptions when negotiating the protocol version", async () => {
  const server: Server = createServer(COMMON_CERT);
  server.on("secureConnection", socket => socket.end());
  server.listen(0);
  await once(server, "listening");
  let baseline: TLSSocket | undefined;
  let client: TLSSocket | undefined;
  try {
    const port = (server.address() as AddressInfo).port;
    baseline = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    await once(baseline, "secureConnect");
    expect(baseline.getProtocol()).toBe("TLSv1.3");

    client = connect({
      port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
      secureOptions: crypto.constants.SSL_OP_NO_TLSv1_3,
    });
    await once(client, "secureConnect");
    expect(client.getProtocol()).toBe("TLSv1.2");
  } finally {
    baseline?.destroy();
    client?.destroy();
    server.close();
  }
  await once(server, "close");
});

it("handshakeTimeout applies to sockets handed in via server.emit('connection')", async () => {
  // Node's connection listener arms the server handshakeTimeout on every wrap
  // it creates, including the STARTTLS pattern, and the tlsClientError
  // listener owns the socket (wrap.js#L961-L962, #L1052-L1058, #L1267).
  const tlsServer: Server = createServer({ ...COMMON_CERT, handshakeTimeout: 50 });
  const clientError = Promise.withResolvers<[Error & { code?: string }, TLSSocket]>();
  tlsServer.on("tlsClientError", (err, sock) => clientError.resolve([err, sock as TLSSocket]));
  const netServer = net.createServer(raw => tlsServer.emit("connection", raw));
  let stalled: net.Socket | undefined;
  try {
    netServer.listen(0, "127.0.0.1");
    await once(netServer, "listening");
    stalled = net.connect((netServer.address() as AddressInfo).port, "127.0.0.1");
    stalled.on("error", () => {});
    const [error, wrapped] = await clientError.promise;
    expect(error.code).toBe("ERR_TLS_HANDSHAKE_TIMEOUT");
    expect(wrapped.destroyed).toBe(false);
  } finally {
    stalled?.destroy();
    netServer.close();
    tlsServer.close();
  }
});

it("a timed-out connection that the peer then closes reports tlsClientError once", async () => {
  // Node latches the per-socket server report (kErrorEmitted,
  // wrap.js#L1234-L1257): the disconnect after a reported handshake timeout
  // must not surface a second tlsClientError.
  const server: Server = createServer({ ...COMMON_CERT, handshakeTimeout: 50 });
  const errors: string[] = [];
  const firstError = Promise.withResolvers<TLSSocket>();
  server.on("tlsClientError", (err: Error & { code?: string }, sock) => {
    errors.push(err.code ?? err.message);
    firstError.resolve(sock as TLSSocket);
  });
  let stalled: net.Socket | undefined;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    stalled = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    stalled.on("error", () => {});
    const serverSide = await firstError.promise;
    const closed = once(serverSide, "close");
    stalled.destroy(); // the peer goes away after the timeout was reported
    await closed;
    for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
    expect(errors).toEqual(["ERR_TLS_HANDSHAKE_TIMEOUT"]);
  } finally {
    stalled?.destroy();
    server.close();
  }
});

it("handshakeTimeout reports a stalled natively-accepted client through tlsClientError", async () => {
  const server: Server = createServer({ ...COMMON_CERT, handshakeTimeout: 50 });
  const clientError = Promise.withResolvers<[Error & { code?: string }, TLSSocket]>();
  server.on("tlsClientError", (err, sock) => clientError.resolve([err, sock as TLSSocket]));
  let stalled: net.Socket | undefined;
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    stalled = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    stalled.on("error", () => {});
    const [error, sock] = await clientError.promise;
    expect(error.code).toBe("ERR_TLS_HANDSHAKE_TIMEOUT");
    // Node leaves the timed-out socket to the tlsClientError listener.
    expect(sock.destroyed).toBe(false);
  } finally {
    stalled?.destroy();
    server.close();
  }
});

// The handshake deadline is its own timer. A 'timeout' of the program's socket.setTimeout() isn't one.
describe.each([
  { name: "only the program's setTimeout() fires", handshakeTimeout: 60_000, own: 1, events: ["timeout"] },
  {
    name: "only the deadline fires",
    handshakeTimeout: 1,
    own: 0,
    events: ["tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT"],
  },
  {
    name: "the program's setTimeout() fires, then the deadline",
    handshakeTimeout: 300,
    own: 1,
    events: ["timeout", "tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT"],
  },
  {
    name: "the deadline fires, then the program's setTimeout()",
    handshakeTimeout: 1,
    own: 300,
    events: ["tlsClientError ERR_TLS_HANDSHAKE_TIMEOUT", "timeout"],
  },
])("a client that stalls in its handshake", ({ name, handshakeTimeout, own, events }) => {
  it(name, async () => {
    const server: Server = createServer({ ...COMMON_CERT, handshakeTimeout });
    const seen: string[] = [];
    const done = Promise.withResolvers<void>();
    const saw = (event: string) => void (seen.push(event) === events.length && done.resolve());
    server.on("tlsClientError", (err: Error & { code?: string }) => saw(`tlsClientError ${err.code}`));
    server.on("connection", socket => {
      if (own) socket.setTimeout(own);
      socket.on("timeout", () => saw("timeout"));
    });
    let stalled: net.Socket | undefined;
    try {
      await once(server.listen(0, "127.0.0.1"), "listening");
      stalled = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
      stalled.on("error", () => {});
      await done.promise;
      // An event too many would come in the same turn as the last one.
      await new Promise(resolve => setImmediate(resolve));
      expect(seen).toEqual(events);
    } finally {
      stalled?.destroy();
      server.close();
    }
  });
});

describe("tls.Server secure-context options", () => {
  // agent6-cert.pem is the agent6 leaf followed by the ca3 intermediate that
  // signed it (the chain continues to the ca1 root, which is NOT loaded here).
  const agent6Key = readFileSync(join(import.meta.dir, "fixtures", "agent6-key.pem"), "utf8");
  const agent6CertChain = readFileSync(join(import.meta.dir, "fixtures", "agent6-cert.pem"), "utf8");
  const [agent6Leaf, ca3Cert] = agent6CertChain.split(/(?=-----BEGIN CERTIFICATE-----)/);
  // ca3 is an intermediate signed by the self-signed root ca1: verifying the
  // agent6 client chain needs both unless allowPartialTrustChain is set.
  const ca1Cert = readFileSync(join(import.meta.dir, "fixtures", "ca1-cert.pem"), "utf8");

  // Completes one handshake and reports how the server judged the client.
  // Every failure path (server error, client error or early client close)
  // rejects so a handshake regression fails fast instead of timing out.
  // `tlsClientError` is intentionally not wired here: it also fires for a
  // failed verification that `rejectUnauthorized: false` then admits.
  async function handshake(serverOptions: tls.TlsOptions, clientOptions: tls.ConnectionOptions = {}) {
    const server = createServer(serverOptions);
    const peer = Promise.withResolvers<TLSSocket>();
    server.on("secureConnection", peer.resolve);
    server.on("error", peer.reject);
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      server.once("listening", listening.resolve);
      server.listen(0, "127.0.0.1");
      await Promise.race([listening.promise, peer.promise]);
      const connected = Promise.withResolvers<void>();
      client = connect(
        {
          port: (server.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          ...clientOptions,
        },
        connected.resolve,
      );
      client.on("error", connected.reject);
      client.on("close", () => connected.reject(new Error("client closed before completing the handshake")));
      await connected.promise;
      const serverSide = await peer.promise;
      return { authorized: serverSide.authorized, authorizationError: serverSide.authorizationError };
    } finally {
      client?.destroy();
      server.close();
    }
  }

  it("forwards allowPartialTrustChain so an intermediate in `ca` is a valid trust anchor", async () => {
    // The client's chain stops at the ca3 intermediate. A server trusting
    // only ca3 (not the ca1 root) rejects it unless allowPartialTrustChain
    // turns certificates in the store into acceptable trust anchors.
    const serverOptions = {
      key: agent6Key,
      cert: agent6CertChain,
      ca: [ca3Cert],
      requestCert: true,
      rejectUnauthorized: false,
    };
    const clientIdentity = { key: agent6Key, cert: agent6Leaf };
    const without = await handshake(serverOptions, clientIdentity);
    expect(without).toEqual({ authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" as any });
    const withFlag = await handshake({ ...serverOptions, allowPartialTrustChain: true }, clientIdentity);
    expect(withFlag).toEqual({ authorized: true, authorizationError: null as any });
    // Node only does a truthy check on the option, so a non-boolean truthy
    // value must behave like `true` instead of tripping the strict native
    // converter: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/secure-context.js#L186
    const withTruthy = await handshake({ ...serverOptions, allowPartialTrustChain: 1 as any }, clientIdentity);
    expect(withTruthy).toEqual({ authorized: true, authorizationError: null as any });
    expect(() => tls.createSecureContext({ allowPartialTrustChain: 1 as any })).not.toThrow();
  });

  it("requests the client certificate on a STARTTLS-wrapped connection (server.emit('connection'))", async () => {
    // A wrapped (non-listener) server socket must apply requestCert per
    // socket, like Node's TLSWrap::SetVerifyMode, or an mTLS STARTTLS server
    // never sends a CertificateRequest on the initial handshake:
    // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1225-L1234
    const tlsServer = createServer({
      key: agent6Key,
      cert: agent6CertChain,
      ca: [ca3Cert, ca1Cert],
      requestCert: true,
      rejectUnauthorized: false,
    });
    const judged = Promise.withResolvers<{ authorized: boolean; hasPeerCert: boolean }>();
    tlsServer.on("secureConnection", s => {
      judged.resolve({ authorized: s.authorized, hasPeerCert: !!s.getPeerCertificate()?.subject });
      s.end();
    });
    tlsServer.on("tlsClientError", judged.reject);
    const rawServer = net.createServer(raw => tlsServer.emit("connection", raw));
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      rawServer.once("listening", listening.resolve);
      rawServer.once("error", listening.reject);
      rawServer.listen(0, "127.0.0.1");
      await listening.promise;
      const connected = Promise.withResolvers<void>();
      client = connect(
        {
          port: (rawServer.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          key: agent6Key,
          cert: agent6Leaf,
        },
        connected.resolve,
      );
      client.on("error", connected.reject);
      await connected.promise;
      expect(await judged.promise).toEqual({ authorized: true, hasPeerCert: true });
    } finally {
      client?.destroy();
      rawServer.close();
      tlsServer.close();
    }
  });

  it("accepts a cert-less client on a STARTTLS-wrapped connection when the server has `ca` but no requestCert", async () => {
    // The verify mode of a wrapped server socket comes from its own
    // requestCert, as in Node's TLSWrap::SetVerifyMode, and a server `ca`
    // never asks for a certificate by itself, so an ordinary client connects:
    // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1225-L1234
    const tlsServer = createServer({ key: agent6Key, cert: agent6CertChain, ca: [ca3Cert, ca1Cert] });
    const judged = Promise.withResolvers<{ secure: boolean }>();
    tlsServer.on("secureConnection", s => {
      judged.resolve({ secure: true });
      s.end();
    });
    tlsServer.on("tlsClientError", judged.reject);
    const rawServer = net.createServer(raw => tlsServer.emit("connection", raw));
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      rawServer.once("listening", listening.resolve);
      rawServer.once("error", listening.reject);
      rawServer.listen(0, "127.0.0.1");
      await listening.promise;
      const connected = Promise.withResolvers<void>();
      // No client key/cert: the handshake must still complete.
      client = connect(
        { port: (rawServer.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false },
        connected.resolve,
      );
      client.on("error", connected.reject);
      await connected.promise;
      expect(await judged.promise).toEqual({ secure: true });
    } finally {
      client?.destroy();
      rawServer.close();
      tlsServer.close();
    }
  });

  it("a STARTTLS wrap does not decrement or spuriously close the never-listened tls.Server", async () => {
    // Node counts only natively accepted sockets: server.emit('connection')
    // never increments _connections, and _destroy decrements _server (which the
    // wrap does not set), so a STARTTLS-only tls.Server must never emit 'close'
    // on its own: https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L912-L918
    const tlsServer = createServer({ key: agent6Key, cert: agent6CertChain }, s => s.end());
    const closes: number[] = [];
    tlsServer.on("close", () => closes.push(1));
    // The decrement under test runs in the server-side wrap's _destroy, so
    // await that exact socket's 'close' rather than a proxy for it.
    const wrapClosed = Promise.withResolvers<void>();
    tlsServer.once("secureConnection", s => {
      s.once("close", wrapClosed.resolve);
      s.once("error", wrapClosed.reject);
    });
    const rawServer = net.createServer(raw => tlsServer.emit("connection", raw));
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      rawServer.once("listening", listening.resolve);
      rawServer.once("error", listening.reject);
      rawServer.listen(0, "127.0.0.1");
      await listening.promise;
      client = connect(
        { port: (rawServer.address() as AddressInfo).port, host: "127.0.0.1", rejectUnauthorized: false },
        () => client!.end(),
      );
      client.on("error", wrapClosed.reject);
      await wrapClosed.promise;
      // One tick so _emitCloseIfDrained's nextTick'd spurious 'close' (the bug)
      // would have fired before the assertion.
      await new Promise(resolve => setImmediate(resolve));
      expect({ closes, connections: (tlsServer as any)._connections }).toEqual({ closes: [], connections: 0 });
    } finally {
      client?.destroy();
      rawServer.close();
      tlsServer.close();
    }
  });

  it("requests the client certificate on a direct server wrap whose secure context lacks requestCert", async () => {
    // The shared SecureContext carries no requestCert, so only the per-socket
    // option on the wrap can make the CertificateRequest go out - Node applies
    // it per socket in TLSWrap::SetVerifyMode:
    // https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1225-L1234
    // (`authorized` is not asserted: Node only computes it for sockets owned
    // by a tls.Server, so a standalone wrap keeps the _init default.)
    const secureContext = tls.createSecureContext({
      key: agent6Key,
      cert: agent6CertChain,
      ca: [ca3Cert, ca1Cert],
    });
    const judged = Promise.withResolvers<{ hasPeerCert: boolean; authorizationError: unknown }>();
    const rawServer = net.createServer(raw => {
      const wrapped = new TLSSocket(raw, {
        isServer: true,
        secureContext,
        requestCert: true,
        rejectUnauthorized: false,
      });
      wrapped.on("secure", () => {
        judged.resolve({
          hasPeerCert: !!wrapped.getPeerCertificate()?.subject,
          authorizationError: wrapped.authorizationError,
        });
        wrapped.end();
      });
      wrapped.on("error", judged.reject);
    });
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      rawServer.once("listening", listening.resolve);
      rawServer.once("error", listening.reject);
      rawServer.listen(0, "127.0.0.1");
      await listening.promise;
      const connected = Promise.withResolvers<void>();
      client = connect(
        {
          port: (rawServer.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          key: agent6Key,
          cert: agent6Leaf,
        },
        connected.resolve,
      );
      client.on("error", connected.reject);
      await connected.promise;
      expect(await judged.promise).toEqual({ hasPeerCert: true, authorizationError: null });
    } finally {
      client?.destroy();
      rawServer.close();
    }
  });

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1383
  it.each([
    ["tls.createServer", createServer],
    ["http2.createSecureServer", http2.createSecureServer],
  ])("%s() itself throws on a certificate the native loader rejects", (_, create) => {
    expect(() => (create as typeof createServer)({ key: agent6Key, cert: "not a certificate" })).toThrow(
      expect.objectContaining({ code: "ERR_OSSL_PEM_NO_START_LINE" }),
    );
  });

  it("a failing setSecureContext() leaves the STARTTLS wrap credentials untouched", async () => {
    // `ciphers: "@SECLEVEL=3"` is only rejected by the LATE cipher-content
    // validator, after every option field would already have been assigned; a
    // torn call must not let the wrap serve the rejected certificate.
    const tlsServer = createServer({ key: agent6Key, cert: agent6CertChain });
    expect(() =>
      tlsServer.setSecureContext({ key: COMMON_CERT.key, cert: COMMON_CERT.cert, ciphers: "@SECLEVEL=3" }),
    ).toThrow(/INVALID_COMMAND/);
    const originalFingerprint = new crypto.X509Certificate(agent6CertChain).fingerprint256;
    const judged = Promise.withResolvers<void>();
    tlsServer.on("secureConnection", s => {
      judged.resolve();
      s.end();
    });
    tlsServer.on("tlsClientError", judged.reject);
    const rawServer = net.createServer(raw => tlsServer.emit("connection", raw));
    let client: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      rawServer.once("error", listening.reject);
      rawServer.listen(0, "127.0.0.1", listening.resolve);
      await listening.promise;
      const connected = Promise.withResolvers<void>();
      client = connect(
        {
          port: (rawServer.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
        },
        connected.resolve,
      );
      client.on("error", connected.reject);
      await connected.promise;
      await judged.promise;
      // The wrap must present the certificate from BEFORE the rejected call.
      expect(client.getPeerCertificate().fingerprint256).toBe(originalFingerprint);
    } finally {
      client?.destroy();
      rawServer.close();
      tlsServer.close();
    }
  });

  it("accepts a key given as [{ pem }] like tls.createSecureContext does", async () => {
    const { authorized } = await handshake({ key: [{ pem: agent6Key }], cert: agent6CertChain });
    expect(authorized).toBe(false);
  });

  it("accepts a key given as [{ pem, passphrase }]", async () => {
    const { authorized } = await handshake({ key: [{ pem: passKey, passphrase: "password" }] as any, cert });
    expect(authorized).toBe(false);
  });

  it("accepts sessionTimeout: null like Node", async () => {
    const { authorized } = await handshake({ key: agent6Key, cert: agent6CertChain, sessionTimeout: null } as any);
    expect(authorized).toBe(false);
  });

  // tls.Server#setSecureContext() stores undefined for a falsy key, cert, ca or crl:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1431-L1474
  describe("a falsy key, cert, ca or crl counts as absent, like Node", () => {
    const keys = (name: string) => readFileSync(join(import.meta.dir, "..", "test", "fixtures", "keys", name), "utf8");
    const identity = { key: agent6Key, cert: agent6CertChain };
    // This ca1 issued this agent1. This ca2 issued this agent3, and ca2-crl-agent3.pem revokes it.
    const agent1 = { key: keys("agent1-key.pem"), cert: keys("agent1-cert.pem") };
    const agent3 = { key: keys("agent3-key.pem"), cert: keys("agent3-cert.pem") };
    const ca1 = keys("ca1-cert.pem");
    const ca2 = keys("ca2-cert.pem");
    const revokesAgent3 = keys("ca2-crl-agent3.pem");
    const mtls = { ...identity, ca: ca2, requestCert: true, rejectUnauthorized: false };
    const accepted = { authorized: true, authorizationError: null };
    const unknownIssuer = { authorized: false, authorizationError: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" };
    const revoked = { authorized: false, authorizationError: "CERT_REVOKED" };
    const names = ["key", "cert", "ca", "crl"] as const;
    const cells = names.flatMap(name => ["", false, 0].map(value => [name, value] as const));

    async function listen(server: net.Server) {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      return (server.address() as AddressInfo).port;
    }

    // How `server` judges an agent3 client that connects to `port`.
    async function judge(server: Server, port: number) {
      const verdict = Promise.withResolvers<{ authorized: boolean; authorizationError: unknown }>();
      const onSecureConnection = (socket: TLSSocket) => {
        verdict.resolve({ authorized: socket.authorized, authorizationError: socket.authorizationError });
        socket.end();
      };
      server.once("secureConnection", onSecureConnection);
      server.once("error", verdict.reject);
      const closed = Promise.withResolvers<void>();
      const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...agent3 });
      client.on("error", verdict.reject);
      client.on("close", () => {
        closed.resolve();
        verdict.reject(new Error("the client closed before 'secureConnection'"));
      });
      client.resume();
      try {
        const judged = await verdict.promise;
        await closed.promise;
        return judged;
      } finally {
        client.destroy();
        server.off("secureConnection", onSecureConnection);
        server.off("error", verdict.reject);
      }
    }

    it.each(cells)("%s: %p listens and is not stored", async (name, value) => {
      const server: any = createServer({ ...identity, [name]: value });
      try {
        await listen(server);
        expect(server[name]).toBeUndefined();
      } finally {
        server.close();
      }
    });

    it("-0, NaN, 0n and null are not stored either", () => {
      for (const name of names) {
        for (const value of [-0, NaN, 0n, null]) {
          expect([name, value, (createServer({ [name]: value }) as any)[name]]).toEqual([name, value, undefined]);
        }
      }
    });

    it.each([
      ["new tls.Server()", (options: any) => new Server(options)],
      ["tls.Server() without new", (options: any) => (Server as any)(options)],
      ["a tls.Server subclass", (options: any) => new (class extends Server {})(options)],
      ["http2.createSecureServer()", (options: any) => http2.createSecureServer(options)],
    ])("%s drops them as tls.createServer() does", async (_name, construct) => {
      const server = construct({ key: "", cert: false, ca: 0, crl: "" });
      try {
        await listen(server);
        expect([server.key, server.cert, server.ca, server.crl]).toEqual([undefined, undefined, undefined, undefined]);
      } finally {
        server.close();
      }
    });

    it.each(["", false, 0])("with key and cert %p, the server serves its addContext() certificate", async falsy => {
      const server: Server = createServer({ key: falsy, cert: falsy } as any, socket => socket.end("served"));
      let client: TLSSocket | undefined;
      try {
        server.addContext("agent1", agent1);
        client = connect({ port: await listen(server), host: "127.0.0.1", servername: "agent1", ca: ca1 });
        let data = "";
        client.setEncoding("utf8").on("data", chunk => (data += chunk));
        await once(client, "end");
        expect({ authorized: client.authorized, data }).toEqual({ authorized: true, data: "served" });
      } finally {
        client?.destroy();
        server.close();
      }
    });

    it("a falsy ca judges a client as an absent ca does", async () => {
      for (const ca of ["", false, 0, undefined]) {
        const server: Server = createServer({ ...mtls, ca } as any);
        try {
          expect([ca, await judge(server, await listen(server))]).toEqual([ca, unknownIssuer]);
        } finally {
          server.close();
        }
      }
    });

    it("setSecureContext() before listen() drops the CRL the constructor got", async () => {
      const server: Server = createServer({ ...mtls, crl: revokesAgent3 });
      try {
        server.setSecureContext({ ...mtls, crl: "" as any });
        expect(await judge(server, await listen(server))).toEqual(accepted);
        expect((server as any).crl).toBeUndefined();
      } finally {
        server.close();
      }
    });

    it("setSecureContext() on a listening server accepts each falsy value", async () => {
      const server: any = createServer(identity);
      try {
        await listen(server);
        for (const [name, value] of cells) {
          server.setSecureContext({ ...identity, [name]: value });
          expect([name, value, server[name]]).toEqual([name, value, undefined]);
        }
      } finally {
        server.close();
      }
    });

    it("setSecureContext() on a listening server stops the revocation checks until it gets a CRL again", async () => {
      const server: Server = createServer({ ...mtls, crl: revokesAgent3 });
      try {
        const port = await listen(server);
        expect(await judge(server, port)).toEqual(revoked);

        server.setSecureContext({ ...mtls, crl: false as any });
        expect(await judge(server, port)).toEqual(accepted);

        server.setSecureContext({ ...mtls, crl: revokesAgent3 });
        expect(await judge(server, port)).toEqual(revoked);
      } finally {
        server.close();
      }
    });

    it("setSecureContext() on a listening server drops the CA until it gets one again", async () => {
      const server: Server = createServer(mtls);
      try {
        const port = await listen(server);
        expect(await judge(server, port)).toEqual(accepted);

        server.setSecureContext({ ...mtls, ca: "" as any });
        expect(await judge(server, port)).toEqual(unknownIssuer);

        server.setSecureContext(mtls);
        expect(await judge(server, port)).toEqual(accepted);
      } finally {
        server.close();
      }
    });

    it("serves a socket handed in via server.emit('connection')", async () => {
      const tlsServer: Server = createServer({ ...mtls, crl: 0 } as any);
      const rawServer = net.createServer(raw => tlsServer.emit("connection", raw));
      try {
        expect(await judge(tlsServer, await listen(rawServer))).toEqual(accepted);
      } finally {
        rawServer.close();
        tlsServer.close();
      }
    });
  });

  it("still rejects an unverifiable client certificate when rejectUnauthorized is 0", async () => {
    // The server trusts no CA, so the client certificate cannot be verified;
    // Node's `rejectUnauthorized !== false` rule makes 0 behave like true and
    // the connection must be torn down before 'secureConnection'.
    const server = createServer(
      { key: agent6Key, cert: agent6CertChain, requestCert: true, rejectUnauthorized: 0 as any },
      s => s.end(),
    );
    let sawSecureConnection = false;
    server.on("secureConnection", () => (sawSecureConnection = true));
    let client: TLSSocket | undefined;
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const closed = Promise.withResolvers<void>();
      client = connect({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        key: agent6Key,
        cert: agent6Leaf,
      });
      client.on("error", () => {}); // the server resets the connection
      client.on("close", closed.resolve);
      await closed.promise;
      expect(sawSecureConnection).toBe(false);
    } finally {
      client?.destroy();
      server.close();
    }
    // Control: the same configuration with a CA that verifies the client
    // completes and authorizes, proving the rejection above is the
    // certificate-verification path and not some other handshake abort.
    const control = await handshake(
      {
        key: agent6Key,
        cert: agent6CertChain,
        ca: [ca3Cert, ca1Cert],
        requestCert: true,
        rejectUnauthorized: 0 as any,
      },
      { key: agent6Key, cert: agent6Leaf },
    );
    expect(control).toEqual({ authorized: true, authorizationError: null as any });
  });
});

it("destroys a server wrap whose socket was destroyed before the deferred upgrade ran", async () => {
  // Node adopts the socket synchronously, so a same-tick destroy of the
  // underlying connection still surfaces as 'close' on the wrap; the deferred
  // upgrade must not leave a TLSSocket that never emits it.
  const rawServer = net.createServer(() => {});
  let conn: import("node:net").Socket | undefined;
  try {
    const listening = Promise.withResolvers<void>();
    rawServer.once("listening", listening.resolve);
    rawServer.once("error", listening.reject);
    rawServer.listen(0, "127.0.0.1");
    await listening.promise;
    conn = net.connect((rawServer.address() as AddressInfo).port, "127.0.0.1");
    const connected = Promise.withResolvers<void>();
    conn.once("connect", connected.resolve);
    conn.once("error", connected.reject);
    await connected.promise;
    const wrapped = new TLSSocket(conn, {
      isServer: true,
      secureContext: tls.createSecureContext(COMMON_CERT),
    });
    const closed = Promise.withResolvers<void>();
    wrapped.on("close", closed.resolve);
    conn.destroy();
    await closed.promise;
    expect(wrapped.destroyed).toBe(true);
  } finally {
    conn?.destroy();
    rawServer.close();
  }
});

it("exposes the server-side peer verification result via socket.ssl.verifyError()", async () => {
  // Node's server path consults the same TLSWrap.verifyError() that clients
  // use, so the shim must be populated for server sockets too:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1216-L1218
  const fixtures = join(import.meta.dir, "fixtures");
  const agent6Key = readFileSync(join(fixtures, "agent6-key.pem"), "utf8");
  const agent6CertChain = readFileSync(join(fixtures, "agent6-cert.pem"), "utf8");
  const [agent6Leaf, ca3Cert] = agent6CertChain.split(/(?=-----BEGIN CERTIFICATE-----)/);
  const ca1Cert = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");
  const run = async (serverCa: string[], clientCert: object) => {
    const server = createServer({
      key: agent6Key,
      cert: agent6CertChain,
      ca: serverCa,
      requestCert: true,
      rejectUnauthorized: false,
    });
    const judged = Promise.withResolvers<{ verifyCode: unknown; authorizationError: unknown }>();
    server.on("secureConnection", s => {
      const error = (s as unknown as { ssl: { verifyError(): (Error & { code?: string }) | null } }).ssl.verifyError();
      judged.resolve({ verifyCode: error === null ? null : error.code, authorizationError: s.authorizationError });
      s.end();
    });
    server.on("tlsClientError", judged.reject);
    let socket: TLSSocket | undefined;
    try {
      const listening = Promise.withResolvers<void>();
      server.once("listening", listening.resolve);
      server.once("error", listening.reject);
      server.listen(0, "127.0.0.1");
      await listening.promise;
      const connected = Promise.withResolvers<void>();
      socket = connect(
        {
          port: (server.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          checkServerIdentity: () => undefined,
          ...clientCert,
        },
        connected.resolve,
      );
      socket.on("error", connected.reject);
      await connected.promise;
      return await judged.promise;
    } finally {
      socket?.destroy();
      server.close();
    }
  };
  // A verifiable client certificate reports an explicit null, like Node.
  expect(await run([ca3Cert, ca1Cert], { key: agent6Key, cert: agent6CertChain })).toEqual({
    verifyCode: null,
    authorizationError: null,
  });
  // An unverifiable one reports the same code authorizationError carries.
  // The server lacks the client chain's intermediate, so it cannot verify it.
  const failed = await run([ca1Cert], { key: agent6Key, cert: agent6Leaf });
  expect(failed.verifyCode).toBe(failed.authorizationError);
  expect(typeof failed.verifyCode).toBe("string");
});

// Follow-ups to the node v26.3.0 review of the tls test-suite sync: each case
// below is a divergence from node's own lib/internal/tls/wrap.js that the
// vendored suite does not cover, verified against a built v26.3.0 binary.
describe("node v26.3.0 tls.Server parity follow-ups", () => {
  const listen = async (server: Server) => {
    const listening = Promise.withResolvers<void>();
    server.once("listening", listening.resolve);
    server.once("error", listening.reject);
    server.listen(0, "127.0.0.1");
    await listening.promise;
    return (server.address() as AddressInfo).port;
  };

  // node's TLSSocket constructor wraps the handle synchronously (_wrapHandle),
  // so a banner written in the same tick as the wrap is buffered and flushed
  // after the handshake:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L590-L608
  it("delivers a write issued in the same tick as a server-side TLSSocket wrap", async () => {
    const raw = net.createServer();
    const port = await listen(raw as unknown as Server);
    const wrapped = Promise.withResolvers<void>();
    let secured: TLSSocket | undefined;
    raw.on("connection", socket => {
      secured = new TLSSocket(socket, { isServer: true, ...COMMON_CERT });
      // Same tick as the constructor - no await, no nextTick.
      secured.write("banner");
      secured.on("error", wrapped.reject);
      secured.on("secure", () => wrapped.resolve());
    });
    let client: TLSSocket | undefined;
    try {
      client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
      const received = Promise.withResolvers<string>();
      client.on("error", received.reject);
      client.once("data", chunk => received.resolve(chunk.toString()));
      expect(await received.promise).toBe("banner");
      await wrapped.promise;
    } finally {
      client?.destroy();
      secured?.destroy();
      raw.close();
    }
  });

  // node's server TLSSocket is manualStart: initRead() only read(0)s the
  // handle, so readableFlowing stays null and bytes that arrive before a
  // 'data' listener attaches are buffered rather than dropped.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L502-L524
  it("buffers post-handshake bytes for a 'data' listener attached after an await", async () => {
    const server = createServer(COMMON_CERT);
    const observed = Promise.withResolvers<{ flowing: unknown; body: string }>();
    let accepted: TLSSocket | undefined;
    server.on("secureConnection", async socket => {
      accepted = socket;
      // A force-resumed socket emits its bytes before this handler can ask for
      // them; a manualStart one buffers them until the first read.
      const flowing = socket.readableFlowing;
      await once(socket, "readable");
      observed.resolve({ flowing, body: socket.read().toString() });
    });
    let client: TLSSocket | undefined;
    try {
      const port = await listen(server);
      client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => {
        client!.write("early-bytes");
      });
      client.on("error", observed.reject);
      // node reports null here, not false: the socket was never resumed.
      expect(await observed.promise).toEqual({ flowing: null, body: "early-bytes" });
    } finally {
      client?.destroy();
      accepted?.destroy();
      server.close();
    }
  });

  // A handshake that never completes is destroyed *with* the error, so 'close'
  // reports hadError === true, and the internal 'error' listener node installs
  // in _init keeps that from becoming an uncaught exception.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L480-L488
  it("reports hadError on 'close' for a failed handshake without an 'error' listener", async () => {
    const server = createServer(COMMON_CERT);
    const closed = Promise.withResolvers<{ hadError: boolean; clientError: string | undefined }>();
    // The server-side socket is only reachable through the server's events.
    server.on("tlsClientError", (err, socket) => {
      const clientError = (err as Error & { code?: string }).code ?? (err as Error).message;
      socket.on("close", hadError => closed.resolve({ hadError, clientError }));
    });
    server.on("secureConnection", socket => socket.destroy());
    let plain: net.Socket | undefined;
    try {
      const port = await listen(server);
      plain = net.connect(port, "127.0.0.1", () => {
        // Not a ClientHello: the handshake fails before it starts.
        plain!.write("this is not a TLS record at all\r\n\r\n");
      });
      plain.on("error", () => {});
      const result = await closed.promise;
      expect(result.hadError).toBe(true);
      expect(typeof result.clientError).toBe("string");
    } finally {
      plain?.destroy();
      server.close();
    }
  });

  // The deadline is the socket's own idle timer: 'timeout' is what fires, and
  // node's _handleTimeout runs as its first listener, routing the error to
  // 'tlsClientError' without emitting 'error' or destroying the connection.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L961-L962
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1056-L1058
  it("emits 'tlsClientError' on the deadline and keeps the socket open", async () => {
    const server = createServer({ ...COMMON_CERT, handshakeTimeout: 200 });
    const timedOut = Promise.withResolvers<{ order: string[]; code: string; destroyed: boolean }>();
    const order: string[] = [];
    let accepted: net.Socket | undefined;
    server.on("connection", socket => socket.once("timeout", () => order.push("timeout")));
    server.on("tlsClientError", (err, socket) => {
      accepted = socket;
      order.push("tlsClientError");
      const code = (err as Error & { code?: string }).code!;
      setImmediate(() => timedOut.resolve({ order, code, destroyed: socket.destroyed }));
    });
    let plain: net.Socket | undefined;
    try {
      const port = await listen(server);
      // Connect at the TCP level and never send a ClientHello.
      plain = net.connect(port, "127.0.0.1");
      plain.on("error", () => {});
      const result = await timedOut.promise;
      expect(result.code).toBe("ERR_TLS_HANDSHAKE_TIMEOUT");
      expect(result.order).toEqual(["tlsClientError"]);
      expect(result.destroyed).toBe(false);
    } finally {
      plain?.destroy();
      accepted?.destroy();
      server.close();
    }
  });

  // _finishInit retires the handshake handler once the handshake resolves, so
  // an ordinary idle timeout on an established connection is just 'timeout'.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1105-L1106
  it("does not report a handshake timeout for an idle timeout after the handshake", async () => {
    const server = createServer({ ...COMMON_CERT, handshakeTimeout: 30_000 });
    const idled = Promise.withResolvers<{ tlsClientError: string | null; errored: string | null }>();
    let tlsClientError: string | null = null;
    server.on("tlsClientError", err => {
      tlsClientError = (err as Error & { code?: string }).code ?? "err";
    });
    server.on("secureConnection", socket => {
      let errored: string | null = null;
      socket.on("error", err => {
        errored = (err as Error & { code?: string }).code ?? "err";
      });
      // The handshake is done; this is the socket's own idle timer.
      socket.setTimeout(50);
      socket.once("timeout", () => idled.resolve({ tlsClientError, errored }));
    });
    let client: TLSSocket | undefined;
    try {
      const port = await listen(server);
      client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
      client.on("error", () => {});
      const result = await idled.promise;
      // A stale handshake handler would turn this into ERR_TLS_HANDSHAKE_TIMEOUT.
      expect(result).toEqual({ tlsClientError: null, errored: null });
    } finally {
      client?.destroy();
      server.close();
    }
  });

  // Server.prototype.setSecureContext only replaces credentials; requestCert
  // and rejectUnauthorized live on the Server and are re-read per connection,
  // so an mTLS server keeps asking for client certificates after a swap.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1259-L1272
  it("keeps requesting client certificates after setSecureContext()", async () => {
    const fixtures = join(import.meta.dir, "fixtures");
    const agent1Key = readFileSync(join(fixtures, "agent1-key.pem"), "utf8");
    const agent1Cert = readFileSync(join(fixtures, "agent1-cert.pem"), "utf8");
    const ca1Cert = readFileSync(join(fixtures, "ca1-cert.pem"), "utf8");
    const server = createServer({
      key: agent1Key,
      cert: agent1Cert,
      ca: [ca1Cert],
      requestCert: true,
      rejectUnauthorized: true,
    });
    // Whichever fires first decides the outcome: a server that stopped asking
    // for the certificate would accept this client instead of rejecting it.
    const outcome = Promise.withResolvers<string>();
    server.on("secureConnection", socket => {
      outcome.resolve("accepted");
      socket.end();
    });
    server.on("tlsClientError", err => outcome.resolve((err as Error & { code?: string }).code ?? "rejected"));
    let client: TLSSocket | undefined;
    try {
      const port = await listen(server);
      server.setSecureContext({ key: agent1Key, cert: agent1Cert });
      expect((server as unknown as { _requestCert: boolean })._requestCert).toBe(true);
      client = connect({
        port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
      });
      client.on("error", () => {});
      // The same code node v26.3.0 reports for this scenario.
      expect(await outcome.promise).toBe("ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE");
    } finally {
      client?.destroy();
      server.close();
    }
  });

  // Node normalizes with `options.requestCert === true`, so a truthy non-true
  // value behaves like `false`: no CertificateRequest is sent and the
  // anonymous client is accepted. The per-socket flag must agree with that
  // normalization or the handshake handler rejects a connection the native
  // listener never asked for a certificate on.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1367
  it("treats a truthy-but-not-true requestCert like false and accepts the anonymous client", async () => {
    const server = createServer({ ...COMMON_CERT, requestCert: 1 as unknown as boolean });
    const outcome = Promise.withResolvers<string>();
    server.on("secureConnection", socket => {
      outcome.resolve("accepted");
      socket.end();
    });
    server.on("tlsClientError", err => outcome.resolve((err as Error & { code?: string }).code ?? "rejected"));
    let client: TLSSocket | undefined;
    try {
      const port = await listen(server);
      expect((server as unknown as { _requestCert: unknown })._requestCert).toBeUndefined();
      client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
      client.on("error", () => {});
      expect(await outcome.promise).toBe("accepted");
    } finally {
      client?.destroy();
      server.close();
    }
  });

  it("https.Server treats a truthy-but-not-true requestCert like false as well", async () => {
    const server = https.createServer({ ...COMMON_CERT, requestCert: 1 as unknown as boolean }, (req, res) => {
      res.end("served");
    });
    let client: TLSSocket | undefined;
    try {
      const port = await listen(server as unknown as Server);
      const outcome = Promise.withResolvers<string>();
      client = connect({
        port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
        key: COMMON_CERT.key,
        cert: COMMON_CERT.cert,
      });
      client.on("secureConnect", () => client!.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"));
      let response = "";
      client.on("data", chunk => (response += chunk));
      client.on("error", err => outcome.resolve((err as Error & { code?: string }).code ?? err.message));
      client.on("close", () => outcome.resolve(response.split("\r\n").at(-1) || "closed without a response"));
      // The server does not trust this self-signed certificate: it would refuse it if it had asked.
      expect(await outcome.promise).toBe("served");
    } finally {
      client?.destroy();
      server.close();
    }
  });
});

describe("throwing 'secureConnection' listener", () => {
  // Node has no try/catch around the handshake-done emits, so a throwing
  // listener becomes uncaughtException — never 'tlsClientError' or a socket
  // 'error'. Verified against node v26.3.0.
  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1107
  it("becomes uncaughtException, not tlsClientError or a socket 'error'", async () => {
    const script = `
      const tlsMod = require("node:tls");
      const state = { uncaught: null, tlsClientError: null, socketError: null };
      function finish() {
        console.log(JSON.stringify(state));
        process.exit(0);
      }
      process.on("uncaughtException", function onUncaught(err) {
        state.uncaught = err.message;
        setImmediate(finish);
      });
      const server = tlsMod.createServer(${JSON.stringify(cert1)}, function onConn(sock) {
        sock.on("error", function onSockErr(err) {
          state.socketError = err.message;
          setImmediate(finish);
        });
        throw new Error("boom-secureConnection");
      });
      server.on("tlsClientError", function onTlsClientError(err) {
        state.tlsClientError = err.message;
        setImmediate(finish);
      });
      server.listen(0, "127.0.0.1", function onListen() {
        const client = tlsMod.connect({
          port: server.address().port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
        });
        client.on("error", function onClientError() {});
      });
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", script],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(JSON.parse(stdout.trim())).toEqual({
      uncaught: "boom-secureConnection",
      tlsClientError: null,
      socketError: null,
    });
    expect(exitCode).toBe(0);
  });

  it("ends the process when nothing listens for uncaughtException", async () => {
    await expectToEndAtThrow(`
      const tls = require("node:tls");
      const server = tls.createServer(${JSON.stringify(cert1)}, socket => {
        socket.on("error", error => console.log("socket error", error.message));
        boom();
      });
      server.on("tlsClientError", error => console.log("tlsClientError", error.message));
      server.listen(0, "127.0.0.1", () => {
        tls.connect({ port: server.address().port, host: "127.0.0.1", rejectUnauthorized: false }).on("error", () => {});
      });`);
  });
});

describe("deferred spill-close", () => {
  // A close issued while sealed ciphertext is still spilled (peer applying
  // backpressure) is deferred until the spill drains; peer bytes arriving in
  // that window must be delivered normally and the close must still complete.
  it("delivers late peer data during the deferred window and completes the close", async () => {
    const payload = Buffer.alloc(8 * 1024 * 1024, "s");
    const serverGot: Buffer[] = [];
    const serverClosed = Promise.withResolvers<void>();
    const clientClosed = Promise.withResolvers<void>();
    const clientEnded = Promise.withResolvers<void>();
    const serverConn = Promise.withResolvers<import("node:tls").TLSSocket>();

    const server = tls.createServer(cert1, function onConn(sock) {
      sock.on("data", function onData(c: Buffer) {
        serverGot.push(c);
      });
      sock.on("close", function onClose() {
        serverClosed.resolve();
      });
      sock.on("error", function onErr(e) {
        serverClosed.reject(e);
      });
      serverConn.resolve(sock);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const received: Buffer[] = [];
      const client = tls.connect({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
      });
      await once(client, "secureConnect");
      // Stop reading before the server writes so the payload backs up and
      // (past the kernel buffers) spills on the server side.
      client.pause();
      client.on("data", function onData(c: Buffer) {
        received.push(c);
      });
      client.on("end", function onEnd() {
        clientEnded.resolve();
      });
      client.on("close", function onClose() {
        clientClosed.resolve();
      });
      client.on("error", function onErr(e) {
        clientClosed.reject(e);
      });

      const sock = await serverConn.promise;
      sock.write(payload);
      sock.end();
      // Late peer data while the server-side close is deferred on the spill.
      client.write("late-peer-data");
      client.resume();

      await clientEnded.promise;
      client.end();
      await Promise.all([serverClosed.promise, clientClosed.promise]);

      const got = Buffer.concat(received);
      expect(got.length).toBe(payload.length);
      expect(got.equals(payload)).toBe(true);
      expect(Buffer.concat(serverGot).toString()).toBe("late-peer-data");
    } finally {
      server.close();
    }
  });
});

describe.each(["tls", "net"])("%s server socket whose peer resets the connection behind unread data", transport => {
  // The peer sends data while the accepted socket is paused, then resets the
  // connection (RST) instead of ending it. Node reports that as a read
  // error and never emits 'end'. allowHalfOpen keeps the accepted socket open
  // after an 'end', so a reset misreported as an orderly end strands it.
  //
  // A reset discards whatever the peer's kernel hasn't sent yet, so the chunk has to fit in
  // the receive window. Linux can start a connection with a 64 KiB window, and 64 KiB of data
  // is larger than that as TLS records. 32 KiB is sent at once, is queued ahead of the reset
  // and keeps the window open. macOS drops an RST that arrives at a zero window, so filling
  // the buffers would strand the socket there.
  const chunk = Buffer.alloc(32 * 1024, "r");
  async function acceptPausedSocketAndFill() {
    const accepted = Promise.withResolvers<net.Socket>();
    const onConnection = (socket: net.Socket) => {
      socket.pause();
      accepted.resolve(socket);
    };
    const server =
      transport === "tls"
        ? createServer({ ...COMMON_CERT, allowHalfOpen: true }, onConnection)
        : net.createServer({ allowHalfOpen: true }, onConnection);
    await once(server.listen(0, "127.0.0.1"), "listening");

    const peerReady = Promise.withResolvers<void>();
    const peer = await Bun.connect({
      hostname: "127.0.0.1",
      port: (server.address() as AddressInfo).port,
      tls: transport === "tls" ? { ca: COMMON_CERT.cert } : undefined,
      socket: {
        open() {
          if (transport !== "tls") peerReady.resolve();
        },
        handshake(_peer, success, verifyError) {
          if (success) peerReady.resolve();
          else peerReady.reject(verifyError ?? new Error("handshake failed"));
        },
        data() {},
        close() {},
        error(_peer, error) {
          peerReady.reject(error);
        },
        connectError(_peer, error) {
          peerReady.reject(error);
        },
      },
    });
    const socket = await accepted.promise;
    await peerReady.promise;

    const events: string[] = [];
    let bytes = 0;
    // Settles on 'close', or on the 'end' that must not happen, so a failure does
    // not wait for the test timeout on a socket left half-open.
    const settled = Promise.withResolvers<void>();
    socket.on("data", chunk => (bytes += chunk.length));
    socket.on("end", () => {
      events.push("end");
      settled.resolve();
    });
    socket.on("error", error => events.push(`error ${(error as NodeJS.ErrnoException).code}`));
    socket.on("close", hadError => {
      events.push(`close hadError=${hadError}`);
      settled.resolve();
    });
    // Paused again: the 'data' listener above switched the stream to flowing.
    socket.pause();

    const t = {
      socket,
      peer,
      events,
      bytesRead: () => bytes,
      settled: settled.promise,
      [Symbol.dispose]() {
        socket.destroy();
        server.close();
      },
    };
    const written = peer.write(chunk);
    if (written !== chunk.length) {
      t[Symbol.dispose]();
      throw new Error(`short write: ${written} of ${chunk.length}`);
    }
    return t;
  }

  it("reports the reset that arrives while the socket is paused as ECONNRESET, not 'end'", async () => {
    using t = await acceptPausedSocketAndFill();
    t.peer.terminate();
    await t.settled;
    expect(t.events).toEqual(["error ECONNRESET", "close hadError=true"]);
    // The data queued ahead of the reset was read off the socket before it closed
    // (kept in the paused stream's buffer), not discarded with the fd. Windows
    // discards the receive queue on a reset.
    if (!isWindows) expect(t.socket.bytesRead).toBe(chunk.length);
  });

  it("delivers the data queued ahead of the reset and then reports ECONNRESET, not 'end'", async () => {
    using t = await acceptPausedSocketAndFill();
    // Both happen before the event loop runs again, so the socket's next read
    // event carries the queued data and the reset together: the read loop drains
    // the data and then gets the error from recv().
    t.socket.resume();
    t.peer.terminate();
    await t.settled;
    expect(t.events).toEqual(["error ECONNRESET", "close hadError=true"]);
    // Windows discards the receive queue on a reset. Linux and macOS keep it, and
    // like node, the data is delivered before the error.
    if (!isWindows) expect(t.bytesRead()).toBeGreaterThan(0);
  });
});

describe.each(["tls", "net"])("%s server socket that unpipe() paused after it end()ed", transport => {
  // A front server pipes each accepted socket to an upstream connection and back.
  // The upstream replies and closes: inner.pipe(sock) end()s sock, and the cleanup
  // of sock.pipe(inner) unpipes sock, which pauses it with nothing left to resume
  // it. The peer then closes. Node delivers 'end' and 'close' to the paused
  // socket, so the connection count drops and server.close() calls back.
  it("still emits 'end' and 'close' when the peer closes, and server.close() completes", async () => {
    const upstream = net.createServer(s => s.on("data", () => s.end("reply")));
    await once(upstream.listen(0, "127.0.0.1"), "listening");
    const serverEvents: string[] = [];
    const serverSocketClosed = Promise.withResolvers<void>();
    const onConnection = (sock: net.Socket) => {
      const inner = net.connect((upstream.address() as AddressInfo).port, "127.0.0.1", () => {
        sock.pipe(inner);
        inner.pipe(sock);
      });
      inner.on("close", () => serverEvents.push(`upstream closed, paused=${sock.isPaused()}`));
      sock.on("end", () => serverEvents.push("end"));
      sock.on("close", hadError => {
        serverEvents.push(`close hadError=${hadError}`);
        serverSocketClosed.resolve();
      });
      sock.on("error", serverSocketClosed.reject);
    };
    const front = transport === "tls" ? createServer(COMMON_CERT, onConnection) : net.createServer(onConnection);
    await once(front.listen(0, "127.0.0.1"), "listening");
    const frontClosed = Promise.withResolvers<void>();
    const upstreamClosed = Promise.withResolvers<void>();
    try {
      const port = (front.address() as AddressInfo).port;
      const clientEvents: string[] = [];
      const clientClosed = Promise.withResolvers<void>();
      const onConnect = () => client.write("hi");
      const client: net.Socket =
        transport === "tls"
          ? connect({ port, host: "127.0.0.1", rejectUnauthorized: false }, onConnect)
          : net.connect({ port, host: "127.0.0.1" }, onConnect);
      client.setEncoding("utf8");
      client.on("data", chunk => clientEvents.push(`data ${chunk}`));
      client.on("end", () => clientEvents.push("end"));
      client.on("close", () => {
        clientEvents.push("close");
        clientClosed.resolve();
      });
      client.on("error", clientClosed.reject);
      await Promise.all([clientClosed.promise, serverSocketClosed.promise]);
      expect({ clientEvents, serverEvents }).toEqual({
        clientEvents: ["data reply", "end", "close"],
        serverEvents: ["upstream closed, paused=true", "end", "close hadError=false"],
      });
    } finally {
      front.close(err => (err ? frontClosed.reject(err) : frontClosed.resolve()));
      upstream.close(err => (err ? upstreamClosed.reject(err) : upstreamClosed.resolve()));
    }
    // Both connections are gone, so both servers call back.
    await Promise.all([frontClosed.promise, upstreamClosed.promise]);
  });
});

describe("pauseOnConnect", () => {
  it("hands out the accepted socket paused after the handshake and reads nothing until resume()", async () => {
    const server = createServer({ ...COMMON_CERT, pauseOnConnect: true });
    const accepted = Promise.withResolvers<TLSSocket>();
    server.on("secureConnection", accepted.resolve);
    server.on("tlsClientError", accepted.reject);
    await once(server.listen(0, "127.0.0.1"), "listening");
    // A second connection is the barrier: its bytes reach this process after the
    // client's "hello" reached the paused socket's receive buffer.
    const probe = net.createServer();
    const probed = Promise.withResolvers<void>();
    probe.on("connection", socket => socket.once("data", () => probed.resolve()));
    await once(probe.listen(0, "127.0.0.1"), "listening");
    const client = connect({
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
    });
    const clientSecure = once(client, "secureConnect");
    try {
      const socket = await accepted.promise;
      expect(socket.isPaused()).toBe(true);
      await clientSecure;
      await new Promise<void>((resolve, reject) => client.write("hello", err => (err ? reject(err) : resolve())));
      const probeClient = net.connect((probe.address() as AddressInfo).port, "127.0.0.1", () => probeClient.end("x"));
      await probed.promise;
      // Node's TLSWrap reads ahead here (bytesRead would be 5). Ours stops reading once the
      // handshake completed, so bytes sent after it stay in the kernel (app data that shares
      // a segment with the client's Finished is still decrypted and buffered).
      expect({ paused: socket.isPaused(), bytesRead: socket.bytesRead }).toEqual({ paused: true, bytesRead: 0 });
      const received = once(socket, "data");
      socket.resume();
      const [chunk] = await received;
      expect(String(chunk)).toBe("hello");
      const clientClosed = once(client, "close");
      socket.end();
      client.end();
      await clientClosed;
    } finally {
      server.close();
      probe.close();
    }
  });
});

it("an accepted socket emits 'close' when a write is the first to see the peer's reset", async () => {
  // A send() that fails with the reset consumes the socket error, so the loop then sees a
  // plain hangup and the native close carries no error. With the rest of the write still
  // waiting for a drain, the socket emitted 'end' and nothing else: no write callback, no
  // 'error', no 'close', and the server counted it forever.
  //
  // The server is a child process so that it can stop polling: it reports the accepted
  // socket, then blocks on stdin until this process has reset the connection.
  //
  // A socket that never closes gives no event to wait for, so a second connection asks.
  // Its handshake takes several turns of the server's loop, and the reset socket closes in
  // the first of them or not at all. The server reports when the second connection arrives.
  const serverScript = `
    const tls = require("node:tls");
    const fs = require("node:fs");
    const events = [];
    let accepted;
    const server = tls.createServer(${JSON.stringify(COMMON_CERT)}, socket => {
      if (accepted) {
        server.getConnections((err, connections) => {
          console.log(JSON.stringify({ events, connections }));
          // Also the first socket, so that this process exits when it never closed.
          accepted.destroy();
          socket.destroy();
          server.close();
        });
        return;
      }
      accepted = socket;
      socket.on("error", () => events.push("error"));
      socket.on("close", hadError => events.push("close:" + hadError));
      socket.resume();
      fs.writeSync(1, "accepted\\n");
      fs.readSync(0, Buffer.alloc(1));
      // More than the TLS layer takes once the wire rejects a record, so the rest is parked.
      socket.write(Buffer.alloc(1 << 20));
      fs.writeSync(1, "wrote\\n");
    });
    server.listen(0, "127.0.0.1", () => fs.writeSync(1, "port=" + server.address().port + "\\n"));
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", serverScript],
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  // Drain stderr while stdout is scanned, so a child that logs a lot cannot block on it.
  const stderrText = proc.stderr.text();
  let stdout = "";
  let raw: net.Socket | undefined;
  let probe: net.Socket | undefined;
  let reset = false;
  for await (const chunk of proc.stdout) {
    stdout += Buffer.from(chunk).toString();
    const port = /port=(\d+)/.exec(stdout);
    if (port && !raw) {
      raw = net.connect(Number(port[1]), "127.0.0.1");
      raw.on("error", () => {});
      connect({ socket: raw, rejectUnauthorized: false }).on("error", () => {});
    }
    if (raw && !reset && stdout.includes("accepted\n")) {
      reset = true;
      raw.resetAndDestroy();
      proc.stdin.write("x");
      proc.stdin.flush();
    }
    if (port && !probe && stdout.includes("wrote\n")) {
      probe = connect({ port: Number(port[1]), host: "127.0.0.1", rejectUnauthorized: false });
      probe.on("error", () => {});
    }
  }
  const [stderr, exitCode] = await Promise.all([stderrText, proc.exited]);
  probe?.destroy();
  expect(stderr).toBe("");
  const lines = stdout.trim().split("\n");
  // The one connection left is the second one.
  expect(JSON.parse(lines[lines.length - 1])).toEqual({ events: ["error", "close:true"], connections: 1 });
  expect(proc.signalCode).toBeNull();
  expect(exitCode).toBe(0);
});

describe("key/cert arrays", () => {
  const read = (name: string) => readFileSync(join(import.meta.dir, "../test/fixtures/keys", name), "utf8");
  const encrypt = (pem: string, passphrase: string) =>
    crypto.createPrivateKey(pem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase }) as string;
  const rsa = { key: read("agent1-key.pem"), cert: read("agent1-cert.pem") };
  const ec = { key: read("ec10-key.pem"), cert: read("ec10-cert.pem") };
  const otherRsa = { key: read("agent2-key.pem"), cert: read("agent2-cert.pem") };
  const thirdRsa = { key: read("agent3-key.pem"), cert: read("agent3-cert.pem") };
  const both = { key: [rsa.key, ec.key], cert: [rsa.cert, ec.cert] };

  /** "<CN of the leaf>/<certificates sent>", or the error code. */
  function served(port: number, options: tls.ConnectionOptions) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const socket = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...options }, () => {
      let sent = 0;
      const seen = new Set<string>();
      for (let c = socket.getPeerCertificate(true); c && !seen.has(c.fingerprint256); c = c.issuerCertificate) {
        seen.add(c.fingerprint256);
        sent++;
      }
      resolve(`${socket.getPeerCertificate().subject.CN}/${sent}`);
      socket.destroy();
    });
    socket.on("error", e => resolve((e as NodeJS.ErrnoException).code!.replace("SSL/TLS_ALERT", "SSLV3_ALERT")));
    socket.on("close", () => resolve("closed"));
    return promise;
  }

  async function servedToEachKindOfClient(port: number, options: tls.ConnectionOptions = {}) {
    return {
      "TLS 1.2, ECDSA only": await served(port, {
        ...options,
        maxVersion: "TLSv1.2",
        ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256",
      }),
      "TLS 1.2, RSA only": await served(port, {
        ...options,
        maxVersion: "TLSv1.2",
        ciphers: "ECDHE-RSA-AES128-GCM-SHA256",
      }),
      "TLS 1.3": await served(port, options),
      "TLS 1.3, RSA only": await served(port, { ...options, sigalgs: "rsa_pss_rsae_sha256" }),
    };
  }

  async function listen(server: net.Server) {
    server.on("tlsClientError", () => {});
    await once(server.listen(0, "127.0.0.1"), "listening");
    return { port: (server.address() as AddressInfo).port, [Symbol.dispose]: () => void server.close() };
  }

  const each = (ecdsa: string, rsa: string, tls13 = ecdsa) => ({
    "TLS 1.2, ECDSA only": ecdsa,
    "TLS 1.2, RSA only": rsa,
    "TLS 1.3": tls13,
    "TLS 1.3, RSA only": rsa,
  });
  const refused = "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE";

  function settingKeyCert(options: tls.SecureContextOptions): tls.TlsOptions {
    const context = tls.createSecureContext(options);
    return {
      ALPNCallback(this: TLSSocket) {
        this.setKeyCert(context);
        return "a";
      },
    };
  }

  it.each([
    ["RSA, then ECDSA", both, each("agent10.example.com/2", "agent1/1")],
    [
      "ECDSA, then RSA",
      { key: [ec.key, rsa.key], cert: [ec.cert, rsa.cert] },
      each("agent10.example.com/2", "agent1/1"),
    ],
    [
      "keys and certificates in opposite orders",
      { key: [ec.key, rsa.key], cert: both.cert },
      each("agent10.example.com/2", "agent1/1"),
    ],
    [
      "a chain in each entry",
      { key: both.key, cert: [rsa.cert + read("ca1-cert.pem"), ec.cert + read("ca5-cert.pem")] },
      each("agent10.example.com/3", "agent1/2"),
    ],
    [
      "encrypted keys",
      { key: [encrypt(rsa.key, "secret"), encrypt(ec.key, "secret")], cert: both.cert, passphrase: "secret" },
      each("agent10.example.com/2", "agent1/1"),
    ],
    ["a key with no certificate", { key: [ec.key, rsa.key], cert: [rsa.cert] }, each(refused, "agent1/1", "agent1/1")],
    ["a certificate with no key", { key: [rsa.key], cert: both.cert }, each(refused, "agent1/1", "agent1/1")],
    [
      "a pfx array",
      {
        pfx: [
          { buf: readFileSync(join(import.meta.dir, "../test/fixtures/keys/agent1.pfx")), passphrase: "sample" },
          readFileSync(join(import.meta.dir, "../test/fixtures/keys/ec.pfx")),
        ],
      },
      each("agent2/1", "agent1/2"),
    ],
  ] as const)("every identity is served to the clients that can use it: %s", async (_, options, expected) => {
    using server = await listen(createServer(options as tls.TlsOptions, socket => socket.on("error", () => {})));
    expect(await servedToEachKindOfClient(server.port)).toEqual(expected);
  });

  it.each([
    ["the server's", both],
    ["those of an SNICallback's context", { ...rsa, SNICallback: (_, cb) => cb(null, tls.createSecureContext(both)) }],
    ["those of setKeyCert()", settingKeyCert(both)],
  ] as [string, tls.TlsOptions][])("sigalgs covers every identity: %s", async (_, identities) => {
    async function servedWith(sigalgs: string) {
      using server = await listen(createServer({ ...identities, sigalgs }, socket => socket.on("error", () => {})));
      return await servedToEachKindOfClient(server.port, { servername: "agent1", ALPNProtocols: ["a"] });
    }
    expect({
      "RSA": await servedWith("rsa_pss_rsae_sha256"),
      "RSA, another hash": await servedWith("rsa_pss_rsae_sha512"),
      "ECDSA": await servedWith("ecdsa_secp256r1_sha256"),
    }).toEqual({
      "RSA": each(refused, "agent1/1", "agent1/1"),
      "RSA, another hash": { ...each(refused, "agent1/1", "agent1/1"), "TLS 1.3, RSA only": refused },
      "ECDSA": each("agent10.example.com/2", refused),
    });
  });

  it.each([
    ["in the order of the certificates", [rsa.key, otherRsa.key]],
    ["in the opposite order", [otherRsa.key, rsa.key]],
  ])("of two certificates of one key type the last is served, with its own key: keys %s", async (_, key) => {
    const options = { key: [...key, ec.key], cert: [rsa.cert, otherRsa.cert, ec.cert] };
    // Node v26.3.0 refuses these: there every key of a type has to match the last certificate of that type.
    if (!process.versions.bun) {
      expect(() => createServer(options)).toThrow(
        expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
      );
      return;
    }
    using server = await listen(createServer(options, socket => socket.on("error", () => {})));
    expect(await servedToEachKindOfClient(server.port)).toEqual(each("agent10.example.com/2", "agent2/1"));
  });

  it("two pairs of one key type serve the last pair", async () => {
    // Node v26.3.0 throws ERR_OSSL_X509_KEY_VALUES_MISMATCH for the first of these.
    if (process.versions.bun) {
      using pairs = await listen(createServer({ key: [rsa.key, otherRsa.key], cert: [rsa.cert, otherRsa.cert] }));
      expect(await served(pairs.port, {})).toBe("agent2/1");
    }
    using server = await listen(createServer({ key: [otherRsa.key], cert: [rsa.cert, otherRsa.cert] }));
    expect(await served(server.port, {})).toBe("agent2/1");
  });

  it("a certificate whose only same-type keys do not fit is refused", () => {
    for (const options of [
      { key: [otherRsa.key, ec.key], cert: both.cert },
      { key: [rsa.key], cert: [rsa.cert, otherRsa.cert] },
      { key: [rsa.key, read("ec-key.pem")], cert: both.cert },
    ]) {
      expect(() => tls.createSecureContext(options)).toThrow(
        expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
      );
    }
    expect(() => tls.createSecureContext({ key: [rsa.key, "not a key"], cert: [rsa.cert] })).toThrow();
    expect(() => tls.createSecureContext({ key: [rsa.key], cert: [rsa.cert, "not a certificate"] })).toThrow();
    expect(() =>
      tls.createSecureContext({ ...both, key: [encrypt(rsa.key, "secret"), ec.key], passphrase: "no" }),
    ).toThrow();
  });

  // Node v26.3.0 copies one identity out of an SNI context, so its RSA-only clients get the default context's certificate.
  const sni = each("agent10.example.com/2", process.versions.bun ? "agent1/1" : "agent3/1");

  it("addContext() serves every identity of its context", async () => {
    const tlsServer = createServer(thirdRsa, socket => socket.on("error", () => {}));
    tlsServer.addContext("a.example", both);
    using server = await listen(tlsServer);
    expect(await servedToEachKindOfClient(server.port, { servername: "a.example" })).toEqual(sni);
    expect(await servedToEachKindOfClient(server.port, { servername: "b.example" })).toEqual(
      each(refused, "agent3/1", "agent3/1"),
    );
  });

  it("SNICallback serves every identity of the context it returns", async () => {
    const context = tls.createSecureContext(both);
    const SNICallback = (_: string, callback: (err: Error | null, ctx?: tls.SecureContext) => void) =>
      callback(null, context);
    using server = await listen(createServer({ ...thirdRsa, SNICallback }, socket => socket.on("error", () => {})));
    expect(await servedToEachKindOfClient(server.port, { servername: "a.example" })).toEqual(sni);
  });

  it("a server over a Duplex serves every identity", async () => {
    const secureContext = tls.createSecureContext(both);
    using server = await listen(
      net.createServer(raw => {
        const duplex = new Duplex({
          read() {},
          write(chunk, _, callback) {
            raw.write(chunk, callback);
          },
        });
        raw.on("data", chunk => duplex.push(chunk));
        raw.on("end", () => duplex.push(null));
        raw.on("error", () => {});
        new TLSSocket(duplex, { isServer: true, secureContext }).on("error", () => raw.destroy());
      }),
    );
    expect(await servedToEachKindOfClient(server.port)).toEqual(each("agent10.example.com/2", "agent1/1"));
  });

  it.each([
    ["TLSv1.3", "agent1"],
    // On TLS 1.2 Node v26.3.0 only considers the last identity, and sends no certificate here.
    ["TLSv1.2", process.versions.bun ? "agent1" : undefined],
  ] as const)("a %s client sends the identity the server can verify", async (version, expected) => {
    const { promise, resolve, reject } = Promise.withResolvers<string | undefined>();
    const tlsServer = createServer(
      {
        ...thirdRsa,
        requestCert: true,
        rejectUnauthorized: false,
        sigalgs: "rsa_pss_rsae_sha256",
        maxVersion: version,
      },
      socket => resolve(socket.getPeerCertificate().subject?.CN as string | undefined),
    );
    tlsServer.on("tlsClientError", reject);
    using server = await listen(tlsServer);
    const client = connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, ...both });
    client.on("error", reject);
    try {
      expect(await promise).toBe(expected);
    } finally {
      client.destroy();
    }
  });

  describe("ML-DSA", () => {
    const [mlDsa44, mlDsa65, mlDsa87] = [44, 65, 87].map(size => ({
      key: read(`ml_dsa_${size}_private_seed_only.pem`),
      cert: readFileSync(join(import.meta.dir, "fixtures", `ml-dsa-${size}-cert.pem`), "utf8"),
    }));
    const arrays = (...pairs: { key: string; cert: string }[]) => ({
      key: pairs.map(pair => pair.key),
      cert: pairs.map(pair => pair.cert),
    });
    const [served44, served65, served87] = [44, 65, 87].map(size => `ml-dsa-${size}-localhost/1`);
    const [servedEc, servedRsa] = ["agent10.example.com/2", "agent1/1"];

    it.each([
      ["RSA, then ML-DSA", arrays(rsa, mlDsa65), each(refused, servedRsa, served65)],
      ["ML-DSA, then RSA", arrays(mlDsa65, rsa), each(refused, servedRsa, served65)],
      ["ECDSA, then ML-DSA", arrays(ec, mlDsa44), each(servedEc, refused, served44)],
      ["ML-DSA, then ECDSA", arrays(mlDsa87, ec), each(servedEc, refused, served87)],
      ["44, then 87", arrays(mlDsa44, mlDsa87), each(refused, refused, served87)],
      ["87, then 44", arrays(mlDsa87, mlDsa44), each(refused, refused, served87)],
      [
        "keys and certificates in opposite orders",
        { key: [mlDsa65.key, rsa.key], cert: [rsa.cert, mlDsa65.cert] },
        each(refused, servedRsa, served65),
      ],
      [
        "a certificate with no key",
        { key: [rsa.key], cert: [rsa.cert, mlDsa65.cert] },
        each(refused, servedRsa, servedRsa),
      ],
    ] as const)("is preferred, and the other identity is still served: %s", async (_, options, expected) => {
      using server = await listen(createServer(options as tls.TlsOptions, socket => socket.on("error", () => {})));
      expect(await servedToEachKindOfClient(server.port)).toEqual(expected);
    });

    it.each([
      ["last", arrays(rsa, ec, mlDsa44, mlDsa65, mlDsa87)],
      ["first", arrays(mlDsa87, mlDsa65, mlDsa44, ec, rsa)],
    ])("each size is an identity of its own, preferred as 65, 87, 44: listed %s", async (_, options) => {
      using server = await listen(createServer(options, socket => socket.on("error", () => {})));
      const results: Record<string, string> = {};
      for (const sigalgs of [
        "mldsa44:mldsa87:mldsa65",
        "mldsa44:mldsa87",
        "ecdsa_secp256r1_sha256:mldsa44",
        "rsa_pss_rsae_sha256:ecdsa_secp256r1_sha256",
        "rsa_pss_rsae_sha256",
      ]) {
        results[sigalgs] = await served(server.port, { sigalgs });
      }
      expect(results).toEqual({
        "mldsa44:mldsa87:mldsa65": served65,
        "mldsa44:mldsa87": served87,
        "ecdsa_secp256r1_sha256:mldsa44": served44,
        "rsa_pss_rsae_sha256:ecdsa_secp256r1_sha256": servedEc,
        "rsa_pss_rsae_sha256": servedRsa,
      });
    });

    it("a certificate whose only key of its size does not fit is refused", () => {
      const other = crypto.generateKeyPairSync("ml-dsa-65").privateKey.export({ type: "pkcs8", format: "pem" });
      expect(() => tls.createSecureContext({ key: [other, rsa.key], cert: [mlDsa65.cert, rsa.cert] })).toThrow(
        expect.objectContaining({ code: "ERR_OSSL_X509_KEY_VALUES_MISMATCH" }),
      );
    });

    // Node copies the identity of the last key, and refuses the clients of the others.
    it.skipIf(!process.versions.bun).each([
      ["RSA, then ML-DSA", arrays(rsa, mlDsa65), each(refused, servedRsa, served65)],
      ["ML-DSA, then RSA", arrays(mlDsa65, rsa), each(refused, servedRsa, served65)],
      ["ECDSA, then RSA", arrays(ec, rsa), each(servedEc, servedRsa)],
      ["all three", arrays(ec, mlDsa65, rsa), each(servedEc, servedRsa, served65)],
      [
        "only ML-DSA has a key",
        { key: [mlDsa65.key], cert: [rsa.cert, ec.cert, mlDsa65.cert] },
        each(refused, refused, served65),
      ],
      [
        "only RSA has a key",
        { key: [rsa.key], cert: [rsa.cert, ec.cert, mlDsa65.cert] },
        each(refused, servedRsa, servedRsa),
      ],
    ] as const)("setKeyCert() serves every identity of its context, and no other: %s", async (_, options, expected) => {
      using server = await listen(
        createServer({ ...thirdRsa, ...settingKeyCert(options as tls.SecureContextOptions) }, socket =>
          socket.on("error", () => {}),
        ),
      );
      expect(await servedToEachKindOfClient(server.port, { ALPNProtocols: ["a"] })).toEqual(expected);
    });

    it("setKeyCert() refuses a context in which no certificate has a key", async () => {
      let thrown: string | undefined;
      function ALPNCallback(this: TLSSocket) {
        try {
          this.setKeyCert({ key: [mlDsa65.key], cert: [rsa.cert, ec.cert] });
        } catch (error) {
          thrown = (error as Error).message;
        }
        return "a";
      }
      using server = await listen(createServer({ ...thirdRsa, ALPNCallback }, socket => socket.on("error", () => {})));
      expect({ served: await served(server.port, { ALPNProtocols: ["a"] }), thrown }).toEqual({
        served: "agent3/1",
        thrown: "SetKeyCert",
      });
    });

    it.skipIf(!process.versions.bun).each([
      ["one identity", thirdRsa],
      ["arrays", { key: [thirdRsa.key], cert: [thirdRsa.cert, ec.cert] }],
    ])("a second setKeyCert() replaces every identity of the first: %s", async (_, second) => {
      function ALPNCallback(this: TLSSocket) {
        this.setKeyCert(arrays(rsa, ec, mlDsa65));
        this.setKeyCert(second);
        return "a";
      }
      using server = await listen(createServer({ ...both, ALPNCallback }, socket => socket.on("error", () => {})));
      expect(await servedToEachKindOfClient(server.port, { ALPNProtocols: ["a"] })).toEqual(
        each(refused, "agent3/1", "agent3/1"),
      );
    });

    describe("getCertificate()", () => {
      const all = arrays(mlDsa65, rsa, ec);
      const names = (socket: TLSSocket) => [
        (socket.getCertificate() as PeerCertificate).subject.CN,
        socket.getX509Certificate()!.toLegacyObject().subject.CN,
      ];
      const clients = {
        "ml-dsa-65-localhost": {},
        "agent10.example.com": { sigalgs: "ecdsa_secp256r1_sha256" },
        "agent1": { maxVersion: "TLSv1.2", ciphers: "ECDHE-RSA-AES128-GCM-SHA256" },
      } as Record<string, tls.ConnectionOptions>;

      /** What each side of one connection says its own certificate is, and what the other side received. */
      async function exchange(
        serverOptions: tls.TlsOptions,
        clientOptions: tls.ConnectionOptions,
        read: (socket: TLSSocket) => unknown = names,
      ) {
        const accepted = Promise.withResolvers<{ reports: unknown; received: unknown }>();
        const tlsServer = createServer(serverOptions, socket =>
          accepted.resolve({ reports: read(socket), received: socket.getPeerCertificate().subject?.CN }),
        );
        tlsServer.on("tlsClientError", accepted.reject);
        using server = await listen(tlsServer);
        const client = connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, ...clientOptions });
        try {
          await once(client, "secureConnect");
          const reports = clientOptions.cert ? names(client) : undefined;
          return {
            client: { reports, received: client.getPeerCertificate().subject.CN },
            server: await accepted.promise,
          };
        } finally {
          client.destroy();
        }
      }

      it.each([
        ["the server's identities", all, {}],
        [
          "those of an SNICallback's context",
          { ...thirdRsa, SNICallback: (_, cb) => cb(null, tls.createSecureContext(all)) },
          { servername: "a.example" },
        ],
        ["those of setKeyCert()", { ...thirdRsa, ...settingKeyCert(all) }, { ALPNProtocols: ["a"] }],
      ] as [string, tls.TlsOptions, tls.ConnectionOptions][])(
        "is the one that was served: %s",
        async (_, serverOptions, clientOptions) => {
          for (const [name, options] of Object.entries(clients)) {
            const { client, server } = await exchange(serverOptions, { ...clientOptions, ...options });
            expect({ received: client.received, reports: server.reports }).toEqual({
              received: name,
              reports: [name, name],
            });
          }
        },
      );

      it("is the one that was served over a Duplex", async () => {
        const secureContext = tls.createSecureContext(all);
        for (const [name, options] of Object.entries(clients)) {
          const [serverSide, clientSide] = duplexPair();
          const server = new TLSSocket(serverSide, { isServer: true, secureContext });
          const client = connect({ socket: clientSide, rejectUnauthorized: false, ...options });
          try {
            await Promise.all([once(server, "secure"), once(client, "secureConnect")]);
            expect(names(server)).toEqual([name, name]);
          } finally {
            client.destroy();
            server.destroy();
          }
        }
      });

      it.each([
        ["ml-dsa-65-localhost", {}],
        ["agent1", { sigalgs: "rsa_pss_rsae_sha256" }],
      ])("is the one a client sent: %s", async (name, options) => {
        const asks = { ...thirdRsa, requestCert: true, rejectUnauthorized: false, ...options };
        const { client, server } = await exchange(asks, all);
        expect({ received: server.received, reports: client.reports }).toEqual({
          received: name,
          reports: [name, name],
        });
      });

      it.each([
        ["agent10.example.com", all],
        ["agent1", { key: [ec.key, mlDsa65.key, rsa.key], cert: all.cert }],
        ["ml-dsa-65-localhost", { key: [ec.key, rsa.key, mlDsa65.key], cert: all.cert }],
        ["agent1", { key: [rsa.key], cert: all.cert }],
      ])("is the one of the last key when a client sent none: %s", async (name, identities) => {
        expect((await exchange(thirdRsa, identities)).client.reports).toEqual([name, name]);
      });

      // Node reports the one of the last key, whichever the session began with.
      it.skipIf(!process.versions.bun)("is the one that fits the client on a resumed session", async () => {
        let accepted = Promise.withResolvers<unknown>();
        const tlsServer = createServer(all, socket => {
          accepted.resolve([socket.isSessionReused(), ...names(socket)]);
          socket.end("x");
        });
        tlsServer.on("tlsClientError", error => accepted.reject(error));
        using server = await listen(tlsServer);
        const reports: unknown[] = [];
        let session: Buffer | undefined;
        for (let i = 0; i < 2; i++) {
          const client = connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, session });
          client.on("session", ticket => (session = ticket));
          await once(client.resume(), "end");
          client.destroy();
          reports.push(await accepted.promise);
          accepted = Promise.withResolvers();
        }
        expect(reports).toEqual([
          [false, "ml-dsa-65-localhost", "ml-dsa-65-localhost"],
          [true, "ml-dsa-65-localhost", "ml-dsa-65-localhost"],
        ]);
      });

      it("follows a setKeyCert() after the handshake", async () => {
        const { server } = await exchange(all, {}, socket => {
          socket.setKeyCert(thirdRsa);
          return names(socket);
        });
        expect(server.reports).toEqual(["agent3", "agent3"]);
      });

      it.skipIf(!process.versions.bun)("outlives the connection and the context", async () => {
        const { server } = await exchange(arrays(rsa, mlDsa87), {}, socket => socket.getX509Certificate());
        Bun.gc(true);
        expect((server.reports as crypto.X509Certificate).publicKey.asymmetricKeyType).toBe("ml-dsa-87");
      });
    });

    it.each([
      ["RSA, then ML-DSA", arrays(rsa, mlDsa65)],
      ["ML-DSA, then RSA", arrays(mlDsa65, rsa)],
    ])("a client sends the identity the server can verify: %s", async (_, identities) => {
      async function sentTo(sigalgs?: string) {
        const { promise, resolve, reject } = Promise.withResolvers<string | undefined>();
        const tlsServer = createServer({ ...thirdRsa, requestCert: true, rejectUnauthorized: false, sigalgs }, socket =>
          resolve(socket.getPeerCertificate().subject?.CN as string | undefined),
        );
        tlsServer.on("tlsClientError", reject);
        using server = await listen(tlsServer);
        const client = connect({ port: server.port, host: "127.0.0.1", rejectUnauthorized: false, ...identities });
        client.on("error", reject);
        try {
          return await promise;
        } finally {
          client.destroy();
        }
      }
      expect([await sentTo(), await sentTo("rsa_pss_rsae_sha256")]).toEqual(["ml-dsa-65-localhost", "agent1"]);
    });

    // Node copies one identity out of an SNI context.
    it.skipIf(!process.versions.bun)("SNICallback serves every identity of the context it returns", async () => {
      const context = tls.createSecureContext(arrays(rsa, mlDsa65));
      const SNICallback = (_: string, callback: (err: Error | null, ctx?: tls.SecureContext) => void) =>
        callback(null, context);
      using server = await listen(createServer({ ...thirdRsa, SNICallback }, socket => socket.on("error", () => {})));
      expect(await servedToEachKindOfClient(server.port, { servername: "a.example" })).toEqual(
        each(refused, servedRsa, served65),
      );
    });

    it.skipIf(!process.versions.bun)("Bun.serve serves every identity", async () => {
      using server = Bun.serve({ port: 0, tls: arrays(rsa, mlDsa65), fetch: () => new Response() });
      expect(await servedToEachKindOfClient(server.port!)).toEqual(each(refused, servedRsa, served65));
    });
  });

  describe("intermediates", () => {
    const certificates = (name: string) =>
      read(name).match(/-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----\n/g)!;
    const [rsaLeaf, ca4] = certificates("agent10-cert.pem");
    const [ecLeaf, ca6] = certificates("ec10-cert.pem");
    const key = [read("agent10-key.pem"), ec.key];
    const roots = [read("ca2-cert.pem"), read("ca5-cert.pem")];
    const pfx = ["agent10.pfx", "ec10.pfx"].map(name => ({
      buf: readFileSync(join(import.meta.dir, "../test/fixtures/keys", name)),
      passphrase: "sample",
    }));

    /** The chain the server sent, then what a client that trusts only the roots makes of it. */
    async function chain(port: number, options: tls.ConnectionOptions) {
      const results: string[] = [];
      for (const ca of [undefined, roots]) {
        const { promise, resolve } = Promise.withResolvers<string>();
        const checkServerIdentity = () => undefined;
        const base = { port, host: "127.0.0.1", rejectUnauthorized: false, checkServerIdentity, ALPNProtocols: ["a"] };
        const socket = connect({ ...base, ...options, ca }, () => {
          let c = socket.getPeerCertificate(true);
          const names = [c.subject.CN];
          // agent10.pfx also holds ca1, which issued nothing here: it is sent, and only Bun lists it as an issuer.
          for (
            ;
            c.issuerCertificate?.subject.CN === c.issuer.CN && c.issuerCertificate !== c;
            c = c.issuerCertificate
          ) {
            names.push(c.issuer.CN);
          }
          resolve(ca ? String(socket.authorizationError ?? "authorized") : names.join(" < "));
          socket.destroy();
        });
        socket.on("error", e => resolve((e as NodeJS.ErrnoException).code!));
        results.push(await promise);
      }
      return results.join(": ");
    }

    const leafOnly = "agent10.example.com: UNABLE_TO_VERIFY_LEAF_SIGNATURE";
    it.each([
      ["in `ca`", { key, cert: [rsaLeaf, ecLeaf], ca: [ca4, ca6] }, "ca6: authorized", "ca4: authorized"],
      [
        "in `ca`, up to the root",
        { key, cert: [rsaLeaf, ecLeaf], ca: [ca4, ca6, ...roots] },
        "ca6 < ca5: authorized",
        "ca4 < ca2: authorized",
      ],
      [
        "already in `cert`",
        { key, cert: [rsaLeaf + ca4, ecLeaf + ca6], ca: [ca4, ca6, ...roots] },
        "ca6: authorized",
        "ca4: authorized",
      ],
      ["in a pfx array", { pfx }, "ca6: authorized", "ca4: authorized"],
      [
        "in a pfx next to key and cert",
        { key: [ec.key], cert: [ecLeaf + ca6], pfx: pfx[0].buf, passphrase: "sample" },
        "ca6: authorized",
        "ca4: authorized",
      ],
      [
        "in the pfx array of a secureContext",
        { secureContext: tls.createSecureContext({ pfx }) },
        "ca6: authorized",
        "ca4: authorized",
      ],
      [
        "in the server's `ca`, for setKeyCert()",
        { ...thirdRsa, ca: [ca4, ca6], ...settingKeyCert({ key, cert: [rsaLeaf, ecLeaf] }) },
        "ca6: authorized",
        "ca4: authorized",
      ],
      [
        "in the `ca` of the context given to setKeyCert()",
        { ...thirdRsa, ...settingKeyCert({ key, cert: [rsaLeaf, ecLeaf], ca: [ca4, ca6] }) },
        "ca6: authorized",
        "ca4: authorized",
      ],
      ["nowhere", { key, cert: [rsaLeaf, ecLeaf] }, undefined, undefined],
    ] as const)("%s", async (_, options, ecdsa, rsa) => {
      using server = await listen(
        "secureContext" in options
          ? net.createServer(
              raw => void new TLSSocket(raw, { isServer: true, ...options }).on("error", () => raw.destroy()),
            )
          : createServer(options as tls.TlsOptions, socket => socket.on("error", () => {})),
      );
      expect({
        "TLS 1.2, ECDSA only": await chain(server.port, {
          maxVersion: "TLSv1.2",
          ciphers: "ECDHE-ECDSA-AES128-GCM-SHA256",
        }),
        "TLS 1.2, RSA only": await chain(server.port, {
          maxVersion: "TLSv1.2",
          ciphers: "ECDHE-RSA-AES128-GCM-SHA256",
        }),
        "TLS 1.3": await chain(server.port, {}),
        "TLS 1.3, RSA only": await chain(server.port, { sigalgs: "rsa_pss_rsae_sha256" }),
      }).toEqual(
        each(ecdsa ? `agent10.example.com < ${ecdsa}` : leafOnly, rsa ? `agent10.example.com < ${rsa}` : leafOnly),
      );
    });
  });
});

// close() keeps the connections it accepted, and each selects its context when its ClientHello arrives.
describe.each(["TLSv1.2", "TLSv1.3"] as const)("server names after close() (%s)", version => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent = (n: number) => ({ key: fixture(`agent${n}-key.pem`), cert: fixture(`agent${n}-cert.pem`) });

  // `count` connections the server has accepted and that have not sent a TLS byte yet.
  async function acceptRaw(server: Server, count: number) {
    server.on("secureConnection", socket => socket.on("error", () => {}).end());
    server.on("tlsClientError", () => {});
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const accepted = Promise.withResolvers<void>();
    let connections = 0;
    server.on("connection", () => ++connections === count && accepted.resolve());
    const raws = Array.from({ length: count }, () => net.connect(port, "127.0.0.1").on("error", () => {}));
    await accepted.promise;
    return raws;
  }

  // The CN of the certificate the server presents, or "no handshake".
  function servedCN(socket: net.Socket, servername: string) {
    const { promise, resolve } = Promise.withResolvers<string>();
    const options = { socket, servername, rejectUnauthorized: false, minVersion: version, maxVersion: version };
    const client = connect(options, () => {
      resolve((client.getPeerCertificate() as PeerCertificate).subject.CN as string);
      client.destroy();
    });
    client.on("error", () => {});
    client.on("close", () => resolve("no handshake"));
    return promise;
  }

  // Bun only: in Node a user SNICallback replaces the addContext() entries, so this is agent2 there.
  it("an SNICallback that is pending at close() and then selects nothing falls back to addContext()", async () => {
    const pending = Promise.withResolvers<Function>();
    const server: Server = createServer({ ...agent(2), SNICallback: (_, cb) => pending.resolve(cb) });
    server.addContext("a.example", agent(3));
    const [raw] = await acceptRaw(server, 1);
    const served = servedCN(raw, "a.example");
    const cb = await pending.promise;
    server.close();
    cb(null, null);
    expect(await served).toBe("agent3");
  });

  it("close() from inside the SNICallback does not end it for the other connections", async () => {
    let calls = 0;
    const server: Server = createServer({
      ...agent(2),
      SNICallback(_, cb) {
        calls++;
        if (server.listening) server.close();
        cb(null, tls.createSecureContext(agent(1)));
      },
    });
    const raws = await acceptRaw(server, 3);
    const served: string[] = [];
    for (const raw of raws) served.push(await servedCN(raw, "a.example"));
    expect({ served, calls }).toEqual({ served: ["agent1", "agent1", "agent1"], calls: 3 });
  });

  it("an accepted connection sees addContext() and keeps its default across setSecureContext()", async () => {
    const server: Server = createServer(agent(2));
    // Node looks names up only on connections accepted while the server had an entry.
    server.addContext("early.example", agent(1));
    const raws = await acceptRaw(server, 2);
    server.addContext("late.example", agent(3));
    server.setSecureContext(agent(1));
    server.close();
    expect(await Promise.all([servedCN(raws[0], "late.example"), servedCN(raws[1], "other.example")])).toEqual([
      "agent3",
      "agent2",
    ]);
  });

  // In a process of its own: a count taken here would include what earlier tests left for the GC.
  it("the names last as long as the connections, and no longer", async () => {
    const script = `
      const { sslCtxLiveCount } = require("bun:internal-for-testing");
      const net = require("node:net"), tls = require("node:tls"), { once } = require("node:events");
      const agent = ${JSON.stringify([, agent(1), agent(2)])};
      const before = sslCtxLiveCount();
      const result = {};

      // Nothing here outlives the call but the raw client sockets and the 'close' promise.
      async function serve() {
        const server = tls.createServer({ ...agent[2], sessionTimeout: 4001 }, s => s.on("error", () => {}).end());
        for (let i = 0; i < 4; i++) {
          server.addContext(i + ".example", tls.createSecureContext({ ...agent[1], sessionTimeout: 4002 + i }));
        }
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const accepted = Promise.withResolvers();
        let connections = 0;
        server.on("connection", () => ++connections === 4 && accepted.resolve());
        const raws = [0, 1, 2, 3].map(() => net.connect(server.address().port, "127.0.0.1"));
        await accepted.promise;
        const closed = once(server, "close");
        server.close();
        return { raws, closed };
      }

      const { raws, closed } = await serve();
      Bun.gc(true);
      result.open = sslCtxLiveCount() - before;
      result.served = await Promise.all(
        raws.map(async (socket, i) => {
          const client = tls.connect({
            socket,
            servername: i + ".example",
            rejectUnauthorized: false,
            minVersion: "${version}",
            maxVersion: "${version}",
          });
          await once(client, "secureConnect");
          const { CN } = client.getPeerCertificate().subject;
          client.destroy();
          return CN;
        }),
      );
      await closed;
      // Finalizers run on GC, so wait for the condition.
      for (let i = 0; i < 10 && sslCtxLiveCount() !== before; i++) {
        Bun.gc(true);
        await new Promise(resolve => setImmediate(resolve));
      }
      result.left = sslCtxLiveCount() - before;
      console.log(JSON.stringify(result));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, result: JSON.parse(stdout || "null") }).toEqual({
      stderr: "",
      result: {
        // The 4 entries and the server's own (_sharedCreds, which the listener served and each accepted SSL holds).
        open: 5,
        served: ["agent1", "agent1", "agent1", "agent1"],
        left: 0,
      },
    });
    expect(exitCode).toBe(0);
  });
});

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L924-L931
describe.each(["TLSv1.2", "TLSv1.3"] as const)("addContext() on connections the server wraps itself (%s)", version => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent = (n: number) => ({ key: fixture(`agent${n}-key.pem`), cert: fixture(`agent${n}-cert.pem`) });

  // Serves `tlsServer` through server.emit("connection"), which no listener's names apply to.
  async function inject(tlsServer: Server) {
    tlsServer.on("secureConnection", socket => socket.on("error", () => {}).end());
    const front = net.createServer(raw => tlsServer.emit("connection", raw));
    front.listen(0, "127.0.0.1");
    await once(front, "listening");
    const { port } = front.address() as AddressInfo;
    return {
      async servedCN(servername: string) {
        const client = connect({
          port,
          host: "127.0.0.1",
          servername,
          rejectUnauthorized: false,
          minVersion: version,
          maxVersion: version,
        });
        try {
          await once(client, "secureConnect");
          return (client.getPeerCertificate() as PeerCertificate).subject.CN;
        } finally {
          client.destroy();
        }
      },
      [Symbol.dispose]: () => void front.close(),
    };
  }

  it("selects the entry that matches the servername", async () => {
    const tlsServer = createServer(agent(1));
    tlsServer.addContext("exact.example", agent(2));
    tlsServer.addContext("*.wild.example", agent(3));
    tlsServer.addContext("twice.example", agent(3));
    tlsServer.addContext("twice.example", agent(2));
    using injected = await inject(tlsServer);
    expect({
      exact: await injected.servedCN("exact.example"),
      wildcard: await injected.servedCN("a.wild.example"),
      twice: await injected.servedCN("twice.example"),
      twoLabels: await injected.servedCN("a.b.wild.example"),
      unknown: await injected.servedCN("other.example"),
    }).toEqual({ exact: "agent2", wildcard: "agent3", twice: "agent2", twoLabels: "agent1", unknown: "agent1" });
  });

  it("a user SNICallback replaces the entries", async () => {
    const tlsServer = createServer({ ...agent(1), SNICallback: (_, cb) => cb(null, null as any) });
    tlsServer.addContext("exact.example", agent(2));
    using injected = await inject(tlsServer);
    expect(await injected.servedCN("exact.example")).toBe("agent1");
  });

  // Bun's listener and this path share one matcher. Node >= 26.4.0 folds case too, and takes no root dot.
  it("matches a name like the server's own listener does", async () => {
    const tlsServer = createServer(agent(1), socket => socket.on("error", () => {}).end());
    tlsServer.addContext("Exact.Example", agent(2));
    tlsServer.addContext("*.example", agent(3));
    using injected = await inject(tlsServer);
    tlsServer.listen(0, "127.0.0.1");
    await once(tlsServer, "listening");
    try {
      const { port } = tlsServer.address() as AddressInfo;
      for (const servername of ["exact.example", "EXACT.EXAMPLE", "exact.example.", "other.example", "a.b.example"]) {
        const client = connect({ port, host: "127.0.0.1", servername, rejectUnauthorized: false });
        await once(client, "secureConnect");
        const accepted = (client.getPeerCertificate() as PeerCertificate).subject.CN;
        client.destroy();
        expect([servername, await injected.servedCN(servername)]).toEqual([servername, accepted]);
      }
      expect(await injected.servedCN("EXACT.EXAMPLE.")).toBe("agent2");
    } finally {
      tlsServer.close();
    }
  });
});

// A Duplex has no fd to adopt, so these handshakes run on the stream TLS engine.
describe.each(["TLSv1.2", "TLSv1.3"] as const)("server names on a TLS socket over a Duplex (%s)", version => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent = (n: number) => ({ key: fixture(`agent${n}-key.pem`), cert: fixture(`agent${n}-cert.pem`) });

  function connectTo(servername: string, wrap: (serverSide: Duplex) => void) {
    const [clientSide, serverSide] = duplexPair();
    wrap(serverSide);
    return connect({
      socket: clientSide,
      servername,
      // ca1 issued agent1, and agent2 is self-signed.
      ca: [fixture("ca1-cert.pem"), agent(2).cert],
      checkServerIdentity: () => undefined,
      minVersion: version,
      maxVersion: version,
    }).on("close", () => serverSide.destroy());
  }

  async function servedCN(servername: string, wrap: (serverSide: Duplex) => void) {
    const client = connectTo(servername, wrap);
    try {
      await once(client, "secureConnect");
      return (client.getPeerCertificate() as PeerCertificate).subject.CN;
    } finally {
      client.destroy();
    }
  }

  it("new TLSSocket(duplex, { isServer, SNICallback }) serves the context the callback selects", async () => {
    const asked: string[] = [];
    const served = await servedCN("b.example", serverSide => {
      new TLSSocket(serverSide, {
        isServer: true,
        ...agent(1),
        SNICallback(servername, callback) {
          asked.push(servername);
          callback(null, tls.createSecureContext(agent(2)));
        },
      }).on("error", () => {});
    });
    expect({ asked, served }).toEqual({ asked: ["b.example"], served: "agent2" });
  });

  it("server.emit('connection', duplex) waits for an asynchronous SNICallback", async () => {
    const tlsServer = createServer({
      ...agent(1),
      SNICallback: (_servername, callback) => void setImmediate(callback, null, tls.createSecureContext(agent(2))),
    });
    expect(await servedCN("b.example", serverSide => tlsServer.emit("connection", serverSide))).toBe("agent2");
  });

  it("server.emit('connection', duplex) applies addContext() entries", async () => {
    const tlsServer = createServer(agent(1));
    tlsServer.addContext("b.example", agent(2));
    const wrap = (serverSide: Duplex) => tlsServer.emit("connection", serverSide);
    expect([await servedCN("b.example", wrap), await servedCN("other.example", wrap)]).toEqual(["agent2", "agent1"]);
  });

  it("bounds what it buffers while the SNICallback is pending", async () => {
    const asked = Promise.withResolvers<void>();
    const tlsServer = createServer({ ...agent(1), SNICallback: () => asked.resolve() });
    const clientError = once(tlsServer, "tlsClientError");
    let transport: Duplex;
    const client = connectTo("b.example", serverSide => {
      transport = serverSide;
      tlsServer.emit("connection", serverSide);
    });
    client.on("error", () => {});
    try {
      await asked.promise;
      // One more than may wait there: a ChangeCipherSpec record and the early data BoringSSL would skip.
      transport!.push(Buffer.alloc(6 + 16384 + 1));
      expect((await clientError)[0]).toMatchObject({ code: "ECONNRESET" });
    } finally {
      client.destroy();
    }
  });

  it("reports an SNICallback error as 'tlsClientError'", async () => {
    const failure = new Error("no context for this name");
    const tlsServer = createServer({ ...agent(1), SNICallback: (_servername, callback) => callback(failure) });
    const clientError = once(tlsServer, "tlsClientError");
    const client = connectTo("b.example", serverSide => tlsServer.emit("connection", serverSide));
    client.on("error", () => {});
    try {
      expect((await clientError)[0]).toBe(failure);
    } finally {
      client.destroy();
    }
  });
});

it("addContext() with a NUL in the name registers nothing under the part before it", async () => {
  const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");
  const agent = (n: number) => ({ key: fixture(`agent${n}-key.pem`), cert: fixture(`agent${n}-cert.pem`) });
  const server: Server = createServer(agent(1), socket => socket.on("error", () => {}).end());
  const front = net.createServer(raw => server.emit("connection", raw));
  try {
    server.addContext("before.example\0evil", agent(2));
    server.listen(0, "127.0.0.1");
    front.listen(0, "127.0.0.1");
    await Promise.all([once(server, "listening"), once(front, "listening")]);
    server.addContext("after.example\0evil", agent(2));
    const served: Record<string, string> = {};
    for (const [path, { port }] of Object.entries({
      accepted: server.address() as AddressInfo,
      injected: front.address() as AddressInfo,
    })) {
      for (const servername of ["before.example", "after.example"]) {
        const client = connect({ port, host: "127.0.0.1", servername, rejectUnauthorized: false });
        await once(client, "secureConnect");
        served[`${path} ${servername}`] = (client.getPeerCertificate() as PeerCertificate).subject.CN as string;
        client.destroy();
      }
    }
    expect(served).toEqual({
      "accepted before.example": "agent1",
      "accepted after.example": "agent1",
      "injected before.example": "agent1",
      "injected after.example": "agent1",
    });
  } finally {
    front.close();
    server.close();
  }
});

it("tls.DEFAULT_CIPHERS applies to every context built without a ciphers option", async () => {
  // Without the Bun rows this script prints the same on Node.js v26.3.0.
  const script = `
    import tls from "node:tls";
    import https from "node:https";
    import net from "node:net";
    import { once } from "node:events";
    const cert = ${JSON.stringify({ key: cert1.key, cert: cert1.cert })};
    const AES128 = "ECDHE-RSA-AES128-GCM-SHA256", AES256 = "ECDHE-RSA-AES256-GCM-SHA384";

    function probe(port, ciphers) {
      return new Promise(resolve => {
        const c = tls.connect({ port, host: "127.0.0.1", ciphers, maxVersion: "TLSv1.2", rejectUnauthorized: false });
        c.on("secureConnect", () => (resolve(c.getCipher().name), c.destroy()));
        c.on("error", e => resolve(e.code.replace(/^ERR_SSL_(SSLV3|SSL\\/TLS)_/, "")));
      });
    }
    const listen = async server => (await once(server.listen(0, "127.0.0.1"), "listening"), server.address().port);
    const end = socket => socket.end("x");

    const ports = { before: await listen(tls.createServer(cert, end)) };
    tls.DEFAULT_CIPHERS = AES128;
    ports.tls = await listen(tls.createServer(cert, end));
    ports.https = await listen(https.createServer(cert, (req, res) => res.end("x")));
    const injected = tls.createServer(cert, end);
    ports.injected = await listen(net.createServer(raw => injected.emit("connection", raw)));
    ports.explicit = await listen(tls.createServer({ ...cert, ciphers: AES256 }, end));
    const results = {};
    if (typeof Bun !== "undefined") {
      ports.serve = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: cert, fetch: () => new Response("x") }).port;
      ports.listen = Bun.listen({ port: 0, hostname: "127.0.0.1", tls: cert, socket: { data() {} } }).port;
      results.connect = await new Promise(resolve =>
        Bun.connect({
          hostname: "127.0.0.1",
          port: ports.explicit,
          tls: { rejectUnauthorized: false, maxVersion: 0x0303 },
          socket: {
            handshake: (socket, success, error) => resolve(socket.getCipher().name ?? error.code),
            close: () => resolve("closed"),
            data() {},
            error() {},
          },
        }),
      );
      // The TLS 1.2 suites in the ClientHello of \`tls: true\`.
      results.tlsTrue = await new Promise(resolve => {
        const raw = net.createServer(socket => {
          let hello = Buffer.alloc(0);
          socket.on("data", chunk => {
            hello = Buffer.concat([hello, chunk]);
            if (hello.length < 5 || hello.length < 5 + hello.readUInt16BE(3)) return;
            const at = 5 + 4 + 2 + 32 + 1 + hello[5 + 4 + 2 + 32];
            const suites = [];
            for (let i = at + 2; i < at + 2 + hello.readUInt16BE(at); i += 2) suites.push(hello.readUInt16BE(i));
            socket.destroy();
            resolve(suites.filter(suite => suite >> 8 !== 0x13));
          });
        });
        raw.listen(0, "127.0.0.1", () =>
          Bun.connect({ hostname: "127.0.0.1", port: raw.address().port, tls: true, socket: { data() {}, error() {} } }),
        );
      });
    }
    for (const [name, port] of Object.entries(ports)) results[name] = [await probe(port, AES256), await probe(port, AES128)];

    tls.DEFAULT_CIPHERS = "TLS_AES_128_GCM_SHA256";
    const tls13Only = await listen(tls.createServer(cert, end));
    results.tls13Only = [await probe(tls13Only, AES256), await probe(tls13Only, AES128)];
    console.log(JSON.stringify(results));
    process.exit(0);
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const AES128 = "ECDHE-RSA-AES128-GCM-SHA256";
  const AES256 = "ECDHE-RSA-AES256-GCM-SHA384";
  expect(JSON.parse(stdout)).toEqual({
    before: [AES256, AES128],
    tls: ["ALERT_HANDSHAKE_FAILURE", AES128],
    https: ["ALERT_HANDSHAKE_FAILURE", AES128],
    injected: ["ALERT_HANDSHAKE_FAILURE", AES128],
    explicit: [AES256, "ALERT_HANDSHAKE_FAILURE"],
    serve: ["ALERT_HANDSHAKE_FAILURE", AES128],
    listen: ["ALERT_HANDSHAKE_FAILURE", AES128],
    connect: "EPROTO",
    tlsTrue: [0xc02f],
    tls13Only: ["ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION", "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION"],
  });
  expect(exitCode).toBe(0);
});

it("tls.DEFAULT_CIPHERS reaches a client whatever its other TLS options are", async () => {
  using dir = tempDir("tls-default-ciphers", { "ca.pem": cert1.cert });
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "tls-default-ciphers-fixture.ts")],
    env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(String(dir), "ca.pem") },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const AES128 = "ECDHE-RSA-AES128-GCM-SHA256";
  const AES256 = "ECDHE-RSA-AES256-GCM-SHA384";
  // Nothing assigned, a TLS 1.2 suite, another, TLS 1.3 suites only (which these TLS 1.2 servers cannot serve).
  const row = [AES128, AES256, AES128, "ERR_SSL_UNSUPPORTED_PROTOCOL"];
  // The connection to the proxy, then the one to the origin through it.
  const both = [`${AES128}, ${AES128}`, `${AES256}, ${AES256}`, `${AES128}, ${AES128}`, "ERR_SSL_UNSUPPORTED_PROTOCOL"];
  expect(JSON.parse(stdout)).toEqual({
    "fetch": row,
    "fetch, tls: {}": row,
    "fetch, rejectUnauthorized": row,
    "fetch, ca": row,
    "fetch, http proxy": row,
    "fetch, https proxy": both,
    "WebSocket": row,
    "WebSocket, rejectUnauthorized": row,
    "WebSocket, http proxy": row,
    "WebSocket, https proxy": both,
    "RedisClient, tls: true": row,
    "Bun.connect, tls: true": row,
    "Bun.SQL postgres, tls: true": row,
    "Bun.SQL mysql, tls: true": row,
    "S3Client, text()": row,
    "S3Client, stream()": row,
    "S3Client, list()": row,
    worker: AES128,
    ...(!isWindows && {
      "fetch.preconnect()": AES256,
      "connections of fetch.preconnect() and fetch()": "1",
    }),
  });
  expect(exitCode).toBe(0);
});

// Node.js v26.3.0 throws the same from the first context built after the assignment.
it("tls.DEFAULT_CIPHERS refuses a list that selects no cipher", () => {
  const before = tls.DEFAULT_CIPHERS;
  for (const list of ["!aNULL", "ALL:!ALL", "@STRENGTH"]) {
    expect(() => {
      tls.DEFAULT_CIPHERS = list;
    }).toThrow(expect.objectContaining({ code: "ERR_SSL_NO_CIPHER_MATCH" }));
  }
  expect(tls.DEFAULT_CIPHERS).toBe(before);
});

// https://github.com/oven-sh/bun/issues/33954
it.each([
  [{ requestCert: true }, "agent1"],
  [{}, undefined],
])(
  "new TLSSocket(socket, { isServer: true, ...%j }) asks for a client certificate with requestCert only",
  async (options, peer) => {
    const fixtures = join(import.meta.dir, "fixtures");
    const identity = {
      key: readFileSync(join(fixtures, "agent1-key.pem"), "utf8"),
      cert: readFileSync(join(fixtures, "agent1-cert.pem"), "utf8"),
    };
    const secure = Promise.withResolvers<string | undefined>();
    const rawServer = net.createServer(raw => {
      const socket = new TLSSocket(raw, { isServer: true, ...identity, ...options });
      socket.on("secure", () => secure.resolve(socket.getPeerCertificate()?.subject?.CN as string | undefined));
      socket.on("data", data => socket.write(data));
      socket.on("error", secure.reject);
    });
    await once(rawServer.listen(0, "127.0.0.1"), "listening");
    const client = connect({
      host: "127.0.0.1",
      port: (rawServer.address() as AddressInfo).port,
      ...identity,
      rejectUnauthorized: false,
    });
    try {
      client.on("error", secure.reject);
      expect(await secure.promise).toBe(peer);
      // The wrap trusts no CA, and without rejectUnauthorized it keeps the connection.
      client.write("ping");
      expect(String((await once(client, "data"))[0])).toBe("ping");
    } finally {
      client.destroy();
      rawServer.close();
    }
  },
);

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L480-L488
describe("a server-side handshake failure reported under a JS call emits 'close'", () => {
  // `wrap` writes a plain banner, so `peer` runs once the wrap is in place.
  async function failHandshake(
    wrap: (conn: net.Socket) => TLSSocket,
    peer: (client: net.Socket) => void,
  ): Promise<string[]> {
    const events: string[] = [];
    const closed = Promise.withResolvers<string[]>();
    let conn: net.Socket | undefined;
    const rawServer = net.createServer(socket => {
      conn = socket;
      conn.on("error", () => {});
      const wrapped = wrap(conn);
      wrapped.on("error", () => events.push("error"));
      wrapped.on("close", hadError => {
        events.push(`close:${hadError}`);
        closed.resolve(events);
      });
    });
    let client: net.Socket | undefined;
    try {
      await once(rawServer.listen(0, "127.0.0.1"), "listening");
      client = net.connect((rawServer.address() as AddressInfo).port, "127.0.0.1");
      client.on("error", () => {});
      client.once("data", () => peer(client!));
      return await closed.promise;
    } finally {
      client?.destroy();
      conn?.destroy();
      rawServer.close();
    }
  }

  const serverOptions = (extra: tls.TlsOptions = {}) => ({ isServer: true, ...COMMON_CERT, ...extra });

  const sendPlaintext = (client: net.Socket) => {
    client.write("this is not a ClientHello\r\n");
  };

  const rejectingSNI: tls.TlsOptions = {
    SNICallback: (_servername, cb) => {
      setImmediate(cb, new Error("unknown servername"));
    },
  };

  it("over a connection with unflushed writes", async () => {
    const events = await failHandshake(conn => {
      conn.cork();
      conn.write("220 banner\r\n");
      const wrapped = new TLSSocket(conn, serverOptions());
      conn.uncork();
      return wrapped;
    }, sendPlaintext);
    expect(events).toEqual(["error", "close:true"]);
  });

  it("over a generic Duplex", async () => {
    const events = await failHandshake(conn => {
      conn.write("220 banner\r\n");
      const transport = new Duplex({
        read() {},
        write(chunk, encoding, callback) {
          conn.write(chunk, encoding, callback);
        },
        final(callback) {
          conn.end(callback);
        },
      });
      conn.on("data", chunk => transport.push(chunk));
      conn.on("end", () => transport.push(null));
      return new TLSSocket(transport, serverOptions());
    }, sendPlaintext);
    expect(events).toEqual(["error", "close:true"]);
  });

  it("when an asynchronous SNICallback rejects a wrap that adopted the fd", async () => {
    const events = await failHandshake(
      conn => {
        conn.write("220 banner\r\n");
        return new TLSSocket(conn, serverOptions(rejectingSNI));
      },
      client => {
        connect({ socket: client, servername: "rejected.example.com", rejectUnauthorized: false }).on(
          "error",
          () => {},
        );
      },
    );
    expect(events).toEqual(["error", "close:true"]);
  });

  it("when an asynchronous SNICallback of a tls.Server rejects", async () => {
    const server = createServer({ ...COMMON_CERT, ...rejectingSNI });
    const closed = Promise.withResolvers<{ message: string; hadError: boolean }>();
    server.on("tlsClientError", (err, socket) => {
      socket.on("close", hadError => closed.resolve({ message: err.message, hadError }));
    });
    server.on("secureConnection", () => closed.reject(new Error("secureConnection must not fire")));
    let client: TLSSocket | undefined;
    try {
      await once(server.listen(0, "127.0.0.1"), "listening");
      client = connect({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        servername: "rejected.example.com",
        rejectUnauthorized: false,
      });
      client.on("error", () => {});
      expect(await closed.promise).toEqual({ message: "unknown servername", hadError: true });
    } finally {
      client?.destroy();
      server.close();
    }
  });
});

// Bun only: node reports the reset on the wrapped socket, which has no 'error' listener here.
it("closes a server wrap of a connection whose native socket is already gone", async () => {
  const accepted = Promise.withResolvers<net.Socket>();
  const rawServer = net.createServer(socket => {
    socket.write("x");
    accepted.resolve(socket);
  });
  let outgoing: net.Socket | undefined;
  let wrapped: TLSSocket | undefined;
  try {
    await once(rawServer.listen(0, "127.0.0.1"), "listening");
    outgoing = net.connect((rawServer.address() as AddressInfo).port, "127.0.0.1");
    // The byte stays unread, so the reset closes the native socket and the EOF queues behind the byte.
    const byteBuffered = Promise.withResolvers<void>();
    const eofBuffered = Promise.withResolvers<void>();
    let readableEvents = 0;
    outgoing.on("readable", () => (++readableEvents === 1 ? byteBuffered : eofBuffered).resolve());
    await byteBuffered.promise;
    (await accepted.promise).resetAndDestroy();
    await eofBuffered.promise;
    expect({ destroyed: outgoing.destroyed, pending: outgoing.pending }).toEqual({ destroyed: false, pending: false });

    wrapped = new TLSSocket(outgoing, { isServer: true, ...COMMON_CERT });
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    outgoing.on("close", () => events.push("raw close"));
    wrapped.on("error", err => events.push(`error: ${err.message}`));
    wrapped.on("close", () => {
      events.push("close");
      closed.resolve();
    });
    await closed.promise;
    expect(events).toEqual(["raw close", "close"]);
  } finally {
    wrapped?.destroy();
    outgoing?.destroy();
    rawServer.close();
  }
});

// Bun only: node throws ERR_INVALID_HANDLE_TYPE.
it("resetAndDestroy() of a server wrap on the stream-level engine destroys the wrapped socket", async () => {
  const events: string[] = [];
  const closed = Promise.withResolvers<void>();
  const rawServer = net.createServer(raw => {
    raw.cork();
    raw.write("220 banner\r\n");
    const wrapped = new TLSSocket(raw, { isServer: true, ...COMMON_CERT });
    raw.uncork();
    raw.on("close", () => events.push("raw close"));
    wrapped.on("close", () => {
      events.push("close");
      closed.resolve();
    });
    wrapped.resetAndDestroy();
  });
  await once(rawServer.listen(0, "127.0.0.1"), "listening");
  const peer = net.connect({ port: (rawServer.address() as AddressInfo).port, host: "127.0.0.1", allowHalfOpen: true });
  peer.on("error", () => {});
  try {
    await Promise.all([closed.promise, once(peer.resume(), "end")]);
    expect(events).toEqual(["raw close", "close"]);
  } finally {
    peer.destroy();
    rawServer.close();
  }
});

// http.Server's 'connection' hook sets socket.server to a server that has no ALPNCallback.
describe("a server-side TLSSocket wrap that an http.Server adopts through emit('connection')", () => {
  async function handshake(select: (protocols: string[]) => string | undefined) {
    const calls: string[] = [];
    const httpServer = http.createServer((req, res) => {
      const body = `alpn=${(req.socket as TLSSocket).alpnProtocol}`;
      res.writeHead(200, { "Connection": "close", "Content-Length": body.length });
      res.end(body);
    });
    const front = net.createServer(raw => {
      const wrapped = new TLSSocket(raw, {
        isServer: true,
        ...COMMON_CERT,
        ALPNCallback: ({ protocols }) => {
          calls.push(protocols.join(","));
          return select(protocols);
        },
      });
      wrapped.on("error", () => {});
      httpServer.emit("connection", wrapped);
    });
    await once(front.listen(0, "127.0.0.1"), "listening");
    const client = connect({
      port: (front.address() as AddressInfo).port,
      host: "127.0.0.1",
      ALPNProtocols: ["h2", "http/1.1"],
      rejectUnauthorized: false,
    });
    try {
      const outcome = await new Promise<string>(resolve => {
        client.once("secureConnect", () => resolve(`secureConnect ${client.alpnProtocol}`));
        client.once("error", () => resolve("error"));
      });
      let response: string | undefined;
      if (outcome !== "error") {
        client.setEncoding("latin1");
        let received = "";
        client.on("data", chunk => (received += chunk));
        client.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
        await once(client, "close");
        response = received.slice(received.indexOf("\r\n\r\n") + 4);
      }
      return { outcome, calls, response };
    } finally {
      client.destroy();
      front.close();
    }
  }

  it("negotiates the protocol the wrap's ALPNCallback selects", async () => {
    expect(await handshake(() => "http/1.1")).toEqual({
      outcome: "secureConnect http/1.1",
      calls: ["h2,http/1.1"],
      response: "alpn=http/1.1",
    });
  });

  it("refuses the connection when the wrap's ALPNCallback returns undefined", async () => {
    expect(await handshake(() => undefined)).toEqual({
      outcome: "error",
      calls: ["h2,http/1.1"],
      response: undefined,
    });
  });
});

// https://github.com/nodejs/node/blob/v26.3.0/src/crypto/crypto_tls.cc#L1359-L1373
describe("a ClientHello with no SNI is reported as servername false", () => {
  // @types/node does not declare the property.
  const servernameOf = (socket: TLSSocket) => (socket as unknown as { servername: unknown }).servername;

  it("by socket.servername and the ALPNCallback of a tls.Server", async () => {
    let alpn: unknown = "ALPNCallback did not run";
    const server = createServer({
      ...COMMON_CERT,
      ALPNCallback: ({ servername, protocols }) => {
        alpn = servername;
        return protocols[0];
      },
    });
    const observed = Promise.withResolvers<{ socket: unknown; alpn: unknown }>();
    server.on("secureConnection", socket => {
      observed.resolve({ socket: servernameOf(socket), alpn });
      socket.end();
    });
    server.on("tlsClientError", observed.reject);
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client = connect({ port, host: "127.0.0.1", ALPNProtocols: ["a"], rejectUnauthorized: false });
    try {
      client.on("error", observed.reject);
      expect(await observed.promise).toEqual({ socket: false, alpn: false });
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("by a server-side TLSSocket wrap after 'secure'", async () => {
    const observed = Promise.withResolvers<unknown>();
    const raw = net.createServer(socket => {
      const secured = new TLSSocket(socket, { isServer: true, ...COMMON_CERT });
      secured.on("error", observed.reject);
      secured.on("secure", () => {
        observed.resolve(servernameOf(secured));
        secured.end();
      });
    });
    await once(raw.listen(0, "127.0.0.1"), "listening");
    const { port } = raw.address() as AddressInfo;
    const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false });
    try {
      client.on("error", observed.reject);
      expect(await observed.promise).toBe(false);
    } finally {
      client.destroy();
      raw.close();
    }
  });
});

describe("an accepted socket whose stream state changes before or during its handshake", () => {
  // A pause() may only hold the decrypted bytes back: the handle has to read to complete the handshake.
  async function accept(options: {
    pauseOnConnect?: boolean;
    on?: Partial<Record<"connection" | "secureConnection", (socket: TLSSocket) => void>>;
  }) {
    const server = createServer({ ...COMMON_CERT, pauseOnConnect: options.pauseOnConnect });
    const accepted = Promise.withResolvers<TLSSocket>();
    for (const [event, listener] of Object.entries(options.on ?? {})) server.on(event, listener);
    server.on("secureConnection", accepted.resolve);
    server.on("tlsClientError", accepted.reject);
    let client: TLSSocket | undefined;
    const dispose = () => {
      client?.destroy();
      server.close();
    };
    try {
      await once(server.listen(0, "127.0.0.1"), "listening");
      client = connect({
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        rejectUnauthorized: false,
      });
      const [socket] = await Promise.all([accepted.promise, once(client, "secureConnect")]);
      return { client, socket, [Symbol.dispose]: dispose };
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

  async function endBothSides(client: TLSSocket, socket: TLSSocket) {
    const clientClosed = once(client, "close");
    socket.end();
    client.end();
    await clientClosed;
  }

  it("s.pause() in a 'connection' listener leaves the TLSSocket as it is", async () => {
    let raw: net.Socket | undefined;
    using t = await accept({ on: { connection: socket => void (raw = socket).pause() } });
    const { client, socket } = t;
    expect({
      encrypted: (raw as any).encrypted,
      isParent: (socket as any)._parent === raw,
      samePeer: raw!.remotePort === socket.remotePort,
      paused: socket.isPaused(),
    }).toEqual({ encrypted: undefined, isParent: true, samePeer: true, paused: false });
    const order: string[] = [];
    raw!.on("close", () => order.push("raw"));
    socket.on("close", () => order.push("tls"));
    const closed = [once(socket, "close"), once(raw!, "close")];
    client.on("error", () => {});
    raw!.destroy();
    await Promise.all(closed);
    expect(order).toEqual(["tls", "raw"]);
  });

  it.each(["secureConnection"] as const)(
    "s.pause() in a '%s' listener completes the handshake and buffers the bytes until resume()",
    async event => {
      using t = await accept({ on: { [event]: socket => socket.pause() } });
      const { client, socket } = t;
      expect({ paused: socket.isPaused(), flowing: socket.readableFlowing }).toEqual({ paused: true, flowing: false });
      const chunks: string[] = [];
      // A 'data' listener leaves a paused stream paused.
      socket.on("data", chunk => chunks.push(String(chunk)));
      await new Promise<void>((resolve, reject) => client.write("hello", err => (err ? reject(err) : resolve())));
      // The stream's buffer fills because the handle still reads. Like Node, 'data' waits for resume().
      await untilBuffered(socket, 5);
      expect({ chunks, flowing: socket.readableFlowing, readableLength: socket.readableLength }).toEqual({
        chunks: [],
        flowing: false,
        readableLength: 5,
      });
      const received = once(socket, "data");
      socket.resume();
      await received;
      expect(chunks).toEqual(["hello"]);
      await endBothSides(client, socket);
    },
  );

  it("pauseOnConnect: a resume() in the 'secureConnection' listener is not undone afterwards", async () => {
    using t = await accept({ pauseOnConnect: true, on: { secureConnection: socket => socket.resume() } });
    const { client, socket } = t;
    expect({ paused: socket.isPaused(), flowing: socket.readableFlowing }).toEqual({ paused: false, flowing: true });
    const received = once(socket, "data");
    client.write("hello");
    expect(String((await received)[0])).toBe("hello");
    await endBothSides(client, socket);
  });

  // Bun only, like the 'connection' row above.
  it.each([
    ["resume()", (socket: TLSSocket) => socket.resume()],
    ["read(0)", (socket: TLSSocket) => socket.read(0)],
  ] as const)(
    "pauseOnConnect: resume() starts reading after a %s in the 'connection' listener",
    async (_, connection) => {
      using t = await accept({ pauseOnConnect: true, on: { connection } });
      const { client, socket } = t;
      expect(socket.isPaused()).toBe(true);
      const received = once(socket, "data");
      socket.resume();
      client.write("hello");
      expect(String((await received)[0])).toBe("hello");
      await endBothSides(client, socket);
    },
  );

  // Node's TLSWrap reads ahead. Ours stops reading once the handshake completed (#39830).
  it.todo("pauseOnConnect: a socket still paused emits 'end' when the peer ends", async () => {
    using t = await accept({ pauseOnConnect: true });
    const { client, socket } = t;
    const ended = once(socket, "end");
    client.end();
    await ended;
    expect(socket.isPaused()).toBe(true);
    socket.end();
    await once(client, "close");
  });
});

describe("fatal TLS error after the handshake", () => {
  // A TLS 1.3 application_data record whose payload does not authenticate.
  function badRecord() {
    const payload = Buffer.alloc(32, 0xab);
    return Buffer.concat([Buffer.from([0x17, 0x03, 0x03, 0x00, payload.length]), payload]);
  }

  // Each client below sends its bad record and the FIN together, the way a peer
  // that gives up does. Node keeps an errored socket open until that FIN, so
  // both runtimes reach 'end' and close(false) after the error.
  function recordEvents(socket: TLSSocket, events: string[], closed: PromiseWithResolvers<void>) {
    socket.on("data", chunk => events.push(`data ${chunk}`));
    socket.on("error", (err: Error & { code?: string }) => events.push(`error ${err.code}`));
    socket.on("end", () => events.push("end"));
    socket.on("close", hadError => {
      events.push(`close ${hadError}`);
      closed.resolve();
    });
  }

  // A TCP relay from the client to the server. `tamper` gets each chunk that
  // the client sends, with its index, and returns the bytes to forward and
  // whether to send the FIN with them.
  async function startRelay(serverPort: number, tamper: (chunk: Buffer, index: number) => [Buffer, boolean]) {
    const relay = net.createServer(downstream => {
      const upstream = net.connect(serverPort, "127.0.0.1");
      upstream.pipe(downstream);
      let index = 0;
      downstream.on("data", (chunk: Buffer) => {
        const [bytes, fin] = tamper(chunk, index++);
        if (fin) upstream.end(bytes);
        else upstream.write(bytes);
      });
      downstream.on("close", () => upstream.destroy());
      downstream.on("error", () => {});
      upstream.on("error", () => {});
    });
    await once(relay.listen(0, "127.0.0.1"), "listening");
    return relay;
  }

  it("reports a record that does not decrypt as an 'error' on the accepted socket", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    let error: (Error & { library?: string; reason?: string }) | undefined;
    const server = createServer(COMMON_CERT, socket => {
      recordEvents(socket, events, closed);
      socket.once("error", err => (error = err));
      // The client sends the bad record when this arrives, so the server's
      // handshake is complete by then.
      socket.write("hello");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const raw = net.connect((server.address() as AddressInfo).port, "127.0.0.1");
    raw.on("error", () => {});
    const client = connect({ socket: raw, rejectUnauthorized: false });
    client.on("error", () => {});
    client.once("data", () => raw.end(badRecord()));
    try {
      await closed.promise;
      expect(events).toEqual(["error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", "end", "close false"]);
      // BoringSSL names the reason DECRYPTION_FAILED_OR_BAD_RECORD_MAC, OpenSSL
      // spells the same reason in words.
      expect({ library: error?.library, reason: error?.reason?.toUpperCase().replaceAll(" ", "_") }).toEqual({
        library: "SSL routines",
        reason: "DECRYPTION_FAILED_OR_BAD_RECORD_MAC",
      });
    } finally {
      client.destroy();
      raw.destroy();
      server.close();
    }
  });

  it("delivers the data that arrives with the bad record before the 'error'", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const server = createServer(COMMON_CERT, socket => {
      recordEvents(socket, events, closed);
      socket.write("hello");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    // The relay appends the bad record to the client's next write, so the
    // server reads both in one read.
    let appendBadRecord = false;
    const relay = await startRelay((server.address() as AddressInfo).port, chunk => {
      if (!appendBadRecord) return [chunk, false];
      appendBadRecord = false;
      return [Buffer.concat([chunk, badRecord()]), true];
    });
    const client = connect({
      port: (relay.address() as AddressInfo).port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
    });
    client.on("error", () => {});
    try {
      await once(client, "data");
      appendBadRecord = true;
      client.write("ping");
      await closed.promise;
      expect(events).toEqual(["data ping", "error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC", "end", "close false"]);
    } finally {
      client.destroy();
      relay.close();
      server.close();
    }
  });

  it("reports the handshake and then the 'error' when one read holds the Finished and the bad record", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const server = createServer({ ...COMMON_CERT, minVersion: "TLSv1.3" }, socket => {
      events.push("secureConnection");
      recordEvents(socket, events, closed);
    });
    server.on("tlsClientError", (err: Error & { code?: string }) => {
      events.push(`tlsClientError ${err.code}`);
      closed.resolve();
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    // The client's second write is the flight that ends with its Finished. The
    // relay appends the bad record to it, so the server's handshake completes
    // in the same read that fails.
    const relay = await startRelay((server.address() as AddressInfo).port, (chunk, index) =>
      index === 1 ? [Buffer.concat([chunk, badRecord()]), true] : [chunk, false],
    );
    const client = connect({
      port: (relay.address() as AddressInfo).port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
      minVersion: "TLSv1.3",
    });
    client.on("error", () => {});
    try {
      await closed.promise;
      expect(events).toEqual([
        "secureConnection",
        "error ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC",
        "end",
        "close false",
      ]);
    } finally {
      client.destroy();
      relay.close();
      server.close();
    }
  });
});

// Node serves both from server._sharedCreds, so they share one session cache and one set of ticket keys.
describe.each(["TLSv1.2", "TLSv1.3"] as const)("accepted and injected connections share a context (%s)", version => {
  it("a session issued on one resumes on the other", async () => {
    const server: Server = createServer(COMMON_CERT, socket => socket.on("error", () => {}).end("x"));
    const front = net.createServer(raw => server.emit("connection", raw));
    async function dial({ port }: AddressInfo, session?: Buffer) {
      const options = { port, host: "127.0.0.1", rejectUnauthorized: false, minVersion: version, maxVersion: version };
      const client = connect({ ...options, session });
      let issued: Buffer | undefined;
      client.on("session", s => (issued = s));
      client.resume();
      await once(client, "secureConnect");
      const reused = client.isSessionReused();
      await once(client, "close");
      return { reused, issued };
    }
    try {
      server.listen(0, "127.0.0.1");
      front.listen(0, "127.0.0.1");
      await Promise.all([once(server, "listening"), once(front, "listening")]);
      const accepted = server.address() as AddressInfo;
      const injected = front.address() as AddressInfo;
      const [onAccepted, onInjected] = [await dial(accepted), await dial(injected)];
      expect({
        acceptedThenInjected: (await dial(injected, onAccepted.issued)).reused,
        injectedThenAccepted: (await dial(accepted, onInjected.issued)).reused,
      }).toEqual({ acceptedThenInjected: true, injectedThenAccepted: true });

      // A replaced context takes its sessions with it, on both paths.
      server.setSecureContext({ key: rawKey, cert });
      expect({
        accepted: (await dial(accepted, onAccepted.issued)).reused,
        injected: (await dial(injected, onAccepted.issued)).reused,
      }).toEqual({ accepted: false, injected: false });
    } finally {
      front.close();
      server.close();
    }
  });

  it("a session issued by one server does not resume on another with the same options", async () => {
    const serve = () =>
      createServer(COMMON_CERT, socket => socket.on("error", () => {}).end("x")).listen(0, "127.0.0.1");
    const [one, other] = [serve(), serve()];
    const inject = (server: Server) => net.createServer(raw => server.emit("connection", raw)).listen(0, "127.0.0.1");
    const [frontOne, front] = [inject(one), inject(other)];
    async function dial(server: net.Server, session?: Buffer) {
      const { port } = server.address() as AddressInfo;
      const options = { port, host: "127.0.0.1", rejectUnauthorized: false, minVersion: version, maxVersion: version };
      const client = connect({ ...options, session });
      let issued: Buffer | undefined;
      client.on("session", s => (issued = s));
      client.resume();
      await once(client, "secureConnect");
      const reused = client.isSessionReused();
      await once(client, "close");
      return { reused, issued };
    }
    try {
      await Promise.all([one, other, frontOne, front].map(server => once(server, "listening")));
      const { issued } = await dial(one);
      const { issued: issuedInjected } = await dial(frontOne);
      expect({
        same: (await dial(one, issued)).reused,
        otherAccepted: (await dial(other, issued)).reused,
        otherInjected: (await dial(front, issued)).reused,
        injectedToOtherAccepted: (await dial(other, issuedInjected)).reused,
        injectedToOtherInjected: (await dial(front, issuedInjected)).reused,
      }).toEqual({
        same: true,
        otherAccepted: false,
        otherInjected: false,
        injectedToOtherAccepted: false,
        injectedToOtherInjected: false,
      });
    } finally {
      for (const server of [one, other, frontOne, front]) server.close();
    }
  });

  // Node reads a SecureContext instance as options that name no key and no certificate.
  it.each(["before listen()", "while listening"])(
    "the listener stops serving what setSecureContext(aSecureContext) replaced, %s",
    async when => {
      const server: Server = createServer(COMMON_CERT, socket => socket.on("error", () => {}).end());
      server.on("tlsClientError", () => {});
      const replace = () => server.setSecureContext(tls.createSecureContext({ key: rawKey, cert }) as any);
      try {
        if (when === "before listen()") replace();
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        if (when === "while listening") replace();
        const { promise, resolve } = Promise.withResolvers<string>();
        const client = connect({
          port: (server.address() as AddressInfo).port,
          host: "127.0.0.1",
          rejectUnauthorized: false,
          minVersion: version,
          maxVersion: version,
        });
        client.on("secureConnect", () => resolve(`served ${client.getPeerCertificate().fingerprint256}`));
        client.on("error", () => resolve("no handshake"));
        expect(await promise).toBe("no handshake");
        client.destroy();
      } finally {
        server.close();
      }
    },
  );

  // A resumed handshake skips client authentication.
  it("a server that requires a client certificate shares none with one that does not", async () => {
    const material = { ...COMMON_CERT, ca: COMMON_CERT.cert };
    const open: Server = createServer(material, socket => socket.on("error", () => {}).end("x"));
    const strict: Server = createServer({ ...material, requestCert: true, rejectUnauthorized: true });
    try {
      // requestCert is constructor-only, so rotating the certificate does not name it.
      strict.setSecureContext(material);
      open.listen(0, "127.0.0.1");
      strict.listen(0, "127.0.0.1");
      await Promise.all([once(open, "listening"), once(strict, "listening")]);
      const options = { host: "127.0.0.1", rejectUnauthorized: false, minVersion: version, maxVersion: version };
      const first = connect({ ...options, port: (open.address() as AddressInfo).port });
      const [session] = await once(first.resume(), "session");
      first.destroy();

      const verdict = Promise.race([
        once(strict, "secureConnection").then(() => "accepted"),
        once(strict, "tlsClientError").then(([err]) => err.code),
      ]);
      const second = connect({ ...options, port: (strict.address() as AddressInfo).port, session });
      second.on("error", () => {});
      expect(await verdict).toBe("ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE");
      second.destroy();
    } finally {
      open.close();
      strict.close();
    }
  });
});

describe("session ticket keys", () => {
  it.each(["TLSv1.2", "TLSv1.3"] as const)(
    "servers with the same keys resume each other's sessions (%s)",
    async version => {
      const serve = (ticketKeys?: Buffer) =>
        createServer({ ...COMMON_CERT, ticketKeys }, socket => socket.on("error", () => {}).end("x")).listen(
          0,
          "127.0.0.1",
        );
      const keys = crypto.randomBytes(48);
      const [one, other] = [serve(keys), serve(keys)];
      async function resumes(server: Server, session?: Buffer) {
        const { port } = server.address() as AddressInfo;
        const client = connect({
          port,
          host: "127.0.0.1",
          ca: COMMON_CERT.cert,
          minVersion: version,
          maxVersion: version,
          session,
        });
        let issued: Buffer | undefined;
        client.on("session", s => (issued = s));
        client.resume();
        await once(client, "secureConnect");
        const reused = client.isSessionReused();
        await once(client, "close");
        return { reused, issued };
      }
      try {
        await Promise.all([once(one, "listening"), once(other, "listening")]);
        const { issued } = await resumes(one);
        expect((await resumes(other, issued)).reused).toBe(true);

        other.setTicketKeys(crypto.randomBytes(48));
        expect((await resumes(other, issued)).reused).toBe(false);

        other.setTicketKeys(one.getTicketKeys());
        expect((await resumes(other, issued)).reused).toBe(true);
      } finally {
        one.close();
        other.close();
      }
    },
  );

  it("getTicketKeys() returns a copy of the keys in use", () => {
    const keys = crypto.randomBytes(48);
    const server: Server = createServer({ ...COMMON_CERT, ticketKeys: keys });
    server.getTicketKeys().fill(0);
    expect(server.getTicketKeys()).toEqual(keys);

    const replacement = new DataView(crypto.randomBytes(48).buffer);
    server.setTicketKeys(replacement as unknown as Buffer);
    expect(server.getTicketKeys()).toEqual(Buffer.from(replacement.buffer));

    // As in Node, a new context starts from the `ticketKeys` option again.
    server.setSecureContext(COMMON_CERT);
    expect(server.getTicketKeys()).toEqual(keys);

    const generated = createServer(COMMON_CERT).getTicketKeys();
    expect(generated).toBeInstanceOf(Buffer);
    expect(generated).toHaveLength(48);
    expect(generated).not.toEqual(createServer(COMMON_CERT).getTicketKeys());
  });

  it("setTicketKeys() rejects anything but 48 bytes", () => {
    const server: Server = createServer(COMMON_CERT);
    const before = server.getTicketKeys();
    expect(() => server.setTicketKeys(Buffer.alloc(47))).toThrow(
      expect.objectContaining({
        code: "ERR_INTERNAL_ASSERTION",
        message: expect.stringMatching(/^Session ticket keys must be a 48-byte buffer\n/),
      }),
    );
    expect(() => server.setTicketKeys(new ArrayBuffer(48) as unknown as Buffer)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
    expect(server.getTicketKeys()).toEqual(before);
  });

  describe("sessionIdContext", () => {
    const keysDir = join(import.meta.dir, "../test/fixtures/keys");
    const read = (name: string) => readFileSync(join(keysDir, name), "utf8");
    // ca1 signs agent1, ca2 signs agent3.
    const agent1 = { key: read("agent1-key.pem"), cert: read("agent1-cert.pem") };
    const versions = ["TLSv1.2", "TLSv1.3"] as const;

    // What the server says, and whether the handshake was a resumption.
    async function visit(port: number, options: tls.ConnectionOptions) {
      const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...options });
      const seen = { said: "", reused: false, session: undefined as Buffer | undefined };
      client.on("session", session => (seen.session = session));
      client.on("data", chunk => (seen.said += chunk));
      client.on("secureConnect", () => {
        seen.reused = client.isSessionReused();
        client.write("GET / HTTP/1.0\r\n\r\n");
      });
      const { promise, resolve } = Promise.withResolvers();
      client.on("error", () => {}).on("close", resolve);
      await promise;
      return seen;
    }

    const greet = (socket: TLSSocket) => socket.on("error", () => {}).once("data", () => socket.end("x"));
    const withContext = <T extends Pick<Server, "addContext">>(server: T) => (
      server.addContext("agent1", agent1),
      server
    );
    const servers: Record<string, (options: tls.TlsOptions) => net.Server> = {
      "tls.createServer()": options => createServer(options, greet),
      "https.createServer()": options => https.createServer(options, (req, res) => res.end("x")),
      "http2.createSecureServer()": options =>
        http2.createSecureServer({ ...options, allowHTTP1: true }, (req, res) => res.end("x")),
      "setSecureContext()": options => {
        const server = createServer(COMMON_CERT, greet);
        server.setSecureContext(options);
        return server;
      },
      "createSecureContext()": options => {
        const secureContext = tls.createSecureContext(options);
        return net.createServer(socket => greet(new TLSSocket(socket, { isServer: true, secureContext })));
      },
      "addContext()": options => withContext(createServer(options, greet)),
      "addContext() of an https.Server": options =>
        withContext(https.createServer(options, (req, res) => res.end("x"))),
      "SNICallback": options =>
        createServer({ ...options, SNICallback: (name, done) => done(null, tls.createSecureContext(agent1)) }, greet),
      "an SNICallback that answers later": options =>
        createServer(
          { ...options, SNICallback: (name, done) => setImmediate(done, null, tls.createSecureContext(agent1)) },
          greet,
        ),
      "setKeyCert()": options =>
        createServer(
          {
            ...options,
            ALPNCallback(this: TLSSocket, { protocols }) {
              this.setKeyCert(tls.createSecureContext(agent1));
              return protocols[0];
            },
          },
          greet,
        ),
    };

    describe.each(versions)("%s", maxVersion => {
      it.each(Object.keys(servers))("keeps the sessions of servers with the same keys apart, %s", async kind => {
        const ticketKeys = crypto.randomBytes(48);
        const [first, same, other] = ["one", "one", "other"].map(sessionIdContext =>
          servers[kind]({ ...COMMON_CERT, ticketKeys, sessionIdContext }).listen(0, "127.0.0.1"),
        );
        try {
          await Promise.all([first, same, other].map(server => once(server, "listening")));
          const options = { maxVersion, servername: "agent1", ALPNProtocols: ["http/1.1"] };
          const port = (server: net.Server) => (server.address() as AddressInfo).port;
          const { session } = await visit(port(first), options);
          expect({
            same: (await visit(port(same), { ...options, session })).reused,
            other: (await visit(port(other), { ...options, session })).reused,
          }).toEqual({ same: true, other: false });
        } finally {
          for (const server of [first, same, other]) server.close();
        }
      });
    });

    it.each(versions)(
      "getTicketKeys() leaves the sessions so far alone, and a copy resumes them (%s)",
      async maxVersion => {
        const options = { ...COMMON_CERT, ca: read("ca1-cert.pem"), requestCert: true };
        const [first, second] = [createServer(options, greet), createServer(options, greet)];
        try {
          await Promise.all([first, second].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
          const { session } = await visit((first.address() as AddressInfo).port, { maxVersion, ...agent1 });
          second.setTicketKeys(first.getTicketKeys());
          for (const server of [first, second]) {
            expect(await visit((server.address() as AddressInfo).port, { maxVersion, session })).toMatchObject({
              said: "x",
              reused: true,
            });
          }
        } finally {
          first.close();
          second.close();
        }
      },
    );

    it("is a hash of process.argv on a server that names none", () => {
      const ofArgv = crypto.createHash("sha1").update(process.argv.join(" ")).digest("hex").slice(0, 32);
      const named: any = createServer({ ...COMMON_CERT, sessionIdContext: "named" });
      expect(named.sessionIdContext).toBe("named");
      named.setSecureContext(COMMON_CERT);
      expect(
        [named, createServer(), createServer({ sessionIdContext: "" })].map((server: any) => server.sessionIdContext),
      ).toEqual([ofArgv, ofArgv, ofArgv]);
    });

    it("is a string of at most 32 bytes", () => {
      for (const create of [tls.createSecureContext, createServer]) {
        expect(() => create({ sessionIdContext: 1 as any })).toThrow(
          expect.objectContaining({
            code: "ERR_INVALID_ARG_TYPE",
            message: 'The "options.sessionIdContext" property must be of type string. Received type number (1)',
          }),
        );
        create({ sessionIdContext: Buffer.alloc(32, "é").toString() });
        expect(() => create({ sessionIdContext: Buffer.alloc(32, "é").toString() + "a" })).toThrow(
          new TypeError("sessionIdContext must be at most 32 bytes. Received 33"),
        );
      }
    });

    // A server in a process of its own that takes client certificates of the default roots.
    async function serveFrom(dir: string, env: Record<string, string>, ...args: string[]) {
      const proc = Bun.spawn({
        cmd: [bunExe(), "server.js", ...args],
        cwd: dir,
        env: {
          ...bunEnv,
          NODE_USE_SYSTEM_CA: undefined,
          NODE_EXTRA_CA_CERTS: undefined,
          SSL_CERT_FILE: "",
          SSL_CERT_DIR: "",
          ...env,
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });
      const { value } = await proc.stdout.getReader().read();
      return Object.assign(proc, { port: Number(Buffer.from(value!).toString()) });
    }
    const serverScript = (setup: string) => `
      const tls = require("node:tls");
      const identity = ${JSON.stringify(COMMON_CERT)}, keys = Buffer.alloc(48, 7), otherCA = ${JSON.stringify(read("ca2-cert.pem"))};
      const greet = socket => socket.on("error", () => {}).once("data", () => socket.end("let in"));
      const create = options => tls.createServer({ ...identity, requestCert: true, ...options }, greet);
      const server = ${setup};
      server.listen(0, "127.0.0.1", () => console.log(server.address().port));
      process.stdin.on("end", () => process.exit(0)).resume();`;
    const files = { "ca1.pem": read("ca1-cert.pem"), "hashed/468820ba.0": read("ca1-cert.pem") };
    const extraCA = { NODE_EXTRA_CA_CERTS: "ca1.pem" };

    it.concurrent.each([
      ["NODE_EXTRA_CA_CERTS", extraCA, "create({ ticketKeys: keys })"],
      ["SSL_CERT_FILE", { SSL_CERT_FILE: "ca1.pem" }, "create({ ticketKeys: keys })"],
      ["SSL_CERT_DIR", { SSL_CERT_DIR: "hashed" }, "create({ ticketKeys: keys })"],
      // Only the system store reads a file that is not named after a hash.
      ...(isLinux
        ? [["NODE_USE_SYSTEM_CA", { NODE_USE_SYSTEM_CA: "1", SSL_CERT_DIR: "." }, "create({ ticketKeys: keys })"]]
        : []),
      ["setTicketKeys()", extraCA, "create(); server.setTicketKeys(keys)"],
      [
        "new TLSSocket()",
        extraCA,
        `require("node:net").createServer(socket =>
          greet(new tls.TLSSocket(socket, { isServer: true, secureContext, requestCert: true, rejectUnauthorized: true })),
        );
        const secureContext = tls.createSecureContext({ ...identity, ticketKeys: keys })`,
      ],
      ["addContext()", extraCA, `create({ ticketKeys: keys, ca: otherCA }); server.addContext("localhost", identity)`],
    ] as [string, Record<string, string>, string][])(
      "a session doesn't resume in a process with other default roots, %s",
      async (_, env, setup) => {
        using dir = tempDir("ticket-keys-roots", { ...files, "server.js": serverScript(setup) });
        const started = Promise.all([
          serveFrom(String(dir), env),
          serveFrom(String(dir), env),
          serveFrom(String(dir), {}),
        ]);
        await using first = (await started)[0];
        await using sameRoots = (await started)[1];
        await using otherRoots = (await started)[2];
        for (const maxVersion of versions) {
          const options = { maxVersion, servername: "localhost" };
          const { said, session } = await visit(first.port, { ...options, ...agent1 });
          expect(said).toBe("let in");
          expect(await visit(sameRoots.port, { ...options, session })).toMatchObject({ said: "let in", reused: true });
          expect(await visit(otherRoots.port, { ...options, ...agent1, session })).toMatchObject({
            said: "",
            reused: false,
          });
        }
      },
    );

    it.concurrent("a session doesn't resume in a process with other arguments", async () => {
      using dir = tempDir("ticket-keys-argv", { ...files, "server.js": serverScript("create({ ticketKeys: keys })") });
      const started = Promise.all([serveFrom(String(dir), extraCA, "a"), serveFrom(String(dir), extraCA, "b")]);
      await using first = (await started)[0];
      await using otherArguments = (await started)[1];
      const { session } = await visit(first.port, agent1);
      expect(await visit(first.port, { session })).toMatchObject({ said: "let in", reused: true });
      expect(await visit(otherArguments.port, { session })).toMatchObject({ said: "", reused: false });
    });
  });
});

// The kernel rejects a send() to a peer that is gone. That ends the writes, not the reads.
describe("a send that the kernel rejects", () => {
  const turns = async (count: number) => {
    for (let i = 0; i < count; i++) await new Promise(setImmediate);
  };
  async function listening(server: Server) {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return { host: "127.0.0.1", port: (server.address() as AddressInfo).port, rejectUnauthorized: false };
  }
  function observed(socket: TLSSocket) {
    const seen = { received: 0, events: [] as string[] };
    socket.on("data", chunk => void (seen.received += chunk.length));
    socket.on("end", () => seen.events.push("end"));
    // Whether a send is rejected at all is up to how fast the reset of the peer arrives.
    socket.on("error", () => {});
    return new Promise<typeof seen>(resolve => socket.on("close", () => resolve(seen)));
  }

  it("does not drop what the peer sent before it closed", async () => {
    const outcome = Promise.withResolvers<{ received: number; events: string[] }>();
    await using server: Server = createServer(COMMON_CERT, socket => {
      outcome.resolve(observed(socket));
      // The Finished of the client, its message and its close_notify are one read, and this runs in the middle of it.
      socket.write(Buffer.alloc(70000, "a"));
      socket.write(Buffer.alloc(16384, "b"));
    });
    const client = connect(await listening(server), () =>
      client.write(Buffer.alloc(100, "c"), () => client.destroySoon()),
    );
    client.on("error", () => {});
    expect(await outcome.promise).toEqual({ received: 100, events: ["end"] });
  });

  it("of a close_notify leaves a paused reader what it has not read", async () => {
    const outcome = Promise.withResolvers<{ received: number; events: string[] }>();
    await using server: Server = createServer(COMMON_CERT, socket => {
      socket.pause();
      outcome.resolve(observed(socket));
      socket.pause();
      turns(3).then(() => socket.write("reply", () => socket.end()));
      turns(5).then(() => socket.resume());
    });
    const client = connect(await listening(server), () => {
      client.write(Buffer.alloc(16383, "c"));
      client.destroySoon();
    });
    client.on("error", () => {}).pause();
    expect(await outcome.promise).toEqual({ received: 16383, events: ["end"] });
  });

  // At the reset of the client, Windows drops what is still unread in the kernel.
  it.skipIf(isWindows)("leaves a reader that stopped for backpressure the time to go on", async () => {
    const sent = 70000 + 16385;
    const outcome = Promise.withResolvers<number>();
    await using server: Server = createServer(COMMON_CERT, socket => {
      let received = 0;
      // More than the socket buffers arrives in the one read, so the reads stop until this runs.
      socket.on("readable", () => {
        for (let chunk; (chunk = socket.read()) !== null;) received += chunk.length;
      });
      socket.on("error", () => {}).on("close", () => outcome.resolve(received));
      process.nextTick(() => socket.write(Buffer.alloc(8 * 1024 * 1024, "a")));
    });
    const client = connect(await listening(server));
    client.on("error", () => {});
    client.write(Buffer.alloc(70000, "c"));
    client.write(Buffer.alloc(16385, "c"), () => client.destroySoon());
    expect(await outcome.promise).toBe(sent);
  });

  // The client is a process of its own and the server does next to nothing, so the reset arrives in the middle of the sends.
  it.each(["its own socket", "tls.connect({ socket })"])(
    "leaves an upload over %s the answer that came before the reset",
    async transport => {
      using server = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        tls: COMMON_CERT,
        socket: {
          data(socket) {
            socket.write("HTTP/1.1 403 Forbidden\r\nContent-Length: 8\r\nConnection: close\r\n\r\nrefused\n");
            socket.terminate();
          },
        },
      });
      await using client = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const body = Buffer.alloc(4 * 1024 * 1024, "a");
          const options = { host: "${server.hostname}", port: ${server.port}, rejectUnauthorized: false };
          const createConnection = ${transport === "its own socket"}
            ? undefined
            : () => require("node:tls").connect({ ...options, socket: require("node:net").connect(options) });
          const headers = { "Content-Length": body.length };
          // The first connection finds the server cold: its reset comes after the client has filled the kernel's buffers.
          for (let i = 0; i < 4; i++) {
            const request = require("node:https").request({ ...options, method: "POST", headers, createConnection });
            let outcome = "nothing";
            request.on("response", response => {
              response.setEncoding("utf8").on("data", chunk => (outcome = response.statusCode + " " + chunk.trim()));
            });
            request.on("error", () => (outcome = outcome === "nothing" ? "error" : outcome)).end(body);
            await new Promise(resolve => request.on("close", resolve));
            console.log(outcome);
          }`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([client.stdout.text(), client.exited]);
      const outcomes = stdout.trim().split("\n");
      // At the reset of the server, Windows drops what is still unread in the kernel: there the upload may just fail.
      expect(isWindows ? outcomes.map(outcome => (outcome === "error" ? "403 refused" : outcome)) : outcomes).toEqual(
        Array(4).fill("403 refused"),
      );
      expect(exitCode).toBe(0);
    },
  );

  it("does not report the write that it cut off as done", async () => {
    using server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: COMMON_CERT,
      socket: { data: socket => socket.terminate() },
    });
    await using client = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `// More than the kernel takes for a peer that does not read.
        const body = Buffer.alloc(32 * 1024 * 1024, "a");
        const options = { host: "${server.hostname}", port: ${server.port}, rejectUnauthorized: false };
        // The first connection finds the server cold: its reset comes after the client has filled the kernel's buffers.
        for (let i = 0; i < 4; i++) {
          const socket = require("node:tls").connect(options);
          let written = "pending";
          socket.on("error", () => {}).write(body, error => (written = error ? "failed" : "done"));
          await new Promise(resolve => socket.on("close", resolve));
          console.log(written);
        }`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([client.stdout.text(), client.exited]);
    const outcomes = stdout.trim().split("\n");
    expect({ count: outcomes.length, done: outcomes.filter(outcome => outcome === "done") }).toEqual({
      count: 4,
      done: [],
    });
    expect(exitCode).toBe(0);
  });

  // Other kernels answer that send with EPIPE.
  it.skipIf(!isLinux)("for a reset is a failed read, and the write is canceled", async () => {
    const events: string[] = [];
    const closed = Promise.withResolvers<void>();
    const chunk = Buffer.alloc(64 * 1024, "q");
    await using server: Server = createServer(COMMON_CERT, socket => {
      socket.on("error", (err: NodeJS.ErrnoException) => events.push(`error ${err.syscall} ${err.code}`));
      socket.on("close", hadError => {
        events.push(`close ${hadError}`);
        closed.resolve();
      });
      let failed = false;
      function onWritten(err?: NodeJS.ErrnoException | null) {
        if (!err || failed) return;
        failed = true;
        events.push(`write callback ${err.syscall} ${err.code}`);
      }
      (function pump() {
        if (socket.destroyed) return;
        if (socket.write(chunk, onWritten)) setImmediate(pump);
        else socket.once("drain", pump);
      })();
    });
    let received = 0;
    const client = connect(await listening(server));
    client.on("error", () => {});
    client.on("data", data => {
      received += data.length;
      if (received > 300_000) client.destroy();
    });
    await closed.promise;
    expect(events).toEqual(["error read ECONNRESET", "write callback write ECANCELED", "close true"]);
  });

  it.each([true, false])("in the handshake is a 'tlsClientError' (allowHalfOpen: %p)", async allowHalfOpen => {
    const clientHello = Promise.withResolvers<Buffer>();
    await using recorder = net.createServer(socket => socket.on("error", () => {}).once("data", clientHello.resolve));
    recorder.listen(0, "127.0.0.1");
    await once(recorder, "listening");
    const recorded = connect({ host: "127.0.0.1", port: (recorder.address() as AddressInfo).port });
    recorded.on("error", () => {});
    const hello = await clientHello.promise;
    recorded.destroy();

    const server: Server = createServer({ ...COMMON_CERT, allowHalfOpen });
    const reported = once(server, "tlsClientError");
    const { host, port } = await listening(server);
    const raw = net.connect(port, host, () => {
      raw.write(hello);
      raw.resetAndDestroy();
    });
    raw.on("error", () => {});
    const [error] = await reported;
    expect(error.code).toBe("ECONNRESET");
    // The connection is over for the server too.
    await new Promise(resolve => server.close(resolve));
  });
});

describe("the TLS flags of the command line", () => {
  async function print(flags: string[], script: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), ...flags, "-p", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const inWorker = (execArgv: string[] | undefined) =>
    `await new Promise(resolve => new (require("worker_threads").Worker)(
       'process.execArgv.length = 0; require("worker_threads").parentPort.postMessage(require("tls").DEFAULT_MIN_VERSION)',
       { eval: true, execArgv: ${JSON.stringify(execArgv)} },
     ).once("message", resolve))`;

  it.concurrent.each([
    [["--tls_min_v1.3"], `tls.DEFAULT_MIN_VERSION`, "TLSv1.3"],
    [["--tls-min_v1.3"], `tls.DEFAULT_MIN_VERSION`, "TLSv1.3"],
    [["--tls_max_v1.2"], `tls.DEFAULT_MAX_VERSION`, "TLSv1.2"],
    [["--tls-min-v1.3"], `process.execArgv.length = 0; require("tls").DEFAULT_MIN_VERSION`, "TLSv1.3"],
    [["--tls-max-v1.2"], `process.execArgv = []; require("tls").DEFAULT_MAX_VERSION`, "TLSv1.2"],
    [[], `process.execArgv.push("--tls-min-v1.0"); require("tls").DEFAULT_MIN_VERSION`, "TLSv1.2"],
    [["--tls-min-v1.3"], inWorker(undefined), "TLSv1.3"],
    [["--tls-min-v1.3"], inWorker(["--tls_min_v1.3"]), "TLSv1.3"],
    [["--tls-min-v1.0"], inWorker([]), "TLSv1.2"],
    [["--tls-cipher-list=AES128-SHA"], `tls.DEFAULT_CIPHERS.split(":").slice(3).join()`, "AES128-SHA"],
    [
      ["--tls-cipher-list", "TLS_AES_128_GCM_SHA256:AES128-SHA"],
      `tls.DEFAULT_CIPHERS.split(":").slice(3).join()`,
      "AES128-SHA",
    ],
  ])("%j, %s", async (flags, script, expected) => {
    expect(await print(flags, script)).toEqual({ stdout: expected + "\n", stderr: "", exitCode: 0 });
  });

  it.concurrent("refuse each other in any spelling", async () => {
    expect(await print(["--tls_min_v1.3", "--tls_max_v1.2"], "1")).toMatchObject({ stdout: "", exitCode: 1 });
  });

  const withDefaultContext = `await new Promise(resolve => (new WebSocket("wss://127.0.0.1:1").onclose = () => resolve("closed")))`;
  it.concurrent.each(["x", "!aNULL", ":", "TLS_AES_128_GCM_SHA256:!aNULL", "HIGH:@SECLEVEL=2", "@SECLEVEL=0"])(
    "refuse the cipher list %j",
    async list => {
      expect(await print(["--tls-cipher-list=" + list], withDefaultContext)).toEqual({
        stdout: "",
        stderr: `error: Invalid value for --tls-cipher-list: "${list}". It must select a cipher that Bun supports, without a @SECLEVEL above 1\n`,
        exitCode: 1,
      });
    },
  );

  it.concurrent.each([
    "HIGH:!aNULL",
    "x:AES128-SHA",
    "TLS_AES_128_GCM_SHA256",
    "DEFAULT@SECLEVEL=0",
    "HIGH:@SECLEVEL=1",
  ])("take the cipher list %j", async list => {
    expect(await print(["--tls-cipher-list=" + list], withDefaultContext)).toEqual({
      stdout: "closed\n",
      stderr: "",
      exitCode: 0,
    });
  });

  it.concurrent.each([
    ["--tls_min_v1.3", `tls.DEFAULT_MIN_VERSION`, "TLSv1.3"],
    ["--tls-max-v1.2", `tls.DEFAULT_MAX_VERSION`, "TLSv1.2"],
    ["--tls-cipher-list=AES128-SHA", `tls.DEFAULT_CIPHERS.split(":").slice(3).join()`, "AES128-SHA"],
  ])("%s reaches the workers of bun test --parallel", async (flag, value, expected) => {
    const file = `
      import tls from "node:tls";
      test("limit", () => {
        expect(process.ppid).not.toBe(${process.pid});
        expect(${value}).toBe("${expected}");
      });`;
    using dir = tempDir("tls-flags-parallel", { "a.test.js": file, "b.test.js": file });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", flag, "--parallel=2"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect(stderr).toContain(" 2 pass");
    expect(exitCode).toBe(0);
  });

  it.concurrent("do not load the CA store before the program starts", async () => {
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: COMMON_CERT,
      fetch: () => new Response("trusted"),
    });
    using dir = tempDir("tls-late-ca", { "early.pem": COMMON_CERT.cert });
    const script = `fs.renameSync("early.pem", "late.pem"); await (await fetch("${server.url}")).text()`;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--tls-cipher-list=HIGH", "-p", script],
      cwd: String(dir),
      env: { ...bunEnv, NODE_EXTRA_CA_CERTS: join(String(dir), "late.pem") },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "trusted\n", stderr: "", exitCode: 0 });
  });

  const ciphers = "ECDHE-RSA-AES128-GCM-SHA256";
  describe.each([
    ["fetch", (port: number) => `fetch("https://127.0.0.1:${port}", { tls: { rejectUnauthorized: false } })`],
    ["WebSocket", (port: number) => `new WebSocket("wss://127.0.0.1:${port}", { tls: { rejectUnauthorized: false } })`],
    [
      "Bun.connect",
      (port: number) =>
        `Bun.connect({ hostname: "127.0.0.1", port: ${port}, tls: { rejectUnauthorized: false }, socket: { data() {} } })`,
    ],
    ["tls.connect", (port: number) => `tls.connect({ host: "127.0.0.1", port: ${port}, rejectUnauthorized: false })`],
    [
      "the https: proxy of fetch",
      (port: number) =>
        `fetch("https://example.test", { proxy: "https://127.0.0.1:${port}", tls: { rejectUnauthorized: false } })`,
    ],
    [
      "the https: proxy of WebSocket",
      (port: number) =>
        `new WebSocket("wss://example.test", { proxy: "https://127.0.0.1:${port}", tls: { rejectUnauthorized: false } })`,
    ],
    [
      "fetch through a tunnel",
      (port: number) =>
        `const proxy = net.createServer(socket => socket.once("data", () => {
           socket.write("HTTP/1.1 200 OK\\r\\n\\r\\n");
           socket.pipe(net.connect(${port}, "127.0.0.1")).pipe(socket);
         })).listen(0, "127.0.0.1", () =>
           fetch("https://example.test", { proxy: "http://127.0.0.1:" + proxy.address().port, tls: { rejectUnauthorized: false } }))`,
    ],
    [
      "a dispatcher of node",
      (port: number) =>
        `fetch("https://127.0.0.1:${port}", { dispatcher: new (require("undici").Agent)({ connect: { rejectUnauthorized: false } }) })`,
    ],
    [
      "the https: proxy of a dispatcher of node",
      (port: number) =>
        `process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
         fetch("https://example.test", { dispatcher: new (require("undici").ProxyAgent)("https://127.0.0.1:${port}") })`,
    ],
    [
      "fetch in a Worker",
      (port: number, flags: readonly string[]) =>
        `new worker_threads.Worker(
           'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; fetch("https://127.0.0.1:${port}")',
           { eval: true, execArgv: ${JSON.stringify(flags)} },
         )`,
    ],
  ])("reach %s", (client, connectTo) => {
    it.concurrent.each([
      [[], { maxVersion: "TLSv1.2" }, "TLSv1.2"],
      [["--tls-min-v1.3"], { maxVersion: "TLSv1.2" }, "refused"],
      [["--tls-min-v1.3"], {}, "TLSv1.3"],
      [["--tls-max-v1.2"], {}, "TLSv1.2"],
      [["--tls-min-v1.0"], {}, "TLSv1.3"],
      [["--tls-cipher-list=ECDHE-RSA-AES256-GCM-SHA384"], { maxVersion: "TLSv1.2", ciphers }, "refused"],
      [
        ["--tls-cipher-list=HIGH:!TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256"],
        { maxVersion: "TLSv1.2", ciphers },
        "refused",
      ],
      [["--tls-cipher-list=" + ciphers], { maxVersion: "TLSv1.2", ciphers }, "TLSv1.2"],
    ] as const)("%j against %j", async (flags, options, expected) => {
      const { promise, resolve, reject } = Promise.withResolvers<string | null>();
      await using server = createServer({ ...COMMON_CERT, ...options }, socket => {
        resolve(socket.getProtocol());
        socket.destroy();
      });
      server.on("tlsClientError", () => resolve("refused")).on("error", reject);
      await once(server.listen(0, "127.0.0.1"), "listening");
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          // A Worker has versions of its own, and the ciphers of its process.
          ...flags.filter(flag => !client.endsWith("Worker") || flag.startsWith("--tls-cipher-list")),
          "-e",
          connectTo((server.address() as AddressInfo).port, flags),
        ],
        argv0: client.endsWith("of node") ? "node" : undefined,
        env: bunEnv,
        stdout: "ignore",
        stderr: "pipe",
      });
      const stderr = proc.stderr.text();
      // A client that is refused can exit before the server reports it.
      let hasConnected = false;
      server.once("connection", () => (hasConnected = true));
      proc.exited.then(async exitCode => {
        if (!hasConnected) reject(new Error(`exited with ${exitCode} before it connected: ${await stderr}`));
      });
      expect(await promise).toBe(expected);
    });
  });
});

it.skipIf(isWindows)(
  "a TLSSocket over a half-open unix socket whose peer is gone stays open like that socket",
  async () => {
    using dir = tempDir("tls-over-half-open", {});
    const path = join(String(dir), "socket");
    const accepted = Promise.withResolvers<net.Socket>();
    await using server = net.createServer({ allowHalfOpen: true }, socket => accepted.resolve(socket));
    server.listen(path);
    await once(server, "listening");
    const client = net.connect(path);
    const [raw] = await Promise.all([accepted.promise, once(client, "connect")]);
    const ended = once(raw, "end");
    raw.resume();
    client.destroy();
    await ended;
    // The descriptor closes behind the 'end'.
    for (let turn = 0; turn < 3; turn++) await new Promise(setImmediate);

    const events: string[] = [];
    raw.on("error", err => events.push(`raw error ${err.message}`)).on("close", () => events.push("raw close"));
    const wrapped = new TLSSocket(raw, { isServer: true, ...COMMON_CERT });
    wrapped.on("error", err => events.push(`error ${err.message}`)).on("close", () => events.push("close"));
    for (let turn = 0; turn < 5; turn++) await new Promise(setImmediate);
    expect(events).toEqual([]);
    wrapped.destroy();
  },
);

describe("reads each option the way Node does", () => {
  const keys = (file: string) => readFileSync(join(import.meta.dir, "../test/fixtures/keys", file));
  const agent1 = { key: keys("agent1-key.pem"), cert: keys("agent1-cert.pem") }; // issued by ca1
  const agent3 = { key: keys("agent3-key.pem"), cert: keys("agent3-cert.pem") }; // issued by ca2
  const ca1 = keys("ca1-cert.pem");
  const ca2 = keys("ca2-cert.pem");
  const agent3Revoked = keys("ca2-crl-agent3.pem");
  const clientCertificates = { requestCert: true, rejectUnauthorized: true };
  const aes128 = "ECDHE-RSA-AES128-GCM-SHA256";
  const aes256 = "ECDHE-RSA-AES256-GCM-SHA384";
  const tls12 = { maxVersion: "TLSv1.2" };

  // option, its value, the other options next to it, the peer's options
  type Case = [string, unknown, Record<string, unknown>, Record<string, unknown>];
  const identity: Case[] = [
    ["key", agent1.key, { cert: agent1.cert }, {}],
    ["cert", agent1.cert, { key: agent1.key }, {}],
    ["ca", ca2, { ...agent1, ...clientCertificates }, agent3],
    ["crl", agent3Revoked, { ...agent1, ...clientCertificates, ca: ca2 }, agent3],
    ["passphrase", "password", { key: passKey, cert }, { ca: cert, checkServerIdentity: () => undefined }],
    ["pfx", keys("agent1.pfx"), { passphrase: "sample" }, {}],
  ];
  const rejected: Case[] = [
    ["sessionTimeout", -1, agent1, {}],
    ["dhparam", "auto", agent1, {}],
    ["clientCertEngine", "engine", agent1, {}],
    ["privateKeyIdentifier", "id", { cert: agent1.cert, privateKeyEngine: "engine" }, {}],
    ["privateKeyEngine", "engine", { cert: agent1.cert, privateKeyIdentifier: "id" }, {}],
  ];
  const server: Case[] = [
    ...identity,
    ["secureOptions", crypto.constants.SSL_OP_NO_TLSv1_2, agent1, tls12],
    ["ecdhCurve", "P-384", agent1, {}],
    ["sigalgs", "ecdsa_secp256r1_sha256", agent1, {}],
    [
      "honorCipherOrder",
      false,
      { ...agent1, ciphers: `${aes256}:${aes128}` },
      { ...tls12, ciphers: `${aes128}:${aes256}` },
    ],
    ["minVersion", "TLSv1.3", agent1, tls12],
    ["maxVersion", "TLSv1.2", agent1, {}],
    ["secureProtocol", "TLSv1_2_method", agent1, {}],
    ["ciphers", aes256, agent1, tls12],
    ["ticketKeys", Buffer.alloc(48, 7), agent1, {}],
    ...rejected,
  ];
  // The peer is a server that asks for a certificate and says if ca2 issued it.
  const asksForCertificate = { ...agent1, ca: ca2, requestCert: true, rejectUnauthorized: false };
  const client: Case[] = [
    ["ca", ca1, {}, asksForCertificate],
    ["key", agent3.key, { ca: ca1, cert: agent3.cert }, asksForCertificate],
    ["cert", agent3.cert, { ca: ca1, key: agent3.key }, asksForCertificate],
    ["crl", agent3Revoked, { ca: ca2 }, agent3],
    ["passphrase", "sample", { ca: ca1, pfx: keys("agent1.pfx") }, { ...asksForCertificate, ca: ca1 }],
    ["pfx", keys("agent1.pfx"), { ca: ca1, passphrase: "sample" }, { ...asksForCertificate, ca: ca1 }],
    ["allowPartialTrustChain", true, { ca: agent1.cert }, agent1],
    ["secureOptions", crypto.constants.SSL_OP_NO_TLSv1_3, { ca: ca1 }, agent1],
    ["ecdhCurve", "P-384", { ca: ca1 }, agent1],
    ["sigalgs", "ecdsa_secp256r1_sha256", { ca: ca1 }, agent1],
    ["minVersion", "TLSv1.3", { ca: ca1 }, { ...agent1, ...tls12 }],
    ["maxVersion", "TLSv1.2", { ca: ca1 }, agent1],
    ["secureProtocol", "TLSv1_2_method", { ca: ca1 }, agent1],
    ["ciphers", aes256, { ca: ca1, ...tls12 }, agent1],
    ...rejected,
  ];

  const shapes: Record<string, (base: object, name: string, value: unknown) => object> = {
    absent: base => ({ ...base }),
    own: (base, name, value) => ({ ...base, [name]: value }),
    inherited: (base, name, value) => Object.assign(Object.create({ [name]: value }), base),
    "a class getter": (base, name, value) => {
      class Options {}
      Object.defineProperty(Options.prototype, name, { get: () => value });
      return Object.assign(new Options(), base);
    },
    "non-enumerable": (base, name, value) => Object.defineProperty({ ...base }, name, { value, enumerable: false }),
  };

  // What a verifying client sees of `server`.
  async function dial(server: Server, options: tls.ConnectionOptions) {
    try {
      server.on("tlsClientError", () => {});
      server.on("secureConnection", socket => socket.on("error", () => {}).end(`served ${socket.authorized}`));
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const { port } = server.address() as AddressInfo;
      const socket = connect({ port, host: "127.0.0.1", checkServerIdentity: () => undefined, ...options });
      let negotiated = "";
      let received = "";
      socket.on("secureConnect", () => {
        negotiated = `${socket.getProtocol()} ${socket.getCipher().name} ${socket.getEphemeralKeyInfo().name}`;
      });
      socket.on("data", chunk => (received += chunk));
      socket.on("error", () => {});
      await new Promise(resolve => socket.on("close", resolve));
      // A TLS 1.3 server refuses a client certificate after the client's own handshake is done.
      if (!received) return "refused";
      const ticketKeys = server.getTicketKeys().toString("hex", 0, 4);
      return `${received} ${negotiated}${ticketKeys === "07070707" ? " with the ticket keys" : ""}`;
    } finally {
      server.close();
    }
  }

  const otherIdentity = ({ requestCert, rejectUnauthorized }: Record<string, unknown>) =>
    createServer({ ...COMMON_CERT, requestCert, rejectUnauthorized } as tls.TlsOptions);

  type Run = (options: object, base: Record<string, unknown>, peer: Record<string, unknown>) => Promise<string>;
  const apis: Record<string, [Case[], Run]> = {
    "tls.createServer()": [server, (options, _, peer) => dial(createServer(options), { ca: ca1, ...peer })],
    "server.setSecureContext()": [
      server,
      (options, base, peer) => {
        const server = otherIdentity(base);
        server.setSecureContext(options);
        return dial(server, { ca: ca1, ...peer });
      },
    ],
    "server.addContext()": [
      [...identity, ...rejected],
      (options, base, peer) => {
        const server = otherIdentity(base);
        server.addContext("agent1", options);
        return dial(server, { ca: ca1, servername: "agent1", ...peer });
      },
    ],
    "tls.createSecureContext()": [
      client,
      (options, _, peer) => {
        const secureContext = tls.createSecureContext(options);
        return dial(createServer(peer), { secureContext });
      },
    ],
  };

  const outcomes = (api: string, shape: string) =>
    Promise.all(
      apis[api][0].map(async ([name, value, base, peer]) => [
        name,
        await (async () => apis[api][1](shapes[shape](base, name, value), base, peer))().catch(
          error => `throws ${error.code}`,
        ),
      ]),
    ).then(Object.fromEntries);

  describe.each(Object.keys(apis))("%s", api => {
    let controls: Promise<Record<string, string>[]> | undefined;

    it.each(["inherited", "a class getter", "non-enumerable"])("an option that is %s counts", async shape => {
      controls ??= Promise.all([outcomes(api, "absent"), outcomes(api, "own")]);
      const [[absent, own], shaped] = await Promise.all([controls, outcomes(api, shape)]);
      // Every option changes what the client sees.
      for (const [name] of apis[api][0]) expect([name, own[name]]).not.toEqual([name, absent[name]]);
      expect(shaped).toEqual(own);
    });
  });
});

// Without `ca`, Node only fills the trust store: https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/secure-context.js#L180-L184
it("a server that requests a client certificate names its own ca, not the tls.setDefaultCACertificates() list", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      join(import.meta.dir, "tls-client-ca-names-fixture.mjs"),
      join(import.meta.dir, "../test/fixtures/keys"),
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const announced = {
    "no ca": [],
    "the default list": [],
    "its own ca": ["ca1"],
    "the default list given as ca": ["ca2"],
    "the default list again": [],
  };
  expect(JSON.parse(stdout)).toEqual({
    "tls.createServer": announced,
    "https.createServer": announced,
    "Bun.serve": announced,
    "Bun.listen": announced,
    "authorized": { "issued by a CA of the default list": true, "issued by another CA": false },
  });
  expect(exitCode).toBe(0);
});

it.concurrent.each(["tls.createServer", "https.createServer", "http2.createSecureServer"])(
  "what a 'drop' listener of %s() throws is an uncaught exception",
  async create => {
    const script = `
      process.on("uncaughtException", error => console.log(error.message));
      const server = ${create}(${JSON.stringify({ key: cert1.key, cert: cert1.cert })});
      server.maxConnections = 0;
      server.on("drop", () => { throw new Error("from 'drop'"); });
      server.listen(0, "127.0.0.1", () => {
        tls.connect({ host: "127.0.0.1", port: server.address().port }).on("error", () => server.close());
      });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "from 'drop'\n", stderr: "", exitCode: 0 });
  },
);

describe("pskCallback", () => {
  const psk = Buffer.from("d731ef57be09e5204f0b205b60627028", "hex");
  const common = { ciphers: "PSK", maxVersion: "TLSv1.2" } as const;

  it.each(["server", "client"])("end() in the callback of the %s waits for the handshake", async side => {
    const server = createServer({
      ...common,
      pskCallback(socket) {
        if (side === "server") socket.end();
        return psk;
      },
    });
    const accepted = new Promise<string>(resolve => {
      server.on("secureConnection", socket => (socket.resume(), resolve("secure")));
      server.on("tlsClientError", (error: NodeJS.ErrnoException) => resolve(error.code!));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = connect({
      ...common,
      port: (server.address() as AddressInfo).port,
      host: "127.0.0.1",
      checkServerIdentity: () => undefined,
      pskCallback() {
        if (side === "client") client.end();
        return { psk, identity: "me" };
      },
    });
    const connected = new Promise<string>(resolve => {
      client.on("secureConnect", () => resolve("secure"));
      client.on("error", (error: NodeJS.ErrnoException) => resolve(error.code!));
    });
    try {
      expect(await Promise.all([accepted, connected])).toEqual(["secure", "secure"]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  it.each(["pskCallback", "pskIdentityHint"])("%s is not taken from Object.prototype", async name => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const tls = require("node:tls"), net = require("node:net"), https = require("node:https");
        Object.prototype.${name} = 1;
        tls.createServer({});
        tls.createServer({ pskCallback() {} });
        new tls.TLSSocket(new net.Socket(), {}).destroy();
        const agent = new https.Agent();
        const names = [];
        agent.addRequest = (request, options) => void names.push(agent.getName(options));
        for (let i = 0; i < 2; i++) https.request({ host: "127.0.0.1", agent });
        console.log(names.length, names[0] === names[1]);`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("2 true\n");
    expect(await proc.exited).toBe(0);
  });

  async function exchange(create: (options: tls.TlsOptions) => tls.Server, clientKey: Buffer, overDuplex = false) {
    const seen: unknown[] = [];
    const server = create({
      ...common,
      pskIdentityHint: "hint",
      pskCallback(socket, identity) {
        seen.push(socket instanceof TLSSocket, identity);
        return psk;
      },
    });
    server.on("tlsClientError", () => {});
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const raw = overDuplex ? net.connect(port, "127.0.0.1") : undefined;
    const client = connect({
      ...common,
      port,
      host: "127.0.0.1",
      socket: raw && Duplex.from({ readable: raw, writable: raw }),
      checkServerIdentity: () => undefined,
      pskCallback(hint) {
        seen.push(hint);
        return { psk: clientKey, identity: "me" };
      },
    });
    try {
      await once(client, "secureConnect");
      seen.push(client.authorized, client.getCipher().name.includes("PSK"));
    } catch (error: any) {
      seen.push(error.code);
    } finally {
      client.destroy();
      raw?.destroy();
      server.close();
    }
    return seen;
  }

  it.each([
    ["tls", (options: tls.TlsOptions) => createServer(options), false],
    ["tls, client over a Duplex", (options: tls.TlsOptions) => createServer(options), true],
    ["https", (options: tls.TlsOptions) => https.createServer(options), false],
  ] as const)("connects without a certificate (%s)", async (_, create, overDuplex) => {
    expect(await exchange(create, psk, overDuplex)).toEqual(["hint", true, "me", true, true]);
  });

  it("refuses another key", async () => {
    expect(await exchange(createServer, Buffer.alloc(16, 1))).toEqual([
      "hint",
      true,
      "me",
      "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC",
    ]);
  });

  it.each([
    [true, "tlsClientError"],
    [false, { authorized: false, authorizationError: "UNABLE_TO_GET_ISSUER_CERT" }],
  ])(
    "a key does not stand in for the certificate of requestCert (rejectUnauthorized: %p)",
    async (reject, expected) => {
      const { promise, resolve } = Promise.withResolvers<unknown>();
      const server = createServer({
        ...COMMON_CERT,
        ...common,
        requestCert: true,
        rejectUnauthorized: reject,
        pskCallback: () => psk,
      });
      server.on("secureConnection", ({ authorized, authorizationError }) =>
        resolve({ authorized, authorizationError }),
      );
      server.on("tlsClientError", () => resolve("tlsClientError"));
      await once(server.listen(0, "127.0.0.1"), "listening");
      const client = connect({
        ...common,
        port: (server.address() as AddressInfo).port,
        host: "127.0.0.1",
        checkServerIdentity: () => undefined,
        pskCallback: () => ({ psk, identity: "me" }),
      }).on("error", () => {});
      try {
        expect(await promise).toEqual(expected);
      } finally {
        client.destroy();
        server.close();
      }
    },
  );
});

it.each(["TLSv1.2", "TLSv1.3"] as const)("https.Server staples what 'OCSPRequest' answers (%s)", async maxVersion => {
  const server = https.createServer(COMMON_CERT);
  server.on("OCSPRequest", (certificate, _issuer, callback) => {
    setImmediate(callback, null, certificate.subarray(0, 8));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  const client = connect({ port, host: "127.0.0.1", maxVersion, rejectUnauthorized: false, requestOCSP: true } as any);
  try {
    const [[response]] = await Promise.all([once(client, "OCSPResponse"), once(client, "secureConnect")]);
    expect(response).toEqual(client.getPeerCertificate().raw.subarray(0, 8));
  } finally {
    client.destroy();
    server.close();
  }
});

it.each([[["agent10", "ec10"]], [["ec10", "agent10"]]])(
  "'OCSPRequest' gets the issuer of the certificate among the pairs %j",
  async names => {
    const read = (name: string) => readFileSync(join(import.meta.dir, "../test/fixtures/keys", name + ".pem"));
    const server = createServer({
      key: names.map(name => read(name + "-key")),
      cert: names.map(name => read(name + "-cert")),
    });
    const request = once(server, "OCSPRequest");
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address() as AddressInfo;
    const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, requestOCSP: true } as any);
    try {
      const [certificate, issuer] = await request;
      expect(new crypto.X509Certificate(issuer).subject).toBe(new crypto.X509Certificate(certificate).issuer);
    } finally {
      client.destroy();
      server.close();
    }
  },
);

it("'resumeSession' loads what 'newSession' stored", async () => {
  const events: string[] = [];
  const stored = new Map<string, Buffer>();
  const server = createServer(
    { ...COMMON_CERT, maxVersion: "TLSv1.2", secureOptions: crypto.constants.SSL_OP_NO_TICKET },
    socket => {
      events.push(`secureConnection ${socket.isSessionReused()}`);
      socket.on("data", data => socket.end(data));
    },
  );
  server.on("newSession", (id, session, done) => {
    events.push("stored");
    stored.set(id.toString("hex"), session);
    done();
  });
  server.on("resumeSession", (id, done) => setImmediate(done, null, stored.get(id.toString("hex")) ?? null));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address() as AddressInfo;
  let session: Buffer | undefined;
  for (let i = 0; i < 2; i++) {
    const client = connect({ port, host: "127.0.0.1", maxVersion: "TLSv1.2", rejectUnauthorized: false, session });
    client.write("x");
    await once(client, "data");
    session = client.getSession()!;
    client.destroy();
  }
  server.close();
  expect(events).toEqual(["stored", "secureConnection false", "secureConnection true"]);
});

describe.concurrent.each([
  ["tls", tls],
  ["https", https],
])("%s: writes to the socket of 'connection' that the kernel does not take at once", (_, module) => {
  // Winsock takes the first few whole.
  const makeParts = () => [..."abcde"].map(fill => Buffer.alloc(6 << 20, fill));
  const total = 30 << 20;
  async function accept(options: tls.TlsOptions = cert1) {
    const server = module.createServer(options).on("tlsClientError", () => {});
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect((server.address() as AddressInfo).port, "127.0.0.1").on("error", () => {});
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    socket.on("error", () => {});
    return { server, client, socket, [Symbol.dispose]: () => void (client.destroy(), server.close()) };
  }
  function write(socket: net.Socket, parts = makeParts(), result = (error?: any) => error?.code) {
    for (const part of parts.slice(0, -1)) socket.write(part);
    return new Promise(resolve => socket.write(parts.at(-1)!, error => resolve(result(error))));
  }
  async function readAll(client: net.Socket) {
    let received = 0;
    for await (const chunk of client.iterator({ destroyOnReturn: false })) {
      if ((received += chunk.length) >= total) break;
    }
    return received;
  }

  it("arrive whole and in order, and call back in their context", async () => {
    using t = await accept();
    const storage = new AsyncLocalStorage();
    const parts = makeParts();
    const expected = Buffer.concat(parts);
    const written = storage.run("store", write, t.socket, parts, error => [error?.code, storage.getStore()]);
    structuredClone(parts[0].buffer, { transfer: [parts[0].buffer] });
    t.socket.end();
    const received = Buffer.concat(await t.client.toArray());
    expect([received.length, await written]).toEqual([total, [undefined, "store"]]);
    expect(received.equals(expected)).toBe(true);
  });

  it("can be followed by a handshake", async () => {
    using t = await accept();
    const written = write(t.socket);
    expect(await readAll(t.client)).toBe(total);
    const secure = connect({ socket: t.client, rejectUnauthorized: false });
    await Promise.all([once(secure, "secureConnect"), once(t.server, "secureConnection")]);
    secure.destroy();
    expect(await written).toBeUndefined();
  });

  it("are canceled by destroy()", async () => {
    using t = await accept();
    const written = write(t.socket);
    t.socket.destroy();
    expect(await written).toBe("ECANCELED");
  });

  it("fail after a reset", async () => {
    using t = await accept();
    const written = write(t.socket);
    t.client.resetAndDestroy();
    // By whether the poll or the next send() reports it.
    expect(await written).toBeOneOf(["ECANCELED", "EPIPE"]);
  });

  it("fail the handshake that would finish in the middle of them", async () => {
    const psk = Buffer.alloc(16, 1);
    const options = { ciphers: "PSK-AES128-CBC-SHA", maxVersion: "TLSv1.2" } as const;
    const written = Promise.withResolvers();
    using t = await accept({ ...options, pskCallback: () => (written.resolve(write(t.socket)), psk) });
    let isSecure = false;
    t.server.on("secureConnection", () => (isSecure = true));
    connect({ ...options, socket: t.client, pskCallback: () => ({ psk, identity: "a" }) }).on("error", written.reject);
    expect([await written.promise, isSecure]).toEqual(["ECANCELED", false]);
  });
});

it.concurrent.each([
  ["tls", tls],
  ["https", https],
])("%s: the socket of 'connection' keeps its byte counts after 'close'", async (_, module) => {
  const server = module.createServer(cert1);
  const accepted = once(server, "connection");
  server.on("secureConnection", socket => socket.resume().end("HTTP/1.1 200 OK\r\n\r\n"));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = connect({
    port: (server.address() as AddressInfo).port,
    host: "127.0.0.1",
    rejectUnauthorized: false,
  });
  client.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n");
  try {
    const [socket] = await accepted;
    await Promise.all([once(socket, "close"), once(client.resume(), "close")]);
    expect(socket.bytesRead).toBeGreaterThan(0);
    expect(socket.bytesWritten).toBeGreaterThan(0);
  } finally {
    client.destroy();
    server.close();
  }
});

describe("pskCallback", () => {
  type Options = Record<string, unknown>;
  type Seen = { server: string[]; client: string[] };
  type Connected = { client: TLSSocket; serverSideClosed: Promise<unknown>; close?: () => void };

  const psk = Buffer.from("d731ef57be09e5204f0b205b60627028", "hex");
  const serverDefaults = { ciphers: "PSK", maxVersion: "TLSv1.2", pskCallback: () => psk };
  const clientDefaults = {
    ciphers: "PSK",
    maxVersion: "TLSv1.2",
    checkServerIdentity: () => undefined,
    pskCallback: () => ({ psk, identity: "alice" }),
  };
  const completed = { server: ["secure"], client: ["secure", "echo ping"] };
  const serverRefused = {
    server: ["ERR_SSL_PSK_IDENTITY_NOT_FOUND"],
    client: ["ERR_SSL_TLSV1_ALERT_UNKNOWN_PSK_IDENTITY"],
  };
  const clientRefused = {
    server: ["ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE"],
    client: ["ERR_SSL_PSK_IDENTITY_NOT_FOUND"],
  };
  const noSharedCipher = { server: ["ERR_SSL_NO_SHARED_CIPHER"], client: ["ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE"] };
  const hintFailed = "ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED";
  const certificateSuite = "ECDHE-RSA-AES128-GCM-SHA256";
  const keyless = { ciphers: certificateSuite, pskCallback: undefined, rejectUnauthorized: false };
  const text = (bytes: number, fill = "a") => Buffer.alloc(bytes, fill).toString();
  const closeOf = (socket: Duplex) => new Promise(resolve => socket.once("close", resolve));

  function echo(socket: TLSSocket, seen: string[]) {
    seen.push("secure");
    socket.once("data", chunk => socket.end(`echo ${chunk}`));
  }
  function watchServer(server: Server, seen: string[]) {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    server.once("secureConnection", socket => {
      echo(socket, seen);
      socket.on("error", (error: NodeJS.ErrnoException) => seen.push(error.code!));
      resolve(closeOf(socket));
    });
    server.once("tlsClientError", (error: NodeJS.ErrnoException, socket) => {
      seen.push(error.code!);
      resolve(socket.closed || closeOf(socket));
    });
    return promise;
  }
  function wrapAsServer(transport: Duplex, options: Options, seen: string[]) {
    const socket = new TLSSocket(transport, { ...options, isServer: true });
    socket.on("secure", () => echo(socket, seen));
    socket.on("error", (error: NodeJS.ErrnoException) => seen.push(error.code!));
    return closeOf(socket);
  }
  async function listen(server: net.Server) {
    await once(server.listen(0, "127.0.0.1"), "listening");
    return { host: "127.0.0.1", port: (server.address() as AddressInfo).port };
  }
  async function tcpPair() {
    const listener = net.createServer();
    const clientSide = net.connect(await listen(listener));
    const [[serverSide]] = await Promise.all([once(listener, "connection"), once(clientSide, "connect")]);
    listener.close();
    return { clientSide, serverSide: serverSide as net.Socket };
  }

  const transports: Record<string, (server: Options, client: Options, seen: string[]) => Promise<Connected>> = {
    async "tls.createServer() and tls.connect()"(serverOptions, clientOptions, seen) {
      const server = createServer(serverOptions);
      const serverSideClosed = watchServer(server, seen);
      const client = connect({ ...clientOptions, ...(await listen(server)) });
      return { client, serverSideClosed, close: () => server.close() };
    },
    async "emit('connection') and tls.connect({ socket })"(serverOptions, clientOptions, seen) {
      const { clientSide, serverSide } = await tcpPair();
      const server = createServer(serverOptions);
      const serverSideClosed = watchServer(server, seen);
      server.emit("connection", serverSide);
      return { client: connect({ ...clientOptions, socket: clientSide }), serverSideClosed };
    },
    async "new TLSSocket() over a net.Socket"(serverOptions, clientOptions, seen) {
      const { clientSide, serverSide } = await tcpPair();
      const serverSideClosed = wrapAsServer(serverSide, serverOptions, seen);
      return { client: new TLSSocket(clientSide, clientOptions), serverSideClosed };
    },
    async "a Duplex"(serverOptions, clientOptions, seen) {
      const [clientSide, serverSide] = duplexPair();
      clientSide.on("close", () => serverSide.destroy());
      serverSide.on("close", () => clientSide.destroy());
      const serverSideClosed = wrapAsServer(serverSide, serverOptions, seen);
      return { client: connect({ ...clientOptions, socket: clientSide }), serverSideClosed };
    },
  };
  const [listening] = Object.keys(transports);

  async function finish({ client, serverSideClosed, close }: Connected, seen: Seen, onSecure?: Function) {
    client.on("secure", () => {
      if (client.destroyed) return;
      seen.client.push("secure");
      onSecure?.(client);
      client.write("ping");
    });
    client.on("data", chunk => seen.client.push(String(chunk)));
    client.on("error", (error: NodeJS.ErrnoException) => seen.client.push(error.code!));
    try {
      await Promise.all([closeOf(client), serverSideClosed]);
    } finally {
      close?.();
    }
    return seen;
  }
  /** Resolves with what each side saw once both sockets have closed. */
  async function handshake(transport: string, server: Options = {}, client: Options = {}, onSecure?: Function) {
    const seen: Seen = { server: [], client: [] };
    const connected = await transports[transport](
      { ...serverDefaults, ...server },
      { ...clientDefaults, ...client },
      seen.server,
    );
    return finish(connected, seen, onSecure);
  }

  describe.each(Object.keys(transports))("%s", transport => {
    it("completes the handshake", async () => {
      const calls: unknown[] = [];
      let session;
      const seen = await handshake(
        transport,
        {
          pskIdentityHint: "hint",
          pskCallback(this: TLSSocket, socket: TLSSocket, identity: string) {
            calls.push(["server", this === socket, socket instanceof TLSSocket, identity, arguments.length]);
            return psk;
          },
        },
        {
          pskCallback(this: TLSSocket, hint: string) {
            calls.push(["client", this instanceof TLSSocket, hint, arguments.length]);
            return { psk, identity: "alice" };
          },
        },
        (client: TLSSocket) => (session = [client.getProtocol(), client.getCipher().name, client.getPeerCertificate()]),
      );
      expect({ seen, calls, session }).toEqual({
        seen: completed,
        calls: [
          ["client", true, "hint", 1],
          ["server", true, true, "alice", 2],
        ],
        session: ["TLSv1.2", "ECDHE-PSK-CHACHA20-POLY1305", {}],
      });
    });

    it("fails with the wrong key", async () => {
      expect(await handshake(transport, { pskCallback: () => Buffer.alloc(psk.length, 1) })).toEqual({
        server: ["ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC"],
        client: ["ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC"],
      });
    });

    it.each([null, undefined])("fails if the callback returns %p", async answer => {
      expect(await handshake(transport, { pskCallback: () => answer })).toEqual(serverRefused);
      expect(await handshake(transport, {}, { pskCallback: () => answer })).toEqual(clientRefused);
    });

    it.each(["server", "client"] as const)("a throw on the %s destroys the socket with the error", async side => {
      let socket: TLSSocket | undefined;
      const throws = {
        pskCallback(this: TLSSocket) {
          socket = this;
          throw Object.assign(new Error("no key"), { code: "NO_KEY" });
        },
      };
      const seen = await handshake(transport, side === "server" ? throws : {}, side === "client" ? throws : {});
      expect(seen[side]).toEqual(["NO_KEY"]);
      expect([...seen.server, ...seen.client]).not.toContain("secure");
      expect(socket!.destroyed).toBe(true);
    });

    it.each(["server", "client"] as const)("destroy() on the %s ends the handshake", async side => {
      const calls: string[] = [];
      const seen = await handshake(
        transport,
        {
          pskCallback(socket: TLSSocket) {
            calls.push("server");
            if (side === "server") socket.destroy();
            return psk;
          },
        },
        {
          pskCallback(this: TLSSocket) {
            calls.push("client");
            if (side === "client") this.destroy();
            return { psk, identity: "alice" };
          },
        },
      );
      expect(calls).toEqual(side === "server" ? ["client", "server"] : ["client"]);
      expect([...seen.server, ...seen.client]).not.toContain("secure");
    });

    it("doesn't satisfy requestCert", async () => {
      let socket: TLSSocket | undefined;
      const rejected = await handshake(transport, {
        requestCert: true,
        rejectUnauthorized: true,
        pskCallback: (serverSide: TLSSocket) => ((socket = serverSide), psk),
      });
      // As in Node, a tls.Server reports a hang-up, and the reason is on the socket.
      const code = transport.includes("tls.connect(") ? "ECONNRESET" : "UNABLE_TO_GET_ISSUER_CERT";
      expect([rejected.server, socket!.authorizationError]).toEqual([[code], "UNABLE_TO_GET_ISSUER_CERT"]);
      expect(rejected.client).not.toContain("echo ping");

      const kept = await handshake(transport, {
        requestCert: true,
        rejectUnauthorized: false,
        pskCallback: (serverSide: TLSSocket) => ((socket = serverSide), psk),
      });
      expect([kept, socket!.authorized, socket!.authorizationError]).toEqual([
        completed,
        false,
        "UNABLE_TO_GET_ISSUER_CERT",
      ]);
    });

    it.each([undefined, "ALL:!PSK", "ALL:-PSK", "HIGH:ALL,!PSK", tls.DEFAULT_CIPHERS])(
      "no PSK suite is on with ciphers %p",
      async ciphers => {
        expect(await handshake(transport, { ciphers }, { ciphers: "ALL" })).toEqual(noSharedCipher);
        expect(await handshake(transport, { ciphers: "ALL" }, { ciphers })).toEqual(noSharedCipher);
      },
    );

    it.each([
      ["257 bytes", text(257)],
      ["258 bytes in 129 characters", text(258, "é")],
    ])("a hint of %s fails the connection", async (_, pskIdentityHint) => {
      const seen = await handshake(transport, { pskIdentityHint });
      expect(seen.server).toEqual([hintFailed]);
      expect(seen.client).not.toContain("secure");
    });

    it("takes the key before the callback's microtasks run", async () => {
      function wipedAfterReturn() {
        const copy = Buffer.from(psk);
        queueMicrotask(() => copy.fill(0));
        return copy;
      }
      expect(await handshake(transport, { pskCallback: wipedAfterReturn })).toEqual(completed);
      expect(
        await handshake(transport, {}, { pskCallback: () => ({ psk: wipedAfterReturn(), identity: "alice" }) }),
      ).toEqual(completed);
    });

    it("refuses a key whose byteLength property is not its length", async () => {
      const oversized = () => Object.defineProperty(Buffer.alloc(513, 1), "byteLength", { value: 512 });
      function detached() {
        const key = new Uint8Array(psk);
        return Object.defineProperty(key, "byteLength", { get: () => key.buffer.transfer().byteLength });
      }
      function shrunk() {
        const buffer = new ArrayBuffer(32, { maxByteLength: 32 });
        return Object.defineProperty(new Uint8Array(buffer, 16, 16), "byteLength", { get: () => buffer.resize(0) });
      }
      for (const key of [oversized, detached, shrunk]) {
        expect(await handshake(transport, { pskCallback: key })).toEqual(serverRefused);
        expect(await handshake(transport, {}, { pskCallback: () => ({ psk: key(), identity: "alice" }) })).toEqual(
          clientRefused,
        );
      }
    });

    it("a context that SNICallback selects doesn't let in a client without the key", async () => {
      const context = tls.createSecureContext({ ...COMMON_CERT, ciphers: certificateSuite });
      const server = { SNICallback: (_: string, done: Function) => done(null, context) };
      const servername = "psk.example";
      expect(await handshake(transport, server, { ...keyless, servername })).toEqual(noSharedCipher);
      expect(await handshake(transport, server, { servername })).toEqual(completed);
    });
  });

  it.each([
    "PSK-AES128-CBC-SHA",
    "PSK-AES256-CBC-SHA",
    "ECDHE-PSK-AES128-CBC-SHA",
    "ECDHE-PSK-AES256-CBC-SHA",
    "ECDHE-PSK-CHACHA20-POLY1305",
  ])("PSK selects %s", async suite => {
    for (const [server, client] of [
      [suite, "PSK"],
      ["PSK+HIGH", suite],
    ]) {
      let negotiated;
      const seen = await handshake(
        listening,
        { ciphers: server },
        { ciphers: client },
        (socket: TLSSocket) => (negotiated = socket.getCipher().name),
      );
      expect([seen, negotiated]).toEqual([completed, suite]);
    }
  });

  it.each([
    ["kPSK", true, false],
    ["kECDHEPSK", false, true],
    ["PSK:!kECDHEPSK", true, false],
    ["PSK:!ECDHE", true, true],
    ["ECDHE", false, false],
    ["EECDH", false, false],
    ["kECDHE", false, false],
    ["kEECDH", false, false],
    ["ECDH", false, false],
    ["ECDHE+AES", false, false],
    ["ECDHE:PSK", true, true],
  ])("%s selects plain PSK: %p, ECDHE-PSK: %p", async (ciphers, plain, ecdhe) => {
    expect([
      await handshake(listening, { ciphers }, { ciphers: "PSK-AES128-CBC-SHA" }),
      await handshake(listening, { ciphers }, { ciphers: "ECDHE-PSK-AES128-CBC-SHA" }),
    ]).toEqual([plain ? completed : noSharedCipher, ecdhe ? completed : noSharedCipher]);
  });

  it("the ECDHE aliases still select the certificate suites", async () => {
    for (const ciphers of ["ECDHE", "EECDH", "kECDHE", "kEECDH", "ECDH"]) {
      let negotiated;
      const seen = await handshake(
        listening,
        { ...COMMON_CERT, ciphers },
        { ca: COMMON_CERT.cert, ciphers },
        (socket: TLSSocket) => (negotiated = socket.getCipher().name),
      );
      expect([ciphers, seen, negotiated]).toEqual([ciphers, completed, expect.stringMatching(/^ECDHE-RSA-/)]);
    }
  });

  it("a hint that is too long fails a client-side new TLSSocket()", async () => {
    const seen = await handshake("new TLSSocket() over a net.Socket", {}, { pskIdentityHint: text(257) });
    expect(seen.client).toEqual([hintFailed]);
  });

  it("'connection' comes before the 'tlsClientError' of a hint that is too long", async () => {
    const events: string[] = [];
    const server = createServer({ ...serverDefaults, pskIdentityHint: text(257) } as Options);
    server.on("connection", () => events.push("connection"));
    const serverSideClosed = watchServer(server, events);
    const client = connect({ ...clientDefaults, ...(await listen(server)) } as Options);
    await finish({ client, serverSideClosed, close: () => server.close() }, { server: events, client: [] });
    expect(events).toEqual(["connection", hintFailed]);
  });

  it("a server without a callback doesn't use the hint", async () => {
    const seen = await handshake(
      listening,
      { ...COMMON_CERT, ciphers: undefined, pskCallback: undefined, pskIdentityHint: text(257) },
      { ca: COMMON_CERT.cert, ciphers: undefined },
    );
    expect(seen).toEqual(completed);
  });

  it.each([[{ isServer: true }], [{ pskIdentityHint: text(257) }], [{ pskIdentityHint: 1 }]])(
    "tls.connect() ignores a server's option (%#)",
    async options => {
      expect(await handshake(listening, {}, options)).toEqual(completed);
      expect(await handshake("a Duplex", {}, options)).toEqual(completed);
    },
  );

  it("needs a callback on both sides", async () => {
    expect(await handshake(listening, { pskCallback: undefined })).toEqual(noSharedCipher);
    expect((await handshake(listening, {}, { pskCallback: undefined })).client).toEqual([
      "ERR_SSL_NO_CIPHERS_AVAILABLE",
    ]);
  });

  it("is not called when TLS 1.3 is negotiated", async () => {
    let calls = 0;
    let protocol;
    const options = { maxVersion: "TLSv1.3", pskCallback: () => void calls++ };
    const seen = await handshake(
      listening,
      { ...options, ...COMMON_CERT },
      { ...options, ca: COMMON_CERT.cert },
      (socket: TLSSocket) => (protocol = socket.getProtocol()),
    );
    expect({ seen, protocol, calls }).toEqual({ seen: completed, protocol: "TLSv1.3", calls: 0 });
  });

  it.each(["TLSv1.1", "TLSv1"])("works on %s if both sides allow it", async version => {
    let protocol;
    const options = { minVersion: version, maxVersion: version };
    const seen = await handshake(listening, options, options, (socket: TLSSocket) => (protocol = socket.getProtocol()));
    expect({ seen, protocol }).toEqual({ seen: completed, protocol: version });
  });

  it("the client gets null if the server sends no hint", async () => {
    const hints: unknown[] = [];
    const pskCallback = (hint: unknown) => (hints.push(hint), { psk, identity: "alice" });
    for (const ciphers of ["PSK-AES128-CBC-SHA", "ECDHE-PSK-AES128-CBC-SHA"]) {
      expect(await handshake(listening, { ciphers }, { pskCallback })).toEqual(completed);
    }
    expect(hints).toEqual([null, null]);
  });

  it("the default checkServerIdentity finds no certificate to match", async () => {
    const seen = await handshake(
      listening,
      {},
      { checkServerIdentity: tls.checkServerIdentity, servername: "localhost" },
    );
    expect(seen.client).toEqual(["ERR_TLS_CERT_ALTNAME_INVALID"]);
  });

  it.each([
    ["a Uint16Array", () => new Uint16Array(new Uint8Array(psk).buffer)],
    ["a DataView at an offset", () => new DataView(new Uint8Array([0, ...psk, 0]).buffer, 1, psk.length)],
  ])("the key can be %s", async (_, key) => {
    expect(await handshake(listening, { pskCallback: key })).toEqual(completed);
    expect(await handshake(listening, { pskCallback: () => ({ psk: key() }) })).toEqual(completed);
    expect(await handshake(listening, {}, { pskCallback: () => ({ psk: key(), identity: "alice" }) })).toEqual(
      completed,
    );
  });

  it.each([
    ["empty", ""],
    ["256 bytes", text(256)],
    ["256 bytes in 128 characters", text(256, "é")],
    ["astral", "🔑"],
    ["led by a byte order mark", "﻿alice"],
  ])("an identity and a hint that are %s arrive as they were sent", async (_, name) => {
    const key = Buffer.alloc(512, 7);
    const names: unknown[] = [];
    const seen = await handshake(
      listening,
      { pskIdentityHint: name, pskCallback: (_: TLSSocket, identity: string) => (names.push(identity), key) },
      { pskCallback: (hint: string) => (names.push(hint), { psk: key, identity: name }) },
    );
    expect({ seen, names }).toEqual({ seen: completed, names: [name || null, name] });
  });

  it.each([
    ["server", "a key of 513 bytes", Buffer.alloc(513), "ERR_INVALID_ARG_VALUE"],
    ["server", "a key of 257 16-bit elements", { psk: new Uint16Array(257) }, "ERR_INVALID_ARG_VALUE"],
    ["server", "a string", "key", "ERR_INVALID_ARG_TYPE"],
    ["server", "an ArrayBuffer", new ArrayBuffer(16), "ERR_INVALID_ARG_TYPE"],
    ["server", "a promise", Promise.resolve(psk), "ERR_INVALID_ARG_TYPE"],
    ["client", "a key of 513 bytes", { psk: Buffer.alloc(513), identity: "alice" }, "ERR_INVALID_ARG_VALUE"],
    ["client", "a key of 257 16-bit elements", { psk: new Uint16Array(257), identity: "a" }, "ERR_INVALID_ARG_VALUE"],
    ["client", "an identity of 257 bytes", { psk, identity: text(257) }, "ERR_INVALID_ARG_VALUE"],
    [
      "client",
      "an identity of 258 bytes in 129 characters",
      { psk, identity: text(258, "é") },
      "ERR_INVALID_ARG_VALUE",
    ],
    ["client", "no identity", { psk }, "ERR_INVALID_ARG_TYPE"],
    ["client", "no key", { identity: "alice" }, "ERR_INVALID_ARG_TYPE"],
    ["client", "a string", "key", "ERR_INVALID_ARG_TYPE"],
  ] as const)("the %s fails if the callback returns %s", async (side, _, answer, code) => {
    const options = { pskCallback: () => answer };
    const seen = await handshake(listening, side === "server" ? options : {}, side === "client" ? options : {});
    expect(seen[side]).toEqual([code]);
    expect([...seen.server, ...seen.client]).not.toContain("secure");
  });

  it.each([
    ["server", "secret"],
    ["server", { psk: "secret" }],
    ["client", "secret"],
    ["client", { psk: "secret", identity: "alice" }],
    ["client", { psk: Buffer.alloc(513, "secret"), identity: "alice" }],
    ["server", 1234],
    ["server", 1234n],
    ["server", { psk: 1234n }],
    ["server", { psk: { __proto__: null, key: "secret" } }],
    ["server", Symbol("secret")],
    ["client", 1234n],
    ["client", { psk: 1234, identity: "alice" }],
  ] as const)("the error on the %s doesn't print the key (%#)", async (side, answer) => {
    let message;
    const options = {
      pskCallback(this: TLSSocket) {
        this.on("error", error => (message = error.message));
        return answer;
      },
    };
    await handshake(listening, side === "server" ? options : {}, side === "client" ? options : {});
    expect(message).toMatch(/Received (type \w+ \(('\.\.\.'|0n?|Symbol\(\))\)|513|\[Object: null prototype\] \{\})$/);
  });

  it("reads only psk and identity from the client's answer", async () => {
    const reads: PropertyKey[] = [];
    const answer = new Proxy({ psk, identity: "alice" }, { get: (target, key) => (reads.push(key), target[key]) });
    expect(await handshake(listening, {}, { pskCallback: () => answer })).toEqual(completed);
    expect(reads).toEqual(["psk", "identity"]);
  });

  it("a client that ran over a stream can connect again", async () => {
    const server = createServer(serverDefaults as Options, socket => socket.on("error", () => {}));
    const { host, port } = await listen(server);
    const client = new TLSSocket(net.connect(port, host), clientDefaults as Options);
    try {
      await once(client, "secure");
      await closeOf(client.destroy());
      await once(client.connect(port, host), "secure");
      expect(client.getCipher().name).toBe("ECDHE-PSK-CHACHA20-POLY1305");
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("validates the options", () => {
    const wrap = (options: Options) => new TLSSocket(duplexPair()[0], { isServer: true, ...options });
    const pskCallback = () => psk;
    for (const create of [createServer, https.createServer, http2.createSecureServer, wrap] as Function[]) {
      for (const [options, code] of [
        [{ pskCallback: "callback" }, "ERR_INVALID_ARG_TYPE"],
        [{ pskCallback, pskIdentityHint: 1 }, "ERR_INVALID_ARG_TYPE"],
      ]) {
        expect(() => create(options)).toThrow(expect.objectContaining({ code }));
      }
    }
    expect(() => connect({ socket: duplexPair()[0], pskCallback: "callback" as never })).toThrow(
      `The "pskCallback" argument must be of type function. Received type string ('...')`,
    );
    expect(() => createServer({ pskCallback: "callback" as never })).toThrow(
      'The "options.pskCallback" property must be of type function',
    );
  });

  // The identity travels in the clear, so a relay can put any bytes in its place.
  it.each([
    ["626f6221", ["bob!"]],
    ["efbfbd21", ["�!"]],
    ["ff212121", []],
    ["c0af2121", []],
    ["eda08021", []],
    ["212121e2", []],
  ])("the server asks about the identity bytes %s only if they are UTF-8", async (hex, asked) => {
    const identities: string[] = [];
    const seen: Seen = { server: [], client: [] };
    const server = createServer({
      ...serverDefaults,
      pskCallback: (_: TLSSocket, identity: string) => void identities.push(identity),
    } as Options);
    const serverSideClosed = watchServer(server, seen.server);
    const upstream = net.connect(await listen(server));
    const [socket, relay] = duplexPair();
    relay.on("data", (chunk: Buffer) => {
      const at = chunk.indexOf("00043f3f3f3f", "hex");
      if (at !== -1) chunk.write(hex, at + 2, "hex");
      upstream.write(chunk);
    });
    upstream.pipe(relay);
    socket.on("close", () => upstream.destroy());
    const client = connect({ ...clientDefaults, socket, pskCallback: () => ({ psk, identity: "????" }) } as Options);
    await finish({ client, serverSideClosed, close: () => server.close() }, seen);
    expect({ seen, identities }).toEqual({ seen: serverRefused, identities: asked });
  });

  it.each([257, 4096])("the limits hold for %d bytes if Buffer.byteLength() is replaced", async bytes => {
    const { byteLength } = Buffer;
    const tooLong = text(bytes);
    Buffer.byteLength = (value: any, encoding?: any) => (value === tooLong ? 0 : byteLength(value, encoding));
    try {
      expect(await handshake(listening, {}, { pskCallback: () => ({ psk, identity: tooLong }) })).toEqual(
        clientRefused,
      );
      expect((await handshake(listening, { pskIdentityHint: tooLong })).server).toEqual([hintFailed]);
    } finally {
      Buffer.byteLength = byteLength;
    }
  });

  // A plain PSK ClientKeyExchange holds only the identity, so a client can send it along with the ClientHello.
  it.each([
    ["no callback", ["ALPNCallback", "ERR_SSL_PSK_IDENTITY_NOT_FOUND"]],
    ["ALPNCallback", ["ALPNCallback"]],
  ])("a key exchange read before the wrap isn't answered, with destroy() in %s", async (destroyer, called) => {
    const ciphers = "PSK-AES128-CBC-SHA";
    const [socket, wire] = duplexPair();
    const client = connect({ ...clientDefaults, ciphers, socket, ALPNProtocols: ["a"] } as Options);
    const [clientHello] = await once(wire, "data");
    client.destroy();
    const flights = Buffer.concat([clientHello, Buffer.from("160303000b100000070005", "hex"), Buffer.from("alice")]);

    const { clientSide, serverSide } = await tcpPair();
    try {
      clientSide.write(flights);
      while (serverSide.readableLength < flights.length) await once(serverSide, "readable");
      const calls: string[] = [];
      const callback = (name: string, answer: unknown) =>
        function (this: TLSSocket) {
          calls.push(name);
          if (name === destroyer) this.destroy();
          return answer;
        };
      const options = {
        ...serverDefaults,
        ciphers,
        ALPNCallback: callback("ALPNCallback", "a"),
        pskCallback: callback("pskCallback", psk),
      };
      await Promise.all([wrapAsServer(serverSide, options, calls), closeOf(clientSide.resume())]);
      expect(calls).toEqual(called);
    } finally {
      clientSide.destroy();
    }
  });

  it.each(["net.Socket", "Duplex"])("destroy() on the %s under a server ends the handshake", async kind => {
    const [clientSide, serverSide] = kind === "Duplex" ? duplexPair() : Object.values(await tcpPair());
    serverSide.on("close", () => clientSide.destroy());
    const seen: Seen = { server: [], client: [] };
    const pskCallback = () => (serverSide.destroy(), psk);
    const serverSideClosed = wrapAsServer(serverSide, { ...serverDefaults, pskCallback }, seen.server);
    const client = connect({ ...clientDefaults, socket: clientSide } as Options);
    await finish({ client, serverSideClosed }, seen);
    expect(seen.server).toEqual(serverRefused.server);
    expect(seen.client).not.toContain("secure");
  });

  it.each([
    ["tls", tls],
    ["https", https],
  ])("destroy() on the socket of a %s server's 'connection' ends the handshake", async (_, module) => {
    let transport: net.Socket;
    const server = module.createServer({ ...serverDefaults, pskCallback: () => (transport.destroy(), psk) } as Options);
    const seen: Seen = { server: [], client: [] };
    const { promise: serverSideClosed, resolve } = Promise.withResolvers<unknown>();
    server.on("connection", socket => resolve(closeOf((transport = socket as net.Socket))));
    server.on("secureConnection", () => seen.server.push("secure"));
    const client = connect({ ...clientDefaults, ...(await listen(server)) } as Options);
    await finish({ client, serverSideClosed, close: () => server.close() }, seen);
    expect([...seen.server, ...seen.client]).not.toContain("secure");
  });

  it.each(["server", "client"] as const)("the %s's callback can write to another TLS socket", async side => {
    const other = createServer(COMMON_CERT);
    const writer = connect({ ...(await listen(other)), ca: COMMON_CERT.cert });
    const [[reader]] = await Promise.all([once(other, "secureConnection"), once(writer, "secureConnect")]);
    try {
      const options = {
        pskCallback() {
          writer.write("from the callback");
          return { psk, identity: "alice" };
        },
      };
      const seen = await handshake(listening, side === "server" ? options : {}, side === "client" ? options : {});
      writer.end();
      const received = (await (reader as TLSSocket).setEncoding("utf8").toArray()).join("");
      expect({ seen, received }).toEqual({ seen: completed, received: "from the callback" });
    } finally {
      writer.destroy();
      other.close();
    }
  });

  it("works with a context that SNI selects", async () => {
    let asked;
    const context = tls.createSecureContext(COMMON_CERT);
    const seen = await handshake(
      listening,
      { SNICallback: (name: string, done: Function) => done(null, ((asked = name), context)) },
      { servername: "psk.example" },
    );
    expect([seen, asked]).toEqual([completed, "psk.example"]);
  });

  it.each([
    ["tls", createServer],
    ["https", https.createServer],
    ["http2", http2.createSecureServer],
  ] as [string, Function][])("%s: addContext() doesn't let in a client without the key", async (_, create) => {
    const server: Server = create(serverDefaults);
    server.addContext("psk.example", { ...COMMON_CERT, ciphers: certificateSuite });
    const address = await listen(server);
    const outcomes: string[] = [];
    try {
      for (const options of [keyless, { ...keyless, maxVersion: undefined }, {}]) {
        const client = connect({
          ...clientDefaults,
          ...options,
          ...address,
          servername: "psk.example",
          ALPNProtocols: ["h2", "http/1.1"],
        } as Options);
        client.on("secureConnect", () => (outcomes.push("secure"), client.destroy()));
        client.on("error", (error: NodeJS.ErrnoException) => outcomes.push(error.code!));
        await closeOf(client);
      }
    } finally {
      server.close();
    }
    expect(outcomes).toEqual([...noSharedCipher.client, ...noSharedCipher.client, "secure"]);
  });

  it.each([
    ["default", undefined, "PSK", "PSK"],
    ["PSK or a certificate", `PSK:${certificateSuite}`, "PSK", "PSK"],
    ["PSK", "PSK", "PSK-AES128-CBC-SHA", "PSK-AES128-CBC-SHA"],
  ])("a context that SNI selects can narrow the ciphers (server: %s)", async (_, ofServer, ofContext, accepted) => {
    const context = tls.createSecureContext({ ...COMMON_CERT, ciphers: ofContext });
    const server = {
      ...COMMON_CERT,
      ciphers: ofServer,
      SNICallback: (_: string, done: Function) => done(null, context),
    };
    const servername = "psk.example";
    expect(await handshake(listening, server, { ...keyless, servername })).toEqual(noSharedCipher);
    expect(await handshake(listening, server, { ciphers: accepted, servername })).toEqual(completed);
    if (ofContext === "PSK") return;
    expect(await handshake(listening, server, { ciphers: "PSK-AES256-CBC-SHA", servername })).toEqual(noSharedCipher);
  });

  it("connect() doesn't ask a server's callback for a client's key", async () => {
    let calls = 0;
    const server = createServer(serverDefaults as Options);
    const { port, host } = await listen(server);
    const socket = new TLSSocket(
      undefined as any,
      {
        ...clientDefaults,
        isServer: true,
        pskCallback: () => (calls++, psk),
      } as Options,
    );
    try {
      const [error] = await once(socket.connect(port, host), "error");
      expect({ calls, code: error.code }).toEqual({ calls: 0, code: "ERR_SSL_NO_CIPHERS_AVAILABLE" });
    } finally {
      server.close();
    }
  });

  it("connect() in the middle of a handshake leaves the callback unasked", async () => {
    const ciphers = "PSK-AES128-CBC-SHA";
    const [socket, wire] = duplexPair();
    const client = connect({ ...clientDefaults, ciphers, socket, ALPNProtocols: ["a"] } as Options);
    const [clientHello] = await once(wire, "data");
    client.destroy();

    let calls = 0;
    const server = createServer({
      ...serverDefaults,
      ciphers,
      ALPNCallback(this: TLSSocket) {
        this.connect({ socket: duplexPair()[0] } as any);
        return "a";
      },
      pskCallback: () => (calls++, psk),
    } as Options);
    const raw = net.connect(await listen(server)).on("error", () => {});
    try {
      raw.write(Buffer.concat([clientHello, Buffer.from("160303000b100000070005", "hex"), Buffer.from("alice")]));
      const [error] = await once(server, "tlsClientError");
      expect({ calls, code: error.code }).toEqual({ calls: 0, code: "ERR_SSL_PSK_IDENTITY_NOT_FOUND" });
    } finally {
      raw.destroy();
      server.close();
    }
  });

  describe("sessions", () => {
    async function sessionFrom(transport: string, serverOptions: Options = {}) {
      let session: Buffer | undefined;
      const keep = (client: TLSSocket) => (session = Buffer.from(client.getSession()!));
      expect(await handshake(transport, serverOptions, {}, keep)).toEqual(completed);
      return session!;
    }

    it.each([
      ["name", true],
      ["", false],
      [undefined, false],
    ])("a server with the sessionIdContext %p resumes its own session: %p", async (sessionIdContext, resumes) => {
      let calls = 0;
      const pskCallback = () => (calls++, psk);
      const server = createServer({ ...serverDefaults, sessionIdContext, pskCallback } as Options);
      const address = await listen(server);
      const reused: boolean[] = [];
      let session: Buffer | undefined;
      try {
        for (let i = 0; i < 2; i++) {
          const seen: Seen = { server: [], client: [] };
          const serverSideClosed = watchServer(server, seen.server);
          const client = connect({ ...clientDefaults, ...address, session } as Options);
          await finish({ client, serverSideClosed }, seen, () => {
            reused.push(client.isSessionReused());
            session = Buffer.from(client.getSession()!);
          });
          expect([seen, client.authorized]).toEqual([completed, true]);
          server.removeAllListeners("tlsClientError");
        }
        expect({ reused, calls }).toEqual({ reused: [false, resumes], calls: resumes ? 1 : 2 });
      } finally {
        server.close();
      }
    });

    it.each(Object.keys(transports))("another server with the same options doesn't: %s", async transport => {
      const named = { sessionIdContext: "name" };
      const session = await sessionFrom(transport, named);
      expect(await handshake(transport, { ...named, pskCallback: () => null }, { session })).toEqual(serverRefused);
    });

    const ticketKeys = Buffer.alloc(48, 9);
    const wraps = ["new TLSSocket() over a net.Socket", "a Duplex"];

    // CVE-2026-143937
    it.each(wraps)("another socket with the same secureContext doesn't: %s", async transport => {
      const secureContext = tls.createSecureContext(serverDefaults as Options);
      const session = await sessionFrom(transport, { secureContext });
      expect(await handshake(transport, { secureContext, pskCallback: () => null }, { session })).toEqual(
        serverRefused,
      );
    });

    it.each(wraps)("a socket with no sessionIdContext takes no ticket that another issued: %s", async transport => {
      const versions = { ciphers: certificateSuite, maxVersion: undefined };
      const secureContext = tls.createSecureContext({ key: cert1.key, cert: cert1.cert, ...versions });
      const reused: boolean[] = [];
      for (const maxVersion of ["TLSv1.2", "TLSv1.3"]) {
        const client = { ...keyless, maxVersion };
        let session: Buffer | undefined;
        const keep = (socket: TLSSocket) => socket.once("data", () => (session = Buffer.from(socket.getSession()!)));
        await handshake(transport, { secureContext, pskCallback: undefined }, client, keep);
        for (const pskCallback of [undefined, () => psk]) {
          const note = (socket: TLSSocket) => reused.push(socket.isSessionReused());
          expect(await handshake(transport, { secureContext, pskCallback }, { ...client, session }, note)).toEqual(
            completed,
          );
        }
      }
      expect(reused).toEqual([true, false, true, false]);
    });

    it.each(Object.keys(transports))("another server with the same ticketKeys doesn't: %s", async transport => {
      const session = await sessionFrom(transport, { ticketKeys });
      expect(await handshake(transport, { ticketKeys, pskCallback: () => null }, { session })).toEqual(serverRefused);
    });

    describe.each(Object.keys(transports))("with the same sessionIdContext: %s", transport => {
      const shared = { ticketKeys, sessionIdContext: "shared" };
      const oneContext = tls.createSecureContext(serverDefaults as Options);

      const sameForAll = { SNICallback: (_: string, done: Function) => setImmediate(done, null, oneContext) };

      it.each<[string | undefined, string | undefined, boolean, Options]>([
        [undefined, undefined, true, {}],
        ["a.example", "a.example", true, {}],
        ["a.example", "b.example", false, {}],
        ["a.example", undefined, false, {}],
        [undefined, "a.example", false, {}],
        ["a.example", "a.example", true, sameForAll],
        ["a.example", "b.example", false, sameForAll],
      ])("a session for %p, offered for %p, resumes: %p (%#)", async (issuedFor, offeredFor, resumes, options) => {
        const names: unknown[] = [];
        const server = (answer: Buffer | null) => ({
          ...shared,
          ...options,
          pskCallback: (socket: TLSSocket) => (names.push(socket.servername), answer),
        });
        let session: Buffer | undefined;
        const keep = (client: TLSSocket) => (session = Buffer.from(client.getSession()!));
        expect(await handshake(transport, server(psk), { servername: issuedFor }, keep)).toEqual(completed);
        expect({ seen: await handshake(transport, server(null), { servername: offeredFor, session }), names }).toEqual(
          resumes ? { seen: completed, names: [issuedFor] } : { seen: serverRefused, names: [issuedFor, offeredFor] },
        );
      });
    });

    it.each([[["a.example", "b.example"]], [["*.example"]]])(
      "a session doesn't resume for another name with addContext() for %p",
      async patterns => {
        const names: unknown[] = [];
        const server = createServer({
          ...serverDefaults,
          sessionIdContext: "name",
          pskCallback: (socket: TLSSocket) => (names.push(socket.servername), names.length === 1 ? psk : null),
        } as Options);
        for (const pattern of patterns) server.addContext(pattern, serverDefaults as Options);
        const address = await listen(server);
        const outcomes: Seen[] = [];
        let session: Buffer | undefined;
        try {
          for (const servername of ["a.example", "a.example", "b.example"]) {
            const seen: Seen = { server: [], client: [] };
            const serverSideClosed = watchServer(server, seen.server);
            const client = connect({ ...clientDefaults, ...address, servername, session } as Options);
            const keep = () => (session = Buffer.from(client.getSession()!));
            outcomes.push(await finish({ client, serverSideClosed }, seen, keep));
            server.removeAllListeners("tlsClientError");
          }
          expect({ outcomes, names }).toEqual({
            outcomes: [completed, completed, serverRefused],
            names: ["a.example", "b.example"],
          });
        } finally {
          server.close();
        }
      },
    );

    it("a tls.Server doesn't share the SecureContext that setSecureContext() is given", async () => {
      const secureContext = tls.createSecureContext({ ...serverDefaults, sessionIdContext: "shared" } as Options);
      const session = await sessionFrom("a Duplex", { secureContext });

      const seen: Seen = { server: [], client: [] };
      const server = createServer({ pskCallback: () => null });
      server.setSecureContext(secureContext as never);
      const serverSideClosed = watchServer(server, seen.server);
      const { clientSide, serverSide } = await tcpPair();
      server.emit("connection", serverSide);
      const client = connect({ ...clientDefaults, socket: clientSide, session } as Options);
      expect(await finish({ client, serverSideClosed }, seen)).toEqual(noSharedCipher);
    });

    describe("by session ID", () => {
      type Store = Map<string, Buffer>;
      const refused = serverRefused.client[0];
      const ignore = () => {};
      const withoutTickets = { sessionIdContext: "shared", secureOptions: crypto.constants.SSL_OP_NO_TICKET };

      // Each answers with the emitter of 'newSession' and 'resumeSession' and with what listens.
      const servers: Record<string, (options: Options) => [EventEmitter, net.Server]> = {
        "tls.Server": options => twice(createServer(options)),
        "https.Server": options => twice(https.createServer(options)),
        "Http2SecureServer": options => twice(http2.createSecureServer(options)),
        "tls.Server and emit('connection')": options => behind(createServer(options)),
        "https.Server and emit('connection')": options => behind(https.createServer(options)),
        "new TLSSocket()"(options) {
          const server = new EventEmitter();
          const wrap = (raw: net.Socket) => new TLSSocket(raw, { ...options, isServer: true, server } as Options);
          return [server, net.createServer(raw => wrap(raw).on("error", ignore))];
        },
      };
      const twice = (server: net.Server): [EventEmitter, net.Server] => [server, server];
      const behind = (server: EventEmitter): [EventEmitter, net.Server] => [
        server,
        net.createServer(raw => server.emit("connection", raw)),
      ];

      async function serve(kind: string, options: Options, store: Store, events: string[]) {
        const [server, listener] = servers[kind]({ ...serverDefaults, ...options });
        server.on("secureConnection", socket => socket.on("error", ignore));
        server.on("newSession", (id, session, done) => {
          events.push("newSession");
          store.set(id.toString("hex"), session);
          done();
        });
        server.on("resumeSession", (id, done) => {
          const session = store.get(id.toString("hex"));
          events.push(`resumeSession ${session ? "hit" : "miss"}`);
          setImmediate(done, null, session ?? null);
        });
        return { server, address: await listen(listener), [Symbol.dispose]: () => void listener.close() };
      }
      async function visit(address: Options, options: Options = {}) {
        const client = connect({ ...clientDefaults, ALPNProtocols: ["h2", "http/1.1"], ...address, ...options });
        try {
          await once(client, "secureConnect");
          return { outcome: client.isSessionReused() ? "resumed" : "full", session: Buffer.from(client.getSession()!) };
        } catch (error) {
          return { outcome: (error as NodeJS.ErrnoException).code };
        } finally {
          client.destroy();
        }
      }

      describe.each(Object.keys(servers))("%s", kind => {
        it("without a sessionIdContext, the session that 'resumeSession' loads doesn't skip the callback", async () => {
          const events: string[] = [];
          const store: Store = new Map();
          const answering = (key: Buffer | null) => ({ pskCallback: () => (events.push("pskCallback"), key) });
          using issuer = await serve(kind, answering(psk), store, events);
          using other = await serve(kind, answering(null), store, events);
          const { outcome, session } = await visit(issuer.address);
          const outcomes = [outcome];
          for (const { address } of [other, issuer]) outcomes.push((await visit(address, { session })).outcome);
          expect({ outcomes, events }).toEqual({
            outcomes: ["full", refused, "full"],
            events: [
              ...["pskCallback", "newSession"],
              ...["resumeSession hit", "pskCallback"],
              ...["resumeSession hit", "pskCallback", "newSession"],
            ],
          });
        });

        it("with a sessionIdContext, a session resumes only for the server name it was issued for", async () => {
          const names: unknown[] = [];
          const pskCallback = (socket: TLSSocket) => (names.push(socket.servername) === 1 ? psk : null);
          using served = await serve(kind, { ...withoutTickets, pskCallback }, new Map(), []);
          const { outcome, session } = await visit(served.address, { servername: "a.example" });
          const outcomes = [outcome];
          for (const servername of ["a.example", "b.example", undefined]) {
            outcomes.push((await visit(served.address, { servername, session })).outcome);
          }
          expect({ outcomes, names }).toEqual({
            outcomes: ["full", "resumed", refused, refused],
            names: ["a.example", "b.example", undefined],
          });
        });
      });

      it("a socket with no sessionIdContext shares no session with one that has no callback", async () => {
        const secureContext = tls.createSecureContext({
          key: cert1.key,
          cert: cert1.cert,
          maxVersion: "TLSv1.2",
          secureOptions: crypto.constants.SSL_OP_NO_TICKET,
        });
        const store: Store = new Map();
        using plain = await serve("new TLSSocket()", { secureContext, pskCallback: undefined }, store, []);
        using keyed = await serve("new TLSSocket()", { secureContext }, store, []);
        const outcomes: unknown[] = [];
        for (const from of [plain, keyed]) {
          const { session } = await visit(from.address, keyless);
          for (const to of [plain, keyed]) outcomes.push((await visit(to.address, { ...keyless, session })).outcome);
        }
        expect(outcomes).toEqual(["resumed", "full", "full", "full"]);
      });

      describe.each([
        ["an ID", withoutTickets],
        ["a ticket", { sessionIdContext: "shared", ticketKeys }],
      ])("the name of a session with %s", (_, named) => {
        const oneContext = tls.createSecureContext(serverDefaults as Options);
        const SNICallback = (_: string, done: Function) => setImmediate(done, null, oneContext);
        function ALPNCallback(this: TLSSocket) {
          this.setKeyCert({ key: cert1.key, cert: cert1.cert });
          return "h2";
        }
        const staple = (server: Server) => server.on("OCSPRequest", (_cert, _issuer, done) => setImmediate(done, null));

        it.each<[string, Options, (server: Server) => unknown]>([
          ["an SNICallback", { SNICallback }, ignore],
          ["addContext()", {}, server => server.addContext("*.example", serverDefaults as Options)],
          ["setKeyCert()", { ALPNCallback }, ignore],
          ["'OCSPRequest'", {}, staple],
          ["an SNICallback and 'OCSPRequest'", { SNICallback }, staple],
          ["setSecureContext()", {}, server => server.setSecureContext({ ...serverDefaults, ...named } as Options)],
        ])("outlasts %s", async (_, options, prepare) => {
          const names: unknown[] = [];
          const pskCallback = (socket: TLSSocket) => (names.push(socket.servername) === 1 ? psk : null);
          using served = await serve("tls.Server", { ...named, ...options, pskCallback }, new Map(), []);
          prepare(served.server as Server);
          const { outcome, session } = await visit(served.address, { servername: "a.example", requestOCSP: true });
          const outcomes = [outcome];
          // Without `requestOCSP` the handshake is suspended less often than the one that issued the session.
          for (const requestOCSP of [true, false]) {
            for (const servername of ["a.example", "b.example"]) {
              outcomes.push((await visit(served.address, { servername, session, requestOCSP })).outcome);
            }
          }
          expect({ outcomes, names }).toEqual({
            outcomes: ["full", "resumed", refused, "resumed", refused],
            names: ["a.example", "b.example", "b.example"],
          });
        });
      });

      it.each(["tls.Server", "https.Server", "Http2SecureServer"])(
        "%s: setSecureContext() without a sessionIdContext turns resumption off",
        async kind => {
          using served = await serve(kind, withoutTickets, new Map(), []);
          (served.server as Server).setSecureContext(serverDefaults as Options);
          const { outcome, session } = await visit(served.address);
          expect([outcome, (await visit(served.address, { session })).outcome]).toEqual(["full", "full"]);
        },
      );
    });
  });

  it.concurrent.each(["tls", "https"])("%s.createServer() accepts with one on Object.prototype", async module => {
    const script = `
      const server = ${module}.createServer(${JSON.stringify({ key: cert1.key, cert: cert1.cert })});
      server.listen(0, "127.0.0.1", () => {
        const client = tls.connect({ host: "127.0.0.1", port: server.address().port, rejectUnauthorized: false });
        Object.prototype.pskCallback = "polluted";
        client.on("secureConnect", () => (console.log("secure"), client.destroy()));
        client.on("error", error => console.log(error.code));
        client.on("close", () => server.close());
      });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "secure\n", stderr: "", exitCode: 0 });
  });

  it.concurrent.skipIf(!nodeExe()).each([
    ["TLSv1.2", "PSK-AES128-CBC-SHA"],
    ["TLSv1.2", "ECDHE-PSK-CHACHA20-POLY1305"],
    ["TLSv1.1", "PSK-AES128-CBC-SHA:@SECLEVEL=0"],
  ])("an OpenSSL client that offers %s and %s", async (version, ciphers) => {
    const identities: string[] = [];
    const server = createServer({
      ...serverDefaults,
      minVersion: "TLSv1",
      pskIdentityHint: "hint",
      pskCallback: (_: TLSSocket, identity: string) => (identities.push(identity), psk),
    } as Options);
    watchServer(server, []);
    const options = { ...(await listen(server)), ciphers, minVersion: version, maxVersion: version };
    const script = `
      const client = tls.connect({
        ...${JSON.stringify(options)},
        checkServerIdentity() {},
        pskCallback(hint) {
          console.log(hint);
          return { psk: Buffer.from("${psk.toString("hex")}", "hex"), identity: "alice" };
        },
      }, () => client.write("ping"));
      client.on("data", chunk => console.log(String(chunk)));
      client.on("error", error => console.log(error.code));
    `;
    try {
      await using proc = Bun.spawn({ cmd: [nodeExe()!, "-e", script], env: bunEnv, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, identities, exitCode }).toEqual({
        stdout: "hint\necho ping\n",
        stderr: "",
        identities: ["alice"],
        exitCode: 0,
      });
    } finally {
      server.close();
    }
  });
});

it.concurrent.each([
  ["tls", "a replaced listener", tls],
  ["https", "a replaced listener", https],
  ["tls", "an own emit()", tls],
  ["https", "an own emit()", https],
])("%s: %s gets the net.Socket of 'connection'", async (_, how, module) => {
  const server = module.createServer(cert1);
  const seen = Promise.withResolvers<net.Socket>();
  if (how === "an own emit()") {
    const { emit } = server;
    server.emit = function (event, ...args) {
      if (event === "connection") seen.resolve(args[0]);
      return emit.call(this, event, ...args);
    };
  } else {
    const [own] = server.listeners("connection");
    server.removeAllListeners("connection").on("connection", function (this: Server, socket) {
      seen.resolve(socket);
      own.call(this, socket);
    });
  }
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = connect({
    port: (server.address() as AddressInfo).port,
    host: "127.0.0.1",
    rejectUnauthorized: false,
  });
  try {
    const [socket] = await Promise.all([seen.promise, once(client, "secureConnect"), once(server, "secureConnection")]);
    expect(socket).toBeInstanceOf(net.Socket);
    expect(socket).not.toBeInstanceOf(TLSSocket);
  } finally {
    client.destroy();
    server.close();
  }
});

describe("a server that asks for a certificate", () => {
  const pem = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name + ".pem"), "utf8");
  const trusted = { key: pem("agent1-key"), cert: pem("agent1-cert") };
  const untrusted = { key: pem("agent2-key"), cert: pem("agent2-cert") };
  const identity = { ...trusted, ca: pem("ca1-cert") };

  const refuses = { anonymous: "refused", trusted: "authorized", untrusted: "refused" };
  const asks = {
    anonymous: "UNABLE_TO_GET_ISSUER_CERT",
    trusted: "authorized",
    untrusted: "DEPTH_ZERO_SELF_SIGNED_CERT",
  };
  const doesNotAsk = { anonymous: "not asked", trusted: "not asked", untrusted: "not asked" };

  /** What the server makes of one client, and the last session that the client got. */
  async function attempt(server: any, port: number, options: tls.ConnectionOptions) {
    let result = "refused";
    let session: Buffer | undefined;
    const onSecure = (socket: TLSSocket) => {
      result = socket.authorized ? "authorized" : String(socket.authorizationError ?? "not asked");
      socket.on("error", () => {}).end();
    };
    server.prependListener("secureConnection", onSecure);
    const client = connect({
      port,
      host: "127.0.0.1",
      rejectUnauthorized: false,
      ALPNProtocols: ["h2", "http/1.1"],
      ...options,
    });
    client.on("session", got => (session = got)).resume();
    await new Promise(resolve => client.on("error", () => {}).on("close", resolve));
    server.off("secureConnection", onSecure);
    return { result, session };
  }

  async function outcomes(server: any, port: number, options?: tls.ConnectionOptions) {
    return {
      anonymous: (await attempt(server, port, { ...options })).result,
      trusted: (await attempt(server, port, { ...options, ...trusted })).result,
      untrusted: (await attempt(server, port, { ...options, ...untrusted })).result,
    };
  }

  async function listening(front: any, options?: object) {
    await once(front.listen({ port: 0, host: "127.0.0.1", ...options }), "listening");
    return { port: front.address().port as number, [Symbol.dispose]: () => void front.close() };
  }

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/tls/wrap.js#L1259-L1272
  describe.each([
    ["tls.createServer", createServer],
    ["https.createServer", https.createServer],
    ["http2.createSecureServer", http2.createSecureServer],
  ] as [string, (options: object) => any][])("because requestCert is assigned to %s()", (name, create) => {
    describe.each(["before listen()", "after listen()", "with a listener", "for emit('connection')"])("%s", when => {
      it.each([
        [{}, { requestCert: true }, refuses],
        [{}, { requestCert: 1 }, refuses],
        [{}, { requestCert: true, rejectUnauthorized: false }, asks],
        [{}, { requestCert: true, rejectUnauthorized: undefined }, asks],
        [{ rejectUnauthorized: false }, { requestCert: true }, asks],
        [{ rejectUnauthorized: false }, { requestCert: true, rejectUnauthorized: 1 }, refuses],
        [{ requestCert: true, rejectUnauthorized: false }, { rejectUnauthorized: true }, refuses],
        [{}, { requestCert: false }, doesNotAsk],
        // Node lowers what the server was built with.
        [{ requestCert: true }, { requestCert: false }, refuses],
        [{ requestCert: true }, { requestCert: true, rejectUnauthorized: false }, refuses],
      ])("%j, then %j", async (options, assigned, expected) => {
        const server = create({ ...identity, ...options });
        if (when === "with a listener") server.on("connection", () => {});
        if (when === "before listen()") Object.assign(server, assigned);
        using front = await listening(
          when === "for emit('connection')" ? net.createServer(socket => server.emit("connection", socket)) : server,
        );
        if (when !== "before listen()") Object.assign(server, assigned);
        expect(await outcomes(server, front.port)).toEqual(expected);
      });
    });

    it("by a 'connection' listener in front, for that connection", async () => {
      const server = create(identity);
      const policies = [true, false, true, true, false];
      let count = 0;
      server.prependListener("connection", () => (server.requestCert = policies[count++]));
      using front = await listening(server);
      for (const requestCert of policies) {
        expect((await attempt(server, front.port, {})).result).toBe(requestCert ? "refused" : "not asked");
      }
    });

    it("when its own 'connection' listener is called later", async () => {
      const server = Object.assign(create(identity), { requestCert: true });
      const [own] = server.listeners("connection");
      server.removeAllListeners("connection");
      server.on("connection", (socket: net.Socket) => setImmediate(() => own.call(server, socket)));
      using front = await listening(server);
      expect(await outcomes(server, front.port)).toEqual(refuses);
    });

    it("with another context", async () => {
      const server = create(identity);
      using front = await listening(server);
      server.requestCert = true;
      server.setSecureContext(identity);
      server.addContext("a.example", identity);
      expect(await outcomes(server, front.port)).toEqual(refuses);
      expect(await outcomes(server, front.port, { servername: "a.example" })).toEqual(refuses);
    });

    it.each(["TLSv1.2", "TLSv1.3"] as const)("after a session of %s was made", async maxVersion => {
      const server = create(identity);
      using front = await listening(server);
      const { session } = await attempt(server, front.port, { maxVersion });
      expect(session).toBeInstanceOf(Buffer);
      server.requestCert = true;
      expect((await attempt(server, front.port, { maxVersion, session })).result).toBe("refused");
    });

    it("whatever a 'connection' listener in front puts on the socket", async () => {
      const server = Object.assign(create(identity), { requestCert: true });
      server.prependListener("connection", (socket: any) => (socket.encrypted = true));
      using front = await listening(server);
      expect(await outcomes(server, front.port)).toEqual(refuses);
    });

    it("and a socket that refuses unauthorized clients goes on refusing them", async () => {
      const server = create({ ...identity, requestCert: true });
      Object.assign(server, { _requestCert: undefined, requestCert: true, rejectUnauthorized: false });
      using front = await listening(server);
      expect(await outcomes(server, front.port)).toEqual(refuses);
    });

    // The listener's context trusts the untrusted client. The server's, which Node verifies against, does not.
    describe.each([
      ["_sharedCreds is assigned", (server: any) => (server._sharedCreds = tls.createSecureContext(identity))],
      [
        "the context changes after the connection was accepted",
        (server: any) => server.prependOnceListener("connection", () => server.setSecureContext(identity)),
      ],
    ])("when %s", (_, change) => {
      it.each([
        ["refused", untrusted],
        ["authorized", trusted],
      ])("the server's context decides who is %s", async (expected, client) => {
        const server = create({ ...identity, ca: untrusted.cert });
        change(Object.assign(server, { requestCert: true }));
        using front = await listening(server);
        expect((await attempt(server, front.port, { ...client, servername: "localhost" })).result).toBe(expected);
      });
    });

    it("and the client is refused if the socket cannot take the server's context", async () => {
      const server = create({ ...identity, ca: untrusted.cert });
      Object.assign(server, { requestCert: true, _sharedCreds: tls.createSecureContext({ ca: identity.ca }) });
      using front = await listening(server);
      const error = once(server, "tlsClientError");
      expect((await attempt(server, front.port, untrusted)).result).toBe("refused");
      expect((await error)[0].code).toBe("ERR_INVALID_STATE");
    });

    it("when only its SNICallback has a certificate", async () => {
      const context = tls.createSecureContext(identity);
      const server = create({ SNICallback: (_: string, done: Function) => done(null, context) });
      using front = await listening(Object.assign(server, { requestCert: true }));
      expect(await outcomes(server, front.port, { servername: "a.example" })).toEqual(refuses);
    });

    it("when it has no 'connection' listener", async () => {
      const server = Object.assign(create(identity), { requestCert: true }).removeAllListeners("connection");
      using front = await listening(server);
      expect(await outcomes(server, front.port)).toEqual(refuses);
    });

    it("over the values that its options gave it", () => {
      const servers = [create(identity), create({ ...identity, requestCert: true, rejectUnauthorized: false })];
      expect(servers.map(server => [server.requestCert, server.rejectUnauthorized])).toEqual([
        [false, true],
        [true, false],
      ]);
    });

    it("as a getter, which lets no client in if it throws", async () => {
      const script = `
        process.on("uncaughtException", error => console.log(error.message));
        const server = ${name}(${JSON.stringify(identity)});
        Object.defineProperty(server, "requestCert", { get() { throw new Error("thrown"); } });
        server.on("secureConnection", socket => (console.log("served"), socket.destroy()));
        server.listen(0, "127.0.0.1", () => {
          const client = tls.connect({ host: "127.0.0.1", port: server.address().port, rejectUnauthorized: false });
          client.on("error", () => {}).on("close", () => server.close()).resume();
        });
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "thrown\n", stderr: "", exitCode: 0 });
    });
  });

  const serve = (options?: object) => https.createServer({ ...identity, ...options }, respond);
  function respond(req: any, res: any) {
    res.end(req.socket.getPeerCertificate().subject?.CN ?? "anonymous");
  }
  /** The names of the clients that get a response. A listener of listen({ tls }) refuses the others after 'secureConnection'. */
  async function admitted(port: number, clients: object[] = [{}, trusted, untrusted]) {
    const names: string[] = [];
    for (const client of clients) {
      const tls = { rejectUnauthorized: false, ...client };
      const response = await fetch(`https://127.0.0.1:${port}`, { tls, keepalive: false }).catch(() => {});
      if (response) names.push(await response.text());
    }
    return names;
  }

  it("because requestCert is assigned, with the `ca` of listen({ tls })", async () => {
    const server = Object.assign(serve(), { requestCert: true });
    using front = await listening(server, { tls: { ...trusted, ca: untrusted.cert } });
    expect(() => server.setSecureContext(trusted)).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" }));
    expect(await admitted(front.port)).toEqual(["agent2"]);
  });

  it.each([{}, { requestCert: true, rejectUnauthorized: false }])(
    "because requestCert is assigned, and lets nobody in if listen({ tls: %j }) has no `ca`",
    async options => {
      const server = Object.assign(serve(), { requestCert: true });
      using front = await listening(server, { tls: { ...trusted, ...options } });
      const error = once(server, "tlsClientError");
      expect((await attempt(server, front.port, trusted)).result).toBe("refused");
      expect((await error)[0].code).toBe("ERR_INVALID_STATE");
    },
  );

  it("has the `ca` that a cluster worker sets while it waits for its address", async () => {
    using dir = tempDir("tls-cluster-ca", {
      "worker.cjs": `
        const options = ${JSON.stringify({ ...trusted, ca: untrusted.cert, requestCert: true })};
        const server = require("node:https").createServer(options, ${respond});
        server.listen(0, "127.0.0.1", () => process.send(server.address().port));
        server.setSecureContext(${JSON.stringify(identity)});
      `,
    });
    const settings = cluster.settings;
    cluster.setupPrimary({ exec: join(String(dir), "worker.cjs"), execArgv: [] });
    const worker = cluster.fork(bunEnv);
    (cluster as any).settings = settings;
    const exited = once(worker, "exit");
    try {
      const [port] = await Promise.race([
        once(worker, "message"),
        exited.then(([code]) => Promise.reject(new Error(`worker exited with ${code}`))),
      ]);
      expect(await admitted(port)).toEqual(["agent1"]);
    } finally {
      worker.kill();
      await exited;
    }
  });

  describe("because of listen({ tls }), whatever is assigned to the server,", () => {
    const refusing = { tls: { ...identity, requestCert: true } };
    const onlyAsks = { requestCert: true, rejectUnauthorized: false };

    it("when its constructor is called again", async () => {
      const server = Object.assign(serve(), onlyAsks);
      using front = await listening(server, refusing);
      (https.Server as any).call(server, identity);
      expect(await admitted(front.port)).toEqual(["agent1"]);
    });

    it("when tls.Server is called on it too", async () => {
      const server = Object.create(https.Server.prototype);
      (tls.Server as any).call(server, identity);
      (https.Server as any).call(server, identity, respond);
      using front = await listening(Object.assign(server, onlyAsks), refusing);
      expect(await admitted(front.port)).toEqual(["agent1"]);
    });
  });

  describe("because of listen({ tls }), after setSecureContext()", () => {
    const refusing = { requestCert: true };
    const onlyAsks = { requestCert: true, rejectUnauthorized: false };
    const all = ["anonymous", "agent1", "agent2"];
    async function handshake(port: number, options?: tls.ConnectionOptions) {
      const client = connect({ port, host: "127.0.0.1", rejectUnauthorized: false, ...trusted, ...options });
      try {
        await once(client, "secureConnect");
        return client.getPeerCertificate().subject.CN;
      } catch (error: any) {
        return error.code;
      } finally {
        client.destroy();
      }
    }

    it.each([
      [{}, refusing, ["agent1"], ["agent2"]],
      [onlyAsks, refusing, ["agent1"], ["agent2"]],
      [refusing, refusing, ["agent1"], ["agent2"]],
      [refusing, onlyAsks, ["agent1"], ["agent2"]],
      [{}, onlyAsks, all, all],
      [onlyAsks, onlyAsks, all, all],
    ])(
      "has the new certificate and `ca`, built with %j and listening with %j",
      async (options, mode, before, after) => {
        const server = serve(options);
        using front = await listening(server, { tls: { ...identity, ...mode } });
        expect([await handshake(front.port), await admitted(front.port)]).toEqual(["agent1", before]);
        for (let i = 0; i < 2; i++) {
          server.setSecureContext({ ...untrusted, ca: untrusted.cert });
          expect([await handshake(front.port), await admitted(front.port)]).toEqual(["agent2", after]);
        }
      },
    );

    it("takes the CA of a pfx", async () => {
      const keys = (name: string) => readFileSync(join(import.meta.dir, "../test/fixtures/keys", name), "latin1");
      const server = serve();
      using front = await listening(server, { tls: { ...trusted, ca: untrusted.cert, ...refusing } });
      server.setSecureContext(Object.create({ pfx: Buffer.from(keys("agent1.pfx"), "latin1"), passphrase: "sample" }));
      const client = { key: keys("agent1-key.pem"), cert: keys("agent1-cert.pem") };
      expect(await admitted(front.port, [{}, client, untrusted])).toEqual(["agent1"]);
    });

    it("needs no `ca` if listen() had none", async () => {
      const server = serve();
      using front = await listening(server, { tls: { ...trusted, ...onlyAsks } });
      server.setSecureContext(untrusted);
      expect([await handshake(front.port), await admitted(front.port)]).toEqual(["agent2", all]);
    });

    it("has the new certificate and `ca` under the serverName of listen(), unless addContext() took it", async () => {
      const server = serve(refusing);
      const name = { servername: "a.example" };
      using front = await listening(server, { tls: { ...identity, ...refusing, serverName: name.servername } });
      const next = { ...untrusted, ca: untrusted.cert };
      server.setSecureContext(next);
      expect(await outcomes(server, front.port, name)).toEqual({
        ...refuses,
        trusted: "refused",
        untrusted: "authorized",
      });
      server.addContext(name.servername, identity);
      server.setSecureContext(next);
      expect(await outcomes(server, front.port, name)).toEqual(refuses);
    });

    it("has the other new options", async () => {
      const server = serve();
      using front = await listening(server, { tls: { ...identity, ...refusing } });
      const ticketKeys = Buffer.alloc(48, 7);
      server.setSecureContext({ ...identity, minVersion: "TLSv1.3", ticketKeys });
      expect(await handshake(front.port, { maxVersion: "TLSv1.2" })).toBe("ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION");
      expect(server.getTicketKeys()).toEqual(ticketKeys);
      expect(await admitted(front.port)).toEqual(["agent1"]);
    });

    it("does not read the options of listen() again", async () => {
      const server = serve();
      const options = { ...trusted, ca: [identity.ca], ...refusing };
      using front = await listening(server, { tls: options });
      options.ca.push(untrusted.cert);
      options.requestCert = false;
      server.setSecureContext(identity);
      expect(await admitted(front.port)).toEqual(["agent1"]);
    });

    describe.each([refusing, onlyAsks])("listening with %j", mode => {
      it.each([
        ["no `ca`", () => untrusted],
        ["an empty `ca`", () => ({ ...untrusted, ca: "" })],
        ["a SecureContext", () => tls.createSecureContext({ ...untrusted, ca: untrusted.cert })],
      ])("throws and changes nothing if it is given %s", async (_, options) => {
        const server: any = serve();
        using front = await listening(server, { tls: { ...identity, ...mode } });
        const { _sharedCreds } = server;
        expect(() => server.setSecureContext(options())).toThrow(
          expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE", message: expect.stringContaining("options.ca") }),
        );
        expect(server._sharedCreds).toBe(_sharedCreds);
        expect(await handshake(front.port)).toBe("agent1");
        expect(await admitted(front.port)).toEqual(mode === refusing ? ["agent1"] : all);
      });
    });

    it.each([
      [{}, {}, ["anonymous", "anonymous", "anonymous"]],
      [onlyAsks, {}, all],
      [refusing, {}, ["agent2"]],
      [{}, refusing, ["agent2"]],
    ])("has the server's own checks on the next listener, built with %j and given %j", async (options, set, names) => {
      const server = serve(options);
      const ticketKeys = Buffer.alloc(48, 7);
      {
        using _ = await listening(server, { tls: { ...identity, ...refusing } });
        server.setSecureContext({ ...untrusted, ca: untrusted.cert, ticketKeys: Buffer.alloc(48, 1) });
        server.setTicketKeys(ticketKeys);
      }
      using front = await listening(Object.assign(server, set));
      expect([await handshake(front.port), await admitted(front.port)]).toEqual(["agent2", names]);
      expect(server.getTicketKeys()).toEqual(ticketKeys);
    });

    it("needs no `ca` if listen() did not ask for certificates, or once the server is closed", async () => {
      const server = serve();
      {
        using front = await listening(server, { tls: trusted });
        server.setSecureContext(untrusted);
        expect(await handshake(front.port)).toBe("agent2");
      }
      (await listening(server, { tls: { ...identity, ...refusing } }))[Symbol.dispose]();
      server.setSecureContext(untrusted);
    });
  });
});
