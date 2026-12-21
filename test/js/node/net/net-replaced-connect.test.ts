// Packages replace net.Socket.prototype.connect to see new connections. A descriptor that is open already isn't one.
// They replace net.Socket too. What node:child_process makes for an extra pipe is a socket of node:net's own class.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { bunEnv, bunExe, tls as cert, isWindows } from "harness";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { openSync } from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { devNull } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { text } from "node:stream/consumers";
import tls from "node:tls";

const host = "127.0.0.1";
const { Socket } = net;
const { prototype } = Socket;

const { connect: original } = prototype;
function connectAnother(this: net.Socket, ...args: any) {
  original.apply(new net.Socket(), args);
  return this;
}

afterEach(() => {
  prototype.connect = original;
  net.Socket = Socket;
});

async function listen(server: net.Server) {
  server.listen(0, host);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

describe.each([
  ["calls the original", () => spyOn(prototype, "connect")],
  ["connects another socket in its place", () => spyOn(prototype, "connect").mockImplementation(connectAnother)],
])("a replacement that %s", (_, replace) => {
  test.each([
    ["that the child writes to", "", `fs.writeSync(3, "from the child")`, "from the child"],
    ["in both directions", "hello", `fs.writeSync(3, "got " + fs.readSync(3, Buffer.alloc(5)))`, "got 5"],
  ])("isn't called for an extra pipe of a child %s", async (_, input, code, output) => {
    const connect = replace();
    const child = spawn(bunExe(), ["-e", `const fs = require("node:fs"); ${code}`], {
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit", "pipe"],
    });
    const pipe = child.stdio[3] as net.Socket;
    if (input) pipe.write(input);
    expect(await text(pipe)).toBe(output);
    expect(connect).not.toHaveBeenCalled();
  });

  test("isn't called for a child without an extra pipe", async () => {
    const connect = replace();
    const child = spawn(bunExe(), ["-e", `console.log("from the child")`], {
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit"],
    });
    expect(await text(child.stdout)).toBe("from the child\n");
    expect(connect).not.toHaveBeenCalled();
  });

  test("isn't called for new net.Socket({ fd })", async () => {
    const connect = replace();
    const socket = new net.Socket({ fd: openSync(devNull, "w"), readable: false, writable: true });
    socket.end("x");
    await once(socket, "close");
    expect(connect).not.toHaveBeenCalled();
  });
});

describe.each<[string, unknown]>([
  ["a subclass of it", class extends Socket {}],
  ["an EventEmitter", class extends EventEmitter {}],
  ["a Duplex", class extends Duplex {}],
  ["an empty function", function () {}],
  ["an arrow function", () => ({ on() {}, destroy() {} })],
  ["undefined", undefined],
])("with net.Socket replaced by %s", (_, replacement) => {
  test("the extra pipe of a child works", async () => {
    net.Socket = replacement as typeof net.Socket;
    const code = `const fs = require("node:fs"); fs.writeSync(3, "got " + fs.readSync(3, Buffer.alloc(5)))`;
    const child = spawn(bunExe(), ["-e", code], {
      env: bunEnv,
      stdio: ["ignore", "inherit", "inherit", "pipe"],
    });
    const pipe = child.stdio[3] as net.Socket;
    expect(pipe).toBeInstanceOf(Socket);
    pipe.write("hello");
    expect(await text(pipe)).toBe("got 5");
  });

  test("a child without one works", async () => {
    net.Socket = replacement as typeof net.Socket;
    const child = spawn(bunExe(), ["-e", `console.log("from the child")`], {
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit"],
    });
    expect(await text(child.stdout)).toBe("from the child\n");
  });
});

test("is called for net.connect({ fd })", async () => {
  const connect = spyOn(prototype, "connect");
  const socket = net.connect({ fd: openSync(devNull, "w"), writable: true } as unknown as net.NetConnectOpts);
  expect(connect).toHaveBeenCalled();
  socket.destroy();
  await once(socket, "close");
});

test("net.connect({ fd }) takes a descriptor that a replacement has refused", async () => {
  await using child = Bun.spawn({
    cmd: [bunExe(), "-e", `require("node:fs").writeSync(3, "from the child")`],
    env: bunEnv,
    stdio: ["ignore", "inherit", "inherit", "pipe"],
  });
  const options = { fd: child.stdio[3] } as unknown as net.NetConnectOpts;
  prototype.connect = () => {
    throw new Error("refused");
  };
  expect(() => net.connect(options)).toThrow("refused");
  prototype.connect = original;
  expect(await text(net.connect(options))).toBe("from the child");
});

// A call that throws gives back no socket, so the descriptor is still the caller's.
describe.each(["a file", "a character device", "a named pipe", "a socket"])("a descriptor of %s", kind => {
  const calls = ["new net.Socket({ fd })", "net.connect({ fd })", "spawn()", "spawn() with an extra pipe"];
  const replacements = ["nothing", "connect()", "net.Socket"];

  test.skipIf(isWindows)("is closed with the socket over it, and stays open otherwise", async () => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "net-passed-descriptor-fixture.js"), kind],
      env: bunEnv,
      stdio: ["ignore", "pipe", "inherit", ...Array(calls.length * replacements.length).fill("pipe")],
    });
    const lines = (await proc.stdout.text()).trim().split("\n");
    const expected = calls.flatMap(call =>
      replacements.map(replaced => {
        const result = call.startsWith("spawn()")
          ? "a child, open"
          : kind === "a file"
            ? "ERR_INVALID_FD_TYPE, open"
            : call === "net.connect({ fd })" && replaced === "connect()"
              ? "refused, open"
              : "a socket, closed";
        return `${call}, replaced: ${replaced}: ${result}`;
      }),
    );
    expect(lines).toEqual(expected);
    expect(await proc.exited).toBe(0);
  });
});

test("is called once for each new connection", async () => {
  const connect = spyOn(prototype, "connect");
  await using plain = net.createServer(socket => socket.end("net"));
  await using secure = tls.createServer(cert, socket => socket.end("tls"));
  await using web = http.createServer((_, res) => res.end("http"));
  expect(await text(net.connect(await listen(plain), host))).toBe("net");
  expect(connect).toHaveBeenCalledTimes(1);
  const port = await listen(secure);
  expect(await text(tls.connect({ port, host, ca: cert.cert, servername: "localhost" }))).toBe("tls");
  expect(connect).toHaveBeenCalledTimes(2);
  const [res] = await once(http.get({ port: await listen(web), host, agent: false }), "response");
  expect(await text(res)).toBe("http");
  expect(connect).toHaveBeenCalledTimes(3);
});
