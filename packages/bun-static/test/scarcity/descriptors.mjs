// Drops the owners of descriptors, and then needs those. It runs with a limit of 200, and never asks for a collection.
import { Database } from "bun:sqlite";
import dns from "node:dns";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";

const [kind, ...names] = process.argv.slice(2);
const inEngine = name => require("node:vm").runInThisContext(process.env[name]);
(fs.writeFileSync("large", ""), fs.truncateSync("large", 3e6));
(fs.mkdirSync("tree/a", { recursive: true }), fs.writeFileSync("tree/a/b", ""));
new Database("base").close();

async function reader(name) {
  const reader = Bun.file(name).stream().getReader();
  return (await reader.read(), async () => !(await reader.read()).done);
}
const writer = sink => async () => (sink.write("a"), (await sink.flush()) === 1);
/** Each returns a function that has the owner, and tells whether that still works. */
const open = {
  stream: () => reader("large"),
  device: () => reader("/dev/zero"),
  writer: () => writer(Bun.file("out").writer()),
  engine: () => writer(inEngine("WRITER")),
  database() {
    const database = new Database("base");
    return () => database.query("PRAGMA user_version").get().user_version === 0;
  },
  async child() {
    const child = Bun.spawn(["/bin/sh", "-c", "echo >&3"], { stdio: ["ignore", "ignore", "ignore", "pipe"] });
    return (await child.exited, () => fs.readSync(child.stdio[3], new Uint8Array(1)) === 1);
  },
}[kind];
const owners = [];
async function openMany() {
  while (owners.length < 100) owners.push(await open());
}
const hostname = "127.0.0.1";
const serve = fetch => Bun.serve({ hostname, port: 0, development: false, fetch });
const listen = () => Bun.listen({ hostname, port: 0, socket: { data() {} } });
const withNoneLeft = f => async () => {
  await openMany();
  const rest = [];
  try {
    while (true) rest.push(fs.openSync("large"));
  } catch {}
  owners.length = 0;
  await f();
  for (const fd of rest) fs.closeSync(fd);
};
/** For longer than there is time for precautions. So many of the latest owners stay. */
const forLong = (kept, needed) => async () => {
  const opener = inEngine("OPENER");
  for (let n = 0; n < 20000; n++) ((owners[n % kept] = await open()), n % 7 || opener(needed));
};
const uses = {
  open: withNoneLeft(() => fs.closeSync(fs.openSync("large"))),
  serve: withNoneLeft(() => serve(() => new Response()).stop()),
  listen: withNoneLeft(() => listen().stop()),
  net: withNoneLeft(() => once(net.createServer().unref().listen(0, hostname), "listening")),
  udp: withNoneLeft(async () => (await Bun.udpSocket({ hostname })).close()),
  watch: withNoneLeft(() => fs.watch("tree", { recursive: true }).close()),
  database: withNoneLeft(() => new Database("base").close()),
  tree: withNoneLeft(() => fs.promises.readdir("tree", { recursive: true })),
  cp: withNoneLeft(() => fs.promises.cp("tree", "copy", { recursive: true })),
  lookup: withNoneLeft(() => dns.promises.lookup("localhost")),
  start: withNoneLeft(() => inEngine("OPENER")(1)),
  /** From then on, a search in vain is too slow to be repeated for nothing. */
  grow: () => void (globalThis.objects = Array.from({ length: 2e6 }, (_, n) => ({ n, next: [n] }))),
  /** From then on, the threads of the engine have no time to close anything. */
  occupy: () => void inEngine("OCCUPIER"),
  /** A call of another kind keeps failing first. */
  async insist() {
    await openMany();
    const rest = [];
    for (let n = 0; n < 4; n++)
      try {
        while (true) rest.push(listen());
      } catch {}
    owners.length = 0;
    fs.closeSync(fs.openSync("large"));
    for (const listener of rest) listener.stop();
  },
  async accept() {
    const { promise, resolve } = Promise.withResolvers();
    await using server = serve(() => (resolve(), new Response()));
    await withNoneLeft(() => (console.log(server.url.href), promise))();
    while (server.pendingRequests) await Bun.sleep(1);
  },
  /** It only awaits promises. */
  async busy() {
    const opener = inEngine("OPENER");
    for (let n = 0; n < 500; n++) (await open(), opener(8));
  },
  endure: forLong(1, 40),
  age: forLong(60, 8),
  /** It has dropped a few, and comes near the limit right after a search in vain. That is no reason for another. */
  async approach() {
    inEngine("OPENER");
    const reference = (() => new WeakRef((globalThis.kept = { time: Date.now() })))();
    (await openMany(), (owners.length = 20), await Bun.sleep(1));
    const rest = [];
    try {
      while (true) rest.push(fs.openSync("large"));
    } catch {}
    for (const fd of rest.splice(-100)) fs.closeSync(fd);
    globalThis.kept = undefined;
    for (let n = 0; n < 96; n++) owners.push(open());
    if (!reference.deref()) console.log("collected");
  },
  async idle() {
    const opener = inEngine("OPENER");
    (await openMany(), (owners.length = 0));
    const deadline = Date.now() + 25_000;
    while (fs.readdirSync("/proc/self/fd").length > 60 && Date.now() < deadline) await Bun.sleep(100);
    opener(120);
  },
};
const stillWorks = await open();
for (const name of names) (await uses[name](), console.log(name));
console.log(String(await stillWorks()));
process.exit();
