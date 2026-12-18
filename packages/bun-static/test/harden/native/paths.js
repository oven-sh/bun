// Questions about files that never change, so all runs share them.

import fs from "node:fs";
import { below, disguised, pick, times } from "./data.js";

const [ROOT, DEPTH] = ["tree", "/n/n/n/n/"];
const TIMES = {
  f: 1.7e9 + 0.123456,
  é: 0,
  漢: 2 ** 33 + 0.5,
  "x (deleted)": 2 ** 31,
  "...": -1.5,
  ".a": 4e9 + 0.999999,
};
const LINKS = {
  l: "f",
  here: ".",
  loop: "loop",
  gone: "nothing",
  latin: "é",
  wide: "漢",
  odd: "x (deleted)",
  long: "./".repeat(2047) + "f",
};
const NAMES = [...Object.keys({ ...TIMES, ...LINKS }), "nothing", "n".repeat(256), "", ".", ".."];
let base;
function plant() {
  if (!fs.existsSync(ROOT)) {
    const own = fs.mkdtempSync(ROOT);
    fs.mkdirSync(own + DEPTH, { recursive: true });
    for (const name in TIMES)
      (fs.writeFileSync(own + DEPTH + name, name), fs.utimesSync(own + DEPTH + name, 5e9, TIMES[name]));
    for (const name in LINKS) fs.symlinkSync(LINKS[name], own + DEPTH + name);
    try {
      fs.renameSync(own, ROOT);
    } catch {}
  }
  return process.cwd() + "/";
}
/** A path that Bun refuses starts the engine. */
export function ask(mayBeWrong) {
  base ??= plant();
  const start = pick([base, base, mayBeWrong ? base : ""]) + ROOT + DEPTH;
  const end =
    times(below(3), () => pick(["", "here/", "./", "/", "../n/", "f/"])).join("") +
    pick(NAMES) +
    pick(["", "", "", "/", mayBeWrong ? "\0" : ""]);
  const size = mayBeWrong && below(2) ? 4093 + below(6) : below(4) ? 0 : 200 + below(600);
  const path = disguised(start.padEnd(size - end.length, "/") + end);
  const name = pick(["stat", "lstat", "readlink", "realpath"]);
  const options = below(2)
    ? undefined
    : name.endsWith("stat")
      ? { bigint: !below(2), throwIfNoEntry: below(2) ? false : undefined }
      : pick(["utf8", "buffer"]);
  const success = x =>
    x?.isFile
      ? [
          x.mtime.getTime(),
          Object.entries(x).filter(([key]) => /^(?!.*time$)/.test(key) && (x.isFile() || !/atime/.test(key))),
        ]
      : x;
  const failure = error => [error.code, error.syscall, error.path];
  if (!below(3)) return fs.promises[name](path, options).then(success, failure);
  try {
    return success(((below(2) && fs[name + "Sync"].native) || fs[name + "Sync"])(path, options));
  } catch (error) {
    return failure(error);
  }
}
