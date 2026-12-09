// BUN_JSC_alwaysUseSharedArrayBuffer=0 takes the global SharedArrayBuffer away, and the realm still makes the class when a shared memory of WebAssembly hands out its buffer.
// So the class is none that the realm lacks: what lies below it is read from the class that the realm made.
// Env: BUN_JSC_alwaysUseSharedArrayBuffer=0
function firstBytes(buffer: SharedArrayBuffer): number {
  let bytes = 0;
  for (let turn = 0; turn < 3; turn++) bytes += buffer.slice(0, 4).byteLength;
  return bytes;
}
const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
console.log(firstBytes(memory.buffer as unknown as SharedArrayBuffer), typeof SharedArrayBuffer);
