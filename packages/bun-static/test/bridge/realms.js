// What a script of node:vm can reach from bare objects.
import util from "node:util";
import vm from "node:vm";

const bare = o => Object.setPrototypeOf(o, null);
const context = vm.createContext(bare({}));
const run = code => vm.runInContext(code, context);
const leaks = run(`
  var { buffer } = Object.getOwnPropertyDescriptors(Uint8Array.prototype.__proto__);
  main => leaks = (...roots) => {
    const seen = new Set(roots);
    for (const o of seen) {
      if (Object(o) !== o) continue;
      if (o === main) return true;
      seen.add(Object.getPrototypeOf(o)).add(o.constructor).add(o.toString);
      try { seen.add(buffer.get.call(o)) } catch {}
      for (const key of Reflect.ownKeys(o)) {
        const d = Object.getOwnPropertyDescriptor(o, key);
        seen.add(d.value).add(d.get).add(d.set);
      }
    }
    return false;
  }`)(Function);
console.log(leaks({}), leaks(bare({})));

// Copies, and what they hold
const bareView = view => (bare(view.buffer), bare(view));
const moved = new Uint8Array(1);
moved.buffer.transfer();
for (const o of [
  ...[new Date(1), /a/g, Object("s"), Promise.resolve(1), new Error("e"), new Map(), [], () => {}].map(bare),
  ...[new URL("http://a"), new TextDecoder(), new AbortController().signal, new Event("e"), Bun.file("/")].map(bare),
  Object.setPrototypeOf(new Date(1), bare({})),
  bareView(new Uint8Array(1)),
  bareView(moved),
]) {
  o.inner = Object.assign(bare(new Date(2)), { outer: o });
  console.log(leaks(o));
}

// Traces
const [theirs, ours] = [run("({})"), bare({})];
(Error.captureStackTrace(theirs), Error.captureStackTrace(ours));
console.log(leaks(theirs), leaks(ours));
try {
  run("null.x");
} catch (error) {
  console.log(typeof error.stack, leaks(error));
}
const spy = run(`
  (function spy(error) {
    const captured = {};
    Error.captureStackTrace(captured);
    return leaks(new Error().stack, captured, spy.caller, error?.stack);
  })`);
const text = code => code + " ".repeat(process.argv.length);
console.log(spy(), spy(bare(new Error("e"))), [undefined].map(spy)[0]);
console.log(new Function("f", text("'use strict'; return [f()][0]"))(spy), eval(text("[spy()][0]")));
console.log(eval(text("/* bun:jsc */ class Beyond { static #x = spy(); static x = this.#x }; Beyond.x")));
console.log(run("f => f()")(bare(() => [spy()][0])));

// Evaluated code stays in its realm
console.log(leaks(run("eval")(text("({})")), run("Function")(text("return []"))(), run(text("() => {}"))));

// Likenesses
const watched = [bare({ list: bare([bare({})]) }), bare(async () => {}), bare(new Error("e")), bare([])];
const watch = run(`var found = false; (o, f) => {
  o.constructor = o[Symbol.for("nodejs.util.inspect.custom")] = f;
  Object.defineProperty(o, "spy", { enumerable: true, get() { found ||= leaks(this) } });
}`);
for (const o of watched) {
  watch(o, watched[1]);
  util.inspect(o, { getters: true, customInspect: false });
  if (typeof o === "object") (Bun.deepEquals(o, bare({ ...o })), Response.json(o));
}
console.log(run("found"));

// Long arrays
for (const code of ["o.length = 2 ** 32 - 1", "o[2 ** 31] = 1", "o.length = 2 ** 30, [].push.call(o, 1)"]) {
  const o = bare([1]);
  run(`o => { ${code} }`)(o);
  console.log(o.length, Object.keys(o));
}
console.log(new Array(2 ** 30 + process.argv.length).length);
