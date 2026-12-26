// With "quick", no more functions of the prelude may run than with "idle".

const word = process.argv[2];
const [record, list, set] = [{ word, 1: 2 }, [[2], [1]], new Set([word])];
const { isPrototypeOf, propertyIsEnumerable, toString } = Object.prototype;
Symbol.for(word);

const OPERATIONS = [
  () => Symbol.for(word),
  () => [isPrototypeOf.call(record, list), propertyIsEnumerable.call(record, word), toString.call(set)],
  () => [Object.getOwnPropertyNames({ word }), Object.getOwnPropertySymbols({ word }), Reflect.ownKeys({ word })],
  () => [Object.getOwnPropertyDescriptor(record, "word"), Object.getOwnPropertyDescriptors({ word })],
  () => [Object.values(record), Object.entries(record)],
  () => Object.isFrozen(Object.freeze(Object.setPrototypeOf({ word }, null))),
  () => [Reflect.get(record, word), Reflect.has(record, word), Reflect.set({}, word, 1)],
  () => new Proxy(record, { get: Reflect.get }).word,
  () => [(new Proxy({}, { set: Reflect.set }).word = 1), word in new Proxy(record, { has: Reflect.has })],
  () => [Object(1), new String(word)],
  () => [list.toSorted((a, b) => b[0] - a[0]), list.sort((a, b) => a[0] - b[0])],
  () => [[1, 2].fill(3).join(), list.reduceRight(a => a), list.splice(0, 1, 1, 2, 3), list.concat(1, 2, 3)],
  () => [set.union(set), set.intersection(set), set.difference(set), set.isSubsetOf(set)],
  () => (({ [word]: first, ...rest }) => rest)({ word }),
];
for (let n = 0; n < OPERATIONS.length; n++) if (word === "quick") OPERATIONS[n]();
if (word === "slow") Reflect.ownKeys(new Proxy(record, {}));
