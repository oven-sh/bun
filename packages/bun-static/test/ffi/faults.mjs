// Takes the steps that the arguments name. Calling sigaction() by its address is like calling a function that ends in a jump to it.
import { CFunction, dlopen } from "bun:ffi";
import { runInThisContext } from "node:vm";
import { LIBC } from "./common.mjs";

const { dlsym } = dlopen("libdl.so.2", { dlsym: { args: ["ptr", "cstring"], returns: "ptr" } }).symbols;
const { abort } = dlopen(LIBC, { abort: {} }).symbols;
const sigaction = CFunction({ args: ["i32", "ptr", "ptr"], ptr: dlsym(null, "sigaction") });

// Its function loads from the address that it gets.
const LOADS = "0061736d0100000001060160017f017f030201000503010001070501016600000a0901070020002802000b";
const [SIGSEGV, action, previous] = [11, Buffer.alloc(152), Buffer.alloc(152)];
action.writeBigUInt64LE(BigInt(abort.ptr));

const steps = {
  take: () => sigaction(SIGSEGV, action, previous),
  restore: () => sigaction(SIGSEGV, previous, null),
  start: () => new Bun.Transpiler(),
  trap: () => new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(LOADS, "hex"))).exports.f(1e6),
  // The section at the end makes it a module that the build has not seen.
  trapInEngine: () =>
    runInThisContext(
      `new WebAssembly.Instance(new WebAssembly.Module(Buffer.from("${LOADS}0002016${process.pid % 10}", "hex"))).exports.f(1e6)`,
    ),
};

for (const step of process.argv.slice(2))
  try {
    steps[step]();
  } catch (error) {
    console.log(error.name);
  }
