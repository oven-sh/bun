import type { Socket } from "bun";
import { describe, expect, test } from "bun:test";
import * as harness from "harness";
describe("bun.connect", () => {
  test("should have peer x509 certificate", async () => {
    const defer = Promise.withResolvers();
    using listener = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: harness.tls,
      socket: { data() {} },
    });
    using socket = await Bun.connect({
      hostname: listener.hostname,
      port: listener.port,
      tls: { ca: harness.tls.cert },
      socket: {
        open(socket: Socket) {},
        close() {},
        handshake(socket: Socket) {
          defer.resolve(socket);
        },
        data() {},
        drain() {},
      },
    });
    await defer.promise;
    expect(socket.authorized).toBe(true);
    const x509: import("node:crypto").X509Certificate = socket.getPeerX509Certificate();
    expect(x509.checkHost("localhost")).toBe("localhost");
  });

  test("should have peer x509 certificate on an unauthorized connection kept via rejectUnauthorized: false", async () => {
    const defer = Promise.withResolvers<Socket>();
    using listener = await Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: harness.tls,
      socket: {
        open(socket: Socket) {},
        close() {},
        handshake() {},
        data() {},
        drain() {},
      },
    });
    using client = await Bun.connect({
      hostname: listener.hostname,
      port: listener.port,
      // No ca: the peer is NOT verified, but the connection is kept.
      tls: { rejectUnauthorized: false },
      socket: {
        open(socket: Socket) {},
        close() {},
        handshake(socket: Socket) {
          defer.resolve(socket);
        },
        data() {},
        drain() {},
      },
    });
    void client;
    const socket = await defer.promise;
    expect(socket.authorized).toBe(false);
    const peerX509: import("node:crypto").X509Certificate = socket.getPeerX509Certificate();
    expect(peerX509.checkHost("localhost")).toBe("localhost");
  });

  test("should have x509 certificate", async () => {
    const defer = Promise.withResolvers<Socket>();
    const listener = await Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      tls: harness.tls,
      socket: {
        open(socket: Socket) {},
        close() {},
        handshake(socket: Socket) {
          defer.resolve(socket);
        },
        data() {},
        drain() {},
      },
    });

    const defer2 = Promise.withResolvers<Socket>();
    await Bun.connect({
      hostname: listener.hostname,
      port: listener.port,
      tls: { ...harness.tls, ca: harness.tls.cert },
      socket: {
        open(socket: Socket) {},
        close() {},
        handshake(socket: Socket) {
          defer2.resolve(socket);
        },
        data() {},
        drain() {},
      },
    });
    using server = await defer.promise;
    using client = await defer2.promise;
    function check() {
      const x509: import("node:crypto").X509Certificate = server.getX509Certificate()!;
      const peerX509: import("node:crypto").X509Certificate = client.getPeerX509Certificate();
      expect(x509.checkHost("localhost")).toBe("localhost");
      expect(peerX509.checkHost("localhost")).toBe("localhost");
    }
    check();
    Bun.gc(true);

    // GC test:
    for (let i = 0; i < 1000; i++) {
      server.getX509Certificate();
      client.getPeerX509Certificate();
      if (i % 100 === 0 && i > 0) {
        Bun.gc(true);
      }
    }

    Bun.gc(true);
    listener.stop();
  });
});
