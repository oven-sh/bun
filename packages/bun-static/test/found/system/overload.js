// Servers whose clients need more than the heap holds. Bun has room for more, so it does not run this.
// This process is the clients, and starts the server as its child.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import { Readable } from "node:stream";
import { Worker } from "node:worker_threads";

const MB = 1e6;
const nothing = () => {};
const all = [];
const requests = (count = 1) => "GET /work HTTP/1.1\r\nHost: a\r\n\r\n".repeat(count);
/** In a case of Unix sockets, a port stands for a name. */
const isLocal = /local/.test(process.argv[2]);
let lastPort = process.pid * 10;
const pathOf = port => "\0bun-static-overload-" + port;
const addressOf = port => (isLocal ? { path: pathOf(port || ++lastPort) } : { port, host: "127.0.0.1" });
const portOf = async server => (
  await once(server.listen(addressOf(0)), "listening"),
  server.address().port ?? lastPort
);
const answering = work => (request, response) => (request.url === "/" ? response.end("ok") : work(response, request));
const viaHttp = work => () => {
  const server = http.createServer(answering(work));
  return portOf(name.endsWith("emitted") ? net.createServer(x => server.emit("connection", x)) : server);
};
const viaNet = work => () => {
  const serve = socket => data => (data.includes("/work") ? work(socket) : socket.end("ok"));
  return portOf(net.createServer(socket => socket.on("error", nothing).once("data", serve(socket))));
};
const viaServe = work => () => {
  const fetch = request => new Response(request.url.endsWith("/") ? "ok" : work());
  if (isLocal) return (Bun.serve({ unix: pathOf(++lastPort), idleTimeout: 0, fetch }), lastPort);
  return Bun.serve({ port: 0, hostname: "127.0.0.1", idleTimeout: 0, fetch }).port;
};
const pieces = () => Array.from({ length: 20 }, () => Buffer.alloc(MB));
const writeAll = target => pieces().forEach(piece => target.write(piece));
let served = 0;
function writeRows(target) {
  for (let n = 0; n < 5000; n++) target.write(Buffer.alloc(4000, "a").toString());
  if (++served === 100) console.log("all are written");
}
/** Resolves once it has them all. */
function readRows(client) {
  const { promise, resolve } = Promise.withResolvers();
  let size = 0;
  client.resume().on("data", x => {
    if ((size += x.length) > 20 * MB || !x.equals(Buffer.alloc(x.length, "a"))) console.log("wrong bytes at", size);
    if (size >= 20 * MB) resolve();
  });
  return promise;
}

/** The server, the number of clients, and what each sends. */
const CASES = {
  writes: [viaNet(writeAll), 100, requests],
  rows: [viaNet(writeRows), 100, requests],
  together: [viaNet(x => all.push(x) === 100 && all.forEach(y => setImmediate(writeAll, y))), 100, requests],
  greetings: [() => portOf(net.createServer(x => (x.on("error", nothing).write("ok"), writeAll(x)))), 100, () => ""],
  corked: [
    viaNet(x => (x.cork(), x.write(Buffer.alloc(5 * MB), nothing), x.write(Buffer.alloc(5 * MB), nothing), x.uncork())),
    200,
    requests,
  ],
  uploads: [
    viaHttp((_, request, chunks = []) => request.on("data", x => chunks.push(x)).on("end", () => console.log(chunks))),
    100,
    () => "PUT /work HTTP/1.1\r\nHost: a\r\nContent-Length: 99999999\r\n\r\n" + Buffer.alloc(8 * MB, "a"),
  ],
  streams: [viaServe(() => new ReadableStream({ start: x => pieces().forEach(y => x.enqueue(y)) })), 100, requests],
  sessions: [() => portOf(http2.createServer(answering(writeAll))), 100],
  pipelined: [viaHttp(response => response.end(Buffer.alloc(MB))), 1, () => requests(1500)],
  deferred: [viaHttp(response => setImmediate(() => response.end(Buffer.alloc(MB)))), 20, () => requests(1500)],
  files: [viaHttp(async response => response.end(await fs.promises.readFile("body"))), 1, () => requests(1000)],
  unanswered: [viaHttp(nothing), 1, () => requests(1e6)],
};
// These take the parser that allowHTTP1 also has.
for (const key of ["uploads", "pipelined", "deferred", "files", "unanswered"]) CASES[key + " emitted"] = CASES[key];
CASES["uploads local"] = CASES.uploads;
CASES["piped local"] = [viaHttp(response => Readable.from(pieces()).pipe(response)), 100, requests];

/** It is never touched. */
const ballast = (globalThis.ballast = []);
function leave(megabytes) {
  try {
    for (;;) ballast.push(new Uint8Array(20 * MB));
  } catch {}
  ballast.length -= megabytes / 20;
  Bun.gc(true);
}
const connect = port => net.connect(addressOf(port)).on("error", nothing);
const session = port => http2.connect("http://127.0.0.1:" + port).on("error", nothing);
const isAnswered = stream =>
  new Promise(resolve => stream.on("data", x => resolve(x.includes("ok"))).on("close", () => resolve(false)));
const ask = socket => (socket.write("GET / HTTP/1.1\r\nHost: a\r\n\r\n"), isAnswered(socket));
const echo = socket => socket.on("error", nothing).setNoDelay().pipe(socket);
async function echoes(socket) {
  socket.write(Buffer.alloc(20000));
  let count = 0;
  for await (const chunk of socket.iterator({ destroyOnReturn: false })) if ((count += chunk.length) === 20000) return;
  throw new Error("it has ended");
}

