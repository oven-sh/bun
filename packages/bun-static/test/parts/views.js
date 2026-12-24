import { types } from "node:util";

const show = (...fs) => {
  for (const f of fs)
    try {
      console.log(f());
    } catch (error) {
      console.log(`${error}`);
    }
};
const VALUES = [3n, -1n, 0n, 2n ** 63n, 2n ** 63n - 1n, 2n ** 32n, -(2n ** 32n), 2n ** 64n + 5n, -(2n ** 70n) - 2n, 3n];
const TypedArray = Object.getPrototypeOf(Int8Array);

function detaching(C) {
  const detach = a => a.buffer.detached || a.buffer.transfer();
  for (const f of [
    a => a.buffer === (detach(a), a.buffer),
    a => (detach(a), [a.length, a.byteLength, a.byteOffset]),
    a => (detach(Object.preventExtensions(a)), [0 in a, Object.keys(a)]),
    a => a.filter(() => detach(a)),
    a => {
      for (const x of a) console.log(x, !!detach(a));
    },
  ])
    show(() => f(new C(VALUES)));
}

function withBuiltins(C) {
  const [a, long] = [new C(VALUES), new C(99).fill(5n).fill(-1n, 40, 60).fill(0n, 50, 52)];
  console.log(
    long.indexOf(0n),
    long.lastIndexOf(0n),
    long.indexOf(long[40]),
    long.reverse().indexOf(0n),
    new C().join("-"),
  );
  console.log(types.isProxy(a), crypto.getRandomValues(long) === long, new Set(long).size);
  for (const name of ["load", "store", "add", "sub", "and", "or", "xor", "exchange", "compareExchange"])
    console.log(name, Atomics[name](a, 1, 2n ** 64n - 6n, 9n), Atomics[name](a, 1, -6n, 8n), a[1]);
  show(() => Object.assign(new Uint8Array(8), { constructor: { [Symbol.species]: C } }).subarray(0, 1));
}

function usual(C) {
  (detaching(C), withBuiltins(C));
  const a = () => new C(VALUES);
  console.log(new C(), new C(2), a(), new C(a()), C.of(1n, "2", true), C.from([1, 2], BigInt), C.from(new Set([4n])));
  // prettier-ignore
  const calls = {
    subarray: [[], [2], [-3, -1], [4, 2], [1.5, NaN], [-Infinity, Infinity]], slice: [[], [2], [-3, -1], [0.5, 99]],
    set: [[[7n, "8"]], [new BigInt64Array([-2n]), 9], [[], 10]], fill: [[0n], [-5n, 1, -2], [1n, 20]], copyWithin: [[0, 5], [2, 0, -3]],
    at: [[0], [-1], [10], [-11]], with: [[1, 9n], [-10, -9n]], join: [[], ["-"], [""], ["$&"], [null]], toString: [[]], reverse: [[]], toReversed: [[]],
    indexOf: [[3n], [3n, 1], [3n, -1], [3], [-1n], [2n ** 64n - 1n], [2n ** 64n + 3n]], includes: [[0n], [undefined]], lastIndexOf: [[3n], [77n], [0n], [3n, 8], [3n, -10], [3n, -11], [3n, 1e30]],
    sort: [[], [(x, y) => (x < y) - (x > y)]], toSorted: [[]], map: [[(x, n) => x * BigInt(n)]], filter: [[x => x > 2n]],
    forEach: [[(x, n, all) => void (all[n] = -x)]], some: [[x => x === 5n], [() => 0]], every: [[x => x], [() => 1]],
    find: [[x => x > 3n], [() => 0]], findIndex: [[x => !x]], findLast: [[x => x > 3n]], findLastIndex: [[() => 0]],
    reduce: [[(x, y) => x - y], [(x, y, n) => x + n, 0]], reduceRight: [[(x, y) => x - y]],
  };
  for (const name in calls)
    for (const args of calls[name]) {
      const view = a();
      const result = view[name](...args);
      console.log(
        name,
        result,
        result === view,
        result?.buffer === view.buffer,
        view,
        view[name] === TypedArray.prototype[name],
      );
    }
  const part = new C(a().buffer, 16, 3);
  console.log([...part], [...part.keys()], [...part.entries()], Array.from(part), Object.entries(part), { ...part });
  for (const key of ["length", "byteLength", "byteOffset", Symbol.toStringTag])
    console.log(part[key], Object.getOwnPropertyDescriptor(TypedArray.prototype, key).get.call(part));
  for (const key of [0, 2, 3, -1, -0, 1.5, "1", "-0", "01", 2 ** 32, NaN])
    console.log(key in part, part[key], (part[key] = 6n), part[key], Reflect.deleteProperty(part, key));
  console.log(
    Reflect.defineProperty(part, 0, { value: 4n }),
    Reflect.defineProperty(part, 0, { writable: false }),
    part[0],
  );
  console.log(Object.defineProperty(a(), "length", { value: 1 }).length, Object.setPrototypeOf(a(), null).length);
  console.log(Object.keys(Object.preventExtensions(new C(2))), ArrayBuffer.isView(part), types["is" + C.name](part));
  const many = new C(5000);
  for (let n = 1; n < many.length; n++) many[n] = many[n - 1] * 6364136223846793005n + 1n;
  console.log(
    many.sort().every((x, n) => !n || many[n - 1] <= x),
    many[2500],
    many[7]++,
    (many[7] >>= 3n),
  );
  show(
    () => (part[0] = 1),
    () => (part[9] = undefined),
    () => new C([1]),
    () => new Uint8Array(part),
    () => new Uint8Array(9).set(part),
  );
}

