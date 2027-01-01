// Prints the operations that leave the elements of a shared object to libc. Arguments: the preloaded bytewise-libc.so,
// and how many small objects come first.
import { dlopen } from "bun:ffi";
import { describe } from "bun:jsc";
import { serialize } from "node:v8";

const { watchRange } = dlopen(process.argv[2], {
  watchRange: { args: ["u64", "u64"], returns: "i32" },
}).symbols;
const [store, load] = [1, 2];
const count = (...values) => values.length;

// Other threads read elements while these hold the lock, so libc may not store.
const changes = {
  lengthDown: list => (list.length -= 4),
  lengthToHalf: list => (list.length = (list.length >> 1) + 1),
  lengthToZero: list => (list.length = 0),
  lengthUp: list => (list.length += 100),
  defineLength: list => Object.defineProperty(list, "length", { value: list.length - 4 }),
  pop: list => list.pop(),
  push: list => list.push(...list),
  refill: (list, value) => (list.pop(), list.pop(), list.pop(), list.push(...[value, value, value])),
  shift: list => list.shift(),
  unshift: (list, value) => (list.pop(), list.unshift(value)),
  unshiftTwo: (list, value) => (list.pop(), list.pop(), list.unshift(value, value)),
  spliceOut: list => list.splice(1, 3),
  spliceRest: list => list.splice(2),
  spliceIn: (list, value) => (list.pop(), list.pop(), list.splice(1, 0, value, value)),
  spliceOver: (list, value) => list.splice(1, 3, value, value, value),
  spliceOther: list => list.splice(1, 4, null),
  fill: (list, value) => list.fill(value),
  fillZero: list => list.fill(0),
  fillDouble: list => list.fill(0.5),
  fillNull: list => list.fill(null),
  copyDown: list => list.copyWithin(0, 1),
  copyUp: list => list.copyWithin(1, 0),
  reverse: list => list.reverse(),
  sort: list => list.sort(),
  sortNumbers: list => list.sort((a, b) => a - b),
  assign: list => Object.assign(list, list.toReversed()),
  addProperty: list => (list.extra = 1),
  freeze: list => Object.freeze(list),
  loopFills(list) {
    for (let i = 0; i < list.length; i++) list[i] = 0;
  },
  loopMoves(list) {
    for (let i = 1; i < list.length; i++) list[i - 1] = list[i];
  },
};

// Other threads overwrite elements while these share the lock, so libc may not load either.
const reads = {
  slice: list => list.slice(),
  slicePart: list => list.slice(1, -1),
  spread: list => [...list],
  spreadAmong: (list, value) => [value, ...list, ...list],
  rest: ([, ...rest]) => rest,
  from: list => Array.from(list),
  of: list => Array.of(...list),
  construct: list => new Array(...list),
  concat: list => list.concat(),
  concatValue: (list, value) => list.concat(value),
  concatOne: list => list.concat(list),
  concatTwo: list => [].concat(list, list),
  flat: list => list.flat(),
  flatInner: list => [list, list].flat(),
  flatMap: list => [0].flatMap(() => list),
  toReversed: list => list.toReversed(),
  toSorted: list => list.toSorted(),
  toSpliced: (list, value) => list.toSpliced(2, 1, value),
  with: (list, value) => list.with(1, value),
  map: list => list.map(value => value),
  filter: list => list.filter(() => true),
  join: list => list.join(),
  call: list => count(...list),
  apply: list => Reflect.apply(count, null, list),
  bind: list => count.bind.apply(count, list),
  pushTo: (list, value) => [value].push(...list),
  toArray: list => list.values().toArray(),
  set: list => new Set(list),
  view: list => new Float64Array(list),
  viewFrom: list => Float64Array.from(list),
  viewSet: list => new Float64Array(list.length).set(list),
  buffer: list => Buffer.from(list),
  loopCopies(list) {
    const copy = new Array(list.length);
    for (let i = 0; i < list.length; i++) copy[i] = list[i];
    return copy;
  },
};

const readsOfAnyObject = {
  spreadObject: object => ({ ...object }),
  restObject: ({ name, ...rest }) => rest,
  assignFrom: object => Object.assign({}, object),
  values: object => Object.values(object),
  entries: object => Object.entries(object),
  sliceObject: object => Array.prototype.slice.call(object),
  json: object => JSON.stringify(object),
  serialize: object => serialize(object),
  inspect: object => Bun.inspect(object),
};

const found = new Set();
const shared = { object: undefined, result: undefined };

function check(operations, forbidden, makeEmpty) {
  for (const [name, operation] of Object.entries(operations)) {
    for (const valueOf of [i => i, i => i + 0.5, i => String(i)]) {
      for (const length of [...Array(Number(process.argv[3] ?? 3)).fill(7), 40, 300]) {
        const object = (shared.object = makeEmpty());
        for (let i = 0; i < length; i++) object[i] = valueOf(length - i);
        // A compiled object has no butterfly.
        const elements = BigInt(/butterfly (0x[\da-f]+)/.exec(describe(object))?.[1] ?? 0);
        watchRange(elements, 8 * length);
        shared.result = operation(object, valueOf(1));
        if (watchRange(0, 0) & forbidden) found.add(name);
      }
    }
  }
}

new Thread(() => shared.object?.push(shared.result)).join();
const newList = () => JSON.parse("[0]");
// Growth rightly uses memcpy(), under the exclusive lock. That it is found shows that the watch works.
check({ control: changes.lengthUp }, load, newList);
check(changes, store, newList);
check({ ...reads, ...readsOfAnyObject }, store | load, newList);
for (const makeEmpty of [
  () => new Object(),
  () => Object.create(null),
  () => JSON.parse('{"length":7}'),
  () => ({ name: 0 }),
])
  check(readsOfAnyObject, store | load, makeEmpty);
console.log([...found].join());
