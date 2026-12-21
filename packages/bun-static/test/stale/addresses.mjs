// In each caller, nothing uses a buffer after its address was taken.
import { ptr, read } from "bun:ffi";

const size = 500_000 * process.argv.length;
const make = (byte = 1) => new Uint8Array(size).fill(byte);
/** Sends enough for both heaps to be collected, and uses what was freed. */
function reuse() {
  for (let n = 0; n < 200; n++) ptr(make(7));
}
function check(...addresses) {
  reuse();
  return addresses.every(address => read.u8(address, 63) === 1);
}
const nested = depth => !depth || [ptr(make()), nested(depth - 1)].reduce((address, rest) => rest && check(address));
const addressOf = (bytes, depth = process.argv.length) => (depth ? addressOf(bytes, depth - 1) + 0 : ptr(bytes));
class Texture {
  pixels = make();
  address = ptr(this.pixels);
}
class Owner {
  constructor(bytes) {
    this.bytes = bytes;
    this.address = addressOf(bytes);
  }
}

const CALLERS = {
  local() {
    const [first, second] = [make(), make()];
    const addresses = [ptr(first), ptr(second, 8)];
    reuse();
    return read.u8(addresses[0]) === 1 && read.u8(addresses[1]) === 1;
  },
  tailCall: () => check(ptr(make()), ptr(make()), ptr(make())),
  kinds: () => check(ptr(make().buffer), ptr(new DataView(make().buffer)), ptr(Buffer.from("\x01".repeat(size)))),
  ofEngine: () => check(ptr(Bun.allocUnsafe(size).fill(1)), ptr(Bun.concatArrayBuffers([make()]))),
  method: () => check(Bun.FFI.ptr(make()), Bun.FFI.ptr(make())),
  indirect: () => check(ptr.call(null, make()), ptr.apply(null, [make()]), Reflect.apply(ptr, null, [make()])),
  recursion: () => nested(3),
  beforeLoop() {
    const first = ptr(make());
    let last = first;
    for (let n = 0; n < 100; n++) last = ptr(make());
    return check(first, last);
  },
  owner() {
    const [first, second] = [new Owner(make()), new Owner(make())];
    reuse();
    return read.u8(first.address) === 1 && read.u8(second.address) === 1;
  },
  async ownerAcrossAwait() {
    const texture = new Texture();
    await new Promise(resolve => setImmediate(resolve));
    reuse();
    return read.u8(texture.address) === 1;
  },
  async afterAwait() {
    await new Promise(resolve => setImmediate(resolve));
    return check(ptr(make()), ptr(make()));
  },
};

const [first, second] = [ptr(make()), ptr(make())];
// Other statements
console.log("module", check(first, second));
for (const name in CALLERS) console.log(name, await CALLERS[name]());
