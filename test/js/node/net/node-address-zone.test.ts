/**
 * The tests in this file run in both Bun and Node.js: `bun test` runs them
 * here, and a test of the last block runs this same file under Node.js.
 *
 * A handle prints the address that getsockname(), getpeername() or recvmsg()
 * returned with AddressToJS(). A link-local address (fe80::/10) with a scope
 * id gets `%` and its interface: the name of the interface, or its index on
 * Windows. No other address gets a zone, whatever its scope id is.
 * https://github.com/nodejs/node/blob/v26.3.0/src/tcp_wrap.cc#L520-L596
 *
 * Without the zone such an address names no peer: connect(2) refuses a
 * link-local address with scope id 0. A TCP connect of Node.js on Unix then
 * takes the first interface that has a link-local address, a UDP connect
 * does not, and Bun has no such default:
 * https://github.com/libuv/libuv/blob/v1.52.1/src/unix/tcp.c#L300-L306
 *
 * Node.js asks the kernel on every call of address() and remoteAddress():
 * https://github.com/nodejs/node/blob/v26.3.0/lib/dgram.js#L815-L840
 * Bun does so for a link-local address. For any other address it keeps the
 * object that remoteAddress() of a dgram socket and address() of an http
 * server returned. No test of this part tells the two apart.
 */
import assert from "node:assert";
import dgram from "node:dgram";
import { once } from "node:events";
import { closeSync, readFileSync } from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import { describe, test } from "node:test";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

function findLinkLocal() {
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const { address, family, scopeid } of addresses ?? []) {
      if (family === "IPv6" && address.startsWith("fe80:")) {
        const zone = process.platform === "win32" ? String(scopeid) : name;
        return { address, zone, scoped: `${address}%${zone}` };
      }
    }
  }
}

function canBind(type: "udp4" | "udp6", address: string) {
  return new Promise<boolean>(resolve => {
    const probe = dgram.createSocket(type);
    probe.once("error", () => probe.close(() => resolve(false)));
    probe.bind(0, address, () => probe.close(() => resolve(true)));
  });
}

// CI hosts can be without a link-local address, and without IPv6 at all.
const found = findLinkLocal();
const linkLocal = found && (await canBind("udp6", found.scoped)) ? found : undefined;
const hasIPv6Loopback = await canBind("udp6", "::1");

async function bound(type: "udp4" | "udp6", address: string) {
  const socket = dgram.createSocket(type);
  const listening = once(socket, "listening");
  socket.bind(0, address);
  await listening;
  return socket;
}

function connect(socket: dgram.Socket, port: number, address: string) {
  return new Promise<void>((resolve, reject) => {
    socket.once("error", reject);
    socket.connect(port, address, (err?: Error | null) => {
      socket.off("error", reject);
      if (err) reject(err);
      else resolve();
    });
  });
}

