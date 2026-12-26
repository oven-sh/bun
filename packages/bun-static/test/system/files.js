import fs from "node:fs";
import promises from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { checkpoint, log } from "./common.js";

const here = process.cwd();
function shown(x) {
  if (typeof x === "string")
    return x
      .replaceAll(here, "@")
      .replace(/temp-\w{6}/, "temp")
      .slice(0, 150);
  if (x instanceof Error) return [x.name, shown(x.message), x.code, x.errno, x.syscall, shown(x.path), shown(x.dest)];
  if (x instanceof fs.Dirent) return [x.name, shown(x.parentPath), x.isFile(), x.isDirectory(), x.isSymbolicLink()];
  if (x instanceof Buffer) return [x.length, shown(x.toString("latin1", 0, 150))];
  if (Array.isArray(x)) return x.map(shown).sort();
  if (x?.isFile)
    return [
      `${x}`,
      Object.keys(x).length,
      x instanceof fs.Stats,
      x.mode,
      x.isFile() && x.size,
      x.mtimeMs < 1e12 && [x.mtimeMs, x.mtimeNs, x.atime],
    ];
  return x?.bsize ? [`${x}`, Object.keys(x), x.bsize] : x === undefined ? "nothing" : x;
}
const attempt = f => Promise.resolve().then(f).then(shown, shown);
const descriptors = () =>
  fs
    .readdirSync("/proc/self/fd")
    .filter(fd => fs.existsSync(`/proc/self/fd/${fd}`) && fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith(here));

// prettier-ignore
const script = p => [
  ["mkdir", p("")], ["mkdir", p("")], ["mkdir", p("a/b/é"), { recursive: true, mode: 0o750 }], ["mkdir", p("a/b"), { recursive: true }], ["mkdir", p("x/y")], ["mkdir", p("m"), "700"],
  ["writeFile", p("f"), "héllo 世界\n"], ["writeFile", p("f"), "again", { flag: "wx" }], ["appendFile", p("f"), "4142", "hex"], ["writeFile", p("a"), ""],
  ["writeFile", p("g"), new Uint16Array([1, 2]), { mode: 0o600, flush: true }], ["writeFile", p("a/big"), "x".repeat(3e6)], ["appendFile", p("x/y"), ""], ["writeFile", p("empty"), ""],
  ...["utf8", "latin1", "base64", "UTF-16LE", null, { encoding: "hex" }].map(options => ["readFile", p("f"), options]),
  ["readFile", p("a/big")], ["readFile", p("empty"), "utf8"], ["readFile", p("empty")], ["readFile", p("a")], ["readFile", p("none")], ["readFile", ""], ["readFile", p("f/g")], ["readFile", "/proc/sys/kernel/ostype", "utf8"],
  ["readFile", Buffer.from(p("g"))], ["readFile", new URL(`file://${here}/${p("g")}`)], ["readFile", "/dev/null"], ["stat", "n".repeat(300)], ["stat", "n/".repeat(2500)],
  ["symlink", "f", p("l")], ["symlink", "f", p("l")], ["symlink", "loop", p("loop"), "file"], ["link", p("f"), p("h")], ["link", p("none"), p("i")], ["readlink", p("l")], ["readlink", p("f")], ["readlink", p("l"), "buffer"],
  ["realpath", p("a/../l")], ["realpath", `${here}/${p("l")}`], ["realpath", p("loop")], ["realpath", p("none")], ["realpath", ""], ["chmod", p("f"), 0o640], ["chmod", p("none"), "644"], ["chown", p("f"), -1, -1], ["lchown", p("l"), -1, -1],
  ["utimes", p("f"), 1000.25, new Date(1234567)], ["lutimes", p("l"), "7", new Date(-1500)], ["stat", p("l")], ["stat", p("f"), { bigint: true }], ["lstat", p("loop")], ["stat", p("loop")], ["stat", p("a/b/é")], ["stat", p("m")],
  ["lutimes", p("l"), "7", new Date(-1500)], ["lstat", p("l"), { bigint: true }], ["stat", p("none"), { throwIfNoEntry: false }], ["lstat", p("none")], ["statfs", "."], ["statfs", ".", { bigint: true }], ["statfs", p("none")],
  ["access", p("f")], ["access", p("f"), 1], ["truncate", p("h"), 3], ["copyFile", p("f"), p("c")], ["copyFile", p("f"), p("c"), 1], ["rename", p("c"), p("a/c")], ["rename", p("c"), p("d")], ["symlink", "c", p("a/k")],
  ["cp", p("a"), p("z"), { recursive: true }], ["cp", p("a"), p("y"), { recursive: true, dereference: true, preserveTimestamps: true }], ["cp", p("f"), p("y/f")], ["cp", p("a"), p("w")], ["readlink", p("z/k")],
  ["unlink", p("loop")], ["readdir", p("")], ["readdir", p("a"), { withFileTypes: true }], ["readdir", p(""), { recursive: true }], ["readdir", p("z"), { recursive: true, withFileTypes: true }], ["readdir", p("a"), "buffer"], ["readdir", p("f")], ["readdir", p("m")],
  ["mkdtemp", p("temp-")], ["unlink", p("h")], ["unlink", p("a")], ["rmdir", p("a")], ["rmdir", p("m")], ["rm", p("a")], ["rm", p("none")], ["rm", p("none"), { force: true }], ["rm", p("l")], ["rm", p(""), { recursive: true, maxRetries: 2 }],
];
const ways = {
  sync: (name, ...args) => fs[`${name}Sync`](...args),
  promise: (name, ...args) => promises[name](...args),
  callback: (name, ...args) => new Promise(resolve => fs[name](...args, (...results) => resolve(results))),
};
for (const way in ways)
  for (const step of script(name => `${way}/${name}`))
    log(way, step[0], shown(`${step[1]}`), await attempt(() => ways[way](...step)));
