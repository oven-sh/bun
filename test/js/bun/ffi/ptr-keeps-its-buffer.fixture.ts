import { ptr, read } from "bun:ffi";

const collected = new Set<string>();
const registry = new FinalizationRegistry<string>(name => void collected.add(name));
const make = (name: string) => {
  const buffer = new Uint8Array(64).fill(0xab);
  registry.register(buffer, name);
  return buffer;
};
let beforeRead = () => {};

// In each, nothing in JavaScript uses the buffer after its address was taken.
const callers: Record<string, (name: string) => number> = {
  local(name) {
    const buffer = make(name);
    const address = ptr(buffer);
    beforeRead();
    return read.u8(address, 63);
  },
  temporary(name) {
    const address = ptr(make(name), 63);
    beforeRead();
    return read.u8(address);
  },
  twoInOneCall(name) {
    const addresses = [ptr(make(name)), ptr(make(name))];
    beforeRead();
    return read.u8(addresses[0], 63) & read.u8(addresses[1], 63);
  },
  callsOthers(name) {
    const address = ptr(make(name));
    for (let i = 0; i < 40; i++) inner(i);
    beforeRead();
    return read.u8(address, 63);
  },
  // The frame of the callee takes the place of this one's, and it is larger.
  tailCall(name) {
    return readLast(1, ptr(make(name)), 64, 0);
  },
};
function inner(i: number) {
  return ptr(new Uint8Array(8 + (i & 1)));
}
function readLast(_fd: number, address: number, length: number, _flags: number) {
  beforeRead();
  return read.u8(address, length - 1);
}

for (let i = 0; i < 2000; i++) {
  for (const name in callers) callers[name]("warmup");
}

for (const name in callers) {
  beforeRead = () => Bun.gc(true);
  const byte = callers[name](name);
  beforeRead = () => {};
  // Reports what that collection found, without another one.
  await new Promise(resolve => setImmediate(resolve));
  console.log(name, byte.toString(16), collected.has(name) ? "collected too early" : "kept");
}

// A loop that never goes back to the event loop does not keep the buffers of functions that have returned.
function mainLoop() {
  for (let i = 0; i < 20; i++) callers[i & 1 ? "local" : "temporary"]("in loop " + i);
  for (let i = 0; i < 5; i++) Bun.gc(true);
}
mainLoop();
await new Promise(resolve => setImmediate(resolve));
let released = 0;
for (let i = 0; i < 20; i++) released += Number(collected.has("in loop " + i));
// `bun build --compile --aot` puts `local` and `temporary` into the loop's function, which keeps the last buffer of each.
console.log("released in a loop:", released >= 18);
