// Views, buffers and patterns in a clone.
const { buffer } = Uint8Array.from({ length: 16 }, (_, n) => n + process.argv.length);
const pattern = Object.assign(/a(b)/giu, { lastIndex: 2, extra: 1 });
const [alone, detached] = [Float64Array.of(1.5, NaN), new Int8Array(2)];
detached.buffer.transfer();
class Derived extends Uint16Array {}
const given = [
  [new Int16Array(buffer, 2, 3), new Uint8ClampedArray(buffer, 3), buffer, alone, alone, pattern, pattern],
  [Buffer.alloc(3, 7), new Derived([1]), Object.assign(new Int32Array(1), { extra: 1 }), new RegExp("/\n", "d")],
].flat();
const copy = structuredClone(given);
((copy[0][0] = -1), (copy[3][0] = 2));
console.log(given.slice(0, 5), copy, copy[0].byteOffset, copy[5].lastIndex, copy[5].extra, copy[5].exec("AB")[1]);
console.log(copy[0].buffer === copy[2], copy[1].buffer === copy[2], copy[3] === copy[4], copy[5] === copy[6]);
console.log(structuredClone([new Int8Array(0), new DataView(buffer, 12)]));
for (const x of [detached, detached.buffer])
  try {
    structuredClone([x]);
  } catch (error) {
    console.log(error.name);
  }
