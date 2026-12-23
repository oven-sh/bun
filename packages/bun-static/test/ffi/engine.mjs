import { CFunction, CString, JSCallback, dlopen, linkSymbols, ptr, read, toArrayBuffer, toBuffer } from "bun:ffi";
import { runInThisContext } from "node:vm";
import { LIBC, TYPES, VALUES, outcome, through } from "./common.mjs";

const library = dlopen(LIBC, {
  qsort: { args: ["ptr", "usize", "usize", "function"] },
  calloc: { args: ["usize", "usize"], returns: "ptr" },
  strcpy: { args: ["ptr", "cstring"], returns: "cstring" },
  signal: { args: ["i32", "function"] },
  raise: { args: ["i32"] },
});
const libc = library.symbols;
const COMPARISON = { args: ["ptr", "ptr"], returns: "i32" };

function sorted(callback, qsort = libc.qsort) {
  const numbers = Int32Array.from({ length: 40 }, (_, n) => (n * 7919) % 1009);
  return outcome(() => (qsort(numbers, numbers.length, 4, callback), numbers.join(" ")));
}

const [SIGPIPE, SIGTERM] = [13, 15];
const handler = new JSCallback(number => console.log("signal", number), { args: ["i32"] });
for (const number of [SIGPIPE, SIGTERM]) libc.signal(number, handler);

// The engine starts below native frames, and uses all of its stack there.
let depth;
const difference = (a, b) => read.i32(a) - read.i32(b);
const overflow = () => runInThisContext("(function f() { try { return f() + 1 } catch { return 0 } })()");
const startsEngine = through(() => (depth ??= overflow()), {});
const start = () =>
  console.log(sorted(new JSCallback((a, b) => (startsEngine(), difference(a, b)), COMPARISON)), depth > 100);
await (process.argv[2] === "late" ? new Promise(resolve => setTimeout(() => resolve(start()))) : start());
for (const number of [SIGPIPE, SIGTERM]) libc.raise(number);

const real = runInThisContext('process.getBuiltinModule("bun:" + "ffi")');
const realSort = real.CFunction({ ptr: libc.qsort.ptr, args: ["ptr", "usize", "usize", "function"] });
let calls = 0;
const comparisons = [
  difference,
  (a, b) => (calls++ % 50 || sorted(new JSCallback(difference, COMPARISON)), real.read.i32(b) - read.i32(a)),
  (a, b) => (calls++ % 50 || sorted(new real.JSCallback(difference, COMPARISON), realSort), difference(a, b)),
  () => {
    throw new TypeError("ours");
  },
  through(difference, COMPARISON),
  real.CFunction({ ...COMPARISON, ptr: new JSCallback(difference, COMPARISON).ptr }),
  runInThisContext("read => (a, b) => read.i32(a) - read.i32(b)")(real.read),
  runInThisContext("() => { throw new RangeError('theirs') }"),
  runInThisContext("n => () => (n++ || queueMicrotask(() => console.log('their job')), 1)")(0),
  runInThisContext("f => () => { try { f() } catch { return 1 } }")(
    real.CFunction({
      ptr: new JSCallback(() => {
        throw 1;
      }, {}).ptr,
    }),
  ),
];
for (const compare of comparisons)
  for (const Callback of [real.JSCallback, JSCallback])
    for (const qsort of [libc.qsort, realSort]) console.log(sorted(new Callback(compare, COMPARISON), qsort));
queueMicrotask(() => console.log("our job"));
await 0;

// Each is the other's witness for where arguments go.
let seed = 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
for (let count = 0; count < 99; count++) {
  const types = [TYPES, ["f32", "f64", "i16"], ["f64"]][count % 3];
  const signature = {
    args: Array.from({ length: count / 3 }, () => types[below(types.length)]),
    returns: types[below(types.length)],
  };
  const args = signature.args.map(() => below(2000) / 4 - 100);
  for (const [Caller, Callee] of [
    [CFunction, real.JSCallback],
    [real.CFunction, JSCallback],
  ]) {
    const callee = new Callee((...all) => (console.log(outcome(() => all)), -2.5), signature);
    console.log(
      outcome(() => Caller({ ...signature, ptr: callee.ptr })(...args)),
      callee instanceof JSCallback,
    );
    JSCallback.prototype.close.call(callee);
  }
}

const many = Array.from({ length: 1100 }, (_, n) => new JSCallback(() => n, { returns: "i32" }));
console.log(
  many.every((callback, n) => CFunction({ ptr: callback.ptr, returns: "i32" })() === n),
  sorted(many.at(-1)),
);
console.log(many.every(callback => (callback.close(), callback.ptr === null)));

const memory = libc.calloc(16, 1);
const [whole, bytes] = [toArrayBuffer(memory, 0, 16), toBuffer(memory, 2, 8)];
for (const view of [whole, bytes, new Uint8Array(whole, 4), new DataView(whole, 6)])
  console.log(ptr(view) - memory, libc.strcpy(view, "abc"), new CString(memory), bytes.toString("hex"));
console.log(
  through(
    (at, size) => at - memory + size,
    { args: ["buffer", "buffer_length"], returns: "i32" },
    { args: ["ptr", "i32"], returns: "i32" },
  )(bytes, bytes),
);
const own = new Uint8Array([1, 2, 3]);
toBuffer(ptr(own), 1, 2).fill(9);
console.log(own, library, libc.qsort, handler);
for (const view of [
  new Float16Array(4),
  new ArrayBuffer(4, { maxByteLength: 8 }),
  new SharedArrayBuffer(4),
  new Int32Array(new SharedArrayBuffer(4)),
])
  console.log(libc.strcpy(view, "ab"), read.u8(ptr(view, 1)));

const isNoAddress = x => !(typeof x === "number" || typeof x === "bigint") || x == 0;
for (const x of VALUES.filter(isNoAddress))
  console.log(
    outcome(() => read.u8(x)),
    outcome(() => read.u8(memory, x)),
    outcome(() => new CString(x)),
  );
for (const x of [undefined, 1, "", new Uint8Array(0)]) console.log(outcome(() => ptr(x)));
console.log(
  outcome(() => ptr(own, 4)),
  outcome(() => ptr(own, "1")),
  ptr(own, -1) - ptr(own),
  outcome(() => CString(memory, 0, 0)),
);
// prettier-ignore
for (const signature of [
  undefined, 1, { args: 1 }, { args: undefined }, { args: [null] }, { args: [,] }, { args: ["no"] }, { args: [20] }, { args: [1.5] }, { args: ["void"] },
  { args: ["napi_env"] }, { args: [Object("i32")] }, { args: Array(33).fill(1) }, { returns: "buffer" }, { returns: false }, { returns: 99 }, { ptr: 0n },
])
  for (const make of [s => dlopen(LIBC, { abs: s }), s => linkSymbols({ abs: s }), CFunction, s => new JSCallback(() => {}, s)])
    console.log(outcome(() => typeof make(signature)));
for (const args of [[], [""], ["", { abs: {} }], [LIBC], [LIBC, {}]]) console.log(outcome(() => dlopen(...args)));
console.log(
  outcome(() => new JSCallback(1, {})),
  outcome(() => new JSCallback(() => {}, { args: ["buffer_length"] })),
);
