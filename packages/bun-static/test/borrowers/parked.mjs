// Under stress, the engine's small views are parked while scripts run in other realms and time out. See static_tier/hosts.h.
import { createContext, isContext, runInContext, runInNewContext, runInThisContext } from "node:vm";

const make = runInThisContext("n => Buffer.from([n, 1, 2, 3, 4, 5, 6, 7].slice(0, 1 + (n % 8)))");
const makeElsewhere = runInNewContext("n => Uint8Array.of(n)");
const context = createContext({});
const [note, noted, stamp, isStamped] = runInContext(
  `const notes = new WeakMap();
  class Stamp extends function (o) { return o; } { #mark; static has = o => #mark in o; }
  [(x, n) => notes.set(x, n), x => notes.get(x), x => new Stamp(x), Stamp.has]`,
  context,
);
const all = [];
context.next = n => all[n % all.length];
for (let n = 0; n < 2000; n++) {
  const x = n % 7 ? make(n) : makeElsewhere(n);
  all.push(x);
  if (n % 11 === 0) note(x, n);
  if (n % 13 === 0) stamp(x);
  if (n % 101 === 0) runInContext(`let own = ${n}`, createContext(x));
  if (n % 20) continue;
  try {
    runInContext(`for (let n = ${n * 7}; ; n++) next(n)`, context, { timeout: 1 });
  } catch (error) {
    console.log(error.code);
  }
}
for (const x of all) {
  const own = isContext(x) && runInContext("own", x);
  console.log([x.join(), x instanceof Uint8Array, noted(x), isStamped(x), own].join(" "));
}
