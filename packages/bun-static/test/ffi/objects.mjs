import * as ffi from "bun:ffi";
import { LIBC, outcome } from "./common.mjs";

const { CFunction, CString, JSCallback, dlopen, linkSymbols, ptr, read, toBuffer, toArrayBuffer } = ffi;

function describe(o) {
  for (const key of Reflect.ownKeys(o)) {
    const { value, get, set, ...flags } = Object.getOwnPropertyDescriptor(o, key);
    const shown = typeof value === "function" ? [value.name, value.length] : key === "ptr" ? typeof value : value;
    console.log(String(key), `${shown}`, !!get, !!set, JSON.stringify(flags));
  }
}

const library = dlopen(LIBC, {
  abs: { args: ["i32"], returns: "int" },
  getpid: { returns: 5 },
  "": 0,
  sync: { returns: "" },
});
const { abs, getpid } = library.symbols;
const callback = new JSCallback(() => 7, { returns: "i32" });
const linked = linkSymbols({
  b: { ptr: abs.ptr, args: ["i8"], returns: 0 },
  1: { ptr: BigInt(callback.ptr), returns: "u8" },
});
const single = new CFunction({ ptr: abs.ptr, args: ["i32"], returns: "i32" });
console.log(Object.keys(ffi).join(), ffi.suffix, JSON.stringify(ffi.FFIType), getpid() === process.pid);
for (const o of [
  library,
  library.__proto__,
  library.symbols,
  linked,
  linked.symbols,
  abs,
  single,
  callback,
  read,
  ptr,
  CString,
  toBuffer,
  toArrayBuffer,
])
  describe(o);
console.log(
  `${abs} ${ptr} ${CString} ${library}`,
  abs.native === abs,
  +callback === callback.ptr,
  callback instanceof JSCallback,
);
console.log(
  abs(-1),
  abs.call(0, -2),
  abs.apply(0, [-3]),
  abs.bind(0, -4)(),
  [-5].map(abs),
  linked.symbols.b(-6),
  linked.symbols[1](),
  single(-8),
);
console.log(library.close(), library.close(), linked.close(), single.close(), abs(-9));
console.log(callback.close(), callback.close(), callback.ptr, +callback);
describe(callback);
console.log(outcome(() => CFunction({ ptr: abs.ptr, args: ["callback"] })(callback)));

class Named extends JSCallback {
  name = "own";
}
{
  using named = new Named(() => {}, { threadsafe: 1 });
  console.log(named.name, named.threadsafe, named instanceof Named, callback instanceof Named);
}

for (const name of ["libnothing.so", "./no/../thing.so", "/dev/null", LIBC])
  try {
    dlopen(name, { abs: {}, nothing: {} });
  } catch (error) {
    console.log(`${error}`, error.code, JSON.stringify(Object.entries(error)));
  }

const logged = values =>
  Object.defineProperties(
    {},
    Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, { enumerable: true, get: () => (console.log(key), value) }]),
    ),
  );
dlopen(
  LIBC,
  logged({ abs: logged({ ptr: 0, returns: "i32", threadsafe: false, args: [] }), labs: logged({ args: [] }) }),
);
console.log(dlopen(LIBC, { getpid: { __proto__: { args: ["i32"], returns: "bool" } } }).symbols.getpid.length);
