// What a program drops half used must not keep descriptors or children, if it does not in Bun.
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { Readable } from "node:stream";
import { log, main, nothing, pick, settings, sleep, times } from "./kit.js";
import { listen } from "./wire.js";

settings.startsEngine = false;
const [COUNT, LARGE] = [16, Buffer.alloc(3e6)];
fs.writeFileSync("large", LARGE);
const peers = new Set();
const port = await listen(socket => {
  peers.add(socket.on("close", () => peers.delete(socket)));
  socket.once("data", head => {
    socket.write(`HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: ${head.includes("short") ? 1 : 3e6}\r\n\r\n`);
    socket.write(head.includes("large") ? LARGE : "a");
  });
}, "PORT");
const lasting = new AbortController();
const response = (path, signal) => fetch(`http://127.0.0.1:${port}/${path}`, { signal });
const SOURCES = {
  file: () => Bun.file("large").stream(),
  slice: () => Bun.file("large").slice(5).stream(),
  fileResponse: () => new Response(Bun.file("large")).body,
  readStream: () => Readable.toWeb(fs.createReadStream("large")),
  ...Object.fromEntries(
    ["short", "large", "endless"].flatMap(path => [
      [`${path}Response`, async () => void (await response(path))],
      [`${path}Body`, async () => (await response(path)).body],
      [`${path}Signal`, async () => (await response(path, lasting.signal)).body],
    ]),
  ),
  subprocess: () => void Bun.spawn(["echo"], { stdin: "pipe", stderr: "pipe" }),
  output: () => Bun.spawn(["echo"]).stdout,
  largeOutput: () => Bun.spawn(["cat", "large"], { stderr: "ignore", timeout: 50 }).stdout,
  unreadInput: () => void Bun.spawn(["true"], { stdin: LARGE }),
  child: () => void spawn("echo", { stdio: ["pipe", "pipe", "pipe", "pipe"] }),
  unrefChild: () => spawn("echo").unref(),
  missingChild: async () => void (await once(spawn("./missing"), "error")),
  writer: () => void Bun.file("other").writer().write("a"),
  directory: async () => void (await (await fs.promises.opendir(".")).read()),
};
const readOnce = async (s, reader = s.getReader()) => (await reader.read(), reader);
const USES = {
  nothing,
  lock: s => s.getReader(),
  read: readOnce,
  release: async s => (await readOnce(s)).releaseLock(),
  cancel: s => s.cancel(),
  readAndCancel: async s => (await readOnce(s)).cancel(),
  cancelInRead: (s, reader = s.getReader()) => (reader.read(), reader.cancel()),
  pipe: s => readOnce(s.pipeThrough(new TransformStream())),
  failingPipe: s => s.pipeTo(new WritableStream({ write: () => Promise.reject(1) })).catch(nothing),
};
const open = () => fs.readdirSync("/proc/self/fd").length - peers.size;
main(
  async () => {
    const [source, use] = [SOURCES, USES].map(table => pick(...Object.keys(table)));
    log(`>${source} ${use}`);
    const before = open();
    await Promise.all(times(COUNT, async (_, s) => void ((s = await SOURCES[source]()) && (await USES[use](s)))));
    for (let n = 0; n < 12 && (n < 2 || open() > before + 2); n++) (Bun.gc(true), await sleep(30));
    log(`${open() > before + COUNT * 0.7 ? "kept" : "freed"} ${source}`);
    for (const peer of peers) peer.resetAndDestroy();
    await sleep(20);
  },
  () => process.exit(console.log(JSON.stringify([-1, 0, []]))),
);
