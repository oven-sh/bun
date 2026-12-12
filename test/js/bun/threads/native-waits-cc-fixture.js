import { cc, dlopen, JSCallback } from "bun:ffi";
import assert from "node:assert";
import { writeFileSync } from "node:fs";

writeFileSync(
  "calls.c",
  `void *call(void *(*function)(void)) { return function(); }
   void pass_on(void (*wait)(int *, int), int *word, int value) { wait(word, value); ++*word; }
   double sum(signed char a, float b, long long c, double d, _Bool e) { return d + a + b + c + e; }
   int seven(void) { return 7; }`,
);
const { call, pass_on, sum, seven } = cc({
  source: "calls.c",
  symbols: {
    call: { args: ["ptr"], returns: "ptr" },
    pass_on: { args: ["ptr", "ptr", "i32"] },
    sum: { args: ["i8", "f32", "i64", "f64", "bool"], returns: "f64" },
    seven: { returns: "i32" },
  },
}).symbols;
const { address_of_errno, wait_until } = dlopen(process.env.LIBRARY, {
  address_of_errno: { returns: "ptr" },
  wait_until: { args: ["ptr", "i32"] },
}).symbols;

const turn = new Int32Array(1);
function run(i) {
  assert.deepStrictEqual([sum(-1, 0.5, 2n ** 40n, 0.25, true), seven()], [2 ** 40 + 0.75, 7]);
  assert.strictEqual(call(address_of_errno.ptr), address_of_errno());
  assert.strictEqual(call(new JSCallback(() => Thread.current.id + 1, { returns: "ptr" }).ptr), Thread.current.id + 1);
  for (let round = 0; round < 3; round++) {
    pass_on(wait_until.ptr, turn, round * 12 + i);
    if (i === round) Bun.gc(true);
  }
}
const threads = Array.from({ length: 11 }, (_, i) => new Thread(run, i).asyncJoin());
run(11);
await Promise.all(threads);
console.log("ok");
