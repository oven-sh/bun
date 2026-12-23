// Work that Bun does on another thread, and static code at once. Its result is a task, and no immediate.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs";
import { chmod, stat } from "node:fs/promises";
import { gzip } from "node:zlib";
import { spin } from "./random.mjs";

const [kind, scene, engineAt] = [+process.argv[2], process.argv[3], process.argv[4]];
const reach = place => void (place === engineAt && new Bun.Transpiler());
const ways = [
  f => randomBytes(16, () => f()),
  f => readFile("/etc/passwd", "utf8", () => f()),
  f => gzip("a", () => f()),
  f => void stat("/").then(() => f()),
  f => void stat("/nonexistent").catch(() => f()),
  f => void chmod(process.execPath, 0o755).then(() => f()),
  f => void crypto.subtle.digest("SHA-256", new Uint8Array(999)).then(() => f()),
  async f => (await Bun.file("/etc/passwd").text(), f()),
];
const start = f => void (ways[kind](() => (reach("finished"), f())), reach("started"));
const fail = () => void Promise.reject("fatal");
const repeat = () => start(repeat);
let isDone = false;
const waitInImmediates = () => void (isDone ? console.log("done") : setImmediate(waitInImmediates));

const first = setTimeout(() => {}, 1);
(console.log(first._idleStart > 0), clearTimeout(first));

reach("first");
if (scene === "plain")
  start(() => (setTimeout(() => console.log("timeout"), 1), spin(), void setImmediate(() => console.log("immediate"))));
if (scene === "endless") start(() => (repeat(), repeat(), fail()));
if (scene === "late")
  start(() => {
    const promise = Promise.reject("late");
    (setTimeout(() => void promise.catch(() => {}), 1), spin());
  });
if (scene === "immediates") (start(() => start(() => void (isDone = true))), waitInImmediates());
if (scene === "awaited") {
  await new Promise(resolve => start(() => resolve()));
  (setTimeout(() => console.log("timeout"), 1), setImmediate(() => console.log("immediate")), spin());
  throw "top";
}
