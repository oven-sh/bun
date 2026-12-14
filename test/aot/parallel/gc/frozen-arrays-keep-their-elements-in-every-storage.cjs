// Env of the executable: BUN_JSC_collectContinuously=1
"use strict";
const makers = {
  int32: () => [1, 2, 3],
  double: () => [0.5, 1.5, -0],
  objects: () => [{ tag: 1 }, { tag: 2 }],
  mixed: () => ["a", null, undefined, 4],
  int32Hole: () => [1, , 3],
  doubleHole: () => [0.5, , 2.5],
  objectsHole: () => [{ tag: 1 }, , { tag: 3 }],
  empty: () => [],
  grown: () => {
    const array = [];
    for (let i = 0; i < 100; i++) array.push({ tag: i });
    return array;
  },
  copied: () => Array.from({ length: 40 }, (_, i) => i / 2),
};
const uses = {
  named: array => {
    array.name = 1;
  },
  element: array => {
    array[0] = 9;
  },
  beyond: array => {
    array[array.length] = 9;
  },
  length: array => {
    array.length = 0;
  },
  pop: array => array.pop(),
  push: array => array.push(1),
  shift: array => array.shift(),
  defined: array => Object.defineProperty(array, "0", { value: 5 }),
  prototype: array => Object.setPrototypeOf(array, null),
  samePrototype: array => Object.setPrototypeOf(array, Array.prototype),
  inherited: array => Object.create(array)[1],
  inherits: array => {
    const child = {};
    Object.setPrototypeOf(child, array);
    return child.length;
  },
  sorted: array => array.sort(),
  filled: array => array.fill(0),
};
const shown = value =>
  Object.is(value, -0) ? "-0" : typeof value === "object" && value ? "tag" + value.tag : String(value);
let digest = 0;
for (let round = 0; round < 60; round++) {
  for (const [makerName, make] of Object.entries(makers)) {
    for (const [useName, use] of Object.entries(uses)) {
      const array = Object.freeze(make());
      let outcome;
      try {
        outcome = "returned " + shown(use(array));
      } catch (error) {
        outcome = error.constructor.name;
      }
      const elements = [];
      for (let i = 0; i < array.length; i++)
        elements.push(i in array || Object.hasOwn(array, i) ? shown(array[i]) : "hole");
      const descriptor = Object.getOwnPropertyDescriptor(array, "0");
      const line = [
        makerName,
        useName,
        outcome,
        elements.length > 8 ? elements.length + ":" + elements.slice(-2) : elements.join(),
        Object.isFrozen(array),
        descriptor ? [descriptor.writable, descriptor.configurable, descriptor.enumerable].join() : "none",
        Object.keys(array).length,
      ].join(" ");
      if (!round) console.log(line);
      for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
    }
  }
}
console.log(digest);