function unusual(C) {
  const a = new C(VALUES);
  show(
    () => new C(-1),
    () => new C(new Uint8Array(1)),
    () => new C(new ArrayBuffer(3)),
    () => new C({ length: 1, 0: 1n }),
  );
  show(
    () => a.set([1n], 10),
    () => a.set(new Int8Array(1)),
    () => a.with(10, 1n),
    () => a.map(),
    () => a.sort(1),
    () => a.fill(1),
  );
  show(
    () => a.fill("4", "8") === a,
    () => a.slice("7"),
    () => new C().reduce(x => x),
    () => Buffer.from(a),
    () => a.toLocaleString(),
  );
  a[0] = 11n;
  show(
    () => a.at("0"),
    () => structuredClone(a),
    () => new C(new Float16Array()),
  );
  a.constructor = { [Symbol.species]: BigUint64Array };
  show(
    () => a.slice(0, 2),
    () => a.buffer.transfer().byteLength,
    () => [a.length, a[0], a.byteLength],
    () => a.join(),
    () => new C(a),
  );
}

function cyclic(C) {
  const cycles = [
    a => (a.m = a),
    a => (a[Symbol.for("m")] = [a]),
    a => ((a.m = new C(1)).m = a),
    a => Object.setPrototypeOf(a, Object.assign(new C(1), { m: a })),
    a => (a.buffer.m = a),
  ];
  const fresh = link => {
    const a = C.of(3n, 1n, 2n);
    return (link(a), a);
  };
  const methods = Object.getOwnPropertyNames(TypedArray.prototype).filter(
    key => key !== "constructor" && typeof new C()[key] === "function",
  );
  for (const link of cycles) {
    for (const key of methods.sort())
      for (const args of [[], ["1"], [x => x]])
        try {
          console.log(key, `${fresh(link)[key](...args)}`);
        } catch (error) {
          console.log(key, error.name);
        }
    show(
      () => structuredClone(fresh(link)),
      () => new Function("a", "/* bun:jsc */ return [a.m === a, a.m?.m === a]")(fresh(link)),
    );
  }
  const a = new C(1);
  console.log(Reflect.setPrototypeOf(a, a), Reflect.setPrototypeOf(a, Object.create(a)));
  const above = {};
  console.log(Reflect.setPrototypeOf(a, above), Reflect.setPrototypeOf(above, a));
}

console.log("start");
for (const C of [BigInt64Array, BigUint64Array]) (process.argv[2] ? unusual : usual)(C);
if (process.argv[2]) [BigInt64Array, BigUint64Array].forEach(cyclic);
const empty = new Float16Array();
console.log(empty, (empty[0] = 1.5), empty.length, types.isFloat16Array(empty), new SharedArrayBuffer().byteLength);
