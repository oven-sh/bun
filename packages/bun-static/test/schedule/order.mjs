// Each case prints the order of some events, which has to be that of Bun.
import { createSocket } from "node:dgram";
import { once } from "node:events";
import { existsSync, writeFileSync, writeSync } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { Readable } from "node:stream";

const [name, bun] = process.argv.slice(2);
const hostname = "127.0.0.1";
const log = [];
const note = event => void (log.at(-1) === event || log.push(event));
const flush = () => console.log(log.splice(0).join(" "));
const portOf = async server => (await once(server.listen(0, hostname), "listening"), server.address().port);
/** The loop does not run meanwhile, so all that the peer does has arrived by the next turn. */
const peer = source => Bun.spawnSync([bun, "-e", source + "; process.exit()"], { stderr: "inherit" });
const sends = (port, head, size, ending) =>
  peer(`const s = await Bun.connect({ hostname: "127.0.0.1", port: ${port}, socket: { data() {} } });
    s.write(${JSON.stringify(head)} + "a".repeat(${size})), await Bun.sleep(100), s.${ending}()`);
/** Past the socket, as another process would. */
const arrive = (socket, bytes) => (writeSync(socket._handle.fd, bytes), Bun.sleepSync(25));
async function connected() {
  const server = net.createServer({ noDelay: true });
  const client = net.connect(await portOf(server), hostname).setNoDelay();
  const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
  return [client, socket];
}
const startEngine = () => new Function("/* bun:jsc */")();
async function sizeOf(chunks) {
  let size = 0;
  for await (const chunk of chunks) size += chunk.length;
  return size;
}
/** An immediate shows if one of them takes a turn. */
async function streamInEachWay(file) {
  for (const prepare of [() => {}, startEngine])
    for (const read of [
      stream => sizeOf(stream),
      stream => sizeOf(stream.pipeThrough(new TransformStream())),
      stream => sizeOf(Readable.fromWeb(stream)),
      stream => Promise.all(stream.tee().map(sizeOf)),
      stream => stream.pipeTo(new WritableStream()),
      stream => Bun.write("copy", stream),
    ]) {
      prepare();
      const immediate = setImmediate(note, "immediate");
      (note(await read(file().stream())), clearImmediate(immediate), flush());
    }
}

