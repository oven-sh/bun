// Seldom cases of node:fs.
import { once } from "node:events";
import fs from "node:fs";
import { checkpoint, show, showLater } from "./common.js";

const briefly = error => [error.code, error.syscall, error.path.length, error.path.endsWith("XXXXXX")];
const attempt = f => () => Promise.try(f).catch(briefly);
checkpoint();
await showLater(
  ...["missing/a", "a/".repeat(2046), "a/".repeat(2048)].flatMap(path =>
    [fs.mkdtempSync, fs.promises.mkdtemp, fs.realpathSync, fs.statSync].map(f => attempt(() => f(path))),
  ),
);

const { isFile } = fs.statSync(".");
show(isFile, Object.getOwnPropertyDescriptor(fs.Stats.prototype, "atime").get, () => isFile.call(1));

class Boastful extends Uint8Array {
  get byteLength() {
    return 1000;
  }
  get byteOffset() {
    return 2;
  }
}
const lines = new TextEncoder().encode("1\n2\n3\n4\n").buffer;
show(...[Boastful, Uint16Array, Float64Array].map(C => () => Bun.JSONL.parseChunk(new C(lines))));

for (const path of ["watched", "tree/a/b", "tree/c/d"]) fs.mkdirSync(path, { recursive: true });
const names = [];
const recursive = fs.watch("watched", { recursive: true }, (_, name) => names.push(name) === 5 && recursive.close());
fs.renameSync("tree", "watched/tree");
await once(recursive, "close");
console.log(names.map(name => name.length).join());

const errors = [];
process.on("uncaughtException", error => errors.push(error.code ?? error.message));
const controller = new AbortController();
const aborted = fs.watch(".", { signal: controller.signal }).on("error", () => {
  throw new Error("of a listener");
});
controller.abort();
await new Promise(resolve => aborted.on("close", resolve));
console.log(errors.splice(0).join());
