// BUN_JSC_useWasmMemoryToBufferAPIs=0 takes WebAssembly.Memory.prototype.toFixedLengthBuffer and toResizableBuffer away.
// Env: BUN_JSC_useWasmMemoryToBufferAPIs=0
const memory = new WebAssembly.Memory({ initial: 1, maximum: 2 });
try {
  console.log(typeof memory.toFixedLengthBuffer, memory.toFixedLengthBuffer().byteLength);
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
try {
  console.log(typeof memory.toResizableBuffer, memory.toResizableBuffer().byteLength);
} catch (error) {
  console.log(error.constructor.name + ": " + error.message);
}
console.log(
  "toFixedLengthBuffer" in memory,
  Object.hasOwn(WebAssembly.Memory.prototype, "toResizableBuffer"),
  memory.toFixedLengthBuffer?.(),
  memory.toResizableBuffer?.(),
);
console.log(memory.buffer.byteLength);
