// A stream of bytes does not get to take the memory of WebAssembly.

// It exports a memory "m", and a function "f" that loads from an address.
const bytes = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 6, 1, 96, 1, 127, 1, 127, 3, 2, 1, 0, 5, 3, 1, 0, 1, 7, 9, 2, 1, 109, 2, 0, 1, 102, 0,
  0, 10, 9, 1, 7, 0, 32, 0, 40, 2, 0, 11,
]);
const { m, f } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
new ReadableStream({
  type: "bytes",
  start(controller) {
    const view = new Uint8Array(m.buffer, 0, 8);
    for (let n = 1; n < 3; n++) {
      try {
        controller.enqueue(view);
      } catch {}
      view[0] = n;
      console.log(view.length, m.buffer.byteLength, f(0));
    }
  },
});