const CASES = {
  async requests() {
    let [answer, onClose] = ["", () => {}];
    const server = http.createServer((request, response) => {
      setImmediate(note, "turn");
      for (const event of ["data", "end", "aborted", "error", "close"]) request.on(event, () => note(event));
      if (answer === "at once") response.end("ok");
      if (answer === "at the end") request.on("end", () => response.end("ok"));
    });
    const port = await portOf(server.on("connection", socket => socket.on("close", () => setTimeout(onClose, 20))));
    for (const size of [10, 80000])
      for (const ending of ["shutdown", "terminate"])
        for (answer of ["never", "at once", "at the end"]) {
          sends(port, "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: " + size + "\r\n\r\n", size, ending);
          await new Promise(resolve => (onClose = resolve));
          const endsInFirstTurn = log.includes("end") && log.indexOf("end") < log.indexOf("turn");
          console.log(size, ending, answer, endsInFirstTurn, [...new Set(log.splice(0))].sort().join(" "));
        }
  },
  async crowd() {
    const server = http.createServer(() => log.push("request")).on("connection", () => log.push("connection"));
    const port = await portOf(server);
    for (let n = 0; n < 3; n++) sends(port, "GET / HTTP/1.1\r\nHost: a\r\n\r\n", 0, "shutdown");
    while (log.length < 6) await Bun.sleep(1);
    flush();
  },
  async timeout() {
    const server = net.createServer();
    const client = net.connect(await portOf(server), hostname);
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    for (const [from, to] of [
      [client, socket],
      [socket, client],
    ]) {
      let size = 0;
      to.on("data", bytes => (size += bytes.length));
      // The kernel makes room for more.
      for (from.write(Buffer.alloc(3e7)); size < 3e7;) await once(to, "data");
      await Bun.sleep(5);
      const arrived = new Promise(resolve => setTimeout(() => resolve(size - 3e7), 1));
      (from.write(Buffer.alloc(48e4)), Bun.sleepSync(25));
      console.log(await arrived);
    }
  },
  async backlog() {
    const server = net.createServer();
    const client = net.connect(await portOf(server), hostname);
    const [[socket]] = await Promise.all([once(server, "connection"), once(client, "connect")]);
    let size = 0;
    socket.on("data", bytes => (size += bytes.length));
    for (client.write(Buffer.alloc(3e7)); size < 3e7;) await once(socket, "data");
    await Bun.sleep(5);
    const arrived = new Promise(resolve =>
      socket.once("data", () => {
        ((size = 0), setTimeout(() => resolve(size), 1));
        (client.write(Buffer.alloc(4e5)), Bun.sleepSync(25));
      }),
    );
    (client.write(Buffer.alloc(1e5)), Bun.sleepSync(25));
    console.log((await arrived) < 3e4 ? "timeout first" : "input first");
  },
  async immediates() {
    const servers = [
      data => portOf(net.createServer(socket => socket.on("data", data))),
      data => portOf(http.createServer(request => request.on("data", data))),
      data => Bun.listen({ hostname, port: 0, socket: { data } }).port,
    ];
    for (const prepare of [() => {}, startEngine])
      for (const listen of (prepare(), servers)) {
        const { promise, resolve } = Promise.withResolvers();
        let left = 4;
        const port = await listen(() => {
          (log.push("data"), setImmediate(note, "turn"));
          --left ? arrive(client, "a") : setImmediate(resolve);
        });
        const client = net.connect(port, hostname).setNoDelay();
        client.write("POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 9\r\n\r\na");
        (await promise, flush());
      }
  },
  async neighbor() {
    const [[client, socket], [reader, writer]] = [await connected(), await connected()];
    let size = 0;
    reader.on("data", bytes => (size += bytes.length));
    for (writer.write(Buffer.alloc(3e7)); size < 3e7;) await once(reader, "data");
    await Bun.sleep(5);
    socket.on("data", () => arrive(client, "a"));
    (arrive(client, "a"), arrive(writer, Buffer.alloc(14e4)));
    await once(socket, "data");
    await new Promise(setImmediate);
    console.log(size - 3e7);
  },
  async overdue() {
    for (const prepare of [() => {}, startEngine]) {
      const [client, socket] = (prepare(), await connected());
      let size = 0;
      socket.on("data", bytes => (size += bytes.length));
      await Bun.sleep(5);
      arrive(client, Buffer.alloc(3e4));
      await once(socket, "data");
      size = 0;
      (setTimeout(() => {}, 1), arrive(client, Buffer.alloc(3e4)));
      await new Promise(setImmediate);
      console.log(size < 3e4 ? "immediate first" : "input first");
    }
  },
  async datagrams() {
    const socket = createSocket("udp4").on("message", () => note("message"));
    await once(socket.bind(0, hostname), "listening");
    await Bun.sleep(1);
    const timer = new Promise(new Function("f", "/* bun:jsc */ setTimeout(f, 1)"));
    peer(
      "const s = await Bun.udpSocket({}); for (let n = 0; n < 100; n++) s.send('a', " +
        socket.address().port +
        ", '127.0.0.1')",
    );
    (await timer, note("timeout"), await Bun.sleep(20), flush());
  },
  async files() {
    writeFileSync("file", Buffer.alloc(1e6));
    async function read(n) {
      await new Promise(setImmediate);
      for await (const _ of Bun.file("file").stream()) note(n);
    }
    (await Promise.all([1, 2].map(read)), flush());
  },
  kernel: () => streamInEachWay(() => Bun.file("/proc/version")),
  device: () => streamInEachWay(() => Bun.file("/dev/zero").slice(0, 1e6)),
  async endless() {
    sizeOf(Bun.file("/dev/zero").stream().pipeThrough(new CompressionStream("gzip")));
    (await Bun.sleep(1), console.log("timeout"));
  },
  async stopped() {
    writeFileSync("file", Buffer.alloc(1e6));
    const end = "end" + process.pid;
    // As a quota of processor time does. Most of these stops come during a read.
    const source = `for (let n = 0; n < 40; n++) {
      process.kill(${process.pid}, "SIGSTOP"), Bun.sleepSync(20);
      process.kill(${process.pid}, "SIGCONT"), Bun.sleepSync(2);
    }
    await Bun.write("${end}", "");`;
    Bun.spawn([bun, "-e", source]);
    setImmediate(note, "immediate");
    while (!existsSync(end)) note(await sizeOf(Bun.file("file").stream()));
    flush();
  },
  async streamers() {
    let [open, most] = [0, 0];
    async function stream() {
      most = Math.max(most, ++open);
      (await sizeOf(Bun.file("/proc/version").stream()), open--);
    }
    const server = http.createServer((_, response) => stream().then(() => response.end()));
    const port = await portOf(server);
    const clients = Array.from({ length: 20 }, () => net.connect(port, hostname));
    await Promise.all(clients.map(client => once(client, "connect")));
    for (const client of clients) writeSync(client._handle.fd, "GET / HTTP/1.1\r\nHost: a\r\n\r\n");
    await Promise.all(clients.map(client => once(client, "data")));
    console.log(most);
  },
  async upload() {
    writeFileSync("file", Buffer.alloc(4e7));
    const port = await portOf(
      http.createServer((request, response) => request.resume().on("end", () => response.end())),
    );
    for (const prepare of [() => {}, startEngine]) {
      prepare();
      let count = 0;
      const slow = new TransformStream({
        transform(_, controller) {
          (Bun.sleepSync(10), controller.enqueue("a"));
          if (++count === 3) setTimeout(note, 1, "timeout");
          if (count === 50) (note("end"), controller.terminate());
        },
      });
      await fetch(`http://${hostname}:${port}`, { method: "POST", body: Bun.file("file").stream().pipeThrough(slow) });
      flush();
    }
  },
  async departure() {
    const server = http.createServer();
    const port = await portOf(server);
    for (const prepare of [() => {}, startEngine])
      for (const ending of ["shutdown", "terminate"]) {
        (prepare(), sends(port, "GET / HTTP/1.1\r\nHost: a\r\n\r\n", 0, ending));
        const [, response] = await once(server, "request");
        const events = [stat(".").then(() => note("stat")), once(response, "close").then(() => note("close"))];
        (Bun.sleepSync(200), await Promise.all(events), flush());
      }
  },
  async rejection() {
    const server = http.createServer();
    const port = await portOf(server);
    for (const ending of ["shutdown", "terminate"]) {
      sends(port, "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 5\r\n\r\n", 2, ending);
      const [request] = await once(server, "request");
      const [body, file] = [request.toArray(), stat(".")];
      (Bun.sleepSync(200), await file);
      console.log(await body.catch(error => error.message));
    }
  },
};
await CASES[name]();
process.exit();
