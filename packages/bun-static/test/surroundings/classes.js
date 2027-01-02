import assert from "node:assert";
import { statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { checkpoint, log } from "../system/common.js";

class Own {
  get size() {
    throw new Error("read");
  }
  static {
    Object.defineProperty(this.prototype, "bound", { get: Math.abs.bind(null, 1) });
  }
}
const natives = [new Bun.CryptoHasher("sha1"), new Bun.SHA256(), new Bun.Cookie("a", "b"), new Bun.CookieMap("a=b")];
checkpoint();
for (const o of [...natives, new Own(), Object.assign(new Bun.Glob("*"), { a: 1 })]) console.log(o);
log(Bun.inspect(statSync("/")).includes("[Getter"));
try {
  structuredClone(natives[0]);
} catch (error) {
  log(error.name);
}

const withKey = (o, key, value) => Object.assign(o, { [key]: value });
console.log(withKey([1], -1, 5));
for (const key of [1, -1])
  for (const C of [Map, Date, Array])
    log(isDeepStrictEqual(withKey(new C(null), key, 1), withKey(new C(null), key, 2)));
for (const C of [Float32Array, Float64Array])
  for (const x of [0, -0, NaN, 1]) log(Bun.deepEquals(C.of(1, x), C.of(1, -x)), Bun.deepEquals(C.of(x), C.of(0), true));

for (const filler of ["a", "é", "日"])
  for (const rest of ["", "<", `a"b'c&d>e`]) log(Bun.escapeHTML(rest + filler.repeat(40) + rest));

// The build takes this for code that replaces a member with that name.
log('require("other").strict = 1', typeof assert.strict.AssertionError);
log(new assert.Assert().AssertionError === assert.AssertionError);
try {
  require.resolve("missing-package".slice(+!process.argv.length));
} catch (error) {
  log(error instanceof ResolveMessage, Object.prototype.toString.call(error), Object.keys(error.toJSON()));
}
log(Bun.$ instanceof Function, Bun.$ instanceof Bun.$.Shell, typeof Bun.$.call);
