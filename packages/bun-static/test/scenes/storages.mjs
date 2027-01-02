// Storages that are entered and disabled at random, inside of each other and of snapshots.
import { AsyncLocalStorage } from "node:async_hooks";
import { runInThisContext } from "node:vm";
import { numbersFrom } from "./random.mjs";

const [makers, below, outside] = [process.argv.slice(2), numbersFrom(0), AsyncLocalStorage.snapshot()];
let OfEngine;
const classOf = maker =>
  maker === "engine"
    ? (OfEngine ??= runInThisContext(`(function () {
        return new (process.getBuiltinModule("node:async_hooks").AsyncLocalStorage)();
      })`))
    : AsyncLocalStorage;
for (let scene = 0; scene < 4000; scene++) {
  const [storages, log, snapshots] = [makers.map(maker => new (classOf(maker))()), [], []];
  let store = 0;
  const show = () => log.push(`[${storages.map(storage => storage.getStore())}]`);
  function act(depth) {
    const inner = () => (log.push("{"), act(depth - 1), log.push("}"));
    for (let n = 1 + below(3); n--;) {
      const [at, kind, snapshot] = [below(storages.length), below(8), below(snapshots.length)];
      if (kind < 2 && depth) (log.push(`run${at}`), storages[at].run(++store, inner));
      else if (kind < 3) (log.push(`enter${at}`), storages[at].enterWith(++store));
      else if (kind < 5) (log.push(`disable${at}`), storages[at].disable());
      else if (kind > 5 && depth && snapshots.length) (log.push(`in${snapshot}`), snapshots[snapshot](inner));
      else (log.push("snapshot"), snapshots.push(AsyncLocalStorage.snapshot()));
      if (!below(4)) show();
    }
  }
  outside(act, 4);
  for (const snapshot of snapshots) snapshot(show);
  console.log(log.join(" "));
}
