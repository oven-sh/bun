// default, open, parts
const count = 100000 * process.argv.length;
const number = new Float64Array(1);
const halves = new Uint32Array(number.buffer);
// The inverse of the multiplier in hash_bits.
let inverse = 1n;
for (let n = 0; n < 7; n++) inverse = BigInt.asUintN(64, inverse * (2n - 0xc375d3390972e715n * inverse));
const [lowStep, highStep] = [Number(inverse & 0xffffffffn), Number(inverse >> 32n)];
const all = [];
for (let n = 0, low = 0, high = 0; n < 2 * count; n++) {
  low += lowStep;
  high = (high + highStep + (low >= 2 ** 32 ? 1 : 0)) >>> 0;
  low >>>= 0;
  halves[0] = low ^ high;
  halves[1] = high - 1;
  if (number[0] === number[0]) all.push(number[0]);
}
const others = [0, NaN, 7, 2 ** 40, 7n, 2n ** 80n, "7", all];
const map = new Map(others.map((key, n) => [key, n]));
for (const key of all) map.set(key, -1);
if (new Set(all).size !== all.length || !all.every(key => map.delete(key))) console.log("lost a number");
const found = [-0, 0 / 0, 3.5 * 2, 2 ** 40, BigInt("7"), 4n ** 40n, "7", all].map(key => map.get(key)).join();
console.log(found === "0,1,2,3,4,5,6,7" ? "done" : found);