const [name, role] = process.argv.slice(2);
if (!name) console.log([...Object.keys(CASES), "steady", "gaps", "others", "unframed local"].join());
else if (name === "steady") {
  // The program needs that memory for itself, and its clients add nothing that stays.
  leave(200);
  const port = await viaHttp((response, request) => request.pipe(response))();
  await Bun.sleep(1);
  const options = { method: "PUT", body: Buffer.alloc(2 * MB) };
  for (let n = 0; n < 300; n++) await (await fetch("http://127.0.0.1:" + port + "/work", options)).bytes();
  (console.log("goes on"), process.exit());
} else if (name === "gaps") {
  // Half of the heap is free, but not in one piece.
  const port = await portOf(net.createServer(echo));
  const client = connect(port);
  await echoes(client);
  leave(0);
  for (let n = 0; n < ballast.length; n += 2) ballast[n] = null;
  for (let n = 0; n < 10; n++) await echoes(client);
  (console.log("goes on"), process.exit());
} else if (name === "others") {
  const source = `require("node:net").createServer(x => x.pipe(x)).listen(0, "127.0.0.1", function () {
    require("node:worker_threads").parentPort.postMessage(this.address().port);
  })`;
  const [ofWorker] = await once(new Worker(source, { eval: true }), "message");
  const passOn = socket => spawn("cat", { stdio: [socket.on("error", nothing), socket, "ignore"] });
  const ofChild = await portOf(net.createServer({ pauseOnConnect: true }, passOn));
  const server = net.createServer(echo);
  const port = await portOf(server);
  // Later connections get the descriptors of this one.
  const first = connect(port);
  await once((await once(server, "connection"))[0].destroy(), "close");
  first.destroy();
  const clients = [ofWorker, ofWorker, ofChild, port].map(connect);
  await Promise.all(clients.map(echoes));
  leave(60);
  for (const own = clients.pop(); !own.destroyed;) await echoes(own).catch(nothing);
  await Promise.all(clients.map(echoes));
  (console.log("goes on"), process.exit());
} else if (name === "unframed local") {
  // If these were cut, their clients could take them for complete.
  const [first, { promise: isOver, resolve }] = [Buffer.alloc(MB), Promise.withResolvers()];
  const send = target => (target.write(first), isOver.then(() => target.end("last")));
  const start = x => void send({ write: y => x.enqueue(y), end: y => (x.enqueue(y), x.close()) }).catch(nothing);
  const [ofHttp, ofServe] = [await viaHttp(send)(), viaServe(() => new ReadableStream({ start }))()];
  const takeOver = (_, socket) => send(socket);
  const ofTunnels = await portOf(http.createServer().on("upgrade", takeOver).on("connect", takeOver));
  async function begin(port, request) {
    const client = connect(port);
    return (client.write(request), await once(client, "readable"), client);
  }
  const spared = [
    await begin(ofHttp, "GET /work HTTP/1.0\r\n\r\n"),
    await begin(ofServe, "GET /work HTTP/1.0\r\nHost: a\r\n\r\n"),
    await begin(await viaHttp(x => (x.removeHeader("transfer-encoding"), send(x)))(), requests()),
    await begin(await viaHttp(x => send(x.socket))(), requests()),
    await begin(ofTunnels, "GET / HTTP/1.1\r\nHost: a\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n"),
    await begin(ofTunnels, "CONNECT a:1 HTTP/1.1\r\nHost: a\r\n\r\n"),
    await begin(await viaNet(send)(), requests()),
  ];
  const cut = [await begin(ofHttp, requests()), await begin(ofServe, requests())];
  const endsWith = end => async client =>
    Buffer.concat(await client.toArray())
      .toString()
      .endsWith(end);
  leave(60);
  const looksWhole = await Promise.all(cut.map(endsWith("0\r\n\r\n")));
  resolve();
  const isWhole = await Promise.all(spared.map(endsWith("last")));
  console.log(looksWhole.includes(true) || isWhole.includes(false) ? [looksWhole, isWhole] : "goes on");
  process.exit();
} else if (role) {
  fs.writeFileSync("body", Buffer.alloc(MB));
  leave(name.startsWith("unanswered") ? 1200 : 600);
  console.log(await CASES[name][0]());
} else {
  const [, count, input] = CASES[name];
  const onExit = (_, code) => (console.log("the server has ended with", code), process.exit());
  const child = Bun.spawn([process.execPath, name, "server"], { onExit });
  const reports = child.stdout.getReader();
  const port = parseInt(Buffer.from((await reports.read()).value));
  const [idle, bytes] = [connect(port), Buffer.from(input?.() ?? "")];
  function newClient() {
    const client = input ? connect(port) : session(port).request({ ":path": "/work" }).on("error", nothing);
    if (input) client.pause().write(bytes);
    // One that does not read hears nothing of an ordinary end.
    if (isLocal) setInterval(() => client.write("\r\n"), 100);
    return client;
  }
  const clients = Array.from({ length: count }, newClient);
  const outcomes = clients.map(client => new Promise(resolve => client.on("close", resolve)));
  // Rows leave the heap for a backlog when the kernel takes a little more. If that is soon enough, no client has to go.
  if (name === "rows") outcomes.push(reports.read().then(() => Promise.all(clients.map(readRows))));
  await Promise.any(outcomes);
  while (!(await (input ? ask(connect(port)) : isAnswered(session(port).request().on("error", nothing)))));
  // In these, the kernel cannot tell it from the others.
  const isSpared = /sessions|greetings|together|uploads local/.test(name) || !idle.destroyed;
  (console.log(isSpared ? "goes on" : "an idle client was reset"), child.kill(), process.exit());
}
