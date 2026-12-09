// What a port still tells when it is closed, and what a worker ends with.
const { MessageChannel, Worker } = require("node:worker_threads");
const turns = async n => { for (let i = 0; i < n; i++) await new Promise(go => setImmediate(go)); };
async function pair(name, use) {
  const seen = [], { port1, port2 } = new MessageChannel();
  port1.on("close", () => seen.push("closed1"));
  const closed = new Promise(go => port2.on("close", () => (seen.push("closed2"), go())));
  use(port1, port2, seen);
  for (const m of [1, 2, 3]) port1.postMessage(m);
  await closed;
  await turns(5);
  console.log(name, seen.join(" "));
}
const BEGINNING = `const { parentPort } = require("node:worker_threads"), say = v => parentPort.postMessage(v);`;
function ending(name, text, onMessage = () => {}) {
  const seen = [], w = new Worker(BEGINNING + text, { eval: true, stderr: true });
  w.on("message", v => (seen.push(v), onMessage(w, seen))).on("error", e => seen.push("error " + e?.message));
  return new Promise(go => w.on("exit", code => (console.log(name, seen.join(" "), "exit", code), go())));
}
(async () => {
  await pair("in the listener", (a, b, seen) => {
    a.on("message", m => seen.push("a" + m));
    b.on("message", m => {
      seen.push("in" + m);
      b.postMessage(m);
      b.close();
      b.postMessage("late");
      seen.push("out" + m);
      queueMicrotask(() => seen.push("job" + m));
    });
  });
  await pair("outside", (a, b, seen) => (b.on("message", m => seen.push(m)), queueMicrotask(() => b.close())));
  await pair("in a job", (a, b, seen) => b.on("message", m => (seen.push(m), queueMicrotask(() => b.close()))));
  await pair("in a tick", (a, b, seen) => b.on("message", m => (seen.push(m), process.nextTick(() => b.close()))));
  await pair("the other one", (a, b, seen) => b.on("message", m => (seen.push(m), a.close())));
  await pair("sent meanwhile", (a, b, seen) => b.on("message", m => (seen.push(m), m < 4 && a.postMessage(m + 10), b.close())));
  await pair("once", (a, b, seen) => b.once("message", m => (seen.push(m), b.close())));

  await ending("by itself", `say(1);`);
  await ending("code", `process.exitCode = 3; say(1);`);
  await ending("exit", `queueMicrotask(() => { say("a"); process.exit(4); say("b"); }); queueMicrotask(() => say("c"));`);
  await ending("thrown", `process.on("exit", c => say("on exit " + c)); throw new Error("x");`);
  await ending("rejected", `process.on("exit", c => say("on exit " + c)); Promise.reject(new Error("r")); setTimeout(() => say("timer"), 50);`);
  await ending("caught", `process.on("uncaughtException", e => say("caught " + e.message)); setImmediate(() => say("goes on")); throw new Error("x");`);
  await ending("thrown on exit", `process.on("exit", () => { throw new Error("late"); }); say(1);`);
  await ending("thrown before exit", `process.once("beforeExit", () => { throw new Error("late"); }); say(1);`);
  await ending("terminated", `setInterval(() => {}, 5); say(1);`, w => w.terminate());
  await ending("terminated with a code", `process.exitCode = 9; setInterval(() => {}, 5); say(1);`, w => w.terminate());
  await ending("port closed", `parentPort.on("message", () => {}); say(1); parentPort.close(); say(2);`);
  const w = new globalThis.Worker("data:text/javascript,addEventListener('error', e => { postMessage(e.constructor.name); e.preventDefault(); }); setTimeout(() => { throw new Error('t'); }, 1);");
  const told = [];
  w.onmessage = e => told.push(e.data);
  w.onerror = e => told.push("onerror");
  console.log("web", await new Promise(go => w.addEventListener("close", e => go(e.code + " " + e.wasClean))), told.join());
})();
