import { bench, run } from "../runner.mjs";

// Each loop converts 1000 numbers. The numbers of the "miss" loops are new on every call,
// so the cache of number strings does not have them.
let int32 = 1 << 20;
bench('"n" + int32, cache miss', () => {
  let length = 0;
  for (let i = 0; i < 1000; i++) length += ("n" + int32++).length;
  return length;
});

bench('"n" + int32, cache hit', () => {
  let length = 0;
  for (let i = 0; i < 1000; i++) length += ("n" + (1000000 + (i & 7))).length;
  return length;
});

let double = 0.5;
bench('"n" + double, cache miss', () => {
  let length = 0;
  for (let i = 0; i < 1000; i++) length += ("n" + double++).length;
  return length;
});

let int52 = 2 ** 40;
bench('"n" + int52, cache miss', () => {
  let length = 0;
  for (let i = 0; i < 1000; i++) length += ("n" + int52++).length;
  return length;
});

let bigint = 1n << 40n;
bench("bigint.toString()", () => {
  let length = 0;
  for (let i = 0; i < 1000; i++) length += (bigint++).toString().length;
  return length;
});

await run();
