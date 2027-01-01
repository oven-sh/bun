// Filters tiles of an image. Typed arrays, whose memory is outside the heap.
import { Random, mix, run } from "./common.mjs";

function blur(from, step) {
  const to = new Int32Array(from.length);
  for (let i = step; i < from.length - step; i++) to[i] = (from[i - step] + 2 * from[i] + from[i + step]) >> 2;
  return to;
}
run(15000, job => {
  const random = new Random(job);
  const side = 32 + random.below(96);
  let tile = new Int32Array(side * side);
  for (let i = 0; i < tile.length; i++) tile[i] = random.below(256);
  for (let pass = 0; pass < 2; pass++) tile = blur(blur(tile, 1), side);
  let hash = 0;
  for (let i = 0; i < tile.length; i++) hash = mix(hash, tile[i]);
  return hash;
});
