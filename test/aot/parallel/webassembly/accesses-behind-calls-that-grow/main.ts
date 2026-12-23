// An access to linear memory behind a call that grew the memory: a call of the module, and a call of JavaScript. A memory without guard pages moves when it grows, so the code behind the call has to ask again where it lies and how long it is. And accesses at the end of a memory, of a shared one too, which faults between its size and its maximum. The same in functions that the baseline tier compiles.
// Under: --aot-small-wasm: without the access that traps, a load that nothing uses and a narrowed load passed the end of a memory with guard pages
// COUNTER in every build: WasmInstancesUsingImageCode = 9
// COUNTER in every build: WasmInstancesInterpreted = 0
// COUNTER in every build: WasmModulesFoundBeforeParsing = 3
/// <reference path="../wasm-files.d.ts" />
// Env of the executable: BUN_JSC_crashIfInterpreterIsUsed=1
import path from "./module.wasm";
import baselinePath from "./baseline.wasm";
import sharedPath from "./shared.wasm";

function outcomeOf(run: () => unknown): string {
  try {
    return String(run());
  } catch (error) {
    const kind = error instanceof WebAssembly.RuntimeError ? "WebAssembly.RuntimeError" : (error as Error).name;
    const message = (error as Error).message;
    const hint = message.indexOf(" (evaluating");
    return kind + ": " + (hint < 0 ? message : message.slice(0, hint));
  }
}
async function moduleAt(path: string) {
  return new WebAssembly.Module(new Uint8Array(await Bun.file(path).arrayBuffer()));
}

const page = 65536;
const module = await moduleAt(path);
const shared = await moduleAt(sharedPath);
const baseline = await moduleAt(baselinePath);

// What the import does at its next calls: the number of pages it grows the memory by, one entry a call.
function instanceOf(module: WebAssembly.Module, growth: number[] = []) {
  const calls: number[] = [];
  const instance = new WebAssembly.Instance(module, {
    env: {
      called(at: number) {
        calls.push(at);
        const pages = growth.shift() ?? 0;
        return pages ? (instance.exports.memory as WebAssembly.Memory).grow(pages) : 0;
      },
    },
  });
  return { e: instance.exports as any, calls };
}

{
  const { e } = instanceOf(module);
  console.log("ends", e.load(page - 4), outcomeOf(() => e.load(page - 3)), outcomeOf(() => e.load(page)), outcomeOf(() => e.load(-1)), outcomeOf(() => e.load(-4)));
  console.log("wide", e.load64(page - 8), outcomeOf(() => e.load64(page - 7)), outcomeOf(() => e.load64(0x7fffffff)), outcomeOf(() => e.load64(-8)));
  console.log("bytes", e.store8(page - 1, 255), outcomeOf(() => e.store8(page, 1)), e.load(page - 4));
  console.log("unused", e.touch(page - 4), outcomeOf(() => e.touch(page - 3)), outcomeOf(() => e.touch(page)), e.touchTwice(page - 9), outcomeOf(() => e.touchTwice(page - 8)), outcomeOf(() => e.touchTwice(-1)));
  console.log("far", outcomeOf(() => e.loadFar(0)), outcomeOf(() => e.loadFar(16)), outcomeOf(() => e.loadFar(-1)));
}
{
  const { e } = instanceOf(module);
  console.log("behind grow", outcomeOf(() => e.load(page)), e.storeBehindGrow(page, 7), e.storeBehindGrow(3 * page - 4, 9), outcomeOf(() => e.storeBehindGrow(4 * page, 1)), e.pages());
  for (let grown = e.pages(); grown < 8; grown++) e.storeBehindGrow(grown * page, grown);
  console.log("at the maximum", e.pages(), e.storeBehindGrow(8 * page - 4, 3), outcomeOf(() => e.storeBehindGrow(8 * page, 3)), e.load(5 * page));
}
{
  const { e, calls } = instanceOf(module, [0, 1, 0, 2]);
  console.log("behind call", outcomeOf(() => e.storeBehindCall(page, 5)), e.storeBehindCall(page, 5), e.storeBehindCall(page + 8, 6), e.storeBehindCall(4 * page - 4, 7), outcomeOf(() => e.storeBehindCall(4 * page, 8)));
  console.log("calls", calls.join(), e.pages());
}
{
  const { e } = instanceOf(module, [3, 0, 1]);
  console.log("around call", e.storeAroundCall(16, 11), e.load(16), e.storeAroundCall(page - 8, 12), outcomeOf(() => e.storeAroundCall(5 * page - 4, 13)), outcomeOf(() => e.load(5 * page - 4)), e.storeAroundCall(4 * page - 8, 14), e.pages());
}
{
  const { e, calls } = instanceOf(module, [0, 0, 0, 1, 0, 0, 2]);
  const memory = () => new Int32Array(e.memory.buffer);
  for (let at = 0; at < 64; at++) memory()[at] = at * 3 + 1;
  console.log("loop", e.sum(0, 12), calls.length, e.pages(), e.sum(8, 4), outcomeOf(() => e.sum(4 * page - 8, 3)), calls.length);
  let sum = 0;
  for (let i = 0; i < 20000; i++) sum = (sum + e.sum((i & 15) * 4, 5) + e.storeAroundCall((i & 1023) * 4 + 256, i)) | 0;
  console.log("many", sum, e.pages());
}
{
  const { e } = instanceOf(shared);
  console.log("shared ends", e.load(page - 4), outcomeOf(() => e.load(page - 3)), outcomeOf(() => e.load(page)), outcomeOf(() => e.atomicLoad(page)), outcomeOf(() => e.add(2 * page, 1)), outcomeOf(() => e.store(4 * page - 4, 1)), outcomeOf(() => e.load(4 * page)));
  console.log("shared behind grow", e.storeBehindGrow(page, 21), e.atomicLoad(page), e.add(page, 4), outcomeOf(() => e.load(2 * page)), e.storeBehindGrow(3 * page - 4, 22), e.storeBehindGrow(4 * page - 4, 23), outcomeOf(() => e.storeBehindGrow(4 * page, 24)), e.pages());
}
{
  const { e, calls } = instanceOf(shared, [0, 2]);
  console.log("shared behind call", outcomeOf(() => e.storeBehindCall(page, 5)), e.storeBehindCall(3 * page - 4, 6), outcomeOf(() => e.storeBehindCall(3 * page, 7)), calls.join(), e.pages());
}
{
  const { e } = instanceOf(baseline);
  console.log("baseline ends", e.touch(page - 4), outcomeOf(() => e.touch(page - 3)), outcomeOf(() => e.touch(-1)), e.loadWide(page - 16), outcomeOf(() => e.loadWide(page - 15)), outcomeOf(() => e.loadWide(page)), e.storeWide(page - 16, 5n), outcomeOf(() => e.storeWide(page - 8, 6n)), e.loadWide(page - 16));
  console.log("baseline throws", e.throwBehindStore(page - 1, 77), outcomeOf(() => e.throwBehindStore(page, 78)));
}
{
  const { e, calls } = instanceOf(baseline, [0, 1, 0, 2]);
  console.log("baseline behind call", outcomeOf(() => e.storeBehindCall(page, 5)), e.storeBehindCall(page, 5), e.storeBehindCall(page + 8, 6), e.storeBehindCall(4 * page - 4, 7), outcomeOf(() => e.storeBehindCall(4 * page, 8)), calls.join(), e.pages());
}
