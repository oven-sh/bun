// One scene for each process: callbacks of every kind that throw, reject, handle a rejection late, or exit.
import { AsyncLocalStorage } from "node:async_hooks";
import { writeSync } from "node:fs";
import { MessageChannel } from "node:worker_threads";
import { numbersFrom, spin } from "./random.mjs";

const [first, engineAt] = process.argv.slice(2).map(Number);
const has = feature => process.argv.includes(feature);
const startEngine = () => new Function("/* bun:jsc */")();
const log = text => writeSync(1, `${text}\n`);
let steps = 0;
function step(text) {
  if (++steps === engineAt) startEngine();
  log(text);
}
process.nextTick(() => {});
if (!engineAt) startEngine();

const [storage, unhandled, names, deadlines] = [new AsyncLocalStorage(), [], new Map(), new Map()];
if (has("listeners")) {
  process.on("uncaughtException", (error, origin) => step(`${origin} ${error}`));
  process.on("unhandledRejection", (error, promise) => {
    clearTimeout(deadlines.get(promise));
    step(`rejected ${error} ${names.get(promise)} in ${storage.getStore()}`);
  });
}
process.on("rejectionHandled", promise => step(`handled ${names.get(promise)}`));
let drains = 0;
process.on("beforeExit", code => {
  step(`beforeExit ${code}`);
  if (!drains++ && first & 4) act("late", first + 77, 1);
  if (has("odd") && first % 23 === 0) throw "beforeExit";
});
process.on("exit", code => {
  step(`exit ${code} ${process.exitCode}`);
  if (has("odd") && first % 19 === 0) throw "exit";
});
process.on("exit", () => log("second exit"));

const ways = {
  immediate: f => setImmediate(f),
  timeout: f => (setTimeout(f, 1), spin()),
  tick: f => process.nextTick(f),
  job: f => queueMicrotask(f),
  message(f, count = 1) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => (--count ? port2.postMessage(1) : (port1.close(), f()));
    port2.postMessage(1);
  },
  close: f => new MessageChannel().port1.on("close", f).close(),
  closeOfPeer(f) {
    const { port1, port2 } = new MessageChannel();
    port1.on("message", () => {}).on("close", f);
    port2.close();
  },
  broadcast(f) {
    const [sender, receiver] = [new BroadcastChannel(`${++channels}`), new BroadcastChannel(`${channels}`)];
    receiver.onmessage = () => (receiver.close(), f());
    (sender.postMessage(1), sender.close());
  },
};
let channels = 0;
if (has("chains")) ways.chain = f => ways.message(f, 2500);
if (has("odd")) {
  ways.weakImmediate = f => setImmediate(f).unref();
  ways.weakTimeout = f => (setTimeout(f, 1).unref(), spin());
  ways.cleared = f => clearImmediate(setImmediate(f));
}
const kinds = [...Object.keys(ways), "immediate", "timeout"];
const kindsOfActs = kinds.filter(kind => has("listeners") || (kind !== "cleared" && !/immediate/i.test(kind)));
class Derived extends Promise {}
function act(name, seed, depth) {
  const below = numbersFrom(seed);
  if (!below(3)) (clearTimeout(deadlines.get(unhandled.at(-1))), unhandled.pop()?.catch(() => {}));
  if (!below(has("listeners") ? 2 : 5)) {
    const promise = (has("odd") && !below(4) ? Derived : Promise).reject(name);
    (names.set(promise, name), unhandled.push(promise), deadlines.set(promise, setTimeout(spin, 2000)));
  }
  const odd = has("odd") ? below(50) : -1;
  if (odd === 0 || odd === 3) process.exitCode = odd;
  if (odd === 1) process.exit();
  if (odd === 2) reportError(name);
  if (odd > 45) log(process.exitCode);
  for (let n = depth && 1 + below(2); n--;) {
    const [kind, next, throws] = [kindsOfActs[below(kindsOfActs.length)], below(1e6), !below(10)];
    const child = `${name}/${kind}${n}`;
    storage.run(child, ways[kind], () => {
      (step(child), act(child, next, depth - 1));
      if (throws) throw child;
    });
  }
}

const below = numbersFrom(first + 999);
const depth = 1 + below(3);
if (first % 3 || has("await")) act("top", first, depth);
else for (const seed of [first, first + 50]) setImmediate(act, "top", seed, depth);
if (has("await")) {
  if (!below(9)) await new Promise(resolve => process.once("beforeExit", resolve));
  for (let n = below(4); n--;) await new Promise(resolve => ways[kinds[below(kinds.length)]](resolve));
  (step("end"), act("end", first + 5, 2));
}
if (!below(has("await") ? 3 : 8)) throw "top";
