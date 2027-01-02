// A view of BigInts on a buffer is a proxy of the system library.
import { createHash, randomFillSync } from "node:crypto";
import { inspect, isDeepStrictEqual, types } from "node:util";
import { gzipSync } from "node:zlib";

const make = () => Object.assign(new BigInt64Array(new ArrayBuffer(12 * process.argv.length)), [3n, -1n, 2n]);
class Sub extends BigInt64Array {
  get first() {
    return this[0];
  }
  join() {
    return "sub";
  }
}
function check(use, name) {
  try {
    console.log(name, inspect(use(make())));
  } catch (error) {
    console.log(name, error.name);
  }
}
[
  v => Object.values(Object.preventExtensions(v)),
  v => Object.isExtensible(Object.preventExtensions(v)),
  v => (
    Object.preventExtensions(v),
    (v[0] = 9n),
    [v[0], 0 in v, Object.getOwnPropertyDescriptor(v, 0), { ...v }, Object.isSealed(v), Object.isFrozen(v)]
  ),
  v => Object.seal(v),
  v => Object.freeze(v),
  v => Object.isFrozen(Object.freeze(v.subarray(0, 0))),
  v => Reflect.deleteProperty(v, 0),
  v => Reflect.deleteProperty(v, 9),
  v => delete v[0],
  v => Object.defineProperty(v, 1, { value: 7n }),
  v => Object.keys(Object.defineProperty(v, 1, { value: 7n })),
  v => Reflect.defineProperty(v, 9, { value: 7n }),
  v => Reflect.defineProperty(v, 1, { get() {} }),
  v => ((v["-0"] = 1n), Object.keys(v)),
  v => ((v.name = "n"), [Object.keys(v), v.name]),
  v => ((v.fill = 1), v.fill),
  v => ((v.map = 1), v.map),
  v => ((v.toString = () => "own"), "" + v),
  v => (
    (v.toJSON = function () {
      return this.length;
    }),
    JSON.stringify(v)
  ),
  v =>
    Object.defineProperty(v, "first", {
      get() {
        return this[0];
      },
    }).first,
  v => (
    (Object.defineProperty(v, "first", {
      set(x) {
        this[0] = x;
      },
    }).first = 8n),
    v
  ),
  v => Object.defineProperty(v, "length", { value: 1 }).length,
  v => Object.setPrototypeOf(v, Sub.prototype).first,
  v => Object.setPrototypeOf(v, Sub.prototype).join(),
  v => Object.setPrototypeOf(v, Sub.prototype).constructor.name,
  v => Object.setPrototypeOf(v, null).length,
  v => new Sub(v.buffer).first,
  v => v.sort() === v,
  v => v.reverse() === v,
  v => v.sort(),
  v => v.map === v.map,
  v => v.map.name + v.map.length,
  v => v.join.call(make().subarray(1)),
  v => v.fill.call(new BigInt64Array(1), 1n),
  v => v.every((x, n, all) => all === v),
  v => BigInt64Array.prototype.join.call(v),
  v => Uint8Array.prototype.slice.call(v, 1),
  v => Array.prototype.slice.call(v),
  v => [...v],
  v => Array.from(v.entries()),
  v => v.map(x => x * 2n),
  v => v.slice(1),
  v => v.includes(3n),
  v => v.at(-1),
  v => v.set([1n, 2n], 1) ?? v,
  v => v.set(make(), 1),
  v => v.set(new Int32Array(1)),
  v => v.set(make().subarray(2), -0.5) ?? v,
  v => v.set(new BigUint64Array([5n])) ?? v,
  v => v.fill(1),
  v => v.fill("7", -2),
  v => v.fill(1n, 1, 1),
  v => v.fill(2n, null, NaN),
  v => v.copyWithin(0, 1),
  v => v.subarray(-2).byteOffset,
  v => v.subarray(1n),
  v => (v[0] = 1),
  v => ((v[0] = true), (v[1] = "5"), (v[9] = 1n), (v[-1] = 1n), (v[1.5] = 1n), v),
  v => ((v[2 ** 31] = 7n), (v[2 ** 32] = 7n), v),
  v => v[0]++,
  v => (v.length = 0),
  v => ArrayBuffer.isView(v),
  v => [types.isProxy(v), types.isTypedArray(v), types.isBigInt64Array(v), types.isArrayBufferView(v)],
  v => v instanceof BigInt64Array,
  v => Object.prototype.toString.call(v),
  v => v.BYTES_PER_ELEMENT,
  v => structuredClone(v),
  v => structuredClone({ a: v, b: v.buffer }).a,
  v => new BigUint64Array(v),
  v => BigInt64Array.from(v),
  v => new Uint8Array(v),
  v => Buffer.from(v),
  v => Buffer.byteLength(v),
  v => Buffer.copyBytesFrom(v, 1, 1),
  v => createHash("md5").update(v).digest("hex"),
  v => Bun.hash(v),
  v => new Blob([v]).size,
  v => new TextDecoder().decode(v).length,
  v => crypto.getRandomValues(v) === v,
  v => randomFillSync(v) === v,
  v => gzipSync(v).length,
  v => isDeepStrictEqual(v, make()),
  v => isDeepStrictEqual(v, new BigInt64Array([3n, -1n, 2n])),
  v => Bun.deepEquals(v, make().fill(0n)),
  v => Bun.inspect(v),
  v => Atomics.add(v, 0, 1n) + v[0],
  v => (v.buffer.transfer(), [v.length, v[0], v.byteLength, Object.keys(v)]),
  v => (o => ((o[0] = 9n), (o.x = 1), [v[0], Object.keys(o), v.x]))(Object.create(v)),
  v => Object.assign(v, [7n]),
  v => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? "" + x : x)),
  v => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), Symbol.toStringTag).get.call(v),
  v => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), "length").get.call(v),
  v => v.__proto__ === BigInt64Array.prototype,
  v => v.hasOwnProperty(0),
  v => new Set(v).size,
].forEach(check);
for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(Int8Array.prototype)).sort())
  for (const args of [[], [1, 5n], [2n], [1, 2], [x => x]])
    check(v => {
      const result = v[key](...args);
      return [result?.next ? [...result] : result, result === v, v];
    }, key);
