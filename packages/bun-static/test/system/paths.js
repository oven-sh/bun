// The same questions about the same paths, while what they name changes.
import fs from "node:fs";
import { checkpoint, log } from "./common.js";

const root = fs.realpathSync(".");
const names = [
  "a",
  "a/b",
  "a/b/f",
  "a/b/f/x",
  "a/l",
  "a/loop",
  "a/odd",
  "a/..x",
  "a/...",
  "a/b/",
  "a//b",
  "a/./b",
  "a/l/..",
  "a/gone/..",
  "a/é",
  "a/語",
  "a/x (deleted)",
  "n".repeat(300),
];
const paths = [...names.map(name => `${root}/${name}`), "a/b", "a/l", "/$bunfs/none", "/dev/null"];
const shown = x =>
  typeof x === "object"
    ? [
        x.constructor.name,
        Object.keys(x).length,
        x.mode,
        x.rdev,
        x.isFile() && [x.size, x.mtimeMs, x.mtimeNs, x.mtime],
        !x.rdev,
      ]
    : x;
const QUESTIONS = [
  ...[fs.realpathSync, fs.realpathSync.native, fs.readlinkSync, fs.statSync, fs.lstatSync],
  ...[fs.promises.realpath, fs.promises.readlink, fs.promises.stat, fs.promises.lstat],
  path => fs.statSync(path, { throwIfNoEntry: false }),
  path => fs.lstatSync(path, { bigint: true, throwIfNoEntry: false }),
];
async function askAll() {
  for (const path of paths) {
    const answers = [];
    for (const ask of [...QUESTIONS, ...QUESTIONS.slice(0, 2)])
      try {
        answers.push(shown(await ask(path)));
      } catch ({ message, code, errno, syscall, path }) {
        answers.push([message, code, errno, syscall, path]);
      }
    log(answers.flat(2).join().replaceAll(root, "~"));
    // Bytes take the general route.
    for (const bigint of fs.existsSync(path) && path !== "/dev/null" ? [false, true] : []) {
      const [one, other] = [path, Buffer.from(path)].map(x => Object.entries(fs.lstatSync(x, { bigint })));
      log(one.every(([key, x], n) => key === other[n][0] && x === other[n][1]));
    }
  }
}
fs.mkdirSync("a/b", { recursive: true });
for (const [n, name] of ["b/f", "..x", "...", "é", "語", "x (deleted)"].entries()) {
  const time = new Date(1234567890123 - n * 3e11);
  (fs.writeFileSync(`a/${name}`, name), fs.utimesSync(`a/${name}`, time, time));
}
(fs.symlinkSync("b/f", "a/l"), fs.symlinkSync("loop", "a/loop"), fs.symlinkSync("語", "a/odd"));
for (const change of [
  () => {},
  () => (fs.renameSync("a/b", "a/c"), fs.symlinkSync("c", "a/b")),
  checkpoint,
  () => (fs.unlinkSync("a/..."), fs.symlinkSync("..x", "a/...")),
  () => fs.renameSync("a", "z"),
  () => fs.renameSync("z", "a"),
  () => fs.chmodSync("a", 0),
  () => (fs.chmodSync("a", 0o755), fs.renameSync("a", "z"), fs.symlinkSync("z", "a")),
])
  (change(), await askAll());

// Either side may change the directory.
const evaluated = ["", "/* bun:jsc */"].map(mark => name => (0, eval)(mark + "name => process.chdir(name)")(name));
for (const move of [process.chdir, ...(+process.env.ENGINE_AT ? [...evaluated, process.chdir] : [])])
  for (const name of ["z", "c", root]) (move(name), log([0, 1].map(() => process.cwd().replace(root, "~"))));
