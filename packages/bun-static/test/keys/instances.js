// "instanceof" while other reads keep pushing out its memos.

import { pushOutMemos } from "./crowd.js";
import { pick, random, report, step } from "./random.js";

class Base {}
class Derived extends Base {}
class Failure extends Error {}
function Old() {}
function Unused() {}
let asked = 0;
const classes = [
  Base,
  Derived,
  Failure,
  Old,
  Unused,
  Map,
  Error,
  Base.bind(),
  Object.assign(Old.bind(), { prototype: Base.prototype }),
  () => {},
  Object.setPrototypeOf(() => {}, Base),
  new Proxy(Base, {}),
  class {
    static [Symbol.hasInstance] = o => o === 1;
  },
  class {
    static get [Symbol.hasInstance]() {
      return void asked++;
    }
  },
];
const values = [new Base(), new Derived(), new Failure(), new Old(), new Map(), new Proxy(new Base(), {}), {}, 1, null];
const changes = [
  () => (Old.prototype = pick([{}, Base.prototype, Object.getPrototypeOf(values[3]), 1])),
  () => Object.defineProperty(Base, Symbol.hasInstance, { value: o => !o, configurable: true }),
  () => delete Base[Symbol.hasInstance],
  () => Object.setPrototypeOf(Derived, pick([Base, Function.prototype])),
];

for (let round = 0; round < 40; round++) {
  if (random(2)) step("others", pushOutMemos);
  if (round > 5) pick(changes)();
  for (const C of classes) for (const value of values) step("instanceof", () => [value instanceof C, asked]);
}
report();
