// Takes a key to change, when to do so, and two files. The engine cannot take any of these changes.
const [key, form, file, other] = process.argv.slice(2);
const { Socket } = require("node:net");
const o = {
  flat: Array.prototype,
  toJSON: Date.prototype,
  valueOf: Boolean.prototype,
  hypot: Math,
  parse: JSON,
  extra: Object.prototype,
  sort: URLSearchParams.prototype,
  WeakSet: globalThis,
  append: Headers.prototype,
  redirect: Response,
  match: Bun.Glob.prototype,
  address: Socket.prototype,
  cork: Socket.prototype,
  run: require("bun:sqlite").Database.prototype,
}[key];

if (form !== "early") require(form === "between" ? other : file);
const original = o[key];
if (original) o[key] = function () {};
else Object.defineProperty(o, key, { value() {}, configurable: true });
if (form === "restored") original ? (o[key] = original) : delete o[key];
// What the file evaluates is only searched now and then.
for (let n = 0; n < 200; n++) require(file).a();
