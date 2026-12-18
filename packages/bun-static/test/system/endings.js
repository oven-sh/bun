import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { log } from "./common.js";

const event = (o, name) => new Promise(resolve => o.once(name, resolve));
const GET = "GET / HTTP/1.1\r\nHost: h\r\n";
const SIZE = 3e7;
function ask(port, text) {
  const socket = net.connect(port, "127.0.0.1").on("error", () => {});
  return (socket.write(text), socket);
}
async function bodyOf(socket) {
  const parts = [];
  socket.on("data", part => parts.push(part)).resume();
  await event(socket, "close");
  const all = Buffer.concat(parts);
  return all.subarray(all.indexOf("\r\n\r\n") + 4);
}
async function listening(listener) {
  const server = http.createServer(listener);
  return (await event(server.listen(0, "127.0.0.1"), "listening"), server);
}
const serve = fetch => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });

const fail = () => null.x;
const ENDS = { exit: () => process.exit(3), throw: fail, reject: async () => fail() };
if (process.env.END) {
  const server = await listening((_, response) => {
    (response.write("one"), response.write("two"));
    setTimeout(() => process.exit(9), 5000);
    ENDS[process.env.END]();
  });
  log(server.address().port);
} else await main();

async function main() {
  for (const END in ENDS) {
    const env = { ...process.env, END, BUN_GC_TIMER_DISABLE: "1" };
    const child = spawn(process.execPath, [process.argv[1]], { env, stdio: ["ignore", "pipe", "ignore"] });
    const [code, [port]] = [event(child, "exit"), JSON.parse(await event(child.stdout, "data"))];
    log(END, String(await bodyOf(ask(port, GET + "\r\n"))), await code);
  }

  {
    const order = [];
    const queue = name => (
      queueMicrotask(() => order.push(name + " job")),
      process.nextTick(() => order.push(name + " tick"))
    );
    const server = await listening((request, response) => {
      queue("head");
      request.on("data", () => queue("body")).on("end", () => response.end());
    });
    const socket = ask(server.address().port, GET + "Connection: close\r\nContent-Length: 1\r\n\r\nx");
    await bodyOf(socket.once("data", () => queue("answer")));
    (log(order), server.close());
  }
  {
    // Small writes wait behind a large one.
    const server = await listening((_, response) => {
      response.write(Buffer.alloc(SIZE));
      for (let n = 0; n < 5e4; n++) response.write(String(n).repeat(n % 9999 ? 1 : 2e4));
      response.end();
    });
    const body = await bodyOf(ask(server.address().port, GET + "Connection: close\r\n\r\n"));
    log(
      body.length,
      body.subarray(SIZE).reduce((sum, byte) => (sum * 31 + byte) | 0),
    );
    server.close();
  }
  {
    const server = serve(() => new Response(Buffer.alloc(SIZE)));
    const unread = ask(
      server.port,
      "POST / HTTP/1.1\r\nHost: h\r\nConnection: close\r\nContent-Length: 999999\r\n\r\n",
    );
    unread.on("data", () => unread.writable && unread.write("x"));
    log("behind an unread body", (await bodyOf(unread)).length);
    const slow = ask(server.port, GET + "\r\n").once("data", () => server.stop());
    log("after stop", (await bodyOf(slow)).length);
  }
  {
    const { promise, resolve: cancel } = Promise.withResolvers();
    let count = 0;
    const pull = stream => (++count < 20 ? stream.enqueue(new Uint8Array(1e7)) : (stream.close(), cancel()));
    const server = serve(() => new Response(new ReadableStream({ pull, cancel })));
    const socket = ask(server.port, GET + "\r\n").once("data", () => socket.end());
    log("cancelled", (await promise, count < 20));
    (socket.destroy(), server.stop(true));
  }
  {
    // No input comes between timers that are due together.
    const server = net.createServer(socket => socket.on("error", () => {}).pipe(socket));
    await event(server.listen(0, "127.0.0.1"), "listening");
    let reads = 0;
    const socket = ask(server.address().port, "x").on("data", () => (reads++, socket.write("x")));
    await event(socket, "data");
    const seen = Array.from({ length: 20 }, () => new Promise(resolve => setTimeout(() => resolve(reads), 1)));
    for (const end = performance.now() + 5; performance.now() < end;);
    log(new Set(await Promise.all(seen)).size);
    (socket.destroy(), server.close());
  }
}
