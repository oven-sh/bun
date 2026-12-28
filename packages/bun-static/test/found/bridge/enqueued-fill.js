// Short ranges are filled 16 bytes at a time, and none of those may land outside, or in a chunk that has been enqueued.
function sumOf(make, value) {
  let sum = 0;
  for (let count = 0; count < 530; count += count < 140 || count > 500 ? 1 : 29)
    for (let start = 0; start < 3; start++) {
      const all = make(count + 40);
      all.subarray(17).fill(value, start, start + count);
      for (const byte of new Uint8Array(all.buffer)) sum = (sum * 31 + byte) | 0;
    }
  return sum;
}
setTimeout(async () => {
  for (const value of [-2, 0x12345678, 1.1, -0])
    console.log(
      sumOf(n => new Int8Array(n), value),
      sumOf(n => new Uint8ClampedArray(n), value),
      sumOf(n => new Int16Array(n), value),
      sumOf(n => new Uint32Array(n), value),
      sumOf(n => new Float32Array(n), value),
      sumOf(n => new Float64Array(n), value),
    );
  const stream = new ReadableStream({
    type: "bytes",
    start(controller) {
      const chunk = new Uint8Array(20).fill(1);
      try {
        chunk.fill(2, 0, { valueOf: () => (controller.enqueue(chunk), 20) });
      } catch (error) {
        console.log(error.name);
      }
    },
  });
  console.log((await stream.getReader().read()).value.join(""));
});
