// It takes hundreds of short slices to find that only the blocks are dead.
import { drop, fill } from "./dropped.mjs";

const blocks = [];
function step() {
  while (blocks.length < 200) {
    const made = { bytes: new Uint8Array(1 << 20).fill(1), self: null };
    blocks.push({ made: (made.self = made) });
  }
  if (fill() < 100) return void setTimeout(step, 1);
  setTimeout(() => console.log(drop()), 1e6);
  let sum = 0;
  for (const block of blocks) ((sum += block.made.self.bytes[9]), (block.made = null));
  console.log(sum);
  setTimeout(toil, 1);
}
function toil() {
  for (const end = Date.now() + 2000; Date.now() < end;);
  setTimeout(toil, 1);
}
setTimeout(step, 1);
