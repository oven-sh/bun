// node:net throughput, with both ends in one process.
//   bun net-throughput.mjs [scenario,...] [chunk size,...] [uds|tcp]
import { once } from "node:events";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform, Writable, pipeline } from "node:stream";

const PASSES = 4;
const PASS_MS = 250;
const ONREAD_SIZE = Number(process.env.ONREAD_SIZE ?? 65536);

function source(chunk, more) {
  return new Readable({
    read() {
      this.push(more() ? chunk : null);
    },
  });
}

function sink(count) {
  return new Writable({
    write(data, _, callback) {
      count(data.length);
      callback();
    },
  });
}

function flood(socket, chunk, more) {
  (function write() {
    while (more()) if (!socket.write(chunk)) return void socket.once("drain", write);
    socket.end();
  })();
}

function rethrow(error) {
  if (error) throw error;
}

const scenarios = {
  pipe: {
    serve: (socket, chunk, more) => source(chunk, more).pipe(socket),
    connect(address, count) {
      const socket = net.connect(address);
      socket.pipe(sink(count));
      return socket;
    },
  },
  pipeline: {
    serve: (socket, chunk, more) => pipeline(source(chunk, more), socket, rethrow),
    connect(address, count) {
      const socket = net.connect(address);
      const identity = new Transform({ transform: (data, _, callback) => callback(null, data) });
      pipeline(socket, identity, sink(count), rethrow);
      return socket;
    },
  },
  onread: {
    serve: flood,
    connect: (address, count) =>
      net.connect({ ...address, onread: { buffer: Buffer.alloc(ONREAD_SIZE), callback: count } }),
  },
  corked: {
    serve(socket, chunk, more) {
      (function write() {
        socket.cork();
        for (let i = 0; i < 8; i++) {
          if (!more()) return void socket.end();
          socket.write(chunk, i === 7 ? write : undefined);
        }
        socket.uncork();
      })();
    },
    connect: (address, count) => net.connect(address).on("data", data => count(data.length)),
  },
  echo: {
    serve: socket => socket.pipe(socket),
    connect(address, count, chunk, more) {
      const socket = net.connect(address);
      source(chunk, more).pipe(socket).pipe(sink(count));
      return socket;
    },
  },
  pingpong: {
    serve: socket => socket.pipe(socket),
    connect(address, count, chunk, more) {
      let missing = 0;
      function callback(length) {
        count(length);
        if ((missing -= length) > 0) return;
        missing = chunk.length;
        if (more()) socket.write(chunk);
        else socket.end();
      }
      const socket = net.connect({ ...address, onread: { buffer: Buffer.alloc(ONREAD_SIZE), callback } }, () =>
        callback(0),
      );
      return socket;
    },
  },
};

async function pass({ serve, connect }, size, transport) {
  const chunk = Buffer.alloc(size, "x");
  let sent = 0;
  let received = 0;
  function more() {
    if (sent % 64 === 0 && performance.now() - start > PASS_MS) return false;
    sent++;
    return true;
  }

  const server = net.createServer({ noDelay: true }, socket => serve(socket, chunk, more));
  const path = join(process.platform === "win32" ? "\\\\.\\pipe" : tmpdir(), `net-throughput-${process.pid}.sock`);
  const host = "127.0.0.1";
  await once(server.listen(transport === "tcp" ? { host, port: 0 } : { path }), "listening");
  const address = transport === "tcp" ? { host, port: server.address().port, noDelay: true } : { path };

  const start = performance.now();
  const client = connect(address, length => void (received += length), chunk, more);
  await once(client, "close");
  const seconds = (performance.now() - start) / 1000;
  await once(server.close(), "close");
  if (received !== sent * size) throw new Error(`Sent ${sent * size} bytes, received ${received}`);
  return sent / seconds;
}

const [names = Object.keys(scenarios).join(), sizes = "64,1024,16384,65536", transport = "uds"] = process.argv.slice(2);
for (const name of names.split(",")) {
  for (const size of sizes.split(",")) {
    let best = 0;
    for (let i = 0; i < PASSES; i++) best = Math.max(best, await pass(scenarios[name], Number(size), transport));
    const rss = (process.memoryUsage.rss() / 2 ** 20).toFixed(0);
    console.log(`${name.padEnd(8)} ${size.padStart(7)} B ${best.toFixed(0).padStart(8)} chunks/s ${rss} MiB RSS`);
  }
}
