// Nothing catches an error, and the tables of exposed objects have no room for it.
import vm from "node:vm";
import { attempt, leave, release } from "./room.mjs";

const [where, listens] = process.argv.slice(2);
const kept = vm.runInThisContext("/* bun:jsc */ []");
const objects = Array.from({ length: 270_000 }, (_, n) => ({ n }));
if (listens)
  process.on("uncaughtException", error => {
    (console.log("listener", error.message ?? error), release());
    setTimeout(() => console.log("later", kept[kept.push(objects) - 1] === objects));
  });
process.on("exit", code => console.log("exit", code));

function fail() {
  let next = 0;
  while (next < 260_000) kept.push(objects[next++]);
  leave(3);
  attempt("fill", () => {
    while (next < objects.length) kept.push(objects[next++]);
  });
  throw new TypeError("left alone");
}
if (where === "entry") fail();
else if (where === "awaited") (await new Promise(setImmediate), fail());
else if (where === "timer") setTimeout(fail);
else if (where === "tick") process.nextTick(fail);
else if (where === "job") queueMicrotask(fail);
else Promise.resolve().then(fail);
