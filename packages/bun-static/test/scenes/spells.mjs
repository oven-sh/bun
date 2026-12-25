// What arrives while the program is busy comes before an overdue timeout, and what arrives later does not hold that up.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { connect, createServer } from "node:net";

const [kind, owner, port, directory] = process.argv.slice(2);
const end = result => (console.log(result), process.exit());
const url = `http://127.0.0.1:${port}`;
// The server makes this file when it has sent the answer.
const mark = `${directory}/${process.pid}-`;
const request = (size, name = "") => `GET /?size=${size}&mark=${name} HTTP/1.1\r\n\r\n`;
function ask(socket, size, name) {
  socket.write(request(size, name));
  // The last byte is the only such one.
  return new Promise(resolve => socket.on("data", bytes => bytes.at(-1) === 0 && resolve()));
}
async function connected() {
  const socket = connect(port, "127.0.0.1");
  return (await once(socket, "connect"), socket);
}
function busyUntil(hasArrived, promise) {
  promise.then(() => end("in time"));
  later(() => end("timeout"), 5);
  do Bun.sleepSync(100);
  while (!hasArrived());
}
const hasEnded = pid => readFileSync(`/proc/${pid}/stat`, "utf8").includes(") Z ");
async function chain(step) {
  let count = 0;
  await step();
  later(() => end(count <= 3 ? "in time" : `after ${count} steps`), 5);
  for (; ; count++) {
    const next = step();
    (Bun.sleepSync(50), await next);
  }
}
/** One for which the kernel keeps most of that unread. Its buffer does not always grow, least of all once the engine has started. */
async function connectedWithRoomFor(size) {
  for (let n = 0; n < 20; n++) {
    const socket = await connected();
    await ask(socket, 2e7);
    const answer = ask(socket, size, mark + n);
    do Bun.sleepSync(100);
    while (!existsSync(mark + n));
    const [from, to] = [socket.localPort, +port].map(port => port.toString(16).padStart(4, "0"));
    const row = new RegExp(`:${from} \\w+:${to} 01 \\w+:(\\w+)`, "i");
    const queued = parseInt(row.exec(readFileSync("/proc/net/tcp", "utf8"))?.[1], 16);
    await answer;
    if (queued >= size / 2) return socket;
    socket.destroy();
  }
  throw Error("the buffer does not grow");
}

const roomy = kind === "a large answer" && (await connectedWithRoomFor(7e5));
const ofEngine = owner !== "none" && new Function("/* bun:jsc */ return (f, time) => void setTimeout(f, time)")();
const later = owner === "engine" ? ofEngine : setTimeout;

await {
  async "a large answer"() {
    await Bun.sleep(1);
    busyUntil(() => existsSync(mark), ask(roomy, 7e5, mark));
  },
  async "many answers"() {
    const sockets = [];
    while (sockets.length < 600) sockets.push(await connected());
    await Bun.sleep(1);
    const answers = Promise.all(sockets.map((socket, n) => ask(socket, 1, mark + n)));
    busyUntil(() => sockets.every((_, n) => existsSync(mark + n)), answers);
  },
  async "an answer behind an immediate"() {
    const socket = await connected();
    const repeat = () => setImmediate(repeat);
    repeat();
    await fetch(`${url}/?size=1`);
    busyUntil(() => existsSync(mark), ask(socket, 1, mark));
  },
  async "a child"() {
    await Bun.sleep(1);
    const { promise, resolve } = Promise.withResolvers();
    const { pid } = execFile("echo", resolve);
    busyUntil(() => hasEnded(pid), promise);
  },
  async "the output of a child in an event"() {
    await connected();
    const { promise, resolve } = Promise.withResolvers();
    const { pid, stdout } = spawn("echo");
    stdout.on("end", resolve).resume();
    busyUntil(() => hasEnded(pid), promise);
  },
  "a chain of children": () => chain(() => Bun.spawn(["echo"]).stdout.text()),
  async "a chain of answers"() {
    const socket = (await connected()).setMaxListeners(0);
    await chain(() => ask(socket, 1));
  },
  async "a trickle behind a large answer"() {
    const socket = await connected();
    await ask(socket, 2e7);
    await Bun.sleep(1);
    let count = 0;
    socket.on("data", () => (count++, Bun.sleepSync(50)));
    socket.write(request("8e4&trickle=1", mark));
    later(() => end(count <= 6 ? "in time" : `after ${count} events`), 5);
    do Bun.sleepSync(100);
    while (!existsSync(mark));
  },
  async "an upload"() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const client = connect(server.address().port, "127.0.0.1");
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    let count = 0;
    // Other clients need not wait for all of it. A turn has one read, and up to six more before timeouts.
    socket.on("data", () => count++ || setImmediate(() => end(count <= 7 ? "in time" : `after ${count} events`)));
    (client.write(Buffer.alloc(2e6)), Bun.sleepSync(100));
  },
  async "a reader of the engine"() {
    const closed = new Function("response", "/* bun:jsc */ return response.body.getReader().closed");
    const [socket, response] = [await connected(), await fetch(`${url}/?cut=${process.pid}`)];
    const promise = closed(response);
    socket.end(`GET /?cut=${process.pid} HTTP/1.1\r\n\r\n`);
    await promise.catch(error => end(error.code));
  },
  async "a late reader"() {
    const [socket, { body }] = [await connected(), await fetch(`${url}/?cut=${process.pid}`)];
    await once(socket.end(`GET /?cut=${process.pid} HTTP/1.1\r\n\r\n`).resume(), "close");
    await Bun.sleep(20);
    await body.getReader().closed.catch(error => end(error.code));
  },
}[kind]();
