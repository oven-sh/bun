import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { checkpoint, log } from "./common.js";

// A full named pipe does not stop the event loop.
if (process.env.HAS_FULL_PIPE) await new Promise(() => (process.stdout.write("x"), setImmediate(process.exit, 7)));
spawnSync("mkfifo", ["pipe"]);
fs.writeSync(fs.openSync("pipe", fs.constants.O_RDWR | fs.constants.O_NONBLOCK), Buffer.alloc(1 << 22));
const stdio = ["ignore", fs.openSync("pipe", "w"), "ignore"];
log(spawnSync(process.execPath, [process.argv[1]], { env: { HAS_FULL_PIPE: "1" }, stdio, timeout: 20000 }).status);

const boxed = new (class extends String {})("a/b.c");
log(
  path.join(boxed, "d"),
  path.resolve("/", boxed),
  path.relative(boxed, "a"),
  path.basename(boxed),
  path.dirname(boxed),
);
log(path.normalize(boxed), path.isAbsolute(boxed), path.extname(boxed), path.parse(boxed));
(fs.mkdirSync(boxed, { recursive: true }), log(fs.readdirSync(boxed)));
checkpoint();

const { env } = process;
process.env = { ...env };
process.env = env;
log((env.RESTORED = "1"), delete env.RESTORED);

for (const depth of [20000, 50000])
  try {
    log(
      JSON.stringify(
        Array(depth)
          .fill()
          .reduce(inner => ({ inner }), 0),
      ).length,
    );
  } catch (error) {
    log(error.name);
  }
log(JSON.stringify("x".repeat(9e7) + '"\0', (_, x) => x).length);

(process.chdir("a"), process.cwd(), fs.renameSync("../a", "../moved"));
log(path.basename(process.cwd()), (process.chdir("../moved"), path.basename(process.cwd())));

// A tunnel closes although nothing has read its input.
const server = http.createServer().on("connect", (_, socket) => socket.end("HTTP/1.1 200 OK\r\n\r\n"));
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const client = net.connect(server.address().port, "127.0.0.1").on("error", () => {});
client.once("data", () => client.end("unread")).write("CONNECT a:1 HTTP/1.1\r\nHost: a\r\n\r\n");
await new Promise(resolve => client.on("close", resolve));
server.close(() => log("closed"));

(process.chdir("b.c"), fs.rmdirSync("../b.c"));
try {
  log(process.cwd());
} catch (error) {
  log(error.code, error.syscall);
}
process.chdir("/");
