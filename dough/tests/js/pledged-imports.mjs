// Copies and plaits take imports that are just values for constants, until they change.
import { mock } from "bun:test";
import path, { basename, join, sep } from "node:path";
import { isUtf8 } from "node:buffer";
import * as os from "node:os";

const bytes = new Uint8Array([104, 105]);
const holder = { get sep() { return sep; }, get ext() { return path.extname; } };
const one = i => join("a", "b").length + sep.length + basename("x/yy").length + path.extname("a.js").length + Number(isUtf8(bytes)) + (i & 1);
const other = () => holder.sep.length + holder.ext("b.json").length + os.EOL.length;

function round(at, change) {
  let s = 0;
  for (let i = 0; i < 20000; i++) {
    if (i === at) change();
    s = (s * 3 + one(i) + other()) % 1000003;
  }
  return s;
}

for (let i = 0; i < 10; i++) round(i, () => {});
console.log(round(5, () => {}));
if (!process.env.STOPS_EARLY) {
  console.log(round(7000, () => mock.module("node:path", () => ({ default: { extname: () => "12345678" }, join: () => "1", sep: "///", basename: () => "" }))));
  console.log(round(-1));
  console.log(round(9000, () => mock.module("node:buffer", () => ({ isUtf8: () => 40 }))));
  console.log(round(11000, () => mock.module("node:os", () => ({ EOL: "\r\n" }))));
  console.log(round(-1));
}
