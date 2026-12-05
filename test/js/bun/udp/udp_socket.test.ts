import { udpSocket } from "bun";
import { formatSocketAddress } from "bun:internal-for-testing";
import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  cmdWithLinkLocalInterface,
  compileFixture,
  disableAggressiveGCScope,
  expectRssDeltaBelow,
  isIPv6,
  isLinux,
  isWindows,
  linkLocalIPv6,
  nodeExeAtLeast,
  randomPort,
  tempDir,
} from "harness";
import { closeSync, openSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { dataCases, dataTypes } from "./testdata";

describe("udpSocket()", () => {
  test.each(["setTTL", "setMulticastTTL"])(
    "%s does not crash when socket is closed during argument coercion",
    async method => {
      // coerceToInt32 on the argument can run user JS (valueOf), which may close
      // the socket before the native call. Previously this unwrapped a null
      // socket pointer and crashed; now it should throw "Socket is closed".
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `
          const s = await Bun.udpSocket({});
          let err;
          try {
            s.${method}({ valueOf() { s.close(); return 1; } });
          } catch (e) {
            err = e;
          }
          if (!err) throw new Error("expected ${method} to throw");
          if (!String(err.message).includes("closed")) throw new Error("expected 'closed' error, got: " + err.message);
          console.log("OK");
        `,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, rawStderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const stderr = rawStderr
        .split("\n")
        .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
        .join("\n");
      expect(stderr).toBe("");
      expect(stdout.trim()).toBe("OK");
      expect(exitCode).toBe(0);
    },
  );

  // Converting the interface address runs user toString(), which can close
  // the socket. The native side used to grab the socket before converting
  // that argument, so the setsockopt went to the closed descriptor number,
  // which the canary files opened from toString() have taken over by then
  // (ENOTSOCK; a socket that reused it would have its membership changed).
  test.each([
    ["addMembership", (s: Bun.udp.Socket<"buffer">, iface: string) => s.addMembership("239.1.2.3", iface)],
    ["dropMembership", (s: Bun.udp.Socket<"buffer">, iface: string) => s.dropMembership("239.1.2.3", iface)],
    [
      "addSourceSpecificMembership",
      (s: Bun.udp.Socket<"buffer">, iface: string) => s.addSourceSpecificMembership("10.0.0.1", "232.1.1.1", iface),
    ],
    [
      "dropSourceSpecificMembership",
      (s: Bun.udp.Socket<"buffer">, iface: string) => s.dropSourceSpecificMembership("10.0.0.1", "232.1.1.1", iface),
    ],
  ] as const)(
    "%s does not touch the descriptor when the socket is closed during interface coercion",
    async (_, call) => {
      using dir = tempDir("udp-membership-close", {});
      const socket = await udpSocket({});
      const canaries: number[] = [];
      const iface = {
        toString() {
          socket.close();
          for (let i = 0; i < 4; i++) canaries.push(openSync(path.join(String(dir), `canary-${i}`), "w"));
          return "0.0.0.0";
        },
      };
      let result;
      try {
        result = { returned: call(socket, iface as unknown as string) };
      } catch (e: any) {
        result = { message: e.message, code: e.code, syscall: e.syscall };
      } finally {
        for (const fd of canaries) closeSync(fd);
      }
      expect(canaries).toHaveLength(4);
      expect(result).toEqual({ message: "Socket is closed", code: undefined, syscall: undefined });
    },
  );

  // `isString()` is `isStringLike()` and accepts boxed `new String(...)` /
  // `class extends String`, but `asString()` is a raw `static_cast<JSString*>`
  // that debug-asserts (and release type-confuses) on a StringObject cell.
  // Both send() and sendMany() must resolve via `toJSString()` instead.
  test("send/sendMany accept boxed String payloads without crashing", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const server = await Bun.udpSocket({ port: 0, hostname: "127.0.0.1" });
        const client = await Bun.udpSocket({ port: 0, hostname: "127.0.0.1" });
        class Derived extends String {}
        client.send(new String("a"), server.port, "127.0.0.1");
        client.send(new Derived("b"), server.port, "127.0.0.1");
        client.sendMany([new String("c"), server.port, "127.0.0.1", new Derived("d"), server.port, "127.0.0.1"]);
        client.close(); server.close();
        console.log("OK");
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, rawStderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const stderr = rawStderr
      .split("\n")
      .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
      .join("\n");
    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("OK");
    expect(exitCode).toBe(0);
  });

  // An IPv6 address with a prefix length, or with a shortened IPv4 part, is
  // not an address. ares_inet_pton read "::1/64" as the first 64 bits of ::1,
  // so the datagram went to "::", which is this host. inet_aton stops at
  // whitespace or a NUL, so the datagram went to the address before it. On
  // Windows ares_inet_pton read IPv4 too: "127.1" as 127.1.0.0, and a trailing
  // "/bits". The Windows resolver reads a dotted quad only.
  test.each(
    [
      ["::1/64", "::1"],
      ["::1/0", "::1"],
      ["2001:db8::1/0", "::1"],
      ["::ffff:127.1", "::1"],
      ["127.0.0.1 rebound.example", "127.0.0.1"],
      ["127.0.0.1\n", "127.0.0.1"],
      ["127.0.0.1\0rebound.example", "127.0.0.1"],
      ["127.0.0.1/32", "127.0.0.1"],
      ["127.0.0.1/8", "127.0.0.1"],
      ...(isWindows
        ? [
            ["127.1", "127.0.0.1"],
            ["0x7f000001", "127.0.0.1"],
            ["127.000.000.001", "127.0.0.1"],
          ]
        : []),
    ].filter(([, loopback]) => loopback !== "::1" || isIPv6()),
  )("send() does not take %j for an address", async (address, loopback) => {
    const received: string[] = [];
    const { promise: control, resolve: onControl } = Promise.withResolvers<void>();
    const server = await udpSocket({
      hostname: loopback,
      socket: {
        data(_socket, data) {
          received.push(data.toString());
          if (received.includes("control")) onControl();
        },
      },
    });
    const client = await udpSocket({ hostname: loopback });
    try {
      expect(() => client.send("send", server.port, address)).toThrow("Invalid address");
      expect(() => client.sendMany(["sendMany", server.port, address])).toThrow("Invalid address");
      // The loopback keeps the order, so nothing else is on its way.
      client.send("control", server.port, loopback);
      await control;
      expect(received).toEqual(["control"]);
    } finally {
      client.close();
      server.close();
    }
  });

  test.skipIf(isWindows).each(["127.1", "0x7f000001", "2130706433"])(
    "send() takes %j for 127.0.0.1, as getaddrinfo() does",
    async address => {
      const { promise: received, resolve: onData } = Promise.withResolvers<string>();
      const server = await udpSocket({
        hostname: "127.0.0.1",
        socket: { data: (_socket, data) => onData(data.toString()) },
      });
      const client = await udpSocket({ hostname: "127.0.0.1" });
      try {
        client.send(address, server.port, address);
        expect(await received).toBe(address);
      } finally {
        client.close();
        server.close();
      }
    },
  );

  test("connect with invalid hostname rejects", async () => {
    expect(async () =>
      udpSocket({
        connect: { hostname: "example!!!!!.com", port: 443 },
      }),
    ).toThrow();
  });

  // The bind and the connect option both resolve their hostname with a
  // synchronous getaddrinfo. A name that cannot be a host name is rejected
  // before that call, with the resolver error node:dgram reports for it,
  // instead of a stale errno named as the bind failure.
  describe.each(["this is not a hostname", "localhost:80", "a..b"])("with %p, which is not a hostname", hostname => {
    const resolverError = {
      name: "Error",
      code: "ENOTFOUND",
      syscall: "getaddrinfo",
      hostname,
      message: `getaddrinfo ENOTFOUND ${hostname}`,
    };
    const pick = (e: any) => {
      const { name, code, syscall, hostname, message } = e ?? {};
      return { name, code, syscall, hostname, message };
    };

    test("bind fails with getaddrinfo ENOTFOUND", async () => {
      let error: any;
      try {
        (await udpSocket({ hostname, port: 0 })).close();
      } catch (e) {
        error = e;
      }
      expect(pick(error)).toEqual(resolverError);
    });

    test("connect fails with getaddrinfo ENOTFOUND", async () => {
      let error: any;
      try {
        (await udpSocket({ port: 0, connect: { hostname, port: 1234 } })).close();
      } catch (e) {
        error = e;
      }
      expect(pick(error)).toEqual(resolverError);
    });
  });

  // Out-of-range connect.port used to be silently rewritten to 0, so send()
  // returned true while every datagram was dropped. The bind path already
  // rejected the same values; connect must too. Values beyond the i32 range
  // (4294967377 = 2^32 + 81) used to wrap through ToInt32 and dodge the
  // check entirely, connecting to port 81.
  test.each([-1, 0, 65536, 99999, NaN, Infinity, "abc", 4294967377, -4294967215, 2 ** 53, 443.5] as const)(
    "connect with out-of-range port %p rejects",
    port => {
      expect(() => udpSocket({ connect: { hostname: "127.0.0.1", port: port as number } })).toThrow(
        'Expected "connect.port" to be an integer between 1 and 65535',
      );
    },
  );

  // Same ToInt32 wrap on the bind path: { port: 4294967377 } used to bind
  // port 81, and non-integers were silently truncated.
  test.each([4294967377, -4294967215, 2 ** 53, 80.5, NaN, Infinity])("bind with out-of-range port %p rejects", port => {
    expect(() => udpSocket({ port })).toThrow('Expected "port" to be an integer between 0 and 65535');
  });

  test.each([
    ["nodebuffer", "buffer"],
    ["uint16array", "uint16array"],
    ["Float32Array", "float32array"],
  ] as const)("binaryType %p reads back as %p", async (binaryType, reported) => {
    const socket = await udpSocket({ binaryType: binaryType as any, socket: {} });
    try {
      expect(socket.binaryType).toBe(reported);
    } finally {
      socket.close();
    }
  });

  test("send/sendMany reject out-of-range ports", async () => {
    const server = await udpSocket({ port: 0, hostname: "127.0.0.1" });
    try {
      const client = await udpSocket({ port: 0, hostname: "127.0.0.1" });
      try {
        // Under ToInt32, 2^32 + server.port wraps to exactly server.port, so
        // this send() used to succeed and deliver the datagram there. The
        // unwrapped value is out of range and must throw instead.
        const wrapped = 2 ** 32 + server.port;
        const message = 'Expected "port" to be an integer between 1 and 65535';
        expect(() => client.send("boom", wrapped, "127.0.0.1")).toThrow(message);
        expect(() => client.sendMany(["boom", wrapped, "127.0.0.1"])).toThrow(message);
        for (const port of [0, 70000, 80.5, NaN, Infinity]) {
          expect(() => client.send("boom", port, "127.0.0.1")).toThrow(message);
          expect(() => client.sendMany(["boom", port, "127.0.0.1"])).toThrow(message);
        }
      } finally {
        client.close();
      }
    } finally {
      server.close();
    }
  });

  test("send() on a connected socket accepts undefined for port and address", async () => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const server = await udpSocket({ hostname: "127.0.0.1", socket: { data: (_, data) => resolve(data.toString()) } });
    const client = await udpSocket({ hostname: "127.0.0.1", connect: { hostname: "127.0.0.1", port: server.port } });
    try {
      // @ts-expect-error
      expect(client.send("hello", undefined, undefined)).toBe(true);
      expect(await promise).toBe("hello");
      // @ts-expect-error
      expect(client.send("hello", undefined, undefined, "ignored")).toBe(true);
      // @ts-expect-error
      expect(() => client.send("hello", server.port)).toThrow("Cannot specify destination on connected socket");
    } finally {
      client.close();
      server.close();
    }
  });

  test("connect with valid port at range boundaries is accepted", async () => {
    for (const port of [1, 65535]) {
      const socket = await udpSocket({ connect: { hostname: "127.0.0.1", port } });
      try {
        expect(socket.remoteAddress).toEqual({ address: "127.0.0.1", family: "IPv4", port });
      } finally {
        socket.close();
      }
    }
  });

  // A link-local address names a peer only together with its interface, so a
  // socket that prints one without the zone prints an address nothing can use.
  test.skipIf(!linkLocalIPv6())("address and remoteAddress have the zone of a link-local address", async () => {
    const { scoped } = linkLocalIPv6()!;
    const { promise, resolve } = Promise.withResolvers<{ address: string; port: number }>();
    using server = await udpSocket({
      hostname: scoped,
      socket: { data: (_socket, _data, port, address) => resolve({ address, port }) },
    });
    expect(server.address).toEqual({ address: scoped, family: "IPv6", port: server.port });

    // The address that the server printed connects to it.
    using client = await udpSocket({
      hostname: "::",
      connect: { hostname: server.address.address, port: server.port },
    });
    expect({ remoteAddress: client.remoteAddress, address: client.address }).toEqual({
      remoteAddress: { address: scoped, family: "IPv6", port: server.port },
      address: { address: scoped, family: "IPv6", port: client.port },
    });
    client.send("hello");
    expect(await promise).toEqual({ address: scoped, port: client.port });
  });

  // The rule of every socket address, on addresses that no interface of the host needs to have:
  // https://github.com/nodejs/node/blob/v26.3.0/src/tcp_wrap.cc#L520-L596
  test("only a link-local address with a scope id is printed with a zone", () => {
    // "lo" or "lo0". On Windows a zone is the index of an interface, and any index prints.
    const zone = isWindows
      ? "1"
      : Object.entries(networkInterfaces()).find(([, addresses]) => addresses?.some(a => a.internal))![0];
    const printed = (host: string) => formatSocketAddress(host, 4321);
    const ipv6 = (address: string) => ({ address, family: "IPv6", port: 4321 });

    expect({
      linkLocal: printed(`fe80::1%${zone}`),
      endOfLinkLocal: printed(`febf:ffff::1%${zone}`),
      linkLocalWithoutScope: printed("fe80::1"),
      siteLocal: printed(`fec0::1%${zone}`),
      linkLocalMulticast: printed(`ff02::1%${zone}`),
      loopback: printed(`::1%${zone}`),
      mapped: printed(`::ffff:127.0.0.1%${zone}`),
      any: printed("::"),
      ipv4: printed("127.0.0.1"),
      // An interface that is gone has no name. Node.js throws there, what libuv's uv_if_indextoiid() returned.
      interfaceWithoutName: printed("fe80::1%2147483647"),
      // libuv's inet_ntop(), as Node.js prints an address: an IPv4 address in ::/96 or in ::ffff:0:0/96 is dotted.
      ipv4Compatible: printed("::102:304"),
      ipv4Mapped: printed("::ffff:102:304"),
      nat64: printed("64:ff9b::102:304"),
      longestZeroRunFirst: printed("2001:db8:0:0:1:0:0:1"),
    }).toEqual({
      linkLocal: ipv6(`fe80::1%${zone}`),
      endOfLinkLocal: ipv6(`febf:ffff::1%${zone}`),
      linkLocalWithoutScope: ipv6("fe80::1"),
      siteLocal: ipv6("fec0::1"),
      linkLocalMulticast: ipv6("ff02::1"),
      loopback: ipv6("::1"),
      mapped: ipv6("::ffff:127.0.0.1"),
      any: ipv6("::"),
      ipv4: { address: "127.0.0.1", family: "IPv4", port: 4321 },
      interfaceWithoutName: ipv6("fe80::1%2147483647"),
      ipv4Compatible: ipv6("::1.2.3.4"),
      ipv4Mapped: ipv6("::ffff:1.2.3.4"),
      nat64: ipv6("64:ff9b::102:304"),
      longestZeroRunFirst: ipv6("2001:db8::1:0:0:1"),
    });
  });

  // The text is that of libuv's inet_ntop(). net.SocketAddress of Node.js prints an address with it.
  test.skipIf(!nodeExeAtLeast("26.3.0"))("an IPv6 address is printed as Node.js prints it", async () => {
    // A fixed sequence, so that a failure can be run again.
    let state = 0x9e3779b9;
    const next = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state >>> 0;
    };
    // A group is zero three times in four, so that runs of zeros of every length are at every place.
    const addresses = Array.from({ length: 2000 }, () =>
      Array.from({ length: 8 }, () => (next() % 4 === 0 ? (next() % 0x10000).toString(16) : "0")).join(":"),
    );
    const script = `
      const { SocketAddress } = require("node:net");
      const addresses = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      console.log(JSON.stringify(addresses.map(address => new SocketAddress({ address, family: "ipv6" }).address)));
    `;
    await using proc = Bun.spawn({
      cmd: [nodeExeAtLeast("26.3.0")!, "-e", script],
      env: bunEnv,
      stdin: new Blob([JSON.stringify(addresses)]),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(addresses.map(address => formatSocketAddress(address, 1).address)).toEqual(JSON.parse(stdout));
  });

  // The name of an interface is bytes that the OS chose. os.networkInterfaces() reads them as UTF-8, and so does a
  // zone. Node.js reads a zone as Latin-1: https://github.com/nodejs/node/blob/v26.3.0/src/tcp_wrap.cc#L555
  // As in Node.js, dns.lookup() finds no address in a zone that is not ASCII, so the sockets here name the interface
  // by its index.
  test.skipIf(!cmdWithLinkLocalInterface("vé0", []))("the zone of an interface whose name is not ASCII", async () => {
    const script = `
      const dgram = require("node:dgram");
      const os = require("node:os");
      const host = "fe80::1%" + os.networkInterfaces()["vé0"].find(entry => entry.address === "fe80::1").scopeid;
      const server = dgram.createSocket("udp6");
      server.bind(0, host, () => {
        const { address, port } = server.address();
        const client = dgram.createSocket("udp6");
        client.connect(port, host, error => {
          console.log(JSON.stringify({
            address,
            interfaces: Object.keys(os.networkInterfaces()).sort(),
            remoteAddress: error ? error.message : client.remoteAddress().address,
          }));
          client.close();
          server.close();
        });
      });
    `;
    await using proc = Bun.spawn({
      cmd: cmdWithLinkLocalInterface("vé0", ["-e", script])!,
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
      stdout: JSON.stringify({
        address: "fe80::1%vé0",
        interfaces: ["lo", "peer", "vé0"],
        remoteAddress: "fe80::1%vé0",
      }),
      stderr: "",
      exitCode: 0,
    });
  });

  // The Strong ref on the JS wrapper used to be left in place when udpSocket()
  // threw before the underlying uws socket was created (invalid options, bind
  // failure), pinning the wrapper forever and leaking the Zig struct.
  describe("does not leak UDPSocket wrapper when creation fails", () => {
    async function countUDPSocketsAfterGC(max: number) {
      // Conservative stack scanning may keep the most-recently-created
      // wrapper alive for a bit, so stop once we're at or below `max`
      // instead of waiting forever for exactly zero.
      for (let i = 0; i < 20; i++) {
        Bun.gc(true);
        const count = heapStats().objectTypeCounts.UDPSocket || 0;
        if (count <= max) return count;
        await Bun.sleep(5);
      }
      Bun.gc(true);
      return heapStats().objectTypeCounts.UDPSocket || 0;
    }

    test.each([
      ["config validation throws", { port: -1 }],
      [
        "user getter throws",
        {
          get port() {
            throw new Error("nope");
          },
        },
      ],
      // Use a hostname with invalid label characters so getaddrinfo rejects
      // it locally (no DNS round-trip). "256.256.256.256" would work too but
      // is valid DNS syntax and triggers a real resolver query per iteration.
      ["bind fails", { hostname: "example!!!!!.com", port: 0 }],
    ] as const)("%s", async (_, options) => {
      const iterations = 200;
      let thrown = 0;
      for (let i = 0; i < iterations; i++) {
        try {
          await udpSocket(options as any);
        } catch {
          thrown++;
        }
      }
      expect(thrown).toBe(iterations);

      // Allow a tiny amount of slack for GC timing, but nowhere near `iterations`.
      // Before the fix this equaled `iterations` (every wrapper leaked).
      const remaining = await countUDPSocketsAfterGC(5);
      expect(remaining).toBeLessThan(10);
      expect(heapStats().protectedObjectTypeCounts.UDPSocket || 0).toBe(0);
    });
  });

  test("can create a socket", async () => {
    const socket = await udpSocket({});
    expect(socket).toBeInstanceOf(Object);
    expect(socket.port).toBeInteger();
    expect(socket.port).toBeWithin(1, 65535 + 1);
    expect(socket.port).toBe(socket.port); // test that property is cached
    expect(socket.hostname).toBeString();
    expect(socket.hostname).toBe(socket.hostname); // test that property is cached
    expect(socket.address).toMatchObject({
      address: socket.hostname,
      family: socket.hostname === "::" ? "IPv6" : "IPv4",
      port: socket.port,
    });
    expect(socket.address).toBe(socket.address); // test that property is cached
    expect(socket.binaryType).toBe("buffer");
    expect(socket.binaryType).toBe(socket.binaryType); // test that property is cached
    expect(socket.ref).toBeFunction();
    expect(socket.unref).toBeFunction();
    expect(socket.send).toBeFunction();
    expect(socket.close).toBeFunction();
    socket.close();
  });

  test("can create a socket with given port", async () => {
    for (let i = 0; i < 30; i++) {
      const port = randomPort();
      try {
        const socket = await udpSocket({ port });
        expect(socket.port).toBe(port);
        expect(socket.address).toMatchObject({ port: socket.port });
        socket.close();
        break;
      } catch (e) {
        continue;
      }
    }
  });

  test("can create a socket with a random port", async () => {
    const socket = await udpSocket({ port: 0 });
    expect(socket.port).toBeInteger();
    expect(socket.port).toBeWithin(1, 65535 + 1);
    expect(socket.address).toMatchObject({ port: socket.port });
    socket.close();
  });

  describe.each([{ hostname: "localhost" }, { hostname: "127.0.0.1" }, { hostname: "::1" }])(
    "can create a socket with given hostname",
    ({ hostname }) => {
      test(hostname, async () => {
        const socket = await udpSocket({ hostname });
        expect(socket.hostname).toBe(hostname);
        expect(socket.port).toBeInteger();
        expect(socket.port).toBeWithin(1, 65535 + 1);
        expect(socket.address).toMatchObject({ port: socket.port });
        socket.close();
      });
    },
  );

  const validateRecv = (socket, data, port, address, binaryType, bytes) => {
    // This test file takes 1 minute in CI because we are running GC too much.
    using _ = disableAggressiveGCScope();

    expect(socket).toBeInstanceOf(Object);
    expect(socket.binaryType).toBe(binaryType || "buffer");
    expect(data.byteLength).toBe(bytes.byteLength);
    expect(data).toBeBinaryType(binaryType || "buffer");
    expect(data).toEqual(bytes);
    expect(port).toBeInteger();
    expect(port).toBeWithin(1, 65535 + 1);
    expect(port).not.toBe(socket.port);
    expect(address).toBeString();
    expect(address).not.toBeEmpty();
  };

  const validateSend = res => {
    // This test file takes 1 minute in CI because we are running GC too much.
    using _ = disableAggressiveGCScope();

    expect(res).toBeBoolean();
  };

  const validateSendMany = (res, count) => {
    // This test file takes 1 minute in CI because we are running GC too much.
    using _ = disableAggressiveGCScope();

    expect(res).toBeNumber();
    expect(res).toBeGreaterThanOrEqual(0);
    expect(res).toBeLessThanOrEqual(count);
  };

  type Data = (typeof dataCases)[number]["data"];
  for (const { binaryType, type } of dataTypes as { binaryType?: Bun.BinaryType; type: Function }[]) {
    for (let { label, data, bytes } of dataCases as { label: string; data: Data; bytes: Buffer | ArrayBuffer }[]) {
      if (type === ArrayBuffer) {
        bytes = new Uint8Array(bytes).buffer;
      }

      test(`send ${label} (${binaryType || "undefined"})`, async done => {
        const client = await udpSocket({});
        const server = await udpSocket({
          binaryType: binaryType,
          socket: {
            data(socket, data, port, address) {
              validateRecv(socket, data, port, address, binaryType, bytes);

              server.close();
              client.close();
              done();
            },
          },
        });

        // handle unreliable transmission in UDP
        function sendRec() {
          if (!client.closed) {
            validateSend(client.send(data, server.port, "127.0.0.1"));
            setTimeout(sendRec, 10);
          }
        }
        sendRec();
      });

      test(`send connected ${label} (${binaryType || "undefined"})`, async done => {
        let client;
        const server = await udpSocket({
          binaryType: binaryType,
          socket: {
            data(socket, data, port, address) {
              validateRecv(socket, data, port, address, binaryType, bytes);

              server.close();
              client.close();
              done();
            },
          },
        });
        client = await udpSocket({
          connect: {
            port: server.port,
            hostname: "127.0.0.1",
          },
        });

        // handle unreliable transmission in UDP
        function sendRec() {
          if (!client.closed) {
            validateSend(client.send(data));
            setTimeout(sendRec, 10);
          }
        }
        sendRec();
      });

      test(`sendMany ${label} (${binaryType || "undefined"})`, async done => {
        const client = await udpSocket({});
        let count = 0;
        const server = await udpSocket({
          binaryType: binaryType,
          socket: {
            data(socket, data, port, address) {
              validateRecv(socket, data, port, address, binaryType, bytes);

              count += 1;
              if (count === 100) {
                server.close();
                client.close();
                done();
              }
            },
          },
        });

        const payload = Array(100).fill([data, server.port, "127.0.0.1"]).flat();

        // handle unreliable transmission in UDP
        function sendRec() {
          if (!client.closed) {
            validateSendMany(client.sendMany(payload), 100);
            setTimeout(sendRec, 10);
          }
        }
        sendRec();
      });

      test(`sendMany connected ${label} (${binaryType || "undefined"})`, async done => {
        // const client = await udpSocket({});
        let client;
        let count = 0;
        const server = await udpSocket({
          binaryType: binaryType,
          socket: {
            data(socket, data, port, address) {
              validateRecv(socket, data, port, address, binaryType, bytes);

              count += 1;
              if (count === 100) {
                server.close();
                client.close();
                done();
              }
            },
          },
        });

        client = await udpSocket({
          connect: {
            port: server.port,
            hostname: "127.0.0.1",
          },
        });

        const payload = Array(100).fill(data);

        // handle unreliable transmission in UDP
        function sendRec() {
          if (!client.closed) {
            validateSendMany(client.sendMany(payload), 100);
            setTimeout(sendRec, 10);
          }
        }
        sendRec();
      });
    }
  }

  // send()/sendMany() capture a pointer into the payload's backing store and
  // then run user JS (port `valueOf()`, address `toString()`, and for
  // sendMany also array index getters on later iterations). That JS can
  // detach the ArrayBuffer via `transfer(n)` and free the bytes before the
  // native send path reads them. sendMany roots each payload JSValue in a
  // MarkedArgumentBuffer and defers borrowing byte slices until after all
  // user JS has run; send resolves the destination before capturing the
  // payload.
  describe("detaching an ArrayBuffer during port/address coercion does not use-after-free", () => {
    for (const mode of ["sendMany", "sendMany-stringobj", "send"] as const) {
      test(
        mode,
        async () => {
          await using proc = Bun.spawn({
            cmd: [bunExe(), path.join(import.meta.dir, "sendMany-payload-uaf-fixture.ts"), mode],
            env: {
              ...bunEnv,
              // Route bmalloc through the system heap so ASAN can observe the
              // ArrayBuffer backing-store free in sanitizer-enabled builds. On
              // Windows bmalloc's SystemHeap is unimplemented and would
              // RELEASE_BASSERT, so leave bmalloc in place there — Windows has
              // no ASAN lane anyway, and the fixture still checks correctness.
              ...(isWindows ? {} : { Malloc: "1" }),
            },
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, rawStderr, exitCode] = await Promise.all([
            proc.stdout.text(),
            proc.stderr.text(),
            proc.exited,
          ]);
          const stderr = rawStderr
            .split("\n")
            .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
            .join("\n");
          expect(stderr).toBe("");
          expect(stdout).toBe("OK\n");
          expect(exitCode).toBe(0);
        },
        30_000,
      );
    }
  });

  // The on_data callback receives a recvmmsg batch and iterates it. If the
  // user's data handler closes the socket, the remaining packets in that
  // batch must not be dispatched — matches libuv's per-datagram handle
  // recheck (node:dgram relies on this for close() semantics).
  test("close() from inside the data handler stops the rest of the recvmmsg batch", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const trace = [];
        const server = await Bun.udpSocket({
          port: 0,
          hostname: "127.0.0.1",
          socket: {
            data(socket, buf) {
              trace.push("data:" + socket.closed);
              if (trace.length === 1) socket.close();
            },
          },
        });
        const client = await Bun.udpSocket({ port: 0, hostname: "127.0.0.1" });
        const payload = [];
        for (let i = 0; i < 32; i++) payload.push("x", server.port, "127.0.0.1");
        // One sendmmsg syscall: on loopback the whole burst lands in the
        // kernel recv queue before the event loop polls, so recvmmsg yields a
        // multi-packet batch and on_data iterates more than once.
        client.sendMany(payload);
        const deadline = performance.now() + 3000;
        while (trace.length === 0 && performance.now() < deadline) await new Promise(r => setImmediate(r));
        // Let the event loop drain any additional recvmmsg rounds.
        for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r));
        client.close();
        console.log(JSON.stringify(trace));
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, rawStderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const stderr = rawStderr
      .split("\n")
      .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
      .join("\n");
    expect(stderr).toBe("");
    // Exactly one data event, observed while the socket was still open.
    expect(stdout.trim()).toBe('["data:false"]');
    expect(exitCode).toBe(0);
  });

  // In its own process, so a failure can't hold up the test's own timeout.
  test("setImmediate() runs between batches of datagrams", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        const first = Promise.withResolvers();
        let stopped = false;
        // Every datagram is answered with one to the same socket, so a read never finds it empty.
        const socket = await Bun.udpSocket({
          hostname: "127.0.0.1",
          socket: {
            data(socket) {
              first.resolve();
              if (!stopped) socket.send("x", socket.port, "127.0.0.1");
            },
          },
        });
        for (let i = 0; i < 64; i++) socket.send("x", socket.port, "127.0.0.1");
        await first.promise;
        await new Promise(resolve => setImmediate(resolve));
        stopped = true;
        socket.close();
        console.log("setImmediate ran");
      `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      timeout: 10_000,
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("setImmediate ran");
    expect(exitCode).toBe(0);
  }, 20_000);

  // sendMany() iterates the input array and may run user JS (array index
  // getters, port `valueOf()`, address `toString()`). That user JS can
  // connect or disconnect the socket; sendMany must snapshot the connection
  // state up front so the arena buffer indexing cannot change mid-loop.
  describe("sendMany does not crash when the connection state changes during iteration", () => {
    for (const direction of ["connect", "disconnect"] as const) {
      test(
        direction,
        async () => {
          await using proc = Bun.spawn({
            cmd: [bunExe(), path.join(import.meta.dir, "sendMany-reentrancy-fixture.ts"), direction],
            env: bunEnv,
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, rawStderr, exitCode] = await Promise.all([
            proc.stdout.text(),
            proc.stderr.text(),
            proc.exited,
          ]);
          const stderr = rawStderr
            .split("\n")
            .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
            .join("\n");
          expect(stderr).toBe("");
          expect(stdout).toBe("OK\n");
          expect(exitCode).toBe(0);
        },
        30_000,
      );
    }
  });

  // binaryType accepts every typed-array constructor name, not just the three
  // listed in the error message. Before the JSC C-API path was removed,
  // "float16array" fell through to kJSTypedArrayTypeNone and segfaulted
  // dereferencing the null result; spawn a subprocess so that crash is caught
  // as a non-zero exit instead of taking the runner down.
  describe.each([
    ["int8array", "Int8Array", 8],
    ["int16array", "Int16Array", 4],
    ["uint16array", "Uint16Array", 4],
    ["int32array", "Int32Array", 2],
    ["uint32array", "Uint32Array", 2],
    ["float16array", "Float16Array", 4],
    ["float32array", "Float32Array", 2],
    ["float64array", "Float64Array", 1],
  ] as const)("binaryType delivers a typed array of the requested kind", (binaryType, ctorName, expectedLen) => {
    test(
      binaryType,
      async () => {
        await using proc = Bun.spawn({
          cmd: [
            bunExe(),
            "-e",
            `
              const { promise, resolve, reject } = Promise.withResolvers();
              const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
              const server = await Bun.udpSocket({
                binaryType: ${JSON.stringify(binaryType)},
                socket: {
                  data(socket, data) {
                    resolve({
                      ctor: data?.constructor?.name ?? String(data),
                      byteLength: data?.byteLength,
                      length: data?.length,
                      bytes: data == null ? null : [...new Uint8Array(data.buffer, data.byteOffset, data.byteLength)],
                    });
                  },
                  error(socket, err) { reject(err); },
                },
              });
              const client = await Bun.udpSocket({});
              const retry = setInterval(() => client.send(payload, server.port, "127.0.0.1"), 20);
              client.send(payload, server.port, "127.0.0.1");
              const result = await promise;
              clearInterval(retry);
              server.close();
              client.close();
              console.log(JSON.stringify(result));
            `,
          ],
          env: bunEnv,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, rawStderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        const stderr = rawStderr
          .split("\n")
          .filter(l => l && !l.startsWith("WARNING: ASAN interferes"))
          .join("\n");
        expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
          stdout: JSON.stringify({
            ctor: ctorName,
            byteLength: 8,
            length: expectedLen,
            bytes: [1, 2, 3, 4, 5, 6, 7, 8],
          }),
          stderr: "",
          exitCode: 0,
        });
      },
      30_000,
    );
  });
});

// us_udp_socket_send batches at most ~204 messages per sendmmsg; a >batch-size
// sendMany must loop and report the TOTAL accepted. The pre-fix loop condition
// compared against a decremented `num` and stopped after one batch, which every
// <=100-packet test above still satisfies.
test("sendMany() sends every packet of a larger-than-one-batch call", async () => {
  const server = await udpSocket({ socket: { data() {} } });
  const client = await udpSocket({ connect: { port: server.port, hostname: "127.0.0.1" } });
  try {
    const N = 500;
    const payloads = new Array(N);
    for (let i = 0; i < N; i++) payloads[i] = "x";
    // The regression this guards: the old loop exited after ONE batch, so a
    // 500-packet call reported <=~204. Assert "more than one batch" rather
    // than the exact count -- a loaded kernel may legitimately accept fewer
    // than all 500.
    const res = client.sendMany(payloads);
    expect(res).toBeGreaterThan(204);
    expect(res).toBeLessThanOrEqual(N);
  } finally {
    client.close();
    server.close();
  }
});

test("udpSocket({ hostname }) does not leak the hostname", async () => {
  const code = /* js */ `
    const base = Buffer.alloc(200 * 1024, "a").toString();
    async function once(i) { try { (await Bun.udpSocket({ hostname: base + i })).close(); } catch {} }
    for (let i = 0; i < 20; i++) await once(i);
    Bun.gc(true);
    const before = process.memoryUsage.rss();
    for (let i = 0; i < 400; i++) await once(i);
    Bun.gc(true);
    console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 1024 / 1024 }));
  `;

  // Unfixed: ~100 MiB. Fixed: allocator slack only.
  await expectRssDeltaBelow(["--smol", "-e", code], { release: 40, debug: 55 });
});

test.skipIf(!isLinux || !Bun.which("cc"))("udpSocket() closes a socket that refuses IPV6_V6ONLY", async () => {
  using dir = tempDir("udp-v6only", {
    "shim.c": /* c */ `
      #define _GNU_SOURCE
      #include <sys/socket.h>
      #include <sys/syscall.h>
      #include <unistd.h>

      // The kernel refuses the option on an IPv4 socket, whether or not the machine has IPv6.
      int socket(int domain, int type, int protocol) {
        return syscall(SYS_socket, domain == AF_INET6 ? AF_INET : domain, type, protocol);
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      /* js */ `
        const open = () => require("fs").readdirSync("/proc/self/fd").length;
        const before = open();
        const codes = new Set();
        for (let i = 0; i < 10; i++) {
          try { await Bun.udpSocket({ hostname: "::1" }); } catch (error) { codes.add(error.code); }
        }
        console.log(JSON.stringify({ codes: [...codes], leaked: open() - before }));
      `,
    ],
    env: { ...bunEnv, LD_PRELOAD: compileFixture(path.join(String(dir), "shim.c")) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({
    stdout: JSON.stringify({ codes: ["ENOPROTOOPT"], leaked: 0 }),
    stderr: "",
    exitCode: 0,
  });
});
