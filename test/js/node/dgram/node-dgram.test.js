import { afterAll, beforeAll, describe, expect, it, jest, test } from "bun:test";
import { bunEnv, bunExe, isIPv6, isLinux, isMacOS, isWindows } from "harness";
import * as dgram from "node:dgram";
import { create as createDomain } from "node:domain";
import { once } from "node:events";
import { BlockList } from "node:net";
import { networkInterfaces } from "node:os";

test("Symbol.asyncDispose doesn't pass a promise-settling internal to a patched Function.prototype.bind", async () => {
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
      const dgram = await import("node:dgram");
      const socket = dgram.createSocket("udp4");
      socket.connect(1, "127.0.0.1");
      await socket[Symbol.asyncDispose]();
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
});

// close() from inside a 'message' handler must stop delivery of the remaining
// datagrams in the current recvmmsg batch. Node guarantees no 'message' fires
// after 'close'; previously bun replayed the rest of the batch into a handle
// whose 'close' event and close() callback had already fired.
test("node:dgram close() inside 'message' handler stops remaining batch datagrams", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      import dgram from "node:dgram";
      const trace = [];
      const rx = dgram.createSocket("udp4");
      await new Promise(r => rx.bind(0, "127.0.0.1", r));
      const port = rx.address().port;
      const closed = Promise.withResolvers();
      rx.on("message", d => {
        trace.push("message:" + d.toString());
        if (d.toString() === "0") {
          rx.close(() => {
            trace.push("closeCallback");
            closed.resolve();
          });
        }
      });
      rx.on("close", () => trace.push("closeEvent"));
      const tx = dgram.createSocket("udp4");
      tx.on("error", () => {});
      // Queue a burst on the kernel rx buffer before the loop dispatches
      // 'message': every send is started before the loop gets a turn. Where
      // loopback delivers during the send, as on Linux, that yields a
      // multi-packet recvmmsg batch.
      const sends = [];
      for (let i = 0; i < 16; i++) {
        sends.push(new Promise(r => tx.send(String(i), port, "127.0.0.1", r)));
      }
      await Promise.all(sends);
      // Nothing says when the datagrams arrive. The poll that dispatches the
      // first one would dispatch the rest of its batch, and is over a turn later.
      await closed.promise;
      await new Promise(r => setImmediate(r));
      tx.close();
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
  const trace = JSON.parse(stdout.trim());
  // The socket closes on the first datagram. Node ordering: 'close' event
  // first, then the close() callback (both via queueMicrotask in dgram.ts).
  expect({ stderr, trace }).toEqual({
    stderr: "",
    trace: ["message:0", "closeEvent", "closeCallback"],
  });
  expect(exitCode).toBe(0);
});

