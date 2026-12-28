// Only "grow" detaches the memory of WebAssembly.
import { writeFile } from "node:fs/promises";

// It exports a memory "m", and a function "f" that loads from an address.
const bytes = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 6, 1, 96, 1, 127, 1, 127, 3, 2, 1, 0, 5, 3, 1, 0, 1, 7, 9, 2, 1, 109, 2, 0, 1, 102, 0,
  0, 10, 9, 1, 7, 0, 32, 0, 40, 2, 0, 11,
]);
const { m, f } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
let controller;
new ReadableStream({ type: "bytes", start: given => void (controller = given) });
function enqueue(view) {
  try {
    controller.enqueue(view);
  } catch {}
}
for (let n = 0; n < 3; n++) {
  const view = new Uint8Array(m.buffer, 0, 8);
  enqueue(view);
  await writeFile("/dev/null", view);
  await new Promise(setImmediate);
  enqueue(view);
  try {
    m.buffer.transfer();
  } catch (error) {
    console.log(String(error));
  }
  view[0] = n + 1;
  console.log(view.length, f(0), m.grow(n), view.length, m.buffer.byteLength, f(0));
}
