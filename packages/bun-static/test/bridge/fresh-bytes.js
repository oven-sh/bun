// Each call passes the engine a new buffer, which is about as large as its heap.
import { ptr, read } from "bun:ffi";

function pass() {
  const bytes = new Uint8Array(1 << 20).fill(10);
  // The buffer whose address was taken last survives each collection.
  return process.argv[2] === "kept" ? read.u8(ptr(bytes)) : Bun.indexOfLine(bytes);
}
let sum = 0;
for (let n = 0; n < 1000; n++) sum += pass();
console.log(sum);