test.each([
  ["that the engine holds as a double", port => new Float64Array([port])[0]],
  ["that is a string", port => String(port)],
  ["that is a string in hexadecimal", port => "0x" + port.toString(16)],
])("node:dgram connect() takes a port %s", async (_, spell) => {
  await using server = dgram.createSocket("udp4");
  await using client = dgram.createSocket("udp4");
  await new Promise(resolve => server.bind(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const { promise, resolve, reject } = Promise.withResolvers();
  client.connect(spell(port), "127.0.0.1", error => (error ? reject(error) : resolve()));
  await promise;
  expect(client.remoteAddress().port).toBe(port);
});

test("node:dgram Symbol.asyncDispose closes the socket and resolves after 'close'", async () => {
  const socket = dgram.createSocket("udp4");
  await new Promise(resolve => socket.bind(0, "127.0.0.1", resolve));
  const events = [];
  socket.on("close", () => events.push("close"));
  await socket[Symbol.asyncDispose]();
  events.push("disposed");
  expect(events).toEqual(["close", "disposed"]);
  // The handle is gone, so disposing again resolves without touching the socket.
  await expect(socket[Symbol.asyncDispose]()).resolves.toBeUndefined();
  expect(() => socket.address()).toThrow(expect.objectContaining({ code: "ERR_SOCKET_DGRAM_NOT_RUNNING" }));
});

describe("dgram.Socket", () => {
  const uv = process.binding("uv");
  const addresses = Object.entries(networkInterfaces()).flatMap(([name, list]) => list.map(it => ({ name, ...it })));
  const hasIPv6Loopback = addresses.some(it => it.address === "::1");
  const linkLocal = addresses.find(it => it.address.startsWith("fe80:"));

  /** In order, so that an extra or a missing property shows too. */
  const shape = err => [err.message, ...Object.entries(err)];
  const uvError = (syscall, code, address, port) => [
    [syscall, code, port ? `${address}:${port}` : address].filter(Boolean).join(" "),
    ["errno", uv[`UV_${code}`]],
    ["code", code],
    ["syscall", syscall],
    ...(address ? [["address", address]] : []),
    ...(port ? [["port", port]] : []),
  ];
  function outcome(call) {
    try {
      return call();
    } catch (err) {
      return err.syscall ? shape(err) : err.code;
    }
  }
  async function bound(options = "udp4", address = "127.0.0.1") {
    const socket = dgram.createSocket(options);
    await once(socket.bind(0, address), "listening");
    return socket;
  }
  const peer = dgram.createSocket("udp4");
  let peerPort;
  beforeAll(async () => {
    await once(peer.bind(0, "127.0.0.1"), "listening");
    peerPort = peer.address().port;
  });
  afterAll(() => void peer.close());

  const failure = {
    bind: (socket, address) => once(socket.bind(peerPort, address), "error").then(([err]) => err),
    connect: (socket, address) => new Promise(resolve => socket.connect(peerPort, address, resolve)),
    send: (socket, address) => new Promise(resolve => socket.send("x", peerPort, address, resolve)),
  };

  test("bind() to a port that is in use", async () => {
    await using taken = await bound();
    await using socket = dgram.createSocket("udp4");
    const { port } = taken.address();
    const [err] = await once(socket.bind(port, "127.0.0.1"), "error");
    expect(shape(err)).toEqual(uvError("bind", "EADDRINUSE", "127.0.0.1", port));
  });

  test("bind() with ipv6Only on udp4", async () => {
    await using socket = dgram.createSocket({ type: "udp4", ipv6Only: true });
    const [err] = await once(socket.bind(), "error");
    expect(shape(err)).toEqual(uvError("bind", "EINVAL", "0.0.0.0"));
  });

  test.each([
    [port => `${port}`, true],
    [port => port + 0.5, true],
    [() => "localhost", false],
    [() => -0.5, false],
  ])("bind() converts the port %s", async (spell, isSame) => {
    await using taken = await bound({ type: "udp4", reuseAddr: true });
    await using socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const { port } = taken.address();
    await once(socket.bind(spell(port), "127.0.0.1"), "listening");
    if (isSame) expect(socket.address().port).toBe(port);
  });

  // Unlike Node.js, which binds the port modulo 65536.
  test.each([-1, 65536, 2 ** 32 + 80, Infinity])("bind() refuses the port %p", async port => {
    await using socket = dgram.createSocket("udp4");
    const [err] = await once(socket.bind(port, "127.0.0.1"), "error");
    expect([err.code, err.syscall, err.port]).toEqual(["EINVAL", "bind", port]);
  });

  describe.each(Object.keys(failure))("%s() takes an address of the socket's family", method => {
    test("udp4", async () => {
      await using socket = dgram.createSocket("udp4");
      expect(shape(await failure[method](socket, "::1"))).toEqual(uvError(method, "EINVAL", "::1", peerPort));
    });

    test.skipIf(!hasIPv6Loopback)("udp6", async () => {
      await using socket = dgram.createSocket("udp6");
      expect(shape(await failure[method](socket, "127.0.0.1"))).toEqual(
        uvError(method, "EINVAL", "127.0.0.1", peerPort),
      );
    });

    test.each(["localhost", "nowhere", "127.1", "127.0.0.01", "127.0.0.1%lo", "127.0.0.1\0", "", undefined, 1])(
      "and not %p from a lookup",
      async answer => {
        const lookup = (host, family, callback) =>
          process.nextTick(callback, null, host === "x" ? answer : host, family);
        await using socket = dgram.createSocket({ type: "udp4", lookup });
        const err = await failure[method](socket, "x");
        expect([err?.code, err?.syscall]).toEqual(["EINVAL", method]);
        expect(outcome(() => socket.remoteAddress())).toBe("ERR_SOCKET_DGRAM_NOT_CONNECTED");
      },
    );
  });

  test.each([[["127.0.0.1"]], [new String("127.0.0.1")], [{ toString: () => "127.0.0.1" }]])(
    "a lookup can answer with %p",
    async answer => {
      const lookup = (host, family, callback) => process.nextTick(callback, null, answer, family);
      await using target = await bound({ type: "udp4", lookup }, "x");
      await using socket = dgram.createSocket({ type: "udp4", lookup });
      const { port } = target.address();
      expect(await new Promise(resolve => socket.send("a", port, "x", resolve))).toBeNull();
      expect(String((await once(target, "message"))[0])).toBe("a");
      expect(await new Promise(resolve => socket.connect(port, "x", resolve))).toBeUndefined();
      expect([target.address().address, socket.remoteAddress().address]).toEqual(["127.0.0.1", "127.0.0.1"]);
    },
  );

  test.each(["bind", "connect", "send"])("%s() converts the answer of a lookup once", async method => {
    const toString = jest.fn(() => "x");
    const lookup = (host, family, callback) => process.nextTick(callback, null, host === "x" ? { toString } : host);
    await using socket = dgram.createSocket({ type: "udp4", lookup, sendBlockList: new BlockList() });
    expect((await failure[method](socket, "x")).code).toBe("EINVAL");
    expect(toString).toHaveBeenCalledTimes(1);
  });

  test("a socket that is closed by the conversion of an argument", async () => {
    const closing = (socket, value) => () => (socket.close(), value);
    const first = dgram.createSocket("udp4");
    const events = jest.fn();
    first.on("listening", events).on("error", events);
    await once(first.bind({ port: { valueOf: closing(first, 0) }, address: "127.0.0.1" }), "close");
    expect(events).not.toHaveBeenCalled();

    const second = dgram.createSocket("udp4");
    const options = Object.defineProperty({}, "port", { get: closing(second, 0) });
    expect(outcome(() => second.bindSync(options))).toBe("ERR_SOCKET_DGRAM_NOT_RUNNING");
  });

  test.each([[new Proxy(Buffer.from("x"), {})], [Object.create(Buffer.prototype)]])(
    "send() refuses a list with what only looks like a Buffer",
    async lookalike => {
      await using socket = await bound();
      expect(outcome(() => socket.send([lookalike], peerPort, "127.0.0.1"))).toBe("ERR_INVALID_ARG_TYPE");
    },
  );

  test.skipIf(isMacOS).each([["udp4", "0.0.0.0"], ...(hasIPv6Loopback ? [["udp6", "::"]] : [])])(
    "send() to the unspecified address of %s reaches this machine",
    async (type, address) => {
      await using socket = await bound(type, address);
      expect(await new Promise(resolve => socket.send("x", socket.address().port, address, resolve))).toBeNull();
      expect(String((await once(socket, "message"))[0])).toBe("x");
    },
  );

  // The others look at SO_BROADCAST when they send.
  test.skipIf(!isLinux)("connect() that the kernel refuses", async () => {
    await using socket = await bound();
    const err = await failure.connect(socket, "255.255.255.255");
    expect(shape(err)).toEqual(uvError("connect", "EACCES", "255.255.255.255", peerPort));
  });

  test("send() to an address that is looked up while the socket connects", async () => {
    await using socket = await bound();
    const err = failure.send(socket, "127.0.0.1");
    socket.connectSync(peerPort);
    expect(shape(await err)).toEqual(uvError("send", "EISCONN", "127.0.0.1", peerPort));
  });

  test.each([
    [buffer => new Uint8Array(buffer), 0],
    [buffer => new DataView(buffer), 0],
    [buffer => [new Uint8Array(buffer), "abc"], 3],
    [buffer => [new DataView(buffer), new Uint8Array(buffer)], 0],
  ])("send() of %s that is detached while the address is looked up", async (view, sent) => {
    await using socket = await bound();
    const buffer = new ArrayBuffer(4);
    const { promise, resolve } = Promise.withResolvers();
    socket.send(view(buffer), socket.address().port, "127.0.0.1", (...args) => resolve(args));
    buffer.transfer();
    expect(await promise).toEqual([null, sent]);
  });

  test.each(["bind", "connect"])("a lookup that answers %s() twice", async method => {
    const lookup = (host, family, callback) => {
      callback(null, "127.0.0.1", family);
      if (host === "x") callback(null, "127.0.0.1", family);
    };
    await using socket = dgram.createSocket({ type: "udp4", lookup });
    const { promise, resolve } = Promise.withResolvers();
    socket.on("error", resolve);
    socket[method](method === "bind" ? 0 : peerPort, "x");
    expect((await promise).code).toBe(method === "bind" ? "EINVAL" : "EISCONN");
  });

  test("'listening' comes in the tick of the lookup", async () => {
    await using socket = dgram.createSocket("udp4");
    const events = [];
    socket.bind(0, "127.0.0.1", () => events.push("listening"));
    await new Promise(resolve => process.nextTick(() => resolve(events.push("tick"))));
    expect(events).toEqual(["listening", "tick"]);
  });

  test.concurrent.each([
    ["'message'", `socket.on("message", boom).bind(0, "127.0.0.1", () => socket.send("x", socket.address().port));`],
    ["'listening'", `socket.bind(boom);`],
    ["'error'", `socket.prependListener("error", boom).bind(0, "::1");`],
  ])("what a %s listener throws is an uncaught exception", async (_, script) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const socket = require("node:dgram").createSocket("udp4");
        const report = where => (err, origin) => (console.log(where, err.message, origin), socket.close());
        const boom = () => { throw Object.assign(new Error("boom"), { syscall: "recv" }); };
        process.on("uncaughtException", report("process"));
        socket.on("error", report("socket"));
        ${script}`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: "process boom uncaughtException\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["is added to it", (domain, socket) => domain.add(socket)],
    ["hands it 'error'", (domain, socket) => socket.on("error", domain.intercept())],
  ])("a domain gets what a 'message' listener throws if the socket %s", async (_, attach) => {
    const domain = createDomain();
    await using socket = await bound();
    attach(domain, socket);
    socket.on("message", () => {
      throw new Error("from the listener");
    });
    socket.send("x", socket.address().port, "127.0.0.1");
    expect((await once(domain, "error"))[0].message).toBe("from the listener");
  });

  test.concurrent(
    "a domain leaves alone what a 'message' listener throws if the socket has no part in it",
    async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `require("node:domain").create();
        process.on("uncaughtException", err => (console.log(err), socket.close()));
        const socket = require("node:dgram").createSocket("udp4", () => { throw "text"; });
        socket.bind(0, "127.0.0.1", () => socket.send("x", socket.address().port, "127.0.0.1"));`,
        ],
        env: bunEnv,
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "text\n", stderr: "", exitCode: 0 });
    },
  );

  describe.each([
    ["run()", (domain, fn) => domain.run(fn)],
    ["enter()", (domain, fn) => (domain.enter(), fn(), domain.exit())],
  ])("the domain that bind() is called in by %s", (_, callIn) => {
    const refuse = Object.assign(new Error("refused"), { code: "EREFUSED" });
    test.each([
      ["EINVAL", "udp4", "::1"],
      ["ERR_SOCKET_BUFFER_SIZE", { type: "udp4", recvBufferSize: 2 ** 31 }, "127.0.0.1"],
      ["EREFUSED", { type: "udp4", lookup: (host, _, callback) => setImmediate(callback, refuse) }, "x"],
    ])("gets %s", async (code, options, address) => {
      const domain = createDomain();
      await using socket = dgram.createSocket(options);
      callIn(domain, () => socket.bind(0, address, () => {}));
      const [err] = await once(domain, "error");
      expect([err.code, err.domain === domain, err.domainThrown || err.domainEmitter === socket]).toEqual([
        code,
        true,
        true,
      ]);
      expect(socket.listenerCount("error")).toBe(0);
    });

    test("leaves the error to a listener", async () => {
      const handler = jest.fn();
      await using socket = dgram.createSocket("udp4");
      callIn(createDomain().on("error", handler), () => socket.bind(0, "::1"));
      expect((await once(socket, "error"))[0].code).toBe("EINVAL");
      expect(handler).not.toHaveBeenCalled();
    });

    test("leaves the error to the caller", async () => {
      await using socket = dgram.createSocket({ type: "udp4", lookup: (host, _, callback) => callback(null, host) });
      let thrown;
      callIn(
        createDomain().on("error", () => {}),
        () => (thrown = outcome(() => socket.bind(0, "::1"))),
      );
      expect(thrown).toEqual(uvError("bind", "EINVAL", "::1"));
    });
  });

  test.concurrent.each([
    `domain.add(socket); socket.bind(0, "::1")`,
    `domain.run(() => socket.bind(0, "::1"))`,
    `domain.run(() => dgram.createSocket({ type: "udp4", lookup: (host, _, cb) => cb(null, host) }).bind(0, "::1"))`,
  ])("a domain does not get what its handler throws: %s", async script => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const dgram = require("node:dgram");
        const domain = require("node:domain").create().on("error", err => {
          console.log("domain:", err.message);
          throw new Error("from the handler");
        });
        process.on("uncaughtException", err => console.log("uncaught:", err.message));
        const socket = dgram.createSocket("udp4");
        setImmediate(() => { ${script}; });`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({
      stdout: `domain: bind EINVAL ::1\nuncaught: from the handler\n`,
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.each([`"example.org"`, `function app() {}`])("the active domain can be %s", async value => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `require("node:domain").create();
        require("node:domain").active = process.domain = ${value};
        process.on("uncaughtException", err => console.log(err.message));
        require("node:dgram").createSocket("udp4").bind(0, "::1");`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "bind EINVAL ::1\n", stderr: "", exitCode: 0 });
  });

  test("a buffer size that cannot be set is thrown", async () => {
    await using socket = dgram.createSocket({
      type: "udp4",
      recvBufferSize: 2 ** 31,
      lookup: (h, f, cb) => cb(null, h),
    });
    expect(() => socket.bind()).toThrowWithCode(Error, "ERR_SOCKET_BUFFER_SIZE");
  });

  // Unlike in Node.js.
  test("a buffer size that cannot be set is an 'error' after an implicit bind", async () => {
    const socket = dgram.createSocket({ type: "udp4", sendBufferSize: 2 ** 31 });
    socket.send("x", peerPort, "127.0.0.1");
    expect((await once(socket, "error"))[0].code).toBe("ERR_SOCKET_BUFFER_SIZE");
    await once(socket.close(), "close");
  });

  // Unlike in Node.js.
  test.each([NaN, Infinity, 2 ** 32])("setMulticastTTL() refuses %p", async ttl => {
    await using socket = await bound();
    expect(outcome(() => socket.setMulticastTTL(ttl))).toEqual(uvError("setMulticastTTL", "EINVAL"));
  });

  test("addresses", async () => {
    await using socket = await bound();
    const { port } = socket.address();
    await once(socket.connect(port, "127.0.0.1") ?? socket, "connect");
    socket.send("xy");
    const [, rinfo] = await once(socket, "message");
    const entries = [
      ["address", "127.0.0.1"],
      ["family", "IPv4"],
      ["port", port],
    ];
    expect([rinfo, socket.address(), socket.remoteAddress()].map(Object.entries)).toEqual([
      [...entries, ["size", 2]],
      entries,
      entries,
    ]);
    expect(socket.address()).not.toBe(socket.address());
    expect(socket.remoteAddress()).not.toBe(socket.remoteAddress());
  });

  test.skipIf(!hasIPv6Loopback).each(["::1%lo", "::1%lo0", "::1%nowhere"])("%s is ::1", async address => {
    await using socket = await bound("udp6", address);
    const error = await failure.connect(socket, address);
    expect([error, socket.address().address, socket.remoteAddress().address]).toEqual([undefined, "::1", "::1"]);
  });

  test.skipIf(!hasIPv6Loopback).each(["::1", "::1%lo", "::1%lo_0"])("sendBlockList has %s", async answer => {
    const sendBlockList = new BlockList();
    sendBlockList.addAddress("::1", "ipv6");
    const lookup = (host, family, callback) => callback(null, host === "x" ? answer : host, family);
    await using socket = dgram.createSocket({ type: "udp6", lookup, sendBlockList });
    expect((await failure.send(socket, "x")).code).toBe("ERR_IP_BLOCKED");
    expect((await failure.connect(socket, "x")).code).toBe("ERR_IP_BLOCKED");
  });

  test.skipIf(!linkLocal)("a link-local address has its zone", async () => {
    const address = `${linkLocal.address}%${isWindows ? linkLocal.scopeid : linkLocal.name}`;
    await using socket = await bound("udp6", address);
    expect(await failure.connect(socket, `${linkLocal.address}%${linkLocal.scopeid}`)).toBeUndefined();
    expect([socket.address().address, socket.remoteAddress().address]).toEqual([address, address]);
  });

  test.skipIf(!hasIPv6Loopback)("disconnect() of a udp6 socket", async () => {
    await using target = await bound("udp6", "::1");
    await using socket = await bound("udp6", "::1");
    await failure.connect(socket, "::1");
    socket.disconnect();
    socket.send("x", target.address().port, "::1");
    expect(String((await once(target, "message"))[0])).toBe("x");
  });

  const group = "239.1.2.3";
  const sourceAndGroup = ["10.0.0.1", "232.1.1.1"];

  test.each([
    ["setBroadcast", [true], undefined],
    ["setMulticastLoopback", [16], 16],
    ["setMulticastTTL", [0], 0],
    ["setMulticastTTL", [0.5], 0.5],
    ["setMulticastTTL", [256], "EINVAL"],
    ["setTTL", [0], "EINVAL"],
    ["setMulticastInterface", ["127.0.0.1"], undefined],
    ["setMulticastInterface", ["127.1"], "EINVAL"],
    ["setMulticastInterface", [group], "EADDRNOTAVAIL"],
    ["addMembership", [group, "127.0.0.1"], undefined],
    ["addMembership", [group, "eth0"], "EINVAL"],
    ["addMembership", [group, ""], "EINVAL"],
    ["addMembership", [group, "::1"], "EINVAL"],
    ["addMembership", [group, 1], "EINVAL"],
    ["addMembership", ["239.1"], "EINVAL"],
    ["addMembership", [1], "EINVAL"],
    ["dropMembership", [group, "127.0.0.1"], "EADDRNOTAVAIL"],
    ["dropMembership", [group, "eth0"], "EINVAL"],
    ["addSourceSpecificMembership", [...sourceAndGroup, "127.0.0.1"], undefined],
    ["addSourceSpecificMembership", [...sourceAndGroup, "eth0"], "EINVAL"],
    ["addSourceSpecificMembership", ["::1", "232.1.1.1"], "EINVAL"],
    ["dropSourceSpecificMembership", [...sourceAndGroup, "eth0"], "EINVAL"],
    ["dropSourceSpecificMembership", ["::1", "232.1.1.1"], "EINVAL"],
  ])("%s(...%j) on a bound socket: %p", async (method, args, expected) => {
    await using socket = await bound("udp4", "0.0.0.0");
    expect(outcome(() => socket[method](...args))).toEqual(
      typeof expected === "string" ? uvError(method, expected) : expected,
    );
  });

  test.todoIf(isWindows)("setMulticastInterface() with the address of another host", async () => {
    await using socket = await bound("udp4", "0.0.0.0");
    expect(outcome(() => socket.setMulticastInterface("203.0.113.1"))).toEqual(
      uvError("setMulticastInterface", "EADDRNOTAVAIL"),
    );
  });

  test.each([
    ["addMembership", group],
    ["dropMembership", group],
    ["addSourceSpecificMembership", ...sourceAndGroup],
    ["dropSourceSpecificMembership", ...sourceAndGroup],
  ])("%s() takes null for no interface", async (method, ...args) => {
    await using first = await bound("udp4", "0.0.0.0");
    await using second = await bound("udp4", "0.0.0.0");
    expect(outcome(() => first[method](...args, null))).toEqual(outcome(() => second[method](...args)));
  });

  test.each([
    ["remoteAddress", [], "ERR_SOCKET_DGRAM_NOT_CONNECTED"],
    ["setTTL", [1], uvError("setTTL", "EBADF")],
    ["setTTL", [0], uvError("setTTL", "EINVAL")],
    ["setMulticastTTL", [0], uvError("setMulticastTTL", "EBADF")],
    ["setMulticastTTL", [256], uvError("setMulticastTTL", "EINVAL")],
    ["setMulticastInterface", ["0.0.0.0"], uvError("setMulticastInterface", "EBADF")],
    ["setMulticastInterface", ["eth0"], uvError("setMulticastInterface", "EINVAL")],
  ])("%s(...%j) on an unbound socket", async (method, args, expected) => {
    await using socket = dgram.createSocket("udp4");
    expect(outcome(() => socket[method](...args))).toEqual(expected);
  });

  test.each([
    "setMulticastInterface",
    "addMembership",
    "dropMembership",
    "addSourceSpecificMembership",
    "dropSourceSpecificMembership",
    "bindSync",
    "connectSync",
  ])("%s() on a closed socket does not look at its arguments", method => {
    expect(outcome(() => dgram.createSocket("udp4").close()[method](0))).toBe("ERR_SOCKET_DGRAM_NOT_RUNNING");
  });
});

describe.skipIf(!isIPv6())("node:dgram", () => {
  it("adds membership successfully (IPv6)", () => {
    const socket = makeSocket6();
    socket.bind(0, () => {
      socket.addMembership("ff01::1", getInterface());
      if (!isMacOS) {
        // macOS seems to be iffy with automatically choosing an interface.
        socket.addMembership("ff02::1");
      }
    });
  });

  it("doesn't add membership given invalid inputs (IPv6)", () => {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = makeSocket6();
    socket.bind(0, () => {
      expect(() => {
        // fe00:: is not a valid multicast address
        socket.addMembership("fe00::", getInterface());
        reject();
      }).toThrow();
      expect(() => {
        socket.addMembership("fe00::");
        reject();
      }).toThrow();
      resolve();
    });
    return promise;
  });
});

function makeSocket6() {
  return dgram.createSocket({
    type: "udp6",
    ipv6Only: true,
  });
}

function getInterface() {
  if (isWindows) {
    return "::%1";
  }

  if (isMacOS) {
    return "::%lo0";
  }

  return "::%lo";
}