describe("node:dgram", () => {
  test("address() of a socket on a link-local address has the zone", { skip: !linkLocal }, async () => {
    const socket = await bound("udp6", linkLocal!.scoped);
    try {
      const { address, family, port } = socket.address();
      assert.deepStrictEqual({ address, family }, { address: linkLocal!.scoped, family: "IPv6" });
      assert.ok(port > 0);
    } finally {
      socket.close();
    }
  });

  test("the address that address() returns connects, and every end has the zone", { skip: !linkLocal }, async () => {
    const server = await bound("udp6", linkLocal!.scoped);
    const client = dgram.createSocket("udp6");
    try {
      const { address, port } = server.address();
      await connect(client, port, address);
      assert.deepStrictEqual(client.remoteAddress(), { address: linkLocal!.scoped, family: "IPv6", port });
      // The kernel took the source address for that peer, and with it the interface.
      assert.deepStrictEqual(client.address(), {
        address: linkLocal!.scoped,
        family: "IPv6",
        port: client.address().port,
      });

      const message = once(server, "message");
      client.send("hello");
      const [, rinfo] = await message;
      assert.deepStrictEqual(
        { address: rinfo.address, family: rinfo.family, port: rinfo.port },
        { address: linkLocal!.scoped, family: "IPv6", port: client.address().port },
      );

      // A socket with no peer sends to the printed address too.
      const other = await bound("udp6", "::");
      try {
        const second = once(server, "message");
        other.send("hello", port, address);
        const [, sender] = await second;
        assert.deepStrictEqual(
          { address: sender.address, port: sender.port },
          { address: linkLocal!.scoped, port: other.address().port },
        );
      } finally {
        other.close();
      }
    } finally {
      client.close();
      server.close();
    }
  });

  // Linux reports the scope id of a link-local multicast peer too. Only fe80::/10 gets a zone.
  const reportsMulticastScope = linkLocal !== undefined && process.platform === "linux";
  test("a multicast peer with a scope id has no zone", { skip: !reportsMulticastScope }, async () => {
    const socket = dgram.createSocket("udp6");
    try {
      await connect(socket, 4321, `ff02::1%${linkLocal!.zone}`);
      assert.deepStrictEqual(socket.remoteAddress(), { address: "ff02::1", family: "IPv6", port: 4321 });
    } finally {
      socket.close();
    }
  });

  for (const [type, address, family] of [
    ["udp4", "127.0.0.1", "IPv4"],
    ["udp6", "::1", "IPv6"],
  ] as const) {
    const skip = type === "udp6" && !hasIPv6Loopback;

    test(`${type}: address() and remoteAddress() of a socket on ${address}`, { skip }, async () => {
      const server = await bound(type, address);
      const client = await bound(type, address);
      try {
        const port = server.address().port;
        assert.deepStrictEqual(server.address(), { address, family, port });
        await connect(client, port, address);
        assert.deepStrictEqual(client.remoteAddress(), { address, family, port });
        assert.deepStrictEqual(client.address(), { address, family, port: client.address().port });
      } finally {
        client.close();
        server.close();
      }
    });

    // In Bun, disconnect() of a udp6 socket fails on Windows and on macOS ("Failed to disconnect socket"). That is no
    // part of this change, so there the udp6 row runs in Node.js only.
    const cannotDisconnect = typeof Bun !== "undefined" && type === "udp6" && process.platform !== "linux";
    test(`${type}: remoteAddress() is the peer of the last connect()`, { skip: skip || cannotDisconnect }, async () => {
      const first = await bound(type, address);
      const second = await bound(type, address);
      const client = await bound(type, address);
      try {
        const ports = [first.address().port, second.address().port];
        await connect(client, ports[0], address);
        assert.deepStrictEqual(client.remoteAddress(), { address, family, port: ports[0] });
        assert.deepStrictEqual(client.remoteAddress(), { address, family, port: ports[0] });
        client.disconnect();
        assert.throws(() => client.remoteAddress(), { code: "ERR_SOCKET_DGRAM_NOT_CONNECTED" });
        await connect(client, ports[1], address);
        assert.deepStrictEqual(client.remoteAddress(), { address, family, port: ports[1] });
      } finally {
        client.close();
        first.close();
        second.close();
      }
    });
  }

  // Linux gives a connected socket on 0.0.0.0 the source address for its peer, and takes it back at disconnect().
  test("address() is the address that the socket has now", { skip: process.platform !== "linux" }, async () => {
    const server = await bound("udp4", "127.0.0.1");
    const client = await bound("udp4", "0.0.0.0");
    try {
      const port = client.address().port;
      assert.deepStrictEqual(client.address(), { address: "0.0.0.0", family: "IPv4", port });
      await connect(client, server.address().port, "127.0.0.1");
      assert.deepStrictEqual(client.address(), { address: "127.0.0.1", family: "IPv4", port });
      client.disconnect();
      assert.strictEqual(client.address().address, "0.0.0.0");
    } finally {
      client.close();
      server.close();
    }
  });
});

