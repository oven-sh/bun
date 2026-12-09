// JSON.stringify writes a Value from the bytes in its holder, with every kind of leaf, gap and buffer.
// COUNTER: EmbeddedValuesMadeObjects = 0
import type { Exact, Value, int32 } from "bun";

type Inner = Value<[number, Value<{ $on: boolean; toJSON: int32 }>]>;
type Holder = Exact<{ first: Value<{ a_name_that_is_longer_than_a_block: Inner }>; text: string; next?: Holder; last?: Value<[int32]> | null }>;

const numbers = [0, -0, 1.5, NaN, -Infinity, 1e21, 5e-324, -2147483648];
function make(i: int32, text: string): Holder {
  const holder: Holder = { first: { a_name_that_is_longer_than_a_block: [numbers[i & 7], { $on: i % 3 === 0, toJSON: ~i }] }, text };
  if (i & 1) holder.last = [i];
  else if (i & 2) holder.last = null;
  return holder;
}
for (const gap of [undefined, 1, "\t", "0123456789"]) {
  for (const text of ["a", "日本語"]) {
    console.log(JSON.stringify(numbers.map((_, i) => make(i | 0, text)), null, gap).replaceAll("\n", "|"));
    // A toJSON sends all of it down the general path.
    console.log(JSON.stringify({ toJSON: () => numbers.map((_, i) => make(i | 0, text)) }, null, gap).replaceAll("\n", "|"), JSON.stringify([/a/, make(1, text)], null, gap).length);
    // The end of the first buffer falls on each character of a value in turn.
    let all = "";
    for (let length = 7900; length < 8200; length++) all += JSON.stringify(["x".repeat(length), make(length | 0, text)], null, gap);
    let deep = make(0, text);
    for (let i = 0; i < 100; i++) {
      const outer = make(i | 0, text);
      outer.next = deep;
      deep = outer;
    }
    console.log(Bun.hash(all), Bun.hash(JSON.stringify(deep, null, gap)));
  }
}
