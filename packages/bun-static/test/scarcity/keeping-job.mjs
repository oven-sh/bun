// Too little dies to be worth a pause. Its memory shows whether there was one.
import { drop, fill } from "./dropped.mjs";

const blocks = [];
function step() {
  if (blocks.length < 50) {
    const made = { bytes: new Uint8Array(1 << 20).fill(1), self: null };
    blocks.push({ made: (made.self = made) });
  }
  if (fill() < 130) return void setTimeout(step, 1);
  setTimeout(() => console.log(drop()), 1e6);
  let sum = 0;
  for (const block of blocks) ((sum += block.made.self.bytes[9]), (block.made = null));
  console.log(sum);
}
setTimeout(step, 1);
