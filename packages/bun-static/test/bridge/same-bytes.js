// Ever more buffers and views cross, and all have the bytes of one memory.
const memory = new WebAssembly.Memory({ initial: 16, maximum: 2048 });
let sum = 0;
for (let pages = 16; pages < 4096; pages++) {
  if (pages < 2048) memory.grow(1);
  sum += new DataView(memory.buffer).byteLength + Bun.indexOfLine(new Uint8Array(memory.buffer, 0, 16));
}
console.log(sum);
