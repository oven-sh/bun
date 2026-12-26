// AbortSignal.timeout keeps its place among the timers, whether or not anything listens.
import { AsyncLocalStorage } from "node:async_hooks";
import { checkpoint, log } from "./common.js";

const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
const states = signals => signals.map(signal => +signal.aborted).join("");
function block(delay) {
  for (const end = performance.now() + delay; performance.now() < end;);
}

{
  const signals = [];
  setTimeout(() => (checkpoint(), (signals[5].onabort = () => log("late listener", states(signals)))), 1);
  for (let n = 0; n < 9; n++) {
    signals.push(AbortSignal.timeout(1));
    if (n % 3 === 0) setTimeout(() => log("timer", n, states(signals)), 1);
    if (n % 4 === 2) signals[n].onabort = () => log("listener", n, states(signals));
  }
  block(3);
  log("the same turn", states(signals));
  await wait(1);
  log("all", states(signals), signals[0].reason === signals[0].reason, signals[0].reason === signals[1].reason);
}
{
  const signals = [9e5, 1, 5e5, 3, 7e5, 2, 1, 6e5, 4, 0].map(delay => AbortSignal.timeout(delay));
  checkpoint();
  await wait(4);
  log("in any order", states(signals));
}
{
  const [unheard, removed, again, thrown] = [1, 1, 1, 1].map(delay => AbortSignal.timeout(delay));
  const listener = event => log("heard", event.target === again, event.isTrusted);
  for (const signal of [removed, again]) signal.addEventListener("abort", listener);
  for (const signal of [removed, again]) signal.removeEventListener("abort", listener);
  again.addEventListener("abort", listener);
  await wait(1);
  unheard.addEventListener("abort", listener);
  await wait(1);
  log(states([unheard, removed, again]));
  try {
    thrown.throwIfAborted();
  } catch (error) {
    log(error instanceof DOMException, error.name, error.message, error === thrown.reason);
  }
}
{
  const [early, late] = [new AbortController(), new AbortController()];
  setTimeout(() => early.abort("early"), 1);
  const [first, second] = [AbortSignal.timeout(1), AbortSignal.timeout(1)];
  setTimeout(() => late.abort("late"), 1);
  const sources = [early.signal, first, second, late.signal];
  const pairs = sources.flatMap(a => sources.map(b => AbortSignal.any([a, AbortSignal.any([b])])));
  await wait(1);
  log(pairs.map(({ reason }) => sources.findIndex(source => source.reason === reason)).join(""));
}
{
  const [target, storage] = [new EventTarget(), new AsyncLocalStorage()];
  const timeout = () => storage.run("maker", () => AbortSignal.timeout(1));
  storage.run("listener", () => {
    timeout().addEventListener("abort", () => log("only a listener has it", storage.getStore()));
    AbortSignal.any([timeout()]).onabort = () => log("only a dependent has it", storage.getStore());
    target.addEventListener("x", () => log("not removed"), { signal: timeout() });
    target.addEventListener("x", () => log("not removed"), { signal: (target.kept = AbortSignal.any([timeout()])) });
  });
  Bun.gc(true);
  checkpoint();
  await wait(1);
  target.dispatchEvent(new Event("x"));
}
if (process.env.ENGINE_AT) {
  const listen = new Function("s", "f", "/* bun:jsc */ s.addEventListener('abort', f); return s.reason?.name");
  const past = AbortSignal.timeout(1);
  await wait(1);
  const signals = [past, AbortSignal.timeout(1), AbortSignal.any([AbortSignal.timeout(1)])];
  log(signals.map((signal, n) => listen(signal, () => log("in the engine", n, states(signals)))));
  await wait(1);
  log(signals.map(signal => signal.reason.name));
}
if (process.env.ENGINE_AT) {
  // The engine cancels the body of a request before it tells any listener.
  const post = new Function(
    "signal",
    "cancel",
    `/* bun:jsc */
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise(() => {}) });
    const body = new ReadableStream({ pull: () => new Promise(() => {}), cancel });
    return fetch(server.url, { method: "POST", signal, body }).catch(() => void server.stop(true));`,
  );
  const source = AbortSignal.timeout(50);
  const dependent = AbortSignal.any([source]);
  dependent.onabort = () => log("asked before it is told");
  await post(source, () => dependent.aborted);
  await wait(1);
  log(dependent.reason === source.reason);
}
// Bun.spawnSync ends its child when the signal is due, though no timer can run.
for (const [seconds, delay, timeout] of [
  ["5", 20, undefined],
  ["5", 20, 1e6],
  ["5", 1e6, 20],
  ["0", 1e6, undefined],
]) {
  const signal = AbortSignal.timeout(delay);
  const { signalCode, exitedDueToTimeout } = Bun.spawnSync(["sleep", seconds], { signal, timeout });
  log(signalCode, exitedDueToTimeout, signal.aborted);
}
try {
  Bun.spawnSync(["true"], { signal: process.env.ENGINE_AT && Object.create(AbortSignal.prototype) });
} catch (error) {
  log(error.code);
}
// None of these keeps the process alive.
AbortSignal.timeout(1e8).onabort = () => log("never");
