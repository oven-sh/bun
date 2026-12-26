// What the program has cut off from its realm gives a script no way back.
import { serialize } from "node:v8";
import vm from "node:vm";

const context = vm.createContext(Object.create(null));
const run = text => vm.runInContext(text, context);
const bare = o => Object.setPrototypeOf(o, null);
const seen = () => run("seen.splice(0).join()");
run("var seen = []");

// The engine's promise is marked as handled.
const watch = run(`promise => {
  Promise.prototype.then.call(promise, undefined, () => seen.push("rejected"));
  promise.constructor = { [Symbol.species]: function (f) { seen.push(f instanceof Object), f(() => {}, () => {}); } };
}`);
const { promise, reject } = Promise.withResolvers();
promise.catch(() => {});
run("() => {}")(promise);
watch(bare(promise));
reject(1);
await new Promise(resolve => setImmediate(resolve));
console.log(seen());

// A getter gets the likeness of its object, with those of the prototypes.
const inherit = run(`(o, above) => void Object.defineProperty(Object.setPrototypeOf(o, above), "x", {
  enumerable: true,
  get() { seen.push(typeof this.constructor); },
})`);
for (const above of [new Map([[1, 2]]).keys(), new Set([1]).values(), [1].values(), (function* () {})()]) {
  const o = bare({});
  inherit(o, bare(above));
  serialize(o);
  console.log(seen());
}

// The context has the copy before that loses its prototype.
const box = run("var box = {}; box");
for (const o of [
  new Date(),
  /a/,
  new Uint8Array(1),
  new URL("http://a"),
  new URLSearchParams(),
  new TextEncoder(),
  new EventTarget(),
]) {
  box.early = o;
  bare(o);
  const early = run("typeof box.early.constructor");
  box.late = o;
  console.log(early, run("typeof box.late.constructor"));
}

// A static error has the frames of the script that called.
console.log(run("f => f() + ''")(() => typeof new Error().stack));