describe("node:net", () => {
  const addressesOf = (socket: net.Socket) => ({
    remoteAddress: socket.remoteAddress,
    remoteFamily: socket.remoteFamily,
    remotePort: socket.remotePort,
    localAddress: socket.localAddress,
    localPort: socket.localPort,
    address: socket.address(),
  });

  async function connected(host: string) {
    const server = net.createServer();
    server.listen(0, host);
    await once(server, "listening");
    const listening = server.address() as net.AddressInfo;
    const connection = once(server, "connection") as Promise<[net.Socket]>;
    // The address that the server printed connects to it.
    const client = net.connect(listening.port, listening.address);
    await once(client, "connect");
    const [accepted] = await connection;
    return {
      listening,
      client,
      accepted,
      close() {
        client.destroy();
        accepted.destroy();
        server.close();
      },
    };
  }

  for (const [name, host, family, skip] of [
    ["a link-local address, with the zone", linkLocal?.scoped, "IPv6", !linkLocal],
    ["127.0.0.1", "127.0.0.1", "IPv4", false],
    ["::1", "::1", "IPv6", !hasIPv6Loopback],
  ] as const) {
    test(`every address of a connection over ${name}`, { skip }, async () => {
      const { listening, client, accepted, close } = await connected(host!);
      try {
        const port = listening.port;
        const clientPort = client.localPort!;
        assert.deepStrictEqual(
          { listening, client: addressesOf(client), accepted: addressesOf(accepted) },
          {
            listening: { address: host, family, port },
            client: {
              remoteAddress: host,
              remoteFamily: family,
              remotePort: port,
              localAddress: host,
              localPort: clientPort,
              address: { address: host, family, port: clientPort },
            },
            accepted: {
              remoteAddress: host,
              remoteFamily: family,
              remotePort: clientPort,
              localAddress: host,
              localPort: port,
              address: { address: host, family, port },
            },
          },
        );
      } finally {
        close();
      }
    });
  }

  // The test dials the host as it is typed, so only the data of 'drop' tells a zone that is missing.
  for (const [name, host, family, skip] of [
    ["a link-local address, with the zone", linkLocal?.scoped, "IPv6", !linkLocal],
    ["127.0.0.1", "127.0.0.1", "IPv4", false],
    ["::1", "::1", "IPv6", !hasIPv6Loopback],
  ] as const) {
    test(`the data of 'drop' of a server on ${name}`, { skip }, async () => {
      const server = net.createServer();
      server.maxConnections = 1;
      server.listen(0, host);
      await once(server, "listening");
      const { port } = server.address() as net.AddressInfo;
      const first = net.connect(port, host!);
      const [accepted] = (await once(server, "connection")) as [net.Socket];
      try {
        const drop = once(server, "drop");
        const second = net.connect(port, host!);
        second.on("error", () => {}).resume();
        await once(second, "connect");
        const remotePort = second.localPort;
        const [data] = await drop;
        // The object of Node.js has no prototype.
        assert.deepStrictEqual(
          { ...data },
          {
            localAddress: host,
            localPort: port,
            localFamily: family,
            remoteAddress: host,
            remotePort,
            remoteFamily: family,
          },
        );
      } finally {
        first.destroy();
        accepted.destroy();
        server.close();
      }
    });
  }

  // Where both ends have one address, nothing shows which of them a getter read. A connection to 127.0.0.2 leaves
  // from 127.0.0.1 on Linux.
  test("the local and the remote address of a connection", { skip: process.platform !== "linux" }, async () => {
    const server = net.createServer();
    server.listen(0, "0.0.0.0");
    await once(server, "listening");
    const connection = once(server, "connection") as Promise<[net.Socket]>;
    const client = net.connect((server.address() as net.AddressInfo).port, "127.0.0.2");
    await once(client, "connect");
    const [accepted] = await connection;
    try {
      assert.deepStrictEqual(
        {
          client: { localAddress: client.localAddress, remoteAddress: client.remoteAddress },
          accepted: { localAddress: accepted.localAddress, remoteAddress: accepted.remoteAddress },
        },
        {
          client: { localAddress: "127.0.0.1", remoteAddress: "127.0.0.2" },
          accepted: { localAddress: "127.0.0.2", remoteAddress: "127.0.0.1" },
        },
      );
    } finally {
      client.destroy();
      accepted.destroy();
      server.close();
    }
  });

  // A rule matches the address of the peer. Its zone is no part of the address.
  test("a blockList closes a link-local peer", { skip: !linkLocal }, async () => {
    const blockList = new net.BlockList();
    blockList.addSubnet("fe80::", 10, "ipv6");
    const events: string[] = [];
    const server = net.createServer({ blockList }, socket => {
      events.push("connection");
      socket.destroy();
    });
    server.on("drop", () => events.push("drop"));
    server.listen(0, linkLocal!.scoped);
    await once(server, "listening");
    try {
      const { address, port } = server.address() as net.AddressInfo;
      const client = net.connect(port, address).resume();
      await once(client, "close");
      assert.deepStrictEqual(events, []);
    } finally {
      server.close();
    }
  });
});

// A server listens again after close(), and then has another address.
async function addressFollowsListen(server: http.Server) {
  for (const address of ["127.0.0.1", "0.0.0.0"]) {
    server.listen(0, address);
    await once(server, "listening");
    const { port } = server.address() as net.AddressInfo;
    assert.ok(port > 0);
    const expected = { address, family: "IPv4", port };
    assert.deepStrictEqual([server.address(), server.address()], [expected, expected]);
    server.close();
    assert.strictEqual(server.address(), null);
    await once(server, "close");
  }
}

describe("node:http", () => {
  for (const [name, host, family, skip] of [
    ["a link-local address, with the zone", linkLocal?.scoped, "IPv6", !linkLocal],
    ["127.0.0.1", "127.0.0.1", "IPv4", false],
  ] as const) {
    test(`server.address() and req.socket of a server on ${name}`, { skip }, async () => {
      const request = Promise.withResolvers<object>();
      const server = http.createServer((req, res) => {
        const { remoteAddress, remoteFamily, remotePort, localAddress, localPort } = req.socket;
        request.resolve({ remoteAddress, remoteFamily, remotePort, localAddress, localPort, host: req.headers.host });
        res.end();
      });
      server.listen(0, host);
      await once(server, "listening");
      try {
        const listening = server.address() as net.AddressInfo;
        // The address that the server printed connects to it.
        const [response] = (await once(
          http.get({ host: listening.address, port: listening.port, agent: false }),
          "response",
        )) as [http.IncomingMessage];
        const clientPort = response.socket.localPort;
        response.resume();
        await once(response, "end");
        assert.deepStrictEqual(
          { listening, request: await request.promise },
          {
            listening: { address: host, family, port: listening.port },
            request: {
              remoteAddress: host,
              remoteFamily: family,
              remotePort: clientPort,
              localAddress: host,
              localPort: listening.port,
              // The client sends the zone: https://github.com/nodejs/node/blob/v26.3.0/lib/_http_client.js#L375-L391
              host: family === "IPv6" ? `[${host}]:${listening.port}` : `${host}:${listening.port}`,
            },
          },
        );
      } finally {
        server.close();
      }
    });
  }

  test("server.address() is the address of the last listen()", () => addressFollowsListen(http.createServer()));
});

// The certificate is not for these addresses, and no test here is about that.
const key = readFileSync(new URL("../tls/fixtures/agent1-key.pem", import.meta.url));
const cert = readFileSync(new URL("../tls/fixtures/agent1-cert.pem", import.meta.url));

