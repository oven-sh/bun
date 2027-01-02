// What arrives while the program is busy comes before an overdue timeout, and what arrives later does not hold that up.
import { execFile, spawn } from "node:child_process";
import { pbkdf2 } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, writeSync } from "node:fs";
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
async function chain(step, work = 50, most = 3) {
  let count = 0;
  await step();
  later(() => end(count <= most ? "in time" : `after ${count} steps`), 5);
  for (; ; count++) {
    const next = step();
    (Bun.sleepSync(work), await next);
  }
}
/** Whether all come before a timeout. Each takes a full read and a short one. */
async function takesPortions(path) {
  const server = createServer().listen(path);
  await once(server, "listening");
  const socket = connect(path);
  const [[peer]] = await Promise.all([once(server, "connection"), once(socket, "connect")]);
  (server.close(), await Bun.sleep(1));
  const portion = Buffer.alloc(8e4);
  // Past its socket, as another process would.
  const send = () => writeSync(peer._handle.fd, portion);
  const { promise, resolve } = Promise.withResolvers();
  let size = 0;
  socket.on("data", ({ length }) => {
    if ((size += length) === 3 * portion.length) return resolve(true);
    if (size % portion.length === 0) send();
    if (size === portion.length) Bun.sleepSync(10);
  });
  (send(), later(() => resolve(false), 1), Bun.sleepSync(3));
  return promise;
}
/** How many bytes of the answers come between a busy spell and its timeout. With "after", the spell waits for so many. */
async function streamed(query, { count = 1, spell = 300, after = 0, onChunk = () => Bun.sleepSync(1) } = {}) {
  const each = f => Promise.all(Array.from({ length: count }, f));
  // A new connection takes little at a time.
  await each(async () => (await fetch(`${url}/?size=10000000`)).bytes());
  await Bun.sleep(1);
  let [size, start, isOver] = [0, 0, false];
  const { promise, resolve } = Promise.withResolvers();
  const beBusy = () => (later(() => resolve(size - start), 5), (start = size), Bun.sleepSync(spell));
  const done = each(async () => {
    for await (const { length } of (await fetch(`${url}/?${query}`)).body) {
      if ((size += length) > after && after && !start) (await Bun.sleep(1), beBusy());
      if (!isOver) onChunk(length);
    }
  });
  if (!after) beBusy();
  const result = await promise;
  isOver = true;
  return (await done, result);
}
/** The server may fall behind, and the machine may be busy. */
async function isStreamedInTime(size, query, options) {
  for (let n = 0; n < 20; n++) if ((await streamed(query, options)) === size) end("in time");
  end("timeout");
}
/** For the bounds of the refills, so only with the engine. Bun's thread may get more. */
async function isStreamedLess(most, query, options) {
  const sizes = [];
  while (sizes.length < 5) if (sizes[sizes.push(await streamed(query, options)) - 1] < most) end("in time");
  end(`after ${sizes} bytes`);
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
  async "a chain of large answers"() {
    const socket = (await connected()).setMaxListeners(0);
    // The window grows, so that each answer takes a full read and a short one.
    await ask(socket, 2e7);
    await ask(socket, 1);
    await Bun.sleep(1);
    await chain(() => ask(socket, 8e4), 10, 2);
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
  async "a peer that waits for room"() {
    // Not as in Bun, which has larger reads instead: this pins that a turn has several.
    // A turn only has so long, and the machine may be busy.
    for (let n = 0; n < 20; n++) if (await takesPortions(mark + n)) end("in time");
    end("timeout");
  },
  "a streamed answer": () => isStreamedInTime(3e6, "size=3000000"),
  "a streamed answer without a length": () => isStreamedInTime(3e6, "size=3000000&chunked=1"),
  async "a streamed answer that is passed on"() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const socket = connect(server.address().port, "127.0.0.1");
    const onChunk = () => (socket.write("a"), Bun.sleepSync(1));
    const repeat = () => setImmediate(repeat);
    repeat();
    await isStreamedInTime(3e6, "size=3000000", { onChunk });
  },
  "two streamed answers": () => isStreamedInTime(6e6, "size=3000000", { count: 2 }),
  "many streamed answers": () => isStreamedLess(2.8e7, "size=4000000", { count: 8, spell: 1000 }),
  "a long streamed answer": () => isStreamedLess(5e6, "size=20000000"),
  "a long streamed answer without a length": () => isStreamedLess(5e6, "size=20000000&chunked=1", { after: 5e6 }),
  "a streamed answer that is read slowly": () =>
    isStreamedLess(4.5e6, "size=4500000", { spell: 100, onChunk: () => Bun.sleepSync(50) }),
  "a streamed answer that is encoded": () => isStreamedLess(4e6, "size=4000000&encoded=1"),
  "a streamed answer that is handled in immediates": () =>
    isStreamedLess(2e6, "size=3000000", { onChunk: () => setImmediate(() => Bun.sleepSync(1)) }),
  async "tasks beside a streamed answer"() {
    for (let n = 0; n < 20; n++) {
      let [size, most] = [0, 0];
      // Each step has one more of these.
      const repeat = () => ((size = 0), most < Infinity && pbkdf2("", "", 1, 1, "sha1", repeat));
      const onChunk = length => (most || repeat(), (most = Math.max(most, (size += length))), Bun.sleepSync(2));
      if ((await streamed("size=4000000", { onChunk })) === 4e6 && most < 1.2e6) end("in time");
      most = Infinity;
    }
    end("timeout");
  },
  async "a chain behind a streamed answer"() {
    await (await fetch(`${url}/?size=10000000`)).bytes();
    await Bun.sleep(1);
    let count = 0;
    const response = fetch(`${url}/?size=2500000`);
    (later(() => end(count <= 3 ? "in time" : `after ${count} steps`), 5), Bun.sleepSync(500));
    for await (const _ of (await response).body) Bun.sleepSync(1);
    for (; ; count++) {
      const next = fetch(`${url}/?size=100000`);
      (Bun.sleepSync(20), await (await next).bytes());
    }
  },
  async "an upload"() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const client = connect(server.address().port, "127.0.0.1");
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    let count = 0;
    // Other clients need not wait for all of it. An event only goes on after a read of about 512 KB.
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
