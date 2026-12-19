// A buffer that is too large for the static heap is the engine's.
const size = 2 ** 29 + process.argv.length;
const joined = Buffer.concat([Buffer.from("ab"), Buffer.alloc(300, 1)], size);
console.log(joined.length, joined[1], joined[301], joined[302]);
const { buffer } = Uint8Array.of(1, 2);
console.log(new Uint8Array(buffer.transfer(size), 0, 3).join(), buffer.detached);

// Nothing is freed for good under --check, so copies of the list would fill the heap.
const many = Array(2 ** 21).fill(0);
let refusals = 0;
for (let n = 0; n < 200; n++)
  try {
    Reflect.apply((...args) => args.length, undefined, many);
  } catch {
    refusals++;
  }
console.log(refusals);
