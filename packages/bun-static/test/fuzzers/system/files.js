// Sequences of calls on a small tree of files. No path and no link leads out of it.

import fs from "node:fs";
import fsp from "node:fs/promises";
import {
  bytes,
  call,
  chance,
  cut,
  data,
  encoding,
  hide,
  int,
  isWild,
  junk,
  log,
  main,
  odd,
  one,
  pick,
  rarely,
  size,
  some,
  steps,
  text,
  times,
  view,
  wait,
} from "./kit.js";

hide(process.cwd(), "<cwd>");
let root, fds, handles;

const name = () =>
  rarely(
    pick("a", "a", "b", "c", "d", "d/e", "d/f", "l", "n"),
    "d/",
    "a/",
    "a/x",
    "n/o/p",
    "d/./e",
    "d/../a",
    "d//e",
    "é あ😀",
    "\ud800",
    "x".repeat(300),
    "y/".repeat(2100),
    "a%20b",
    "l/e",
    "a\\b",
    ".h",
  );
const textual = () => `${pick(root, root, `./${root}`, `${process.cwd()}/${root}`)}/${name()}`;
const path = () =>
  chance(0.9)
    ? odd(textual(), "", "a\0b", undefined, null)
    : pick(Buffer.from(textual()), new URL(`file://${process.cwd()}/${root}/${name()}`));
const fd = () => (fds.length && chance(0.97) ? `fd${int(fds.length)}` : odd(987654, -1, 1.5, null));
/** The numbers of descriptors differ, so the log has names for them. */
const real = x => (/^fd\d/.test(x) ? fds[x.slice(2)] : x);
const file = () => (chance(0.85) ? path() : fd());
const flag = () =>
  odd(
    pick("r", "r+", "r+", "w", "w+", "a", "a+", "wx", "ax+", 0, 2, 66, 577, 0o200000, 0o400000),
    "xw",
    "sr",
    "rw",
    "W",
  );
const mode = () => odd(pick(0o700, 0o755, 0o744, "755", 0o1777, 0o100700), "9", -1, 0.5);
const place = () => odd(pick(null, 0, 1, int(30), 5000, -1, undefined), 3n, -2, 1.5, "3");
const time = () => pick(0, 1.5, 1e9 + 0.123456, "12", "-3.5", new Date(1234567), new Date(-1500), 2 ** 32 + 1);
const signal = () => (isWild && chance(0.5) ? AbortSignal.abort("why") : new AbortController().signal);
const coded = more =>
  pick(encoding(), some({ encoding: encoding(), ...more }), some({ encoding: encoding(), ...more }));
const target = () => view(Buffer.alloc(pick(0, 4, 16, 16, 100), 46));
const range = b => {
  const from = int(b.byteLength + 1);
  return [odd(from, -1, 200, null), odd(int(b.byteLength - from + 1), 200, -1, null, 1.5)];
};
const kind = s => [s.isFile(), s.isDirectory(), s.isSymbolicLink(), s.isFIFO()].map(Number).join("");
const isOld = s => Math.abs(Number(s.mtimeMs) - Date.now()) > 1e7;
function plain(x) {
  if (Array.isArray(x))
    return x
      .map(plain)
      .map(y => (typeof y === "string" ? y : JSON.stringify(y)))
      .sort();
  if (typeof x?.isFile !== "function") return x;
  return x.mode === undefined
    ? [x.name, x.parentPath, kind(x)]
    : [
        Object.keys(x).join(),
        kind(x),
        x.mode,
        x.isFile() && [x.size, x.nlink],
        isOld(x) && [x.mtimeMs, x.mtime, x.mtimeNs],
      ];
}
const writing = () => [junk(data()), ...cut(0, coded({ flag: flag(), mode: mode(), flush: false, signal: signal() }))];
const reading = (b = target()) =>
  pick(
    [b, ...range(b), place()],
    [b, ...range(b), place()],
    [b],
    [b, some({ offset: int(2), length: int(3), position: place() })],
  );
const putting = (b = view()) =>
  pick(
    [b, ...[...range(b), place()].slice(0, int(4))],
    [text(), ...[place(), encoding()].slice(0, int(3))],
    [b, { length: int(2), position: place() }],
  );
