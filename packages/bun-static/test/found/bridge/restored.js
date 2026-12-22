// The engine starts after a spy has been removed. It makes streams of its own while it hears of the changes.
import { Duplex, Writable } from "node:stream";
import { runInThisContext } from "node:vm";

function spy(o, key) {
  const original = o[key];
  o[key] = function (...args) {
    return original.apply(this, args);
  };
  return () => delete o[key];
}
setTimeout(() => {
  for (const restore of [spy(Duplex.prototype, "on"), spy(Writable.prototype, "once")]) restore();
  globalThis.later = 1;
  console.log(runInThisContext("later"));
});