const endsOf = (host: string, family: string) => (remotePort: number, localPort: number) => ({
  remoteAddress: host,
  remoteFamily: family,
  remotePort,
  localAddress: host,
  localPort,
  address: { address: host, family, port: localPort },
});
const allAddressesOf = (socket: net.Socket) => ({
  remoteAddress: socket.remoteAddress,
  remoteFamily: socket.remoteFamily,
  remotePort: socket.remotePort,
  localAddress: socket.localAddress,
  localPort: socket.localPort,
  address: socket.address(),
});

describe("node:tls", () => {
  for (const [name, host, family, skip] of [
    ["a link-local address, with the zone", linkLocal?.scoped, "IPv6", !linkLocal],
    ["127.0.0.1", "127.0.0.1", "IPv4", false],
  ] as const) {
    test(`every address of a connection over ${name}`, { skip }, async () => {
      const server = tls.createServer({ key, cert });
      server.listen(0, host);
      await once(server, "listening");
      const listening = server.address() as net.AddressInfo;
      const secure = once(server, "secureConnection") as Promise<[tls.TLSSocket]>;
      const client = tls.connect({ host: listening.address, port: listening.port, rejectUnauthorized: false });
      await once(client, "secureConnect");
      const [accepted] = await secure;
      try {
        const end = endsOf(host!, family);
        const [port, clientPort] = [listening.port, client.localPort!];
        assert.deepStrictEqual(
          { listening, client: allAddressesOf(client), accepted: allAddressesOf(accepted) },
          {
            listening: { address: host, family, port },
            client: end(port, clientPort),
            accepted: end(clientPort, port),
          },
        );
      } finally {
        client.destroy();
        accepted.destroy();
        server.close();
      }
    });

    test(`a TLSSocket over a connection over ${name}`, { skip }, async () => {
      const upgraded = Promise.withResolvers<{ tls: object; raw: object }>();
      const server = net.createServer(raw => {
        const socket = new tls.TLSSocket(raw, { isServer: true, key, cert });
        socket.on("error", upgraded.reject);
        socket.on("secure", () => upgraded.resolve({ tls: allAddressesOf(socket), raw: allAddressesOf(raw) }));
        socket.resume();
      });
      server.listen(0, host);
      await once(server, "listening");
      const { port } = server.address() as net.AddressInfo;
      const raw = net.connect(port, host!);
      await once(raw, "connect");
      const client = tls.connect({ socket: raw, rejectUnauthorized: false });
      try {
        await once(client, "secureConnect");
        const end = endsOf(host!, family);
        const clientPort = raw.localPort!;
        assert.deepStrictEqual(
          { client: { tls: allAddressesOf(client), raw: allAddressesOf(raw) }, accepted: await upgraded.promise },
          {
            client: { tls: end(port, clientPort), raw: end(port, clientPort) },
            accepted: { tls: end(clientPort, port), raw: end(clientPort, port) },
          },
        );
      } finally {
        client.destroy();
        server.close();
      }
    });
  }
});

describe("node:https", () => {
  for (const [name, host, family, skip] of [
    ["a link-local address, with the zone", linkLocal?.scoped, "IPv6", !linkLocal],
    ["127.0.0.1", "127.0.0.1", "IPv4", false],
  ] as const) {
    test(`server.address(), req.socket and the socket of the client on ${name}`, { skip }, async () => {
      const request = Promise.withResolvers<object>();
      const server = https.createServer({ key, cert }, (req, res) => {
        const { remoteAddress, remoteFamily, remotePort, localAddress, localPort } = req.socket;
        request.resolve({ remoteAddress, remoteFamily, remotePort, localAddress, localPort });
        res.end();
      });
      server.listen(0, host);
      await once(server, "listening");
      try {
        const listening = server.address() as net.AddressInfo;
        const [response] = (await once(
          https.get({ host: listening.address, port: listening.port, agent: false, rejectUnauthorized: false }),
          "response",
        )) as [http.IncomingMessage];
        const client = allAddressesOf(response.socket);
        response.resume();
        await once(response, "end");
        const end = endsOf(host!, family);
        const { address: _, ...accepted } = end(client.localPort!, listening.port);
        assert.deepStrictEqual(
          { listening, request: await request.promise, client },
          {
            listening: { address: host, family, port: listening.port },
            request: accepted,
            client: end(listening.port, client.localPort!),
          },
        );
      } finally {
        server.close();
      }
    });
  }

  test("server.address() is the address of the last listen()", () =>
    addressFollowsListen(https.createServer({ key, cert })));
});

