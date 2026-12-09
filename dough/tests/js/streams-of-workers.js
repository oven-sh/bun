// What a worker of Node has for streams and a console, whenever it asks for them first.
const { Worker } = require("node:worker_threads");
const run = (name, text, options, meanwhile) =>
  new Promise(done => {
    const seen = [], w = new Worker(`const { parentPort } = require("node:worker_threads"), say = x => parentPort.postMessage(x); ${text}`, { eval: true, stdout: true, stderr: true, ...options });
    let out = "", err = "";
    w.stdout.on("data", d => (out += d));
    w.stderr.on("data", d => (err += d));
    w.on("message", m => seen.push(JSON.stringify(m))).on("error", e => seen.push("error " + e.message));
    w.on("exit", code => (console.log(name, code, seen.join(" "), JSON.stringify(out), JSON.stringify(err)), done()));
    meanwhile?.(w);
  });
(async () => {
  await run("described", `const d = Object.getOwnPropertyDescriptor(globalThis, "console"); say([Object.keys(d), d.writable, d.enumerable, d.configurable, typeof d.value.log]);`);
  await run("order", `process.nextTick(say, "tick"); queueMicrotask(() => say("job"));`);
  await run("place", `const all = Object.getOwnPropertyNames(globalThis); say(all.indexOf("console") < all.indexOf("setTimeout"));`);
  await run("module", `const c = require("node:console"); say([c === console, c === require("console"), console instanceof c.Console, typeof c.log, typeof console.Console]);`);
  await run("streams", `say([console._stdout === process.stdout, console._stderr === process.stderr, process.stdout === process.stdout, process.stdin.readable]);`);
  await run("listeners", `say(process.listeners("exit").map(f => f.name + f.length));`);
  await run("replaced console", `globalThis.console = { log: say }; console.log(1); process.stdout.write("a");`);
  await run("defined console", `Object.defineProperty(globalThis, "console", { value: 5 }); say(console);`);
  await run("deleted console", `say([delete globalThis.console, typeof console]);`);
  await run("replaced stream", `Object.defineProperty(process, "stdout", { value: { write: say } }); console.log("a"); process.stdout.write("b");`);
  await run("replaced afterwards", `const o = process.stdout; Object.defineProperty(process, "stdout", { value: 1 }); console.log("a"); o.write("b"); say(console._stdout === o);`);
  await run("patched write", `process.stdout.write = t => say("w" + t); console.log("a");`);
  await run("late", `setTimeout(() => { for (let i = 0; i < 5; i++) console.log(i); console.error("e"); }, 30);`);
  await run("on exit", `process.on("exit", () => { console.log("a"); console.log("b"); console.error("c"); });`);
  await run("before and on exit", `process.on("exit", () => console.log("c")); console.log("a"); console.log("b"); process.exit(2);`);
  await run("thrown", `process.on("exit", () => console.log("b")); console.log("a"); throw new Error("x");`);
  await run("tampered", `Function.prototype.bind = Function.prototype.call = Function.prototype.apply = Object.defineProperty = null; console.log({ a: new Map([[1, 2]]) });`);
  await run("globals gone", `for (const name of "Object Reflect Symbol Map Set WeakMap Error TypeError Proxy JSON Math Number".split(" ")) globalThis[name] = null; console.log("a"); process.stderr.write("e");`);
  await run("methods gone", `for (const o of [Object, Reflect, Array.prototype, String.prototype]) for (const k of "assign create keys freeze setPrototypeOf ownKeys map forEach slice replace".split(" ")) delete o[k]; console.log([1, "a"]);`);
  await run("input late", `setTimeout(() => process.stdin.on("data", d => say("in " + d)).on("end", () => say("end")), 30);`, { stdin: true }, w => w.stdin.end("x"));
  await run("no input", `process.stdin.on("data", say).on("end", () => say("end"));`);
  await run("ended", `process.stdout.end("a", () => say("finished"));`);
  const w = new globalThis.Worker("data:text/javascript,postMessage([require('console') === console, Object.keys(Object.getOwnPropertyDescriptor(globalThis, 'console')), typeof console.write])");
  w.onmessage = e => console.log("web", JSON.stringify(e.data));
})();
