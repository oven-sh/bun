// Orders of events, and failures, that a program which runs for long comes to depend on.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, rmdirSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { basename, resolve } from "node:path";
import { checkpoint, log } from "./common.js";

const times = (length, f) => Promise.all(Array.from({ length }, (_, n) => new Promise(done => f(done, n))));
log(
  "output comes before the exit",
  await times(12, (done, n) => {
    let text = "";
    spawn("echo", [n])
      .on("exit", () => done(text))
      .stdout.on("data", chunk => (text += chunk));
  }),
);
const outputs = times(4, (done, n) => execFile("echo", [n], { timeout: 1000 }, (error, text) => done([error, text])));
setImmediate(() => Bun.sleepSync(1200));
log("and before a timeout that is due as well", await outputs);

// A recursive call goes to a thread.
for (const how of [0, 1, 2, 3]) {
  const [missing, present] = ["missing", "."].map((path, n) => readdir(path, { recursive: !!(how & (1 << n)) }));
  Bun.sleepSync(200);
  log("a rejection that is handled in the same batch", await present, await missing.catch(error => error.code));
}

let reads = 0;
const flood = spawn("yes");
await once(
  flood.stdout.on("data", () => (reads++, Bun.sleepSync(5))),
  "data",
);
await Bun.sleep(20);
log("a busy pipe leaves timers their turn", reads < 200);
(flood.kill(), flood.stdout.destroy());

log("no match begins inside a pair", "a😀b".search(new RegExp("(?<!(?=\\b))a*", "u")));

const CHUNKED = "200 OK\r\nTransfer-Encoding: chunked\r\n\r\n";
const replies = [
  `${CHUNKED}2;a="b"\r\nok\r\n0\r\nA: b\r\n\r\n`,
  `${CHUNKED}2 junk\r\nok\r\n0\r\n\r\n`,
  `200 OK\r\nContent-Length: ${"9".repeat(400)}\r\n\r\nok`,
  "099 Low\r\n\r\n",
];
const server = createServer(socket =>
  socket.on("error", () => {}).once("data", head => socket.end(`HTTP/1.1 ${replies[/\d/.exec(head)[0]]}`)),
);
await once(server.listen(0, "127.0.0.1"), "listening");
const get = n =>
  fetch(`http://127.0.0.1:${server.address().port}/${n}`)
    .then(r => r.text())
    .catch(error => error.code);
for (const n of replies.keys()) log(await get(n));

(mkdirSync("gone"), process.chdir("gone"), process.cwd(), rmdirSync("../gone"));
checkpoint();
log("a directory that is gone", basename(process.cwd()), resolve("x").endsWith("/gone/x"));

if (process.env.ENGINE_AT) {
  Object.prototype.proxy = "http://127.0.0.1:1";
  const reply = get(0);
  delete Object.prototype.proxy;
  log(await reply);
  require("node:tls").DEFAULT_MIN_VERSION = "TLSv1.3";
  log(new Function('/* bun:jsc */ return process.getBuiltinModule("tls").DEFAULT_MIN_VERSION')(), require("ws").OPEN);
}
server.close();
