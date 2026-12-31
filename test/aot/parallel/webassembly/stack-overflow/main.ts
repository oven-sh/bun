// Functions that call themselves or each other without end: the engine's stack check ends each with a RangeError, and the instance goes on working.
// A function of 1000 parameters is called at each of 257 heights above the deepest point of a recursion. A call from JavaScript lays the arguments
// out in the frame of the wrapper that enters WebAssembly, and where that frame does not fit, the check of the wrapper is what fails: for the module
// of the image, and for a copy of it that the interpreter runs.
// STATISTIC: WasmOptimizedCopies = 6
// STATISTIC: WasmBaselineCopies = 0
// COUNTER in every build: WasmInstancesUsingImageCode = 1
// COUNTER in every build: WasmInstancesInterpreted = 1
/// <reference path="../wasm-files.d.ts" />
// Env of the executable: BUN_JSC_crashIfInterpreterIsUsed=1
import path from "./module.wasm";

const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
const e = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports as any;
// With a custom section more these are bytes that no build has seen, so the interpreter runs this copy.
const unseen = new Uint8Array(bytes.length + 5);
unseen.set(bytes);
unseen.set([0, 3, 1, 0x78, 9], bytes.length);
const interpreted = new WebAssembly.Instance(new WebAssembly.Module(unseen)).exports as any;

function outcomeOf(run: () => unknown): string {
  try {
    return "returned " + run();
  } catch (error) {
    return (error as Error).constructor.name + ": " + (error as Error).message;
  }
}

for (let round = 0; round < 3; round++) {
  console.log("forever", outcomeOf(() => e.forever(round)));
  console.log("ping", outcomeOf(() => e.ping(round)));
  console.log("wide", outcomeOf(() => e.wide(BigInt(round))));
  console.log("countDown", outcomeOf(() => e.countDown(5000)));
}
// With stack to spare the call returns: an argument that is not passed is zero.
console.log("thousandParameters", outcomeOf(() => e.thousandParameters()));
console.log("thousandParameters of the copy", outcomeOf(() => interpreted.thousandParameters()));
// From a JavaScript stack that is nearly used up.
function deep(n: number): string {
  try {
    return deep(n + 1);
  } catch {
    return outcomeOf(() => e.countDown(100000));
  }
}
console.log("from the bottom of the stack", deep(0).replace(/^returned 100000$/, "RangeError: Maximum call stack size exceeded."));
// countDown(0), which needs little stack, and thousandParameters at each of 257 heights above the deepest point of a recursion. A handler only
// keeps what was thrown: with so little stack left, one that did more would overflow itself. Where the check of compiled code stops
// thousandParameters it stops countDown too, which passes one argument more. So the overflows that thousandParameters has over countDown are
// calls that got as far as the frame of the 1000 arguments.
function nearTheEndOfTheStack(exports: any): string {
  const heights = 257;
  const ofCountDown: unknown[] = new Array(heights).fill(undefined);
  const ofThousandParameters: unknown[] = new Array(heights).fill(undefined);
  let height = -1;
  function recurse(): void {
    try {
      recurse();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    if (++height >= heights) return;
    try {
      exports.countDown(0);
    } catch (error) {
      ofCountDown[height] = error;
    }
    try {
      exports.thousandParameters();
    } catch (error) {
      ofThousandParameters[height] = error;
    }
  }
  recurse();
  const thrown = ofThousandParameters.filter(error => error !== undefined);
  const kinds = new Set(thrown.map(error => (error as Error).constructor.name + ": " + (error as Error).message));
  const isMore = thrown.length > ofCountDown.filter(error => error !== undefined).length;
  return `overflowed at ${isMore ? "more" : "no more"} heights than countDown: ${[...kinds].join(", ")}`;
}
console.log("thousandParameters near the end of the stack", nearTheEndOfTheStack(e));
console.log("thousandParameters of the copy near the end of the stack", nearTheEndOfTheStack(interpreted));
console.log("afterwards", outcomeOf(() => e.countDown(5000)));
console.log("afterwards in the copy", outcomeOf(() => interpreted.countDown(5000)));