log(
  [".", "none", "a\0", undefined, 1].map(path => fs.existsSync(path)),
  await promisify(fs.exists)("."),
  shown(fs.realpathSync.native(".")),
);
log(
  Object.keys(fs),
  Object.keys(promises),
  fs.promises === promises,
  fs.readFileSync.name,
  fs.constants,
  new fs.Stats(1, 2, 3),
);

const handle = await promises.open("h", "w+");
const pending = [handle.sync(), promises.stat("h")];
checkpoint();
log(shown(await Promise.all(pending)));
const [bytes, { fd }] = [Buffer.alloc(8), handle];
log(
  (await handle.write("abcé")).bytesWritten,
  (await handle.write(Buffer.from("0123"), 1, 2, 1)).bytesWritten,
  fs.writeSync(fd, "ff", 7, "hex"),
);
log(
  await handle.read(bytes, 1, 6, 0),
  fs.readSync(fd, bytes, { position: 6n }),
  await promisify(fs.read)(fd, bytes, 0, 2, 99),
);
log(
  fs.writevSync(fd, [Buffer.from("xy"), new Uint16Array([65])], 2),
  await handle.readv([Buffer.alloc(3), Buffer.alloc(9), Buffer.alloc(1)], 0),
);
(await handle.truncate(4),
  await handle.chmod(0o600),
  await handle.appendFile("!"),
  await handle.utimes(5, 6),
  await handle.datasync());
log(
  shown(await handle.stat()),
  shown(await handle.readFile()),
  await handle.close(),
  await attempt(() => handle.stat()),
);
// A debug build of Bun warns of closing one that is not open.
for (const f of [fs.fstatSync, fd => fs.writeSync(fd, "a"), fd => fs.readSync(fd, bytes), fs.readFileSync])
  log(await attempt(() => f(999)));
for (let n = 0; n < 100; n++) await (await promises.open("h")).close();

await promises.writeFile(
  "s",
  (async function* () {
    yield* ["é".repeat(1e5), Buffer.from("end")];
  })(),
);
await pipeline(fs.createReadStream("s", { start: 2 }), fs.createWriteStream("t", { flags: "a" }));
log(
  shown(fs.readFileSync("t")),
  await attempt(() => fs.createReadStream("none").toArray()),
  fs.globSync("[st]").sort(),
);
const directory = await promises.opendir(".");
log(
  shown(await Array.fromAsync(directory)),
  await attempt(() => directory.close()),
  await attempt(() => promises.opendir("s")),
);
const controller = new AbortController();
const reading = promises.readFile("s", { signal: controller.signal });
controller.abort("enough");
log(
  await attempt(() => reading),
  await attempt(() => promises.writeFile("never", "", { signal: controller.signal })),
  fs.existsSync("never"),
);

/** The distinct events up to the first for "name". */
function events(watcher, name, change) {
  const seen = new Set();
  const result = new Promise(resolve =>
    watcher.on("change", (type, at) => (seen.add(`${type} ${at}`), `${at}` === name && resolve([...seen]))),
  );
  return (change(), result);
}
fs.mkdirSync("w/d", { recursive: true });
const [flat, deep, single] = [fs.watch("w"), fs.watch("w", { recursive: true }), fs.watch("s", "buffer")];
checkpoint();
log(
  await events(flat, "end", () => (fs.writeFileSync("w/é", "1"), fs.renameSync("w/é", "w/d/b"), fs.mkdirSync("w/end"))),
);
log(
  (await events(deep, "d/x/y", () => fs.mkdirSync("w/d/x/y", { recursive: true }))).slice(-2),
  await events(single, "s", () => fs.appendFileSync("s", "1")),
);
await Promise.all([flat, deep, single].map(watcher => new Promise(resolve => watcher.on("close", resolve).close())));
log(
  await attempt(() => fs.watch("none")),
  await new Promise(resolve => fs.watch("w", { signal: controller.signal }).on("error", resolve)),
);
(fs.watch("w").unref(), fs.watchFile("s", { persistent: false }, () => {}));
await new Promise(resolve =>
  fs.watchFile("later", { interval: 5 }, (now, before) => {
    log(now.size, before.size, now.isFile());
    now.size
      ? fs.renameSync("later", "t")
      : before.size
        ? resolve(fs.unwatchFile("later"))
        : fs.renameSync("t", "later");
  }),
);
log(descriptors());

if (process.env.ENGINE_AT) {
  for (const step of [
    ["readFile", {}],
    ["readFile", "a\0"],
    ["readFile", "s", "klingon"],
    ["open", "s", "q"],
    ["writeFile", "s", 1],
    ["mkdir", "d", { recursive: 1 }],
    ["stat", "s", 1],
  ])
    log(await attempt(() => ways.sync(...step)), await attempt(() => ways.promise(...step)));
  const foreign = new Function("/* bun:jsc */ return Buffer.from('h')")();
  fs.writeFileSync(foreign, foreign);
  log(fs.readSync(fs.openSync("s"), foreign), shown(foreign), fs.readFileSync("h", "utf8"));
}
