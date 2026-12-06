import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { once } from "node:events";
import http2 from "node:http2";
import net from "node:net";
import vm from "node:vm";
import { MessageChannel, moveMessagePortToContext, Worker } from "worker_threads";

// The transferList option is converted as a whole before workerData is serialized,
// so an entry that is not an object throws instead of being silently skipped while
// the remaining entries get detached.
test("an invalid transferList entry throws before anything is detached", async () => {
  const buf = new ArrayBuffer(8);
  let worker: Worker | undefined;
  try {
    expect(() => {
      worker = new Worker("", { eval: true, workerData: buf, transferList: [buf, null as any] });
    }).toThrow(TypeError);
    expect(buf.byteLength).toBe(8);
  } finally {
    await worker?.terminate();
  }
});

test("only a plain net.Server, and a socket that no limit counts, can be transferred", async () => {
  const { port1 } = new MessageChannel();
  const refused = expect.objectContaining({ code: "ERR_WORKER_HANDLE_NOT_TRANSFERABLE" });
  const h2 = http2.createServer();
  const limited = net.createServer({ pauseOnConnect: true });
  limited.maxConnections = 1;
  await Promise.all([h2, limited].map(server => once(server.listen(0, "127.0.0.1"), "listening")));
  const client = net.connect((limited.address() as net.AddressInfo).port, "127.0.0.1");
  const [accepted] = await once(limited, "connection");
  try {
    expect(() => port1.postMessage(h2, [h2 as any])).toThrow(refused);
    expect(() => port1.postMessage(accepted, [accepted])).toThrow(refused);
  } finally {
    for (const socket of [client, accepted]) socket.destroy();
    for (const closable of [h2, limited, port1]) closable.close();
  }
});

test("a valid transferList still detaches the transferred buffer", async () => {
  const buf = new ArrayBuffer(8);
  const worker = new Worker("", { eval: true, workerData: buf, transferList: [buf] });
  try {
    expect(buf.byteLength).toBe(0);
  } finally {
    await worker.terminate();
  }
});

test("a transferred net.Server keeps its blockList and maxConnections", async () => {
  const blockList = new net.BlockList();
  blockList.addAddress("192.0.2.1");
  const server = net.createServer({ blockList });
  server.maxConnections = 3;
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port1, port2 } = new MessageChannel();
  port1.postMessage(server, [server as any]);
  const [received] = await once(port2, "message");
  try {
    expect([received.blockList.check("192.0.2.1"), received.maxConnections]).toEqual([true, 3]);
  } finally {
    received.close();
    port2.close();
  }
});

test.each([
  ["Blob", () => new Blob([])],
  ["SocketAddress", () => new net.SocketAddress()],
])("a port in a vm context reports a %s with an error of that context", async (_, make) => {
  const { promise, resolve } = Promise.withResolvers();
  const context = vm.createContext({ resolve });
  const { port1, port2 } = new MessageChannel();
  context.port = moveMessagePortToContext(port1, context);
  vm.runInContext(
    "port.onmessageerror = e => resolve([e.data instanceof Error, e.data.code].join()); port.start()",
    context,
  );
  port2.postMessage(make());
  try {
    expect(await promise).toBe("true,ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE");
  } finally {
    port2.close();
  }
});

test("a net.Server keeps the socket that it has taken if receiving it throws", async () => {
  const source = `
    const net = require("net");
    const { MessageChannel, receiveMessageOnPort } = require("worker_threads");
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      const { port1, port2 } = new MessageChannel();
      port1.postMessage(server, [server]);
      const { listen } = net.Server.prototype;
      net.Server.prototype.listen = function (...args) {
        listen.apply(this.on("connection", socket => (socket.end("a"), this.close())), args);
        throw new Error("thrown");
      };
      try { receiveMessageOnPort(port2); } catch (error) { console.log(error.message); }
      port1.close();
      net.connect(port, "127.0.0.1").setEncoding("utf8").on("data", console.log);
    });`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stderr: "inherit" });
  expect(await Promise.all([proc.stdout.text(), proc.exited])).toEqual(["thrown\na\n", 0]);
});
