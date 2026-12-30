// A property of a target can never cross.
import vm from "node:vm";
import { attempt } from "./room.mjs";

const take = vm.runInThisContext("/* bun:jsc */ () => {}");
const target = new EventTarget();
target.obstacle = {};
for (let n = 0; n < 5000; n++) target.obstacle = new Proxy(target.obstacle, {});
target.addEventListener("a", () => console.log("first"));
attempt("crossing", () => take(target));
target.addEventListener("a", () => console.log("second"));
attempt("dispatch", () => target.dispatchEvent(new Event("a")));

// Nothing uses this one again before the engine aborts it.
if (process.argv[2] === "dependent") {
  const controller = new AbortController();
  const signal = Object.assign(AbortSignal.any([controller.signal]), { obstacle: target.obstacle });
  signal.addEventListener("abort", () => console.log("aborted"));
  const piped = new ReadableStream().pipeTo(new WritableStream(), { signal });
  attempt("crossing", () => take(signal));
  controller.abort("why");
  await piped.catch(console.log);
}
