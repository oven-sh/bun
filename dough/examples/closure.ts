"use dough";

function total(
  values: Float64Array,
  weight: (x: number) => number,
): number {
  let sum = 0;
  for (const v of values) sum += weight(v);
  return sum;
}

function scaled(values: Float64Array, by: number): number {
  "use no alloc";
  "use noinline";
  return total(values, x => x * by);
}

console.log(scaled(new Float64Array([1, 2, 3]), 2));
