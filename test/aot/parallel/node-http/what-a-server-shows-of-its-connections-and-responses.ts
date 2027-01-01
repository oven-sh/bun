import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import net from "node:net";

const log: string[] = [];
const say = (...what: unknown[]) => void log.push(JSON.stringify(what));
const names = (object: object) => Object.keys(object).join();
const context = new AsyncLocalStorage<string>();
const part = (res: http.ServerResponse) => {
  res.writeHead(200, { "content-type": "text/plain", "content-length": 3 });
  return res.write("abc");
};
let before: unknown;

const handlers: Record<string, (socket: any, res: any) => void> = {
  "/ticks"(socket, res) {
    process.nextTick(() => say("in front"));
    part(res);
    process.nextTick(() => say("between"));
    Promise.resolve().then(() => say("microtask"));
    res.end();
    process.nextTick(() => say("behind"));
  },
  "/one-tick"(socket, res) {
    say(part(res), res.writableLength, res.writableNeedDrain);
    res.end(() => say("ended", res.writableLength));
    say(res.writableLength, res.writableFinished);
    process.nextTick(() => say("behind", res.writableLength, res.writableFinished));
  },
  "/contexts"(socket, res) {
    res.on("finish", () => say("finish in", context.getStore()));
    context.run("write", () => part(res));
    context.run("end", () => res.end(() => say("ended in", context.getStore())));
  },
  "/one-context"(socket, res) {
    res.on("finish", () => say("finish in", context.getStore()));
    context.run("both", () => {
      part(res);
      res.end(() => say("ended in", context.getStore()));
    });
  },
  "/mark-of-response"(socket, res) {
    Object.defineProperty(res, "writableHighWaterMark", { get: () => (say("mark"), 2) });
    res.on("drain", () => say("drain"));
    say(part(res));
    setImmediate(() => res.end());
  },
  "/mark-of-socket"(socket, res) {
    Object.defineProperty(socket, "writableHighWaterMark", { get: () => (say("mark"), 2), configurable: true });
    say(part(res));
    res.end();
    res.on("close", () => delete socket.writableHighWaterMark);
  },
  "/mark-that-throws"(socket, res) {
    let reads = 0;
    Object.defineProperty(res, "writableHighWaterMark", {
      get() {
        if (++reads === 2) throw new Error("mark " + reads);
        return 16384;
      },
    });
    part(res);
    res.end();
  },
  "/new-listeners"(socket, res) {
    const hear = (name: string) => say("new listener", name);
    const noop = () => {};
    socket.on("drain", noop);
    socket.on("newListener", hear);
    socket.on("drain", noop);
    socket.once("error", noop);
    socket.removeListener("newListener", hear);
    socket.on("drain", noop);
    socket.removeListener("drain", noop).removeListener("drain", noop).removeListener("drain", noop);
    socket.removeListener("error", noop);
    say(socket.listenerCount("newListener"), socket.listenerCount("drain"), socket.listenerCount("error"));
    res.end("abc");
  },
  "/own-emit"(socket, res) {
    const noop = () => {};
    socket.emit = function (this: any, name: string, ...args: unknown[]) {
      if (name === "newListener") say("emit", args[0]);
      return Object.getPrototypeOf(this).emit.call(this, name, ...args);
    };
    socket.on("drain", noop);
    socket.removeListener("drain", noop);
    delete socket.emit;
    res.end("abc");
  },
  "/lenient"(socket, res) {
    const store = (name: string) => {
      try {
        res.setHeader(name, "a\x01b");
        say("stored", name);
      } catch (error: any) {
        say(error.code, name);
      }
    };
    store("x-first");
    (server as any).insecureHTTPParser = true;
    store("x-second");
    res.removeHeader("x-first");
    res.removeHeader("x-second");
    res.end("abc");
  },
  "/lenient-now"(socket, res) {
    res.setHeader("x-first", "a");
    (server as any).insecureHTTPParser = undefined;
    res.end("abc");
  },
  "/keep-alive"(socket, res) {
    server.keepAliveTimeout = 4000;
    res.end("abc");
  },
  "/timer"(socket, res) {
    socket.setTimeout(9000);
    res.end("abc");
  },
  "/stored"(socket, res) {
    const message = socket._httpMessage;
    socket._httpMessage = null;
    say("_httpMessage" in socket, socket._httpMessage);
    socket._httpMessage = message;
    res._ended = "mine";
    say(Object.hasOwn(res, "_ended"), res._ended);
    res.end("abc");
  },
  "/last"(socket, res) {
    res.setHeader("connection", "close");
    res.end("abc");
  },
};

const server = http.createServer((req, res: any) => {
  const socket: any = req.socket;
  say(req.url, socket === before, socket.timeout, names(socket), names(res));
  before = socket;
  say(socket._httpMessage === res, socket.parser != null, socket._paused, Object.hasOwn(res, "_ended"), res._ended);
  res.on("finish", () => say("finish", Object.hasOwn(res, "_ended"), res._ended, names(res)));
  res.on("close", () => say("close", socket._httpMessage === null, socket.timeout, names(socket)));
  handlers[req.url!]!(socket, res);
});
process.on("uncaughtException", error => say("uncaught", error.message));

server.listen(0, "127.0.0.1", async () => {
  const client = net.connect((server.address() as net.AddressInfo).port, "127.0.0.1").setEncoding("latin1");
  let said = "";
  let heard = Promise.withResolvers<void>();
  client.on("data", data => {
    said += data;
    heard.resolve();
  });
  for (const path of Object.keys(handlers)) {
    said = "";
    client.write(`GET ${path} HTTP/1.1\r\nHost: a\r\n\r\n`);
    while (!said.endsWith("abc")) {
      heard = Promise.withResolvers<void>();
      await heard.promise;
    }
    await Bun.sleep(5);
    say(said.replace(/Date: .*\r\n/, ""));
  }
  client.destroy();
  server.close(() => console.log(log.join("\n")));
});
