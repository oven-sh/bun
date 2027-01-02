// Timers whose members the program changes, and timers that a task starts.
import fs from "node:fs";
import { checkpoint, log } from "./common.js";

function spin(time) {
  for (const end = performance.now() + time; performance.now() < end;);
}
async function count(start, change) {
  let calls = 0;
  const timer = start(() => change(timer, ++calls), 1);
  change(timer, 0);
  for (let n = 0; n < 8; n++) await Bun.sleep(2);
  log(calls, timer._idleTimeout, timer._destroyed);
}
const stop = timer => (timer._idleTimeout = -1);
await count(setTimeout, (timer, n) => n || stop(timer));
await count(setTimeout, (timer, n) => n && (stop(timer), timer.refresh()));
await count(setInterval, (timer, n) => n || stop(timer));
await count(setInterval, (timer, n) => n === 2 && stop(timer));
await count(setInterval, (timer, n) => n === 2 && (timer.refresh(), stop(timer)));
await count(setInterval, (timer, n) => n === 2 && (stop(timer), timer.refresh()));
for (const change of [
  timer => (timer.refresh(), stop(timer)),
  timer => ((timer._idleTimeout = undefined), (timer._repeat = null), timer.refresh()),
]) {
  const { promise, resolve } = Promise.withResolvers();
  const timer = setInterval(() => resolve(void change(timer)), 1);
  (await promise, log(timer.hasRef()), clearInterval(timer));
}
checkpoint();

for (const start of [f => fs.stat(".", f), f => fs.promises.stat(".").then(f), f => fs.readFile("/dev/null", f)])
  for (const wait of [setImmediate, setTimeout]) {
    await new Promise(resolve => wait(resolve));
    const [seen, done] = [[], Promise.withResolvers()];
    const see = what => seen.push(what) === 2 && done.resolve();
    start(() => (setTimeout(see, 1, "timeout"), setImmediate(see, "immediate"), spin(3)));
    (await done.promise, log(seen));
  }

async function rejectAndPost() {
  for (const isHandled of [true, false]) {
    const [{ port1, port2 }, { promise, reject }, seen] = [new MessageChannel(), Promise.withResolvers(), []];
    process.on("unhandledRejection", () => seen.push("unhandled"));
    setImmediate(() => (reject(), port2.postMessage(0)));
    port1.onmessage = () => (seen.push("message"), isHandled && promise.catch(() => {}), port1.close());
    for (let n = 0; n < 4; n++) await new Promise(setImmediate);
    (log(seen), process.removeAllListeners("unhandledRejection"));
  }
}
await rejectAndPost();
// The order changes once the entry has ended.
setTimeout(rejectAndPost, 1);
