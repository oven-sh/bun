// With few descriptors left everything still ends, one way or the other, and works again afterwards.
import { execFile, execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { int, log, main, pick, settings, sleep, steps } from "./kit.js";
import { listen } from "./wire.js";

settings.startsEngine = false;
const port = await listen(
  socket => socket.once("data", () => socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nok")),
  "PORT",
);
(fs.mkdirSync("d/e/f", { recursive: true }), fs.writeFileSync("d/a", "ok"));
// Static code raises a soft limit to the hard one, which may be a million.
execFileSync("prlimit", [`--pid=${process.pid}`, "--nofile=200"]);
const ACTIONS = {
  readFile: () => fs.promises.readFile("d/a", "utf8"),
  readStream: () => text(fs.createReadStream("d/a")),
  file: () => Bun.file("d/a").text(),
  fileStream: () => text(Bun.file("d/a").stream()),
  write: async () => (await Bun.write("b", "ok"), "ok"),
  copy: async () => (await fs.promises.copyFile("d/a", "c"), "ok"),
  readdir: async () => (await fs.promises.readdir("d", { recursive: true })).length === 3 && "ok",
  realpath: async () => (await fs.promises.realpath("d/a")).endsWith("/d/a") && "ok",
  watch: () => (
    fs
      .watch("d", { recursive: !int(2) })
      .on("error", () => {})
      .close(),
    "ok"
  ),
  execFile: async () => (await promisify(execFile)("cat", ["d/a"])).stdout,
  execFileSync: () => `${execFileSync("cat", { input: "ok" })}`,
  spawn: async (child = Bun.spawn(["cat"], { stdin: Buffer.from("ok") })) =>
    (await Promise.all([child.stdout.text(), child.exited]))[0],
  fetch: async () => (await fetch(`http://${pick("127.0.0.1", "localhost")}:${port}`)).text(),
  connect: async (socket = net.connect(port, "127.0.0.1")) => (
    socket.write("x"),
    (await text(socket)).slice(-2) || Promise.reject({ code: "ECONNRESET" })
  ),
  listen: async (server = net.createServer().listen(0, "127.0.0.1")) => (
    await once(server, "listening"),
    server.close(),
    "ok"
  ),
  lookup: async () => (await lookup("localhost"), "ok"),
  gzip: async () => zlib.gunzipSync(await promisify(zlib.gzip)(Buffer.alloc(1e6, "ok"))).toString("utf8", 0, 2),
  // Static code leaves the wording of this error to the engine.
  misuse: () => fs.promises.readFile(null).catch(() => "ok"),
};
main(async () => {
  for (const _ of steps(3)) {
    const [name, spare, held] = [pick(...Object.keys(ACTIONS)), pick(0, 0, 1, int(9)), []];
    log(">" + name, spare);
    if (process.execPath === process.env.PLAIN_BUN) continue;
    try {
      for (;;) held.push(fs.openSync("/dev/null"));
    } catch {}
    for (const fd of held.splice(0, spare)) fs.closeSync(fd);
    const outcome = Promise.try(ACTIONS[name]).catch(error => (error.code ? "ok" : error));
    await Promise.race([outcome, sleep(20)]);
    for (const fd of held) fs.closeSync(fd);
    for (const result of [await outcome, await ACTIONS[name]()]) if (result !== "ok") log("wrong", result);
  }
});
