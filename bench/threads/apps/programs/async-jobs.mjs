// A new thread for each asynchronous job. Many leave something open.
import fs from "node:fs";
import fsp from "node:fs/promises";
import zlib from "node:zlib";
import cp from "node:child_process";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import dgram from "node:dgram";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { PerformanceObserver, monitorEventLoopDelay } from "node:perf_hooks";
import { Database } from "bun:sqlite";
import { httpsUrl, httpUrl, stopOrigin } from "./lib/origin.mjs";
import { rounds } from "./lib/shared.ts";

const file = "large.txt",
  ca = fs.readFileSync("cert.pem"),
  key = fs.readFileSync("key.pem");
const agent = new https.Agent({ keepAlive: true, ca });
const fh = await fsp.open(file);
const app = new AbortController();
const jobs = {
  fetch: async () => (await fetch(httpUrl + "big")).text(),
  fetchUnread: async () => (await fetch(httpUrl + "big")).status,
  fetchPart: async () => {
    await (await fetch(httpUrl + "big")).body.getReader().read();
  },
  fetchTls: async () => (await fetch(httpsUrl, { tls: { ca }, signal: app.signal })).text(),
  httpGet: async () => text((await once(http.get(httpUrl, { signal: app.signal }), "response"))[0]),
  httpsGet: async () => text((await once(https.get(httpsUrl, { agent }), "response"))[0]),
  ws: async () => {
    const w = new WebSocket(httpUrl + "ws");
    await once(w, "open");
    w.send("a");
    await once(w, "message");
    w.close();
  },
  spawnUnread: () => Bun.spawn(["echo", "hi"], { stderr: "pipe", stdin: "pipe" }).exited,
  spawnUnref: async () => {
    Bun.spawn(["sleep", "0.02"]).unref();
    await Bun.sleep(1);
  },
  detached: async () => {
    cp.spawn("sleep", ["0.02"], { detached: true, stdio: "ignore" }).unref();
    await Bun.sleep(1);
  },
  cpUnread: () => once(cp.spawn("echo", ["hi"]), "exit"),
  shell: async () => {
    await Bun.$`echo a | cat > /dev/null; ls lib; echo b > /dev/null`.quiet();
  },
  shellLoud: async () => {
    await Bun.$`echo -n ""; true`;
  },
  pty: async () => {
    const p = Bun.spawn(["echo", "a"], { terminal: { data() {} } });
    await p.exited;
    p.terminal.close();
  },
  streamPart: async () => {
    await Bun.file(file).stream().getReader().read();
  },
  streamBreak: async () => {
    for await (const c of fs.createReadStream(file)) break;
    for await (const c of Bun.file(file).stream()) break;
  },
  writerNoEnd: async () => {
    const w = Bun.file(process.env.TMPDIR + "/w").writer();
    w.write("a");
    await w.flush();
  },
  stderrWriter: async () => {
    const w = Bun.stderr.writer();
    w.write("");
    await w.flush();
  },
  stdout: () => new Promise(r => process.stdout.write("", r)),
  fh: () => fh.read(Buffer.alloc(10), 0, 10, 0),
  opendir: async () => {
    for await (const e of await fsp.opendir("lib")) break;
  },
  watch: () => {
    fs.watch("lib", () => {}).close();
  },
  watchFile: async () => {
    const f = () => {};
    fs.watchFile(file, f);
    await Bun.sleep(0);
    fs.unwatchFile(file, f);
  },
  dns: async () => {
    await dns.promises.lookup("localhost");
    await Bun.dns.lookup("localhost");
  },
  resolver: async () => {
    const r = new dns.promises.Resolver({ timeout: 20, tries: 1 });
    r.setServers(["127.0.0.1:1"]);
    await r.resolve4("a.test").catch(() => {});
  },
  udp: async () => {
    const s = dgram.createSocket("udp4");
    await new Promise(r => s.send("a", 9, "127.0.0.1", r));
    s.close();
  },
  gzipPart: async () => {
    const z = zlib.createGzip();
    z.write("a");
    await new Promise(r => z.flush(r));
  },
  db: () => {
    new Database(process.env.TMPDIR + "/x.db").query("select * from sqlite_master").all();
  },
  serve: async () => {
    using s = Bun.serve({ port: 0, tls: { key, cert: ca }, routes: { "/": new Response("a") } });
  },
  httpServer: async () => {
    const s = http.createServer().listen(0);
    await once(s, "listening");
    s.close();
  },
  perf: async () => {
    const o = new PerformanceObserver(() => {});
    o.observe({ entryTypes: ["mark", "http"] });
    performance.mark("a");
    performance.clearMarks();
    await Bun.sleep(0);
    o.disconnect();
    const h = monitorEventLoopDelay();
    h.enable();
    h.disable();
  },
  bc: () => {
    const b = new BroadcastChannel("a");
    b.postMessage(1);
    b.close();
  },
  mc: () => {
    new MessageChannel().port1.postMessage("a".repeat(1000));
  },
  imp: async () => {
    await import("./lib/shared.ts");
    require("node:os");
  },
  timeoutSig: () => {
    AbortSignal.timeout(100).addEventListener("abort", () => {});
  },
  finreg: () => {
    reg.register({}, "a".repeat(100));
  },
  warn: () => {
    process.emitWarning("a");
  },
  build: () => Bun.build({ entrypoints: ["lib/plugins/reg.ts"] }),
};
const reg = new FinalizationRegistry(() => {});
process.removeAllListeners("warning");
process.on("warning", () => {});
for await (const r of rounds()) for (const job of Object.values(jobs)) await new Thread(job).asyncJoin();
await fh.close();
stopOrigin();
