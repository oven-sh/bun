// format() converts a member as soon as it has read what it needs for that, and reads no member that it does not need.
const { posix, win32 } = require("node:path");
const log = [];
const noisy = (name, text) => ({ toString: () => (log.push(`<${name}>`), text), get 0() { return log.push(`${name}[0]`), text[0]; } });
for (const path of [posix, win32]) {
  for (const parts of [
    { name: noisy("name", "n"), ext: noisy("ext", "e") },
    { dir: noisy("dir", "d"), name: noisy("name", "n"), ext: noisy("ext", ".e") },
    { root: noisy("root", "r"), base: noisy("base", "b"), name: "n", ext: "e" },
    { dir: "d", root: "d", base: "", name: "n" },
    { ext: "e" },
    { name: 0, ext: 0 },
    { name: 5, ext: 7 },
    { name: Symbol.iterator, ext: "e" },
    { name: noisy("name", "n"), ext: Symbol.iterator },
  ]) {
    log.length = 0;
    try {
      console.log(JSON.stringify(path.format(new Proxy(parts, { get: (target, key) => (log.push(key), target[key]) }))), log.join());
    } catch (error) {
      console.log(error.name, log.join());
    }
  }
}
