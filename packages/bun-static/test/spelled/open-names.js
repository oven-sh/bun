// Members of built-ins whose names an open program puts together or copies.
import { AsyncResource } from "node:async_hooks";
import events from "node:events";
import { createRequire } from "node:module";
import net from "node:net";
import { below, pick, report } from "../hosts/random.js";

const { join } = createRequire("/")("path");
const bytes = Buffer.from(`abcdef${below(9)}`);
report("pieces", () => [
  bytes["readUInt" + pick(16, 32) + "BE"](1),
  "aB"[`to${pick("Upper", "Lower")}Case`](),
  join("a", "b"),
]);
report("passed on", () =>
  [load => load("path").join("a", "b"), load => load("os").EOL].map(f =>
    f(pick(import.meta.require, import.meta.require, 0) || import.meta.require),
  ),
);
const primordials = {};
for (const key of Object.getOwnPropertyNames(Math))
  primordials[`Math${key[0].toUpperCase()}${key.slice(1)}`] = Math[key];
report("primordials", () => primordials.MathCbrt(27));
const mixed = Object.assign({}, events.prototype);
report("mixin", () => mixed.on("a", () => {}).emit("a"));
report("copy", () => Object.defineProperties({}, Object.getOwnPropertyDescriptors(net)).isIP("::1%eth0"));
const resource = new AsyncResource("a", 3);
report("resource", () => [
  resource,
  resource.triggerAsyncId(),
  resource.runInAsyncScope(x => x, null, 1),
  resource.bind(x => x).length,
  resource.bind(x => x, 1)(2),
]);
const exception = new DOMException(below(9), "AbortError");
report("exception", () => [
  `${exception}`,
  exception.code,
  exception instanceof Error,
  exception instanceof DOMException,
  Reflect.ownKeys(exception),
  exception.stack,
  new DOMException().code,
]);
if (process.argv[3] === "wild") console.log(structuredClone(exception).name, Bun.peek(exception) === exception);
class Marked extends String {}
report("subclass", () => [new Marked("a".repeat(99)) instanceof Marked, new Marked("ab".repeat(99))[7]]);
const long = () => Object.assign(new String("ab".repeat(20 + below(9))), { isSafe: true });
report("wrapper", () => [
  long(),
  long().length,
  long()[3],
  5 in long(),
  long().isSafe,
  long() + 1,
  long().slice(-3),
  long() instanceof String,
  Object.prototype.toString.call(long()),
]);
report("its keys", () => [
  Reflect.ownKeys(long()).slice(-3),
  Reflect.set(long(), 0, 1),
  Reflect.deleteProperty(long(), 1),
  Object.freeze(long())[0],
  Object.hasOwn(long(), 2),
  [...long()].length,
  { ...long() }[1],
]);
if (process.argv[3] === "wild")
  console.log(Bun.escapeHTML(long()), structuredClone(long()).length, new String("a".repeat(99)));
for (let i = 0; process.argv[3] === "wild" && i < 4; i++) {
  require("node:vm").runInThisContext(["", "", "var late = 1", "globalThis.later = 2"][i]);
  report("globals", () => [typeof late, typeof later, "late" in globalThis]);
}
