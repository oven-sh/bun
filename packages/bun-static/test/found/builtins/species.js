// These methods ask for the species after they have run the program's code, which may have changed it.

import { check, one, step } from "./support.js";

class Bytes extends Uint8Array {
  constructor(...args) {
    super(...args);
    step(args.map(x => (typeof x === "object" ? "object" : x)).join());
  }
}
const ofLength = length => ({
  [Symbol.species]: function () {
    return new Float64Array(length).fill(7);
  },
});
const changes = {
  nothing() {},
  "an array as prototype": view => Object.setPrototypeOf(view, [1]),
  "no prototype": view => Object.setPrototypeOf(view, null),
  "a subclass": view => Object.setPrototypeOf(view, Bytes.prototype),
  "no constructor": view => (view.constructor = undefined),
  "a number as constructor": view => (view.constructor = 1),
  "no species": view => (view.constructor = Object),
  "a short result": view => (view.constructor = ofLength(0)),
  "a long result": view => (view.constructor = ofLength(4)),
};
const shown = out => `${Object.prototype.toString.call(out)} ${out.constructor?.name} ${[].join.call(out)}`;
for (const [name, change] of Object.entries(changes)) {
  for (const view of [Uint8Array.of(3, one, 2), Float32Array.of(3.5, one, 2), Buffer.from([3, one, 2])])
    check(`filter, ${name}`, () => shown(view.filter(x => (x === 2 && change(view), x > 1))));
  for (const view of [Uint8Array.of(3, one, 2), Float32Array.of(3.5, one, 2)])
    check(`subarray, ${name}`, () => shown(view.subarray({ valueOf: () => (change(view), 1) })));
}
