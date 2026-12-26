import { note, pick, random, report } from "./common.js";

const FIELDS = {
  enumerable: [true, false, 1, undefined],
  writable: [true, false, ""],
  configurable: [true, true, false, null],
  value: [1, undefined],
  get: [() => 2, undefined, 3],
  set: [() => {}, undefined],
};
const NAMES = Object.keys(FIELDS);
function descriptor() {
  const d = pick([
    () => ({}),
    () => ({}),
    () => ({}),
    () => ({ other: 1 }),
    () => Object.create(null),
    () => Object.create({ enumerable: true }),
    () => ({
      get writable() {
        return !random(2);
      },
    }),
  ])();
  for (let n = random(4); n--;) {
    const name = pick(NAMES);
    Reflect.set(d, name, pick(FIELDS[name]));
  }
  return d;
}
const KEYS = ["alpha", "beta", "name", "prototype", "lastIndex", "value", "3"];
for (let round = 0; round < 20000; round++) {
  const o = pick([
    () => ({}),
    () => ({ alpha: 1, beta: 2 }),
    () => function () {},
    () => Object.seal({ alpha: 1 }),
    () => [],
  ])();
  const inherited = !random(40) && pick(NAMES);
  if (inherited) Object.prototype[inherited] = FIELDS[inherited][0];
  note(() => Object.defineProperty(o, pick(KEYS), descriptor()));
  note(() => Object.defineProperties(o, { [pick(KEYS)]: descriptor(), [pick(KEYS)]: random(9) ? descriptor() : o }));
  if (inherited) delete Object.prototype[inherited];
  for (const key of KEYS) for (const name of NAMES) note(() => Object.getOwnPropertyDescriptor(o, key)?.[name]);
  note(() => Reflect.ownKeys(o).sort().join());
  if (Object.getPrototypeOf(o) === Object.prototype)
    note(() => JSON.stringify([Reflect.ownKeys(o), Object.getOwnPropertyDescriptors({ ...o })]));
  if (round % 500 === 0) report(round);
}
console.log(Object.defineProperties(/a/g, { lastIndex: { value: 1 } }).exec("aa").index);
