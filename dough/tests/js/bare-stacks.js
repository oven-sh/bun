// The stacks of DOMExceptions, and the order of what errors own
const vm = require("node:vm");
function show(name, e) {
  const stack = String(e.stack).replace(/[^ @()\n]*\.c?js(:\d+:\d+)?/g, "file").split("\n").slice(0, e instanceof DOMException ? 3 : 0);
  console.log(name, Object.getOwnPropertyNames(e).join(), typeof e.line, stack.join(" < "));
}
function tell(name, f) {
  try {
    show(name, f());
  } catch (e) {
    show(name, e);
  }
}
tell("reason", function reason() { const c = new AbortController(); c.abort(); const r = c.signal.reason; return r; });
tell("later", function later() { const c = new AbortController(); (function inner() { c.abort(); })(); c.signal.throwIfAborted(); });
tell("eval", () => [(0, eval)("[atob('***')]")]);
tell("direct", () => [eval("[atob('***')]")]);
tell("in eval", () => [(0, eval)("(function e() { return [atob('***')]; })")()]);
tell("made", () => [new Function("return [atob('***')]")()]);
tell("script", () => [vm.runInThisContext("[atob('***')]", "v.js")]);
tell("nameless", () => [vm.runInThisContext("[atob('***')]")]);
tell("compiled", () => [vm.compileFunction("return [atob('***')]")()]);
tell("symbol", () => [+{ [Symbol.toPrimitive]() { return [atob("***")]; } }]);
tell("computed", () => { const k = "a" + process.argv.length, o = { [k]() { return [atob("***")]; } }; return [o[k]()]; });
tell("renamed", () => { const f = () => [atob("***")]; Object.defineProperty(f, "name", { value: "other" }); return [f()]; });
tell("displayed", () => { const f = () => [atob("***")]; f.displayName = "shown"; return [f()]; });
tell("field", () => [new (class A { x = [atob("***")]; })()]);
tell("own", () => new DOMException("a"));
tell("coded", () => [Buffer.alloc(-1)]);
tell("listener", () => [new (require("node:events"))().on("a", 1)]);
tell("unheard", () => [new (require("node:events"))().emit("error", 1)]);
tell("by map", () => [["{"].map(JSON.parse)]);
for (const f of [() => [[-1].map(Buffer.alloc)], () => [Buffer.from({ valueOf() { throw new Error("a"); } })]]) {
  try {
    f();
  } catch (e) {
    console.log(e.stack.split("\n").slice(1, 3).map(line => line.trim().replace(/\(?\/.*/, "file")).join());
  }
}
Error.stackTraceLimit = 0;
tell("none", () => [atob("***")]);
Error.stackTraceLimit = 1;
tell("one", () => [atob("***")]);
tell("one of JSON", () => [JSON.parse("{")]);
Error.stackTraceLimit = 10;
Error.prepareStackTrace = () => "prepared";
tell("prepared", () => new Error("a"));
tell("prepared, coded", () => [Buffer.alloc(-1)]);
Error.prepareStackTrace = undefined;
(async () => {
  await Promise.resolve("***").then(atob).catch(e => show("job", e));
  await Promise.reject("***").catch(atob).catch(e => show("job of a rejection", e));
  await Promise.resolve("{").then(JSON.parse).catch(e => show("JSON in a job", e));
  await Promise.resolve({ then() { return ["***"].map(atob); } }).catch(e => show("map", e));
  await (async function outer() { await (async function inner() { await 0; return [atob("***")]; })(); })().catch(e => show("awaited", e));
  await new Promise(resolve => (process.once("uncaughtException", e => resolve(show("timer", e))), setTimeout(atob, 1, "***")));
  const c = new AbortController();
  setTimeout(c.abort.bind(c), 1);
  await new Promise(resolve => (c.signal.onabort = resolve));
  show("bound", c.signal.reason);
})();
