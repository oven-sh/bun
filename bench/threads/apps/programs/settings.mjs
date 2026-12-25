// The app configures itself on the main thread; a warm pool thread and a new thread must see what main sees.
import dns from "node:dns";
import tls from "node:tls";
import https from "node:https";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";
import cp from "node:child_process";
import stream from "node:stream";
import crypto from "node:crypto";
import { once } from "node:events";
import { $ } from "bun";
import { httpsUrl, httpUrl, stopOrigin } from "./lib/origin.mjs";
import { AsyncPool, eq, ok, par, range } from "./lib/shared.ts";

const home = process.cwd(),
  port = +new URL(httpsUrl).port,
  ca = fs.readFileSync("cert.pem", "utf8");
const c = p =>
  p.then(
    () => "ok",
    e => e.code ?? e.type ?? e.message,
  );
const u = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(s, q, port, addr) {
      const end = q.indexOf(0, 12) + 5,
        r = Buffer.concat([q.subarray(0, end), Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 10, 1, 2, 3])]);
      r[2] = 0x81;
      r[3] = 0x80;
      r[7] = 1;
      r[11] = 0;
      s.send(r, port, addr);
    },
  },
});
using proxy = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("proxied") });
const tlsProbe = async () => [
  await c(fetch(httpsUrl, { keepalive: false })),
  await c(
    once(
      https.get(httpsUrl, { agent: false }, r => r.resume()),
      "response",
    ),
  ),
  await c(
    new Promise((y, n) => {
      const w = new WebSocket(httpsUrl + "ws");
      w.onopen = () => (w.close(), y());
      w.onerror = n;
    }),
  ),
  await new Promise(r =>
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      tls: true,
      socket: {
        data() {},
        handshake(s) {
          r(s.authorized);
          s.end();
        },
      },
    }).catch(e => r(e.code)),
  ),
];
const defCA = tls.getCACertificates("default");
const settings = {
  dnsServers: [
    () => dns.setServers(["127.0.0.1:" + u.port]),
    async () => [
      dns.getServers(),
      dns.promises.getServers(),
      dns.getServers()[0].includes(u.port) && (await dns.promises.resolve4("a.test")),
    ],
  ],
  dnsOrder: [
    () => dns.setDefaultResultOrder("ipv6first"),
    async () => [dns.getDefaultResultOrder(), await dns.promises.lookup("localhost", { all: true })],
  ],
  ca: [() => tls.setDefaultCACertificates([ca]), tlsProbe],
  caBack: [() => tls.setDefaultCACertificates(defCA), tlsProbe],
  insecure: [() => (process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"), tlsProbe],
  secure: [() => delete process.env.NODE_TLS_REJECT_UNAUTHORIZED, tlsProbe],
  agentOpt: [
    () => (https.globalAgent.options.ca = ca),
    () =>
      c(
        once(
          https.get(httpsUrl, r => r.resume()),
          "response",
        ),
      ),
  ],
  agentMax: [() => (http.globalAgent.maxSockets = 3), () => http.globalAgent.maxSockets],
  ciphers: [
    () => {
      tls.DEFAULT_CIPHERS = "ECDHE-ECDSA-AES256-GCM-SHA384";
      tls.DEFAULT_MAX_VERSION = "TLSv1.2";
    },
    async () => {
      const s = tls.connect(port, "127.0.0.1", { ca });
      await once(s, "secureConnect");
      const r = [s.getCipher().name, tls.DEFAULT_CIPHERS.length];
      s.end();
      return r;
    },
  ],
  family: [
    () => {
      net.setDefaultAutoSelectFamily(false);
      net.setDefaultAutoSelectFamilyAttemptTimeout(77);
    },
    () => [net.getDefaultAutoSelectFamily(), net.getDefaultAutoSelectFamilyAttemptTimeout()],
  ],
  hwm: [() => stream.setDefaultHighWaterMark(false, 1234), () => new stream.PassThrough().readableHighWaterMark],
  inspect: [() => (util.inspect.defaultOptions.depth = 0), () => util.inspect({ a: { b: 1 } })],
  depth: [
    () => {
      console.depth = 0;
      require("buffer").INSPECT_MAX_BYTES = 1;
    },
    () => [Bun.inspect({ a: { b: 1 } }), util.inspect(Buffer.alloc(4))],
  ],
  tz: [
    () => (process.env.TZ = "Asia/Tokyo"),
    () => [new Date(0).getHours(), new Date(0).toLocaleString(), Intl.DateTimeFormat().resolvedOptions().timeZone],
  ],
  env: [
    () => (process.env.FOO = "1"),
    async () => [
      Bun.env.FOO,
      await $`echo $FOO`.text(),
      String(Bun.spawnSync(["printenv", "FOO"]).stdout),
      String(cp.spawnSync("printenv", ["FOO"]).stdout),
    ],
  ],
  tmp: [
    () => {
      process.env.TMPDIR = home;
      process.env.HOME = home;
    },
    () => [os.tmpdir(), os.homedir()],
  ],
  cwd: [
    () => process.chdir(home + "/lib/plugins"),
    async () => [
      process.cwd(),
      path.resolve("a"),
      await $`pwd`.text(),
      String(Bun.spawnSync(["pwd"]).stdout),
      [...new Bun.Glob("*.cjs").scanSync()],
      Bun.pathToFileURL("a"),
      await Bun.file("a.ts").exists(),
      await c(Bun.build({ entrypoints: ["./reg.ts"] })),
    ],
  ],
  shell: [
    () => {
      $.cwd("/usr");
      $.nothrow();
    },
    () => $`pwd; exit 1`.text(),
  ],
  title: [() => (process.title = "abc"), () => process.title],
  hdr: [() => (http.maxHeaderSize = 30000), () => http.maxHeaderSize],
  sql: [() => (process.env.DATABASE_URL = "sqlite://:memory:"), () => new Bun.SQL().options.adapter],
  proxy: [
    () => {
      process.env.NO_PROXY = process.env.no_proxy = "";
      process.env.HTTP_PROXY = process.env.http_proxy = proxy.url.href;
    },
    async () => (await fetch(httpUrl)).text(),
  ],
  blobUrl: [
    () => (globalThis.bu = URL.createObjectURL(new Blob(["x"]))),
    async () => (await fetch(globalThis.bu)).text(),
  ],
  ident: [
    () => {},
    () => [
      Bun.main,
      Bun.argv,
      process.execArgv,
      import.meta.main,
      performance.timeOrigin,
      os.availableParallelism(),
      process.stdout.isTTY,
    ],
  ],
};
process.removeAllListeners("warning");
{
  await using pool = new AsyncPool(1);
  for (const k in settings) {
    const probe = async () => {
      try {
        return JSON.stringify(await settings[k][1]());
      } catch (e) {
        return "throws " + e.message;
      }
    };
    await probe();
    await pool.run(probe);
    settings[k][0]();
    const m = await probe(),
      w = await pool.run(probe),
      f = await new Thread(probe).asyncJoin();
    eq(w, m, k + " on a warm thread");
    eq(f, m, k + " on a new thread");
  }
}
for (const [k, f] of Object.entries({
  random: Math.random,
  uuid: () => crypto.randomUUID(),
  v7: () => Bun.randomUUIDv7(),
  bytes: () => crypto.randomBytes(8).toString("hex"),
  int: () => crypto.randomInt(2 ** 47),
  timer: () => {
    const t = setTimeout(() => {});
    return +t;
  },
})) {
  const n = new Set((await par(16, () => range(2000).map(() => f()))).flat()).size;
  // One pair of 47-bit numbers can be equal by chance.
  ok(n >= 31999, k + " repeats");
}
u.close();
stopOrigin();
