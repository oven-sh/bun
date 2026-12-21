// A turn of the loop calls code that makes the buffer of the view shorter, longer, or gives it away. What a test in front of the loop found of the length holds for no later turn: each load finds what plain Bun finds.
function mix(table: Int32Array, turns: number, every: (turn: number) => void): number {
  let x = 1, sum = 0;
  for (let i = 0; i < turns; i++) {
    sum = (sum + (table[18 + (x >>> 24)] | 0) + (table[4 + (x & 7)] | 0) + table.length) | 0;
    every(i);
    x = (Math.imul(x, 1103515245) + 12345) | 0;
  }
  return sum;
}
function filled(view: Int32Array): Int32Array {
  for (let i = 0; i < view.length; i++) view[i] = Math.imul(i + 1, 0x9e3779b1);
  return view;
}
const quiet = filled(new Int32Array(274));
console.log(mix(quiet, 40, () => {}));

const buffer = new ArrayBuffer(274 * 4, { maxByteLength: 400 * 4 });
const tracking = filled(new Int32Array(buffer));
console.log(
  mix(tracking, 40, turn => {
    if (turn === 10) buffer.resize(8 * 4);
    if (turn === 20) buffer.resize(300 * 4);
    if (turn === 30) buffer.resize(0);
  }),
  tracking.length,
);

const fixed = new ArrayBuffer(274 * 4, { maxByteLength: 400 * 4 });
const whole = filled(new Int32Array(fixed, 0, 274));
console.log(
  mix(whole, 40, turn => {
    if (turn === 10) fixed.resize(100 * 4);
    if (turn === 20) fixed.resize(274 * 4);
  }),
  whole.length,
);

const backing = new ArrayBuffer(274 * 4);
const given = filled(new Int32Array(backing));
let taken: ArrayBuffer | undefined;
console.log(
  mix(given, 40, turn => {
    if (turn === 5) taken = backing.transfer();
  }),
  given.length,
  taken?.byteLength,
);