// Only in Bun: when Node.js runs this file it must not spawn itself again.
if (typeof Bun !== "undefined") {
  const { bunEnv, bunExe, cmdWithLinkLocalInterface, nodeExeAtLeast, tempDir, tls } = await import("harness");
  const { createSocketPair, formatSocketAddress } = await import("bun:internal-for-testing");
  // The expected values above are those of v26.3.0.
  const node = nodeExeAtLeast("26.3.0");

  describe("Node.js compatibility", () => {
    (node ? test : test.skip)("all tests pass in Node.js", async () => {
      // A direct run, not `node --test`: the runner mode forks a second node
      // process per file. node:test still exits non-zero on any failure.
      await using proc = Bun.spawn({
        cmd: [node!, fileURLToPath(import.meta.url)],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      assert.deepStrictEqual({ exitCode, output: exitCode === 0 ? "" : stdout + stderr }, { exitCode: 0, output: "" });
    });
  });

  // A worker prints its addresses as any other process does, and the primary gets them for its 'listening' event.
  // For a server on a port that is not 0, the address of that event is what address() of the worker's server printed.
  describe("node:cluster", () => {
    const fixture = `
      const cluster = require("node:cluster");
      const http = require("node:http");
      const net = require("node:net");
      const [host, policy] = process.argv.slice(2);
      if (cluster.isPrimary) {
        cluster.schedulingPolicy = policy === "SCHED_RR" ? cluster.SCHED_RR : cluster.SCHED_NONE;
        // A port that is free: the worker listens on it by its number.
        const probe = net.createServer().listen(0, host, () => {
          const { port: fixedPort } = probe.address();
          probe.close(() => {
            const worker = cluster.fork({ FIXED_PORT: fixedPort });
            const seen = { listening: [] };
            const report = () => {
              if (seen.listening.length < 3 || !seen.worker) return;
              console.log(JSON.stringify(seen));
              worker.disconnect();
            };
            cluster.on("listening", (_worker, { address, port }) => {
              if (seen.listening.push(address) === 1) net.connect(port, address).on("error", () => {}).resume();
              report();
            });
            worker.on("message", message => {
              seen.worker = message;
              report();
            });
          });
        });
      } else {
        const web = http.createServer();
        const fixed = http.createServer();
        const server = net.createServer(socket => {
          const { remoteAddress, localAddress } = socket;
          socket.destroy();
          web.listen(0, host, () => {
            fixed.listen(Number(process.env.FIXED_PORT), host, () => {
              process.send({
                net: server.address().address,
                remoteAddress,
                localAddress,
                http: web.address().address,
                fixed: fixed.address().address,
              });
            });
          });
        });
        server.listen(0, host);
      }
    `;

    for (const policy of ["SCHED_RR", "SCHED_NONE"]) {
      for (const [runtime, exe] of [
        ["Bun", bunExe()],
        ["Node.js", node],
      ] as const) {
        test(
          `${policy}: every address of a worker on a link-local address, in ${runtime}`,
          { skip: !linkLocal || !exe },
          async () => {
            using dir = tempDir("cluster-zone", { "main.cjs": fixture });
            await using proc = Bun.spawn({
              cmd: [exe!, "main.cjs", linkLocal!.scoped, policy],
              env: bunEnv,
              cwd: String(dir),
              stdout: "pipe",
              stderr: "pipe",
            });
            const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
            const { scoped } = linkLocal!;
            const expected = {
              listening: [scoped, scoped, scoped],
              worker: { net: scoped, remoteAddress: scoped, localAddress: scoped, http: scoped, fixed: scoped },
            };
            assert.deepStrictEqual(
              { stdout: stdout.trim(), stderr, exitCode },
              { stdout: JSON.stringify(expected), stderr: "", exitCode: 0 },
            );
          },
        );
      }
    }
  });

  // A rule matches an address, and the zone that a link-local peer is printed with is no part of it. net.isIP()
  // accepts only some interface names in a zone. Node.js v26.3.0 does not check a peer on docker_gwbridge:
  // https://github.com/nodejs/node/blob/v26.3.0/lib/net.js#L2338-L2346
  // Since v26.14.0 it closes such a peer, whatever the rules are:
  // https://github.com/nodejs/node/blob/v26.14.0/lib/net.js#L2793-L2804
  describe("node:net, where Bun is not as Node.js", () => {
    // BLOCKED is the start of a /10 that the blockList names.
    const serverScript = `
      const net = require("node:net");
      const blockList = new net.BlockList();
      blockList.addSubnet(process.env.BLOCKED, 10, "ipv6");
      const events = [];
      const server = net.createServer({ blockList }, socket => {
        events.push(["connection", socket.remoteAddress]);
        socket.destroy();
      });
      server.on("drop", () => events.push(["drop"]));
      server.listen(0, "::", () => {
        const client = net.connect(server.address().port, "fe80::1%docker_gwbridge").resume();
        client.on("error", error => events.push(["error", error.code]));
        client.on("close", () => {
          console.log(JSON.stringify({ events, isIP: net.isIP("fe80::1%docker_gwbridge") }));
          server.close();
        });
      });
    `;
    // A worker gets each connection from the primary, and checks the peer on a path of its own.
    const clusterScript = `
      const cluster = require("node:cluster");
      const net = require("node:net");
      if (cluster.isPrimary) {
        const worker = cluster.fork();
        worker.on("message", events => {
          console.log(JSON.stringify({ events }));
          worker.disconnect();
        });
        cluster.on("listening", (_worker, { port }) => {
          const client = net.connect(port, "fe80::1%docker_gwbridge").resume();
          client.on("error", () => {});
          client.on("close", () => worker.send("report"));
        });
      } else {
        const blockList = new net.BlockList();
        blockList.addSubnet(process.env.BLOCKED, 10, "ipv6");
        const events = [];
        const server = net.createServer({ blockList }, socket => {
          events.push(["connection", socket.remoteAddress]);
          socket.destroy();
        });
        server.on("drop", () => events.push(["drop"]));
        process.on("message", () => server.close(() => process.send(events)));
        server.listen(0, "::");
      }
    `;
    const cmd = cmdWithLinkLocalInterface("docker_gwbridge", ["main.js"]);

    for (const [name, script, more] of [
      ["a server", serverScript, { isIP: 0 }],
      ["a cluster worker", clusterScript, {}],
    ] as const) {
      for (const [blocked, does, events] of [
        ["fe80::", "closes a link-local peer, whatever the name of its interface", []],
        ["fc00::", "takes such a peer that no rule names", [["connection", "fe80::1%docker_gwbridge"]]],
      ] as const) {
        (cmd ? test : test.skip)(`a blockList of ${name} ${does}`, async () => {
          using dir = tempDir("blocklist-zone", { "main.js": script });
          await using proc = Bun.spawn({
            cmd: cmd!,
            env: { ...bunEnv, BLOCKED: blocked },
            cwd: String(dir),
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          assert.deepStrictEqual(
            { stdout: stdout.trim(), stderr, exitCode },
            { stdout: JSON.stringify({ events, ...more }), stderr: "", exitCode: 0 },
          );
        });
      }
    }

    // if_indextoname() of glibc and of musl opens a socket, so it finds no interface where no descriptor is left.
    // Node.js throws there (uv_if_indextoiid, ENOENT). Bun asks the socket that has the address. The sender of a
    // datagram is printed the same way, for Bun.udpSocket too: there the zone was the index of the interface.
    const atTheLimit = linkLocal !== undefined && process.platform === "linux";
    test("a link-local address has its zone where no descriptor is left", { skip: !atTheLimit }, async () => {
      const script = `
        const dgram = require("node:dgram");
        const fs = require("node:fs");
        const http = require("node:http");
        const net = require("node:net");
        const { once } = require("node:events");
        const { createSocketPair, formatSocketAddress } = require("bun:internal-for-testing");
        const host = process.env.HOST;
        const server = net.createServer();
        await once(server.listen(0, host), "listening");
        const connection = once(server, "connection");
        const client = net.connect(server.address().port, host);
        await once(client, "connect");
        const [accepted] = await connection;
        const web = http.createServer();
        await once(web.listen(0, host), "listening");
        const udp = dgram.createSocket("udp6");
        udp.bind(0, host);
        await once(udp, "listening");
        // Each sender has its peer before the limit, so that its send opens nothing.
        const udpPeer = dgram.createSocket("udp6");
        await new Promise(resolve => udpPeer.connect(udp.address().port, host, resolve));
        const bunSender = Promise.withResolvers();
        const bunUdp = await Bun.udpSocket({
          hostname: host,
          socket: { data: (_socket, _data, _port, address) => bunSender.resolve(address) },
        });
        const bunPeer = await Bun.udpSocket({ hostname: "::", connect: { hostname: host, port: bunUdp.port } });
        const [anySocket] = createSocketPair();

        const held = [];
        try {
          for (;;) held.push(fs.openSync("/dev/null", "r"));
        } catch (error) {
          if (error.code !== "EMFILE") throw error;
        }
        const message = once(udp, "message");
        udpPeer.send("x");
        const [, rinfo] = await message;
        bunPeer.send("x");
        const seen = {
          held: held.length > 0,
          accepted: [accepted.remoteAddress, accepted.localAddress],
          client: [client.remoteAddress, client.localAddress],
          server: server.address().address,
          web: web.address().address,
          udp: udp.address().address,
          rinfo: rinfo.address,
          bunUdpSender: await bunSender.promise,
          // Interface 1 is lo. With a socket to ask, the printer opens nothing. With none, it finds no name.
          printerWithSocket: formatSocketAddress("fe80::1%1", 1, anySocket).address,
          printerWithoutSocket: formatSocketAddress("fe80::1%1", 1).address,
        };
        for (const fd of held) fs.closeSync(fd);
        console.log(JSON.stringify(seen));
        process.exit(0);
      `;
      const host = linkLocal!.scoped;
      await using proc = Bun.spawn({
        cmd: ["sh", "-c", 'ulimit -n 128 && exec "$0" "$@"', bunExe(), "-e", script],
        env: { ...bunEnv, HOST: host },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const expected = {
        held: true,
        accepted: [host, host],
        client: [host, host],
        server: host,
        web: host,
        udp: host,
        rinfo: host,
        bunUdpSender: host,
        printerWithSocket: "fe80::1%lo",
        printerWithoutSocket: "fe80::1%1",
      };
      assert.deepStrictEqual(
        { stdout: stdout.trim(), stderr, exitCode },
        { stdout: JSON.stringify(expected), stderr: "", exitCode: 0 },
      );
    });

    // Node.js sets the fields of an address with [[Set]], so a setter on Object.prototype gets them:
    // https://github.com/nodejs/node/blob/v26.3.0/src/tcp_wrap.cc#L553-L579
    // Here they are own properties. A blockList of a cluster worker reads the peer from them.
    test("the address of a socket does not go through Object.prototype", async () => {
      const script = `
        const net = require("node:net");
        const fields = ["address", "family", "port"];
        const server = net.createServer(socket => {
          const set = [];
          for (const field of fields) {
            Object.defineProperty(Object.prototype, field, {
              configurable: true,
              get: () => "inherited",
              set: () => void set.push(field),
            });
          }
          const { remoteAddress, remoteFamily, localAddress, localFamily } = socket;
          for (const field of fields) delete Object.prototype[field];
          console.log(JSON.stringify({ remoteAddress, remoteFamily, localAddress, localFamily, set }));
          socket.destroy();
          server.close();
        });
        server.listen(0, "127.0.0.1", () => {
          net.connect(server.address().port, "127.0.0.1").on("error", () => {}).resume();
        });
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const expected = {
        remoteAddress: "127.0.0.1",
        remoteFamily: "IPv4",
        localAddress: "127.0.0.1",
        localFamily: "IPv4",
        set: [],
      };
      assert.deepStrictEqual(
        { stdout: stdout.trim(), stderr, exitCode },
        { stdout: JSON.stringify(expected), stderr: "", exitCode: 0 },
      );
    });
  });

  // For an address that is not link-local, address() of an http server is the object of Bun.serve: one for a listen().
  // For a link-local address it asks the kernel at each call, as Node.js does for every address.
  describe("node:http, where Bun is not as Node.js", () => {
    test("server.address() is one object for a listen() on 127.0.0.1", async () => {
      const server = http.createServer();
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const first = server.address();
      assert.strictEqual(server.address(), first);
      server.close();
      await once(server, "close");
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        assert.notStrictEqual(server.address(), first);
      } finally {
        server.close();
      }
    });

    test("server.address() is a new object at each call on a link-local address", { skip: !linkLocal }, async () => {
      const server = http.createServer();
      server.listen(0, linkLocal!.scoped);
      await once(server, "listening");
      try {
        const first = server.address() as net.AddressInfo;
        assert.notStrictEqual(server.address(), first);
        assert.deepStrictEqual(server.address(), { address: linkLocal!.scoped, family: "IPv6", port: first.port });
      } finally {
        server.close();
      }
    });
  });

  // The printer of the addresses that node:* reads from a socket, on addresses that no interface of the host needs to
  // have: https://github.com/nodejs/node/blob/v26.3.0/src/tcp_wrap.cc#L520-L596
  describe("the printer of a node:* address", () => {
    // "lo" or "lo0". On Windows a zone is the index of an interface, and any index prints.
    const zone =
      process.platform === "win32"
        ? "1"
        : Object.entries(os.networkInterfaces()).find(([, addresses]) => addresses?.some(a => a.internal))![0];
    const printed = (host: string, fd?: number) => formatSocketAddress(host, 4321, fd);
    const ipv6 = (address: string) => ({ address, family: "IPv6", port: 4321 });

    test("only a link-local address with a scope id is printed with a zone", () => {
      assert.deepStrictEqual(
        {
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
        },
        {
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
        },
      );
    });

    // Linux asks the socket for the name of the interface. The test at the descriptor limit tells that from a lookup
    // that opens a socket.
    test("a socket is asked for the name of the interface", { skip: process.platform !== "linux" }, () => {
      const [fd, other] = createSocketPair();
      try {
        assert.deepStrictEqual(
          [printed(`fe80::1%${zone}`, fd), printed("fe80::1%2147483647", fd)],
          [ipv6(`fe80::1%${zone}`), ipv6("fe80::1%2147483647")],
        );
      } finally {
        closeSync(fd);
        closeSync(other);
      }
    });

    // The text is that of libuv's inet_ntop(). net.SocketAddress of Node.js prints an address with it, without a zone.
    (node ? test : test.skip)("a link-local address is printed as Node.js prints it", async () => {
      // A fixed sequence, so that a failure can be run again.
      let state = 0x9e3779b9;
      const next = () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
      };
      // fe80::/10, and a group is zero three times in four, so that runs of zeros of every length are at every place.
      const addresses = Array.from({ length: 2000 }, () =>
        [
          (0xfe80 + (next() % 0x40)).toString(16),
          ...Array.from({ length: 7 }, () => (next() % 4 === 0 ? (next() % 0x10000).toString(16) : "0")),
        ].join(":"),
      );
      const script = `
        const { SocketAddress } = require("node:net");
        const addresses = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
        console.log(JSON.stringify(addresses.map(address => new SocketAddress({ address, family: "ipv6" }).address)));
      `;
      await using proc = Bun.spawn({
        cmd: [node!, "-e", script],
        env: bunEnv,
        stdin: new Blob([JSON.stringify(addresses)]),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      assert.deepStrictEqual({ stderr, exitCode }, { stderr: "", exitCode: 0 });
      assert.deepStrictEqual(
        addresses.map(address => printed(`${address}%${zone}`).address),
        (JSON.parse(stdout) as string[]).map(address => `${address}%${zone}`),
      );
    });
  });

  // The getters of Bun's own sockets print a link-local address without its zone, as they did. The zone is Node's rule
  // for node:*, and this change does not give it to them: these tests pass without it.
  describe("Bun.*, where a link-local address has no zone", () => {
    const skip = !linkLocal;
    const unzoned = { address: linkLocal?.address, family: "IPv6" };

    async function text(stream: AsyncIterable<Buffer>) {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return Buffer.concat(chunks).toString();
    }

    test("Bun.serve: address, requestIP() over HTTP/1.1 and HTTP/2, and a ServerWebSocket", { skip }, async () => {
      const upgraded = Promise.withResolvers<string>();
      using server = Bun.serve({
        hostname: linkLocal!.scoped,
        port: 0,
        http2: true,
        fetch: (req, server) => (server.upgrade(req) ? undefined : Response.json(server.requestIP(req))),
        websocket: {
          open(ws) {
            upgraded.resolve(ws.remoteAddress);
            ws.close();
          },
          message() {},
        },
      });
      const port = server.port!;
      assert.deepStrictEqual(server.address, { ...unzoned, port });

      // A URL cannot hold a zone, so each client gets the address for its connection only.
      const [response] = (await once(
        http.get({ host: linkLocal!.scoped, port, agent: false, setHost: false, headers: { host: "localhost" } }),
        "response",
      )) as [http.IncomingMessage];
      const http1Port = response.socket.localPort;
      assert.deepStrictEqual(JSON.parse(await text(response)), { ...unzoned, port: http1Port });

      const connection = net.connect(port, linkLocal!.scoped);
      const session = http2.connect("http://localhost", { createConnection: () => connection });
      try {
        const body = await text(session.request({ ":path": "/" }));
        assert.deepStrictEqual(JSON.parse(body), { ...unzoned, port: connection.localPort });
      } finally {
        session.destroy();
      }

      const socket = net.connect(port, linkLocal!.scoped);
      socket.on("error", upgraded.reject);
      socket.on("close", () => upgraded.reject(new Error("the connection closed before the upgrade")));
      socket.write(
        "GET / HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
      );
      try {
        assert.strictEqual(await upgraded.promise, linkLocal!.address);
      } finally {
        socket.destroy();
      }
    });

    for (const [name, serverTLS, clientTLS] of [
      ["TCP", undefined, undefined],
      ["TLS", tls, { rejectUnauthorized: false }],
    ] as const) {
      test(
        `Bun.listen and Bun.connect over ${name}: getsockname(), localAddress and remoteAddress`,
        { skip },
        async () => {
          const addressesOf = (socket: Bun.Socket) => ({
            localAddress: socket.localAddress,
            localFamily: socket.localFamily,
            remoteAddress: socket.remoteAddress,
            remoteFamily: socket.remoteFamily,
          });
          const accepted = Promise.withResolvers<ReturnType<typeof addressesOf>>();
          using server = Bun.listen({
            hostname: linkLocal!.scoped,
            port: 0,
            tls: serverTLS,
            socket: { open: socket => accepted.resolve(addressesOf(socket)), data() {} },
          });
          const client = await Bun.connect({
            hostname: linkLocal!.scoped,
            port: server.port,
            tls: clientTLS,
            socket: { data() {} },
          });
          try {
            const { address } = linkLocal!;
            const expected = {
              localAddress: address,
              localFamily: "IPv6",
              remoteAddress: address,
              remoteFamily: "IPv6",
            };
            // node:net reads the address of its server with an argument that this call does not give.
            const sockname = {};
            (server as unknown as { getsockname(out: object): void }).getsockname(sockname);
            assert.deepStrictEqual(
              { client: addressesOf(client), accepted: await accepted.promise, sockname },
              { client: expected, accepted: expected, sockname: { ...unzoned, port: server.port } },
            );
          } finally {
            client.end();
          }
        },
      );
    }

    // One string of Bun.udpSocket has the zone, and had it before: the sender of a datagram. A reply needs it, and
    // node:dgram gets its rinfo from the same callback.
    test(
      "Bun.udpSocket: address and remoteAddress, and the sender of a datagram, with its zone",
      { skip },
      async () => {
        const sender = Promise.withResolvers<object>();
        using server = await Bun.udpSocket({
          hostname: linkLocal!.scoped,
          socket: { data: (_socket, _data, port, address) => sender.resolve({ address, port }) },
        });
        using client = await Bun.udpSocket({
          hostname: "::",
          connect: { hostname: linkLocal!.scoped, port: server.port },
        });
        assert.deepStrictEqual(
          { server: server.address, remoteAddress: client.remoteAddress, client: client.address },
          {
            server: { ...unzoned, port: server.port },
            remoteAddress: { ...unzoned, port: server.port },
            client: { ...unzoned, port: client.port },
          },
        );
        client.send("hello");
        assert.deepStrictEqual(await sender.promise, { address: linkLocal!.scoped, port: client.port });
      },
    );
  });
}
