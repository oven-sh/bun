// A thread sends its result and returns without waiting. All of it must arrive.
import fs from "node:fs";
import net from "node:net";
import tls from "node:tls";
import http from "node:http";
import cp from "node:child_process";
import zlib from "node:zlib";
import { eq, rounds } from "./lib/shared.ts";

const key = fs.readFileSync("key.pem"),
  cert = fs.readFileSync("cert.pem"),
  file = process.env.TMPDIR + "/last-words",
  hostname = "127.0.0.1";
let got = 0,
  data;
const st = { port: 0, sink: null };
const slow = s => {
  s.pause();
  setTimeout(() => s.on("data", d => (got += d.length)).resume(), 40);
  s.on("error", () => {});
};
const tcp = net.createServer(slow).listen(0),
  tl = tls.createServer({ key, cert }, slow).listen(0),
  h = http
    .createServer((q, r) => {
      slow(q);
      q.on("end", () => r.end());
    })
    .listen(0),
  ws = Bun.serve({
    port: 0,
    fetch: (r, s) => void s.upgrade(r),
    websocket: {
      maxPayloadLength: 1e8,
      message(_, m) {
        got += m.length;
      },
    },
  });
while (![tcp, tl, h].every(server => server.listening)) await Bun.sleep(1);
const ports = { tcp: tcp.address().port, tl: tl.address().port, h: h.address().port, ws: ws.port };
const serveOnce = mk => () => {
  const s = Bun.serve({
    port: 0,
    fetch() {
      s.stop();
      return new Response(mk());
    },
  });
  Atomics.store(st, "port", s.port);
};
// Those that start with "f" and a capital write the file. Those with "s" serve one request.
const senders = {
  net() {
    net.connect(ports.tcp).end(data);
  },
  tls() {
    tls.connect(ports.tl, hostname, { ca: cert }).end(data);
  },
  http() {
    http.request({ port: ports.h, method: "POST" }).end(data);
  },
  fetch() {
    fetch("http://127.0.0.1:" + ports.h, { method: "POST", body: data });
  },
  fetchStream() {
    fetch("http://127.0.0.1:" + ports.h, {
      method: "POST",
      body: (async function* () {
        yield data.subarray(0, 5);
        await Bun.sleep(1);
        yield data.subarray(5);
      })(),
    });
  },
  ws() {
    const w = new WebSocket("ws://127.0.0.1:" + ports.ws);
    w.onopen = () => {
      w.send(data);
      w.close();
    };
  },
  fWrite() {
    Bun.write(file, data);
  },
  fSink() {
    (st.sink = Bun.file(file).writer()).write(data);
  },
  fStream() {
    fs.createWriteStream(file).end(data);
  },
  fGzip() {
    const z = zlib.createGzip();
    z.pipe(zlib.createGunzip()).pipe(fs.createWriteStream(file));
    z.end(data);
  },
  fSpawn() {
    const p = Bun.spawn(["sh", "-c", "sleep .04; cat > " + file], { stdin: "pipe" });
    p.stdin.write(data);
    p.stdin.end();
  },
  fSpawnUnref() {
    Bun.spawn(["sh", "-c", "sleep .04; cat > " + file], { stdin: data }).unref();
  },
  fCpUnref() {
    const p = cp.spawn("sh", ["-c", "sleep .04; cat > " + file], { stdio: ["pipe", "ignore", "ignore"] });
    p.stdin.end(data);
    p.unref();
  },
  sBun: serveOnce(() => data),
  sBunStream: serveOnce(
    () =>
      new ReadableStream({
        async pull(c) {
          await Bun.sleep(1);
          c.enqueue(data);
          c.close();
        },
      }),
  ),
  sBunFile: serveOnce(() => (fs.writeFileSync(file, data), Bun.file(file))),
  sBunDirect: serveOnce(
    () =>
      new ReadableStream({
        type: "direct",
        pull(c) {
          c.write(data);
          c.end();
        },
      }),
  ),
  sStatic() {
    const s = Bun.serve({ port: 0, routes: { "/": new Response(data) } });
    Atomics.store(st, "port", s.port);
    (async () => {
      await Atomics.waitAsync(st, "port", s.port).value;
      s.stop();
    })();
  },
  sNode() {
    const s = http
      .createServer((q, r) => {
        r.setHeader("connection", "close");
        s.close();
        r.end(data);
      })
      .listen(0, () => Atomics.store(st, "port", s.address().port));
  },
};
const names = Object.keys(senders);
for await (const r of rounds())
  for (const size of [10, 12e6]) {
    const name = names[r % names.length];
    data = Buffer.alloc(size, 97);
    got = st.port = 0;
    fs.writeFileSync(file, "");
    const ended = new Thread(senders[name]).asyncJoin();
    if (/^s[A-Z]/.test(name)) {
      while (!Atomics.load(st, "port")) await Bun.sleep(1);
      http.get({ port: st.port, agent: false }, response => {
        Atomics.store(st, "port", 0);
        Atomics.notify(st, "port");
        slow(response);
      });
    }
    const received = () => (/^f[A-Z]/.test(name) ? fs.statSync(file).size : got);
    for (const end = Date.now() + 60_000; received() < size && Date.now() < end;) await Bun.sleep(5);
    eq(received(), size, name);
    await ended;
  }
for (const server of [tcp, tl, h]) server.close();
ws.stop(true);
