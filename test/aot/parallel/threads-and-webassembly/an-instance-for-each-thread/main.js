// Compiled WebAssembly runs on the thread that made its instance, refuses the others, and stops for them in loops and recursions.
// COUNTER in every build: WasmInstancesInterpreted = 0
// Env: BUN_JSC_useJSThreads=1
import path from "./module.wasm";

const module = new WebAssembly.Module(await Bun.file(path).bytes());
const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
const cells = new Int32Array(memory.buffer);
const instantiate = (callback = () => 0) => new WebAssembly.Instance(module, { env: { memory, callback } }).exports;

function outcomeOf(run) {
  try {
    return run();
  } catch (error) {
    return error.name;
  }
}
function fail() {
  throw new RangeError();
}

const main = instantiate();
const ofThread = new Thread(() => {
  const own = instantiate(fail);
  for (const exports of [own, main, own]) {
    own.table.set(0, exports.answer);
    console.log(outcomeOf(exports.answer), outcomeOf(own.callIndirect));
  }
  console.log(outcomeOf(own.callBack), own.catches(), instantiate(Map.prototype.get).catches());
  console.log(instantiate(() => Thread.current.id).callBack() === Thread.current.id);
  return own;
}).join();
console.log(main.answer(), outcomeOf(ofThread.answer));

for (const name of ["loop", "tree"]) {
  cells.fill(0);
  const thread = new Thread(() => {
    const kept = [{ name }];
    return [instantiate()[name](60), kept[0].name];
  });
  while (!Atomics.load(cells, 1)) {}
  Bun.gc(true);
  console.log(new ArrayBuffer(8).transfer(4).byteLength);
  Atomics.store(cells, 0, 1);
  console.log(...thread.join());
}
