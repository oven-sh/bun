import { outcome, steps, table } from "../shortcuts/show.mjs";
import { KEYS, SUBJECTS, symbol } from "./subjects.mjs";

// The compiler takes this for one symbol.
let kState = Symbol("first");
function read(o) {
  let found;
  for (let n = 0; n < 300; n++) found = o[kState];
  return typeof found === "number" ? found : typeof found;
}
function write(make) {
  let o;
  try {
    for (let n = 0; n < 300; n++) (o = make())[kState] = n;
  } catch (error) {
    return error.name;
  }
  return [Object.hasOwn(o, kState), read(o), steps.splice(0).length];
}
const KINDS = [symbol, kState, "", "a", 0, KEYS.at(-1)];
table("read", (key, make) => ((kState = key), [read(make()), steps.splice(0).length]), KINDS, SUBJECTS);
table("write", (key, make) => ((kState = key), write(make)), KINDS, SUBJECTS);

kState = symbol;
const define = (o, descriptor) => Reflect.defineProperty(o, symbol, descriptor);
const CHANGES = [
  o => define(o, { value: -1, writable: true, configurable: true }),
  o => define(o, { value: -2, writable: false }),
  o => define(o, { get: () => -3, set: x => steps.push(x), configurable: true }),
  o => Reflect.deleteProperty(o, symbol),
  o => Reflect.setPrototypeOf(o, { [symbol]: -4 }),
  Object.freeze,
].flatMap(change => [change, o => change(Object.getPrototypeOf(o))]);
table(
  "changed",
  (first, second, use) => {
    const o = new (class {})();
    return [first, second].map(change => (change(o), outcome(() => use(o)))).join();
  },
  CHANGES,
  CHANGES,
  [read, o => write(() => o), o => write(() => Object.create(o))],
);

function Keyed(o) {
  this.value = o[new.target];
}
console.log(new Keyed({ [Keyed]: 1 }).value);
