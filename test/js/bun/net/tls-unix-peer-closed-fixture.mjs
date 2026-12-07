// TLS sockets over a unix socket whose peer is gone before the first handshake is reported, so the kernel refuses a flight of
// theirs. The peer is on a Worker, and this thread blocks until the peer is done: what the peer left is the first thing polled.
// Prints one JSON object: { [socket]: events }. Node runs it too, without the sockets that need Bun.
// usage: tls-unix-peer-closed-fixture.mjs <rejectUnauthorized: true | false>
import { once } from "node:events";
import { readFileSync, writeSync } from "node:fs";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { Duplex } from "node:stream";
import tls from "node:tls";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const isBun = typeof Bun !== "undefined";
// Slots of the memory that both threads see.
const DONE = 0;
const LINE_SENT = 1;
const FLOOD_READ = 2;
const BYTE_SENT = 3;
// More than the kernel takes at once, so a writable event completes the write.
const FLOOD = 1 << 20;
// How long a thread waits for the other one, or for a socket to close. A wait that ends this way fails the run.
const DEADLINE = 30_000;
const raise = (slots, slot) => {
  Atomics.store(slots, slot, 1);
  Atomics.notify(slots, slot);
};

if (!isMainThread) {
  const done = () => {
    Atomics.add(workerData, DONE, 1);
    Atomics.notify(workerData, DONE);
  };
  const servers = {
    // 'close' follows the close of the descriptor.
    "s.sock": net.createServer(socket => void socket.on("close", done).destroy()),
    "byte.sock": net.createServer(socket => void socket.on("close", done).end("x", () => socket.destroy())),
    // Closes over a line that it never reads, once the client has sent it.
    "unread.sock": net.createServer({ pauseOnConnect: true }, socket => {
      if (Atomics.wait(workerData, LINE_SENT, 0, DEADLINE) === "timed-out") return;
      Atomics.store(workerData, LINE_SENT, 0);
      socket.on("close", done).destroy();
    }),
    // Reads the flood, then closes over the byte that the client sends behind it.
    "flood.sock": net.createServer(socket => {
      let read = 0;
      socket.on("data", chunk => {
        if ((read += chunk.length) < FLOOD) return;
        socket.pause();
        raise(workerData, FLOOD_READ);
        if (Atomics.wait(workerData, BYTE_SENT, 0, DEADLINE) === "timed-out") return;
        socket.on("close", done).destroy();
      });
    }),
  };
  if (isBun) {
    const open = [];
    Bun.listen({
      unix: "silent.sock",
      // Stays open past the end of its own read side, and sends nothing.
      allowHalfOpen: true,
      socket: {
        open(socket) {
          open.push(socket);
          socket.shutdown(true);
          done();
        },
        data() {},
        end() {},
      },
    });
    // A TLS client that sends its ClientHello to the server at `path` and closes.
    const hello = await new Promise(resolve => {
      const transport = new Duplex({ read() {}, write: resolve });
      tls.connect({ socket: transport }).on("error", () => {});
    });
    parentPort.on("message", path => {
      const socket = net.connect(path, () => socket.end(hello, () => socket.destroy()));
      socket.on("close", done);
    });
  }
  for (const [path, server] of Object.entries(servers)) await once(server.listen(path), "listening");
  parentPort.postMessage("listening");
} else {
  const rejectUnauthorized = process.argv[2] === "true";
  const options = { path: "s.sock", rejectUnauthorized };
  const peer = new Int32Array(new SharedArrayBuffer(16));
  const worker = new Worker(new URL(import.meta.url), { workerData: peer });
  await once(worker, "message");

  const report = {};
  // Ends the run with the events so far. A socket that hangs would only time the test out, with no socket named.
  const fail = () => {
    writeSync(1, JSON.stringify(report) + "\n");
    process.exit(1);
  };
  const untilPeerRaises = (slot, value, events, missing) => {
    if (Atomics.wait(peer, slot, value, DEADLINE) === "timed-out") fail(events.push(missing));
  };
  let dialed = 0;
  // Called once the peer has its connection.
  const untilPeerIsDone = events => untilPeerRaises(DONE, dialed++, events, "the peer never finished");
  const text = error => `${error?.code}: ${error?.message}`;
  const watch = (socket, events, done) =>
    socket
      .on("connect", () => events.push("connect"))
      .on("secureConnect", () => events.push("secureConnect"))
      .on("end", () => events.push("end"))
      .on("error", error => events.push("error " + text(error)))
      .on("close", hadError => done(events.push("close " + hadError)));

  const sockets = {
    "tls.connect()"(events, done) {
      watch(tls.connect(options), events, done);
      untilPeerIsDone(events);
    },
    "write() before 'connect'"(events, done) {
      watch(tls.connect(options), events, done).write("hello", error => events.push("write() " + error?.code));
      untilPeerIsDone(events);
    },
    "end(data) before 'connect'"(events, done) {
      watch(tls.connect(options), events, done).end("bye", error => events.push("end() " + text(error)));
      untilPeerIsDone(events);
    },
    "https.request()"(events, done) {
      https
        .request({ socketPath: "s.sock", rejectUnauthorized, agent: false })
        .on("socket", socket => socket.on("end", () => events.push("socket end")))
        .on("error", error => events.push("error " + text(error)))
        .on("close", () => done(events.push("close")))
        .end();
      untilPeerIsDone(events);
    },
    "http2.connect()"(events, done) {
      const session = http2.connect("https://localhost", options);
      session.socket.on("end", () => events.push("socket end"));
      session.on("error", error => events.push("error " + text(error))).on("close", () => done(events.push("close")));
      untilPeerIsDone(events);
    },
    "tls.connect({ socket })"(events, done) {
      const socket = net.connect("s.sock", () => {
        untilPeerIsDone(events);
        watch(tls.connect({ socket, rejectUnauthorized }), events, done);
      });
    },
    // The flight is refused, the byte is read, and then the FIN.
    "tls.connect() to a peer that answered one byte"(events, done) {
      watch(tls.connect({ path: "byte.sock", rejectUnauthorized }), events, done);
      untilPeerIsDone(events);
    },
  };
  if (isBun) {
    const closed = error => "close " + (error ? `${error.syscall} ${error.code}` : "no error");
    const handlers = (events, done) => ({
      open: () => void events.push("open"),
      handshake: (_socket, success, error) => void events.push(`handshake ${success} ${error?.code}`),
      data() {},
      end: () => void events.push("end"),
      error: (_socket, error) => void events.push("error " + text(error)),
      close: (_socket, error) => done(events.push(closed(error))),
    });
    const connect = socket => Bun.connect({ unix: "s.sock", tls: { rejectUnauthorized }, socket }).catch(() => {});
    Object.assign(sockets, {
      "Bun.connect()"(events, done) {
        connect(handlers(events, done));
        untilPeerIsDone(events);
      },
      // `open` is then the report of the handshake, and the socket holds the error.
      "Bun.connect() with no handshake handler"(events, done) {
        const open = socket => void events.push("open " + socket.getAuthorizationError()?.code);
        connect({ ...handlers(events, done), open, handshake: undefined });
        untilPeerIsDone(events);
      },
      "Bun.connect() with end(data) in open"(events, done) {
        connect({ ...handlers(events, done), open: socket => void events.push("end(data) " + socket.end("bye")) });
        untilPeerIsDone(events);
      },
      "upgradeTLS()"(events, done) {
        Bun.connect({
          unix: "s.sock",
          socket: {
            open(socket) {
              untilPeerIsDone(events);
              socket.upgradeTLS({ tls: { rejectUnauthorized }, socket: handlers(events, done) });
            },
            data() {},
            close: (_socket, error) => void events.push("raw " + closed(error)),
          },
        });
      },
      // The ClientHello is read, and the answer to it is the flight that is refused.
      "Bun.listen()"(events, done) {
        const keys = new URL("../../node/test/fixtures/keys/", import.meta.url);
        const listener = Bun.listen({
          unix: "server.sock",
          tls: {
            key: readFileSync(new URL("agent1-key.pem", keys)),
            cert: readFileSync(new URL("agent1-cert.pem", keys)),
          },
          socket: handlers(events, () => done(listener.stop())),
        });
        worker.postMessage("server.sock");
        untilPeerIsDone(events);
      },
    });
  }
  if (process.platform === "linux") {
    // Linux refuses what is sent to a unix socket whose peer shut down its read side.
    if (isBun) {
      sockets["tls.connect() to a peer that stays open"] = (events, done) => {
        watch(tls.connect({ path: "silent.sock", rejectUnauthorized }), events, done);
        untilPeerIsDone(events);
      };
    }
    // Linux resets a unix socket whose peer closed over unread input: a read fails too. XNU and FreeBSD report a FIN.
    const startTLS = (then, done) => {
      const socket = net.connect("unread.sock", () => {
        socket.write("STARTTLS\r\n", () => {
          raise(peer, LINE_SENT);
          then(socket);
        });
      });
      if (done) socket.on("error", () => {}).on("close", done);
    };
    sockets["write() to a peer that closed over an unread line"] = (events, done) => {
      startTLS(socket => {
        untilPeerIsDone(events);
        const upgraded = watch(tls.connect({ socket, rejectUnauthorized }), events, done);
        upgraded.write("hello", error => events.push("write() " + error?.code));
      });
    };
    // A write of the socket under the TLS socket is no TLS write: behind this close it has the error of the refused send.
    sockets["write() on the wrapped socket, to that peer"] = (events, done) => {
      startTLS(socket => {
        untilPeerIsDone(events);
        tls.connect({ socket, rejectUnauthorized }).on("error", () => {});
        socket.write("raw", error => events.push("write() " + error?.code));
      }, done);
    };
    // Inside a writable event that is older than the reset, only a look at the read side finds the failed read.
    sockets["tls.connect({ socket }) in a write callback, behind a reset"] = (events, done) => {
      const socket = net.connect("flood.sock", () => {
        socket.write(Buffer.alloc(FLOOD), () => {
          untilPeerRaises(FLOOD_READ, 0, events, "the peer never read the flood");
          socket.write("x");
          raise(peer, BYTE_SENT);
          untilPeerIsDone(events);
          watch(tls.connect({ socket, rejectUnauthorized }), events, done);
        });
      });
    };
  }

  for (const [name, dial] of Object.entries(sockets)) {
    const events = (report[name] = []);
    const done = Promise.withResolvers();
    // No event tells that a socket never closes.
    const deadline = setTimeout(() => fail(events.push("the socket never closed")), DEADLINE);
    dial(events, done.resolve);
    await done.promise;
    clearTimeout(deadline);
  }
  console.log(JSON.stringify(report));
  await worker.terminate();
}
