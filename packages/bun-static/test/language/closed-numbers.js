// What closed code has in line, with the operands for which it has to take the long way.
const zero = process.argv.length - 2;
const show = x => (Object.is(x, -0) ? "-0" : `${x}`);
const log = (...all) => console.log(all.map(show).join(" "));
const NUMBERS = [0, -0, 0.5, 1.5, 2.5, -1.1, 254.5, 254.9, 255, 255.5, 1e30, 5e-324, 2 ** 52, NaN, Infinity, -Infinity];

const clamped = new Uint8ClampedArray(1);
const data = new DataView(new ArrayBuffer(12), 1);
const bytes = () => new Uint8Array(data.buffer).join();
for (const x of NUMBERS.slice(zero)) {
  clamped[0] = x;
  log(clamped[0], x ** 2, x ** 3, x ** 7, Math.pow(x, 16), x ** 17, Math.min(1, 0, 3, x), Math.max(-1, x, -0, -3));
  data.setFloat32(zero + 1, x);
  data.setFloat32(zero + 5, x, true);
  log(bytes(), data.getFloat32(1), data.getFloat32(5, true), data.getFloat64(1), data.getFloat64(1, true));
  data.setFloat64(zero + 3, x);
  log(bytes(), data.getFloat64(3), data.getFloat32(3) + data.getFloat32(4));
  data.setFloat64(zero, x, true);
  log(bytes(), data.getFloat64(0, true));
}
for (const at of [0, 4]) data.setInt32(at + zero, -1);
log(data.getFloat64(zero), data.getFloat64(zero, true), data.getFloat32(zero), data.getFloat32(zero, true));
for (const n of [-1075, -1074, -1023, -1022, -1, 0, 53, 1023, 1024, 2 ** 31 - 1]) log(2 ** ((n + zero) | 0));

// Beyond the end, the codes are NaN and the elements undefined.
function common(a, b, extra) {
  let [before, row] = [new Uint16Array(b.length + 1), new Uint16Array(b.length + 1)];
  let matches = 0;
  for (let i = 0; i < a.length + extra; i++) {
    for (let j = 0; j < b.length + extra; j++)
      row[j + 1] = a.charCodeAt(i) === b.charCodeAt(j) ? (matches++, before[j] + 1) : Math.max(row[j], before[j + 1]);
    [before, row] = [row, before];
  }
  log(matches, before.join());
}
for (const extra of [0, 2]) common("abcabd".slice(zero), "badc".slice(zero), extra + zero);

function extremes(list, count) {
  let text = "";
  for (let n = 0; n < count; n++)
    text += `${show(list[n] * 2)} ${show(Math.min(list[n], 0))} ${list[n] < 1} ${list[n + 1] >= 0}, `;
  console.log(text);
}
for (const odd of [4, -0, NaN, undefined, null, true]) extremes([3, zero & 1, odd, 7], zero + 5);
extremes([3, , zero & 1], zero + 4);