const statOptions = () => cut(0, some({ bigint: chance(0.7), throwIfNoEntry: chance(0.3) }));
// Each has its three forms spelled out, for the sake of inferred programs.
const CALLS = {
  access: [
    (...a) => fs.accessSync(...a),
    (...a) => fs.access(...a),
    (...a) => fsp.access(...a),
    () => [path(), ...cut(0, int(8))],
  ],
  appendFile: [
    (...a) => fs.appendFileSync(...a),
    (...a) => fs.appendFile(...a),
    (...a) => fsp.appendFile(...a),
    () => [file(), ...writing()],
  ],
  writeFile: [
    (...a) => fs.writeFileSync(...a),
    (...a) => fs.writeFile(...a),
    (...a) => fsp.writeFile(...a),
    () => [file(), ...writing()],
  ],
  readFile: [
    (...a) => fs.readFileSync(...a),
    (...a) => fs.readFile(...a),
    (...a) => fsp.readFile(...a),
    () => [file(), ...cut(0, coded({ flag: flag(), signal: signal() }))],
  ],
  chmod: [(...a) => fs.chmodSync(...a), (...a) => fs.chmod(...a), (...a) => fsp.chmod(...a), () => [path(), mode()]],
  copyFile: [
    (...a) => fs.copyFileSync(...a),
    (...a) => fs.copyFile(...a),
    (...a) => fsp.copyFile(...a),
    () => [path(), path(), ...cut(0, int(4))],
  ],
  link: [(...a) => fs.linkSync(...a), (...a) => fs.link(...a), (...a) => fsp.link(...a), () => [path(), path()]],
  lstat: [
    (...a) => fs.lstatSync(...a),
    (...a) => fs.lstat(...a),
    (...a) => fsp.lstat(...a),
    () => [path(), ...statOptions()],
  ],
  stat: [
    (...a) => fs.statSync(...a),
    (...a) => fs.stat(...a),
    (...a) => fsp.stat(...a),
    () => [path(), ...statOptions()],
  ],
  mkdir: [
    (...a) => fs.mkdirSync(...a),
    (...a) => fs.mkdir(...a),
    (...a) => fsp.mkdir(...a),
    () => [
      path(),
      ...[pick(mode(), { recursive: junk(true) }, { recursive: chance(0.5), mode: mode() })].slice(int(2)),
    ],
  ],
  readdir: [
    (...a) => fs.readdirSync(...a),
    (...a) => fs.readdir(...a),
    (...a) => fsp.readdir(...a),
    () => [
      rarely(pick(root, `${root}/d`), path()),
      ...cut(
        0,
        some({ withFileTypes: true, recursive: chance(0.7), encoding: rarely("utf8", "buffer", "hex", "latin1") }),
      ),
    ],
  ],
  readlink: [
    (...a) => fs.readlinkSync(...a),
    (...a) => fs.readlink(...a),
    (...a) => fsp.readlink(...a),
    () => [path(), ...cut(0, coded())],
  ],
  realpath: [
    (...a) => fs.realpathSync(...a),
    (...a) => fs.realpath(...a),
    (...a) => fsp.realpath(...a),
    () => [path(), ...cut(0, pick("utf8", { encoding: "buffer" }, "latin1"))],
  ],
  rename: [
    (...a) => fs.renameSync(...a),
    (...a) => fs.rename(...a),
    (...a) => fsp.rename(...a),
    () => [path(), path()],
  ],
  rm: [
    (...a) => fs.rmSync(...a),
    (...a) => fs.rm(...a),
    (...a) => fsp.rm(...a),
    () => [path(), ...cut(0, some({ recursive: chance(0.8), force: chance(0.8) }, 0.6))],
  ],
  rmdir: [(...a) => fs.rmdirSync(...a), (...a) => fs.rmdir(...a), (...a) => fsp.rmdir(...a), () => [path()]],
  symlink: [
    (...a) => fs.symlinkSync(...a),
    (...a) => fs.symlink(...a),
    (...a) => fsp.symlink(...a),
    () => [pick("a", "d", "n", "l", "é", "d/e"), path(), ...cut(0, pick("dir", "file", null))],
  ],
  truncate: [
    (...a) => fs.truncateSync(...a),
    (...a) => fs.truncate(...a),
    (...a) => fsp.truncate(...a),
    () => [path(), ...[odd(pick(0, 3, 70, -1), 1.5, null)].slice(int(2))],
  ],
  unlink: [(...a) => fs.unlinkSync(...a), (...a) => fs.unlink(...a), (...a) => fsp.unlink(...a), () => [path()]],
  utimes: [
    (...a) => fs.utimesSync(...a),
    (...a) => fs.utimes(...a),
    (...a) => fsp.utimes(...a),
    () => [path(), time(), time()],
  ],
  lutimes: [
    (...a) => fs.lutimesSync(...a),
    (...a) => fs.lutimes(...a),
    (...a) => fsp.lutimes(...a),
    () => [path(), time(), time()],
  ],
  cp: [
    (...a) => fs.cpSync(...a),
    (...a) => fs.cp(...a),
    (...a) => fsp.cp(...a),
    () => [
      textual(),
      `${root}/${pick("c", "n", "n/o")}`,
      ...cut(0, some({ recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true }, 0.5)),
    ],
  ],
  fstat: [(...a) => fs.fstatSync(...a), (...a) => fs.fstat(...a), undefined, () => [fd(), ...statOptions()]],
  ftruncate: [
    (...a) => fs.ftruncateSync(...a),
    (...a) => fs.ftruncate(...a),
    undefined,
    () => [fd(), ...[int(50)].slice(int(2))],
  ],
  fchmod: [(...a) => fs.fchmodSync(...a), (...a) => fs.fchmod(...a), undefined, () => [fd(), mode()]],
  futimes: [(...a) => fs.futimesSync(...a), (...a) => fs.futimes(...a), undefined, () => [fd(), time(), time()]],
  read: [(...a) => fs.readSync(...a), (...a) => fs.read(...a), undefined, () => [fd(), ...reading()]],
  write: [(...a) => fs.writeSync(...a), (...a) => fs.write(...a), undefined, () => [fd(), ...putting()]],
  readv: [
    (...a) => fs.readvSync(...a),
    (...a) => fs.readv(...a),
    undefined,
    () => [fd(), times(odd(1 + int(3), 0), () => Buffer.alloc(1 + int(5))), place()],
  ],
  writev: [
    (...a) => fs.writevSync(...a),
    (...a) => fs.writev(...a),
    undefined,
    () => [fd(), times(int(3), () => view()), place()],
  ],
};
async function anyCall() {
  const key = pick(...Object.keys(CALLS), "readFile", "writeFile", "read", "write", "readdir");
  const [sync, back, promised, make] = CALLS[key].map(f => f && ((x, ...rest) => f(real(x), ...rest)));
  const [args, form] = [make(), int(3)];
  if (form === 1)
    await wait(
      `${key}Cb`,
      (...a) => new Promise(resolve => back(...a, (...results) => resolve(results.map(plain)))),
      ...args,
    );
  else if (form && promised) await wait(key, (...a) => promised(...a).then(plain), ...args);
  else call(`${key}Sync`, (...a) => plain(sync(...a)), ...args);
  if (/^readv?$/.test(key)) log("target", args[1]);
}
async function all(iterable) {
  const list = [];
  for await (const x of iterable) list.push(x);
  return list;
}
const joined = list => (typeof list[0] === "string" ? list.join("") : Buffer.concat(list));
const OTHERS = {
  exists: () => call("existsSync", p => fs.existsSync(p), path()),
  open: () => call("openSync", (...a) => fds.push(fs.openSync(...a)), path(), flag(), mode()),
  close: () => fds.length && call("closeSync", () => fs.closeSync(fds.pop())),
  native: () => call("realpath.native", p => fs.realpathSync.native(p), path()),
  temporary: () => call("mkdtempSync", p => ((p = fs.mkdtempSync(p)), fs.rmdirSync(p), p.slice(0, -6)), textual()),
  async handle() {
    if (!handles.length || chance(0.3))
      await wait("open", async (...a) => handles.push(await fsp.open(...a)), path(), flag(), mode());
    const h = pick(...handles);
    for (let k = h ? 3 : 0; k--;) {
      const [key, ...args] = pick(
        ["read", ...reading()],
        ["write", ...putting()],
        ["readFile", ...cut(0, coded())],
        ["writeFile", data()],
        ["appendFile", data()],
        ["stat"],
        ["truncate", int(9)],
        ["writev", [view(), view()]],
        ["close"],
        ["chmod", mode()],
      );
      await wait(`handle.${key}`, (...a) => h[key](...a).then(plain), ...args);
    }
  },
  // With a long piece behind a short one, Bun pads the file with zeros.
  iterable: () =>
    wait(
      "writeFile of pieces",
      (...a) => fsp.writeFile(...a),
      path(),
      times(int(4), () => pick(text(int(99)), view(bytes(int(99))))),
      ...cut(0, coded({ flag: flag() })),
    ),
  directory: () =>
    wait(
      "opendir",
      async (...a) => plain(await all(await fsp.opendir(...a))),
      pick(root, path()),
      some({ recursive: true, bufferSize: 1 }),
    ),
  reader: () =>
    wait(
      "createReadStream",
      async (...a) => joined(await all(fs.createReadStream(...a))),
      path(),
      some({ start: int(5), end: 4 + int(30), encoding: encoding(), highWaterMark: 500 + int(99) }),
    ),
  writer: () =>
    wait(
      "createWriteStream",
      (p, options, chunks) =>
        new Promise(resolve => {
          const [s, seen] = [fs.createWriteStream(p, options), []];
          for (const event of ["ready", "finish", "error"]) s.on(event, error => seen.push(event, error));
          s.on("close", () => resolve([seen, s.bytesWritten]));
          for (const chunk of chunks) seen.push(s.write(chunk));
          s.end();
        }),
      textual(),
      { ...some({ flags: flag(), encoding: encoding() }), start: rarely(undefined, 2) },
      times(int(4), () => pick(text(), bytes())),
    ),
  async bunFile() {
    let f = call("Bun.file", p => Bun.file(real(p)), file());
    for (let k = f ? 1 + int(3) : 0; k--;)
      await one({
        slice: () =>
          (f = call("file.slice", (...a) => f.slice(...a), ...cut(0, odd(int(9), -3), odd(int(40), -2))) ?? f),
        size: () => call("file.size", () => f.size % 4096),
        read: (key = pick("text", "bytes", "arrayBuffer", "json", "exists", "stat")) =>
          wait(`file.${key}`, () => f[key]().then(plain)),
        text: () => wait("file.text", () => f.text()),
        stream: () => wait("file.stream", async () => joined(await all(f.stream()))),
      });
  },
  bunWrite: () =>
    wait(
      "Bun.write",
      (...a) => Bun.write(...a),
      path(),
      odd(data(), new Blob([text()]), [text(), bytes()], new Uint8Array(bytes()).buffer),
    ),
};
function dump(directory) {
  for (const entry of fs.readdirSync(directory).sort()) {
    const s = fs.lstatSync(`${directory}/${entry}`);
    call("final", () => [entry, s.mode, isOld(s) && s.mtimeMs, s.isFile() && fs.readFileSync(`${directory}/${entry}`)]);
    if (s.isDirectory() && directory.length < 40) dump(`${directory}/${entry}`);
  }
}

main(async seed => {
  [root, fds, handles] = [`r${seed}`, [], []];
  fs.mkdirSync(`${root}/d`, { recursive: true });
  fs.writeFileSync(
    `${root}/a`,
    pick("0123456789abcdef", '\ufeff{"a":1}', Buffer.from("\ufeffwide", "utf16le"), bytes(size())),
  );
  fs.writeFileSync(`${root}/b`, "");
  fs.writeFileSync(`${root}/d/e`, "é\nあ\n");
  fs.symlinkSync(pick("a", "d", "n"), `${root}/l`);
  fds.push(fs.openSync(`${root}/a`, "r+"));
  for (const _ of steps(14)) await (chance(0.65) ? anyCall() : one(OTHERS));
  for (const n of fds) fs.closeSync(n);
  for (const h of handles) await h.close();
  dump(root);
});
