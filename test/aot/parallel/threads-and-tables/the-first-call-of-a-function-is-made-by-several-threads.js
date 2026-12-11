// The first call of a host function, of a getter and of a class with private names fills words that all threads read.
// Env: BUN_JSC_useJSThreads=1
const hostFunctions = [Math, Number, Reflect, Date.prototype, DataView.prototype, String.prototype].flatMap(holder =>
  Object.values(Object.getOwnPropertyDescriptors(holder))
    .map(({ value }) => value)
    .filter(value => typeof value === "function" && value !== Math.random && value !== Date),
);
const one = () => 1;
const getters = [
  () => () => one,
  index => () => (index < 0 ? null : one),
  () =>
    (
      held => () =>
        held
    )(() => 1),
];
const makeClass = () =>
  class extends Map {
    #first = 1;
    #second = 2;
    static sum(object) {
      return #second in object ? object.#first + object.#second : 0;
    }
  };
const subjects = hostFunctions.map((hostFunction, index) => ({
  hostFunction,
  object: Object.defineProperty({}, "method", { get: getters[index % getters.length](index) }),
  Class: makeClass(),
}));

function use({ hostFunction, object, Class }) {
  let result;
  try {
    result = hostFunction(2);
  } catch (error) {
    result = error.name;
  }
  return `${result} ${object.method()} ${Class.sum(new Class())} ${Class.sum(new Map())}`;
}

const arrivals = new Int32Array(new SharedArrayBuffer(4 * subjects.length));
function useAll() {
  return subjects.map((subject, index) => {
    Atomics.add(arrivals, index, 1);
    for (let spins = 0; spins < 5000 && Atomics.load(arrivals, index) < 3; spins++);
    return use(subject);
  });
}
const results = [0, 1, 2].map(() => new Thread(useAll)).map(thread => thread.join().join());
console.log(results.map(result => result === subjects.map(use).join()).join());
