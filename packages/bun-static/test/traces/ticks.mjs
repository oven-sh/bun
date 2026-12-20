// Prints which stacks have processTicksAndRejections, for each chain of ticks and jobs behind each kind of callback.
// The engine starts "never" or "first", or else in the middle of the chain that is given.

import { spawn } from "node:child_process";
import { stat } from "node:fs";
import { createServer } from "node:http";
import { runInThisContext } from "node:vm";

const [start, only] = process.argv.slice(2);
const local = { hostname: "127.0.0.1", port: 0 };
const nothing = () => {};
const fail = () => {
  throw 1;
};
const CALLBACKS = {
  timeout: f => setTimeout(f),
  timeouts: f => [nothing, f, nothing].map(f => setTimeout(f)),
  interval(f) {
    const timer = setInterval(() => (clearInterval(timer), f()));
  },
  immediate: f => setImmediate(f),
  immediates: f => [nothing, f, nothing].map(f => setImmediate(f)),
  sleep: f => Bun.sleep(1).then(f),
  stat: f => stat("/", f),
  file: f => Bun.file("/proc/self/stat").text().then(f),
  socket(f) {
    const server = Bun.listen({ ...local, socket: { data: socket => (server.stop(), socket.end(), f()) } });
    Bun.connect({ ...local, port: server.port, socket: { open: socket => void socket.write("x"), data() {} } });
  },
  serve(f) {
    fetch(Bun.serve({ ...local, fetch: (_, server) => (server.stop(), f(), new Response()) }).url, {
      keepalive: false,
    });
  },
  fetch(f) {
    const server = Bun.serve({ ...local, fetch: () => new Response() });
    fetch(server.url).then(() => (server.stop(true), f()));
  },
  http(f) {
    const server = createServer((_, response) => (setImmediate(() => response.end(() => server.close())), f()));
    server.listen(0, local.hostname, () => fetch(`http://127.0.0.1:${server.address().port}`, { keepalive: false }));
  },
  exit: f => spawn("cat").on("exit", f).stdin.end(),
  message(f) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (port1.close(), f());
    port2.postMessage(0);
  },
  rejection: f => (process.once("unhandledRejection", f), Promise.reject(), setTimeout(nothing)),
  "error of a timeout": f => (process.once("uncaughtException", f), setTimeout(fail)),
  "error of a tick": f => (process.once("uncaughtException", f), process.nextTick(fail)),
  "error of a job": f => (process.once("uncaughtException", f), process.nextTick(nothing), queueMicrotask(fail)),
};

let theirs;
const engine = () =>
  (theirs ??= runInThisContext(`({
    tick: f => process.nextTick(f),
    job: f => queueMicrotask(f),
    promise: async () => await 0,
    error: () => new Error(),
    errorOfJob: f => queueMicrotask(() => f(new Error().stack)),
  })`));
const STEPS = {
  tick: f => process.nextTick(f),
  job: f => queueMicrotask(f),
  then: f => Promise.resolve().then(f),
  await: async f => (await 0, void f()),
  otherTick: f => (process.nextTick(nothing), f()),
  call: f => (engine().error(), f()),
  theirTick: f => engine().tick(f),
  theirJob: f => engine().job(f),
  theirPromise: f => engine().promise().then(f),
  theirError: (_, end) => end(engine().error().stack),
  errorOfTheirJob: (_, end) => engine().errorOfJob(end),
};
const CHAINS = [
  "",
  "tick",
  "job",
  "then",
  "otherTick job",
  "tick await",
  "job tick",
  "job otherTick job",
  "job tick then",
];
const ENDS = ["call job", "call tick", "theirTick", "theirJob", "theirPromise", "theirError", "errorOfTheirJob"];
if (start === "first") {
  for (const before of ["job", "tick", "tick job"]) CHAINS.push(...ENDS.map(end => `${before} ${end}`));
  CHAINS.push("tick job otherTick call job", "job otherTick call job", "theirTick job");
} else if (start !== "never") CHAINS.unshift(start);

function follow([step, ...rest], end) {
  step ? STEPS[step](() => follow(rest, end), end) : end(new Error().stack);
}
async function print() {
  await new Promise(process.nextTick);
  const error = new Error("printed");
  (console.log(error), console.trace(), console.log(error.stack), console.log(error));
  if (start === "first") console.log(new Error("by the engine"), engine().promise());
}

Error.stackTraceLimit = 100;
if (start === "first") engine();
for (const [name, call] of Object.entries(CALLBACKS))
  for (const chain of name === (only ?? name) ? CHAINS : []) {
    const stack = await new Promise(end => setTimeout(call, 1, () => follow(chain.split(" "), end)));
    console.log(`${name}, ${chain}: ${stack.split("processTicksAndRejections").length - 1}`);
  }
await print();
process.nextTick(function uncaught() {
  throw Error("uncaught");
});
