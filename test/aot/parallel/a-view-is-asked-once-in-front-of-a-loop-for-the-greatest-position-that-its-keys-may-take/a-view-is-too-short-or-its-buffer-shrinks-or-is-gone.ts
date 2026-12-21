// A loop that asks a view once in front for its greatest position (273) runs as it is written where the view is shorter: a short view, a view of no elements, a view whose buffer shrank below the position or grew back, and a view whose buffer was given away.
// STATISTIC: TypedArrayBoundsChecksHoisted >= 1
function mix(table: Int32Array, turns: number): number {
  let left = 1, right = 0, kept = 0;
  for (let i = 0; i < turns; i++) {
    left ^= table[0];
    right ^= ((table[18 + (left >>> 24)] + table[4 + (left & 7)]) | 0) ^ table[1];
    kept = left; left = right ^ table[2]; right = kept; table[3 + (i & 3)] = left;
  }
  return left ^ right;
}
function filled(view: Int32Array): Int32Array {
  for (let i = 0; i < view.length; i++) view[i] = Math.imul(i + 1, 0x9e3779b1);
  return view;
}
const long = filled(new Int32Array(274));
const short = filled(new Int32Array(100));
const shortByOne = filled(new Int32Array(273));
const none = new Int32Array(0);
console.log(mix(long, 50), mix(short, 50), mix(shortByOne, 50), mix(none, 50), mix(long, 0), mix(short, 0));
console.log(long[3], short[4], shortByOne[5], none.length);

const buffer = new ArrayBuffer(274 * 4, { maxByteLength: 400 * 4 });
const tracking = filled(new Int32Array(buffer));
console.log(mix(tracking, 50), tracking.length);
buffer.resize(120 * 4);
console.log(mix(tracking, 50), tracking.length);
buffer.resize(300 * 4);
console.log(mix(tracking, 50), tracking.length, tracking[299]);
buffer.resize(0);
console.log(mix(tracking, 50), tracking.length);

const backing = new ArrayBuffer(274 * 4);
const given = filled(new Int32Array(backing));
console.log(mix(given, 50));
const taken = backing.transfer();
console.log(mix(given, 50), given.length, taken.byteLength);
