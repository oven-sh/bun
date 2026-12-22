function down(a, n, w) {
  let s = 0;
  for (let i = n - 1; i >= 0; i--) {
    a[i % w]++;
  }
  return s;
}
function up(a, n, w) {
  for (let i = 0; i < n; i++) a[i % w] += i;
}
function shifted(a, n, w) {
  for (let i = 0; i < n; i++) a[(i % w) + 3] += 0.5;
}
function masked(a, n) {
  for (let i = 0; i < n; i++) a[i & 0] += i;
}
function multiplied(a, n, z) {
  for (let i = 0; i < n; i++) a[(i | 0) * z] -= 1;
}
function inOne(a, n) {
  for (let i = 0; i < n; i++) {
    const at = i % 1;
    a[at] = a[at] * 2 + 1;
  }
}
function some(a, n, w) {
  for (let i = 0; i < n; i++) if (i & 1) a[i % w] += 2;
}
function nested(a, n, w) {
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      a[i % w] += 1;
      a[j % w] -= 0.25;
    }
}
function beside(a, b, n, w) {
  for (let i = 0; i < n; i++) {
    a[i % w] += 1;
    b[0] += a[0];
  }
}
function rows(a, n, w) {
  for (let i = 0; i < n; i++) {
    const at = i % w;
    a[at] += 1;
    a[at + 1] += a[at];
    a[at + 2] -= 1;
  }
}
function add(a, at, x) {
  a[at] += x;
}
function helped(a, n, w) {
  for (let i = 0; i < n; i++) add(a, i % w, i);
}
function literalDown(a) {
  for (let i = 21; i >= 0; i--) a[i % 1]++;
}
function beyond(a, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    a[(i % 1) + 40] += 1;
    s += a[40] === undefined ? 1 : 0;
  }
  return s;
}
const makers = [
  n => new Float64Array(n),
  n => new Float32Array(n),
  n => new Int32Array(n),
  n => new Uint8Array(n),
  n => new Array(n).fill(0),
  n => new Array(n).fill(0.5),
];
const show = list => Array.from(list).join();
for (let turn = 0; turn < 3; turn++)
  for (const make of makers)
    for (const length of [30, 1, 0])
      for (const n of [22, 1, 0]) {
        const a = make(length),
          b = make(length);
        down(a, n, 1);
        up(a, n, 1);
        shifted(a, n, 1);
        masked(a, n);
        multiplied(a, n, 0);
        inOne(a, n % 9);
        some(a, n, 1);
        nested(a, n, 1);
        beside(a, b, n, 1);
        rows(a, n, 1);
        helped(a, n, 1);
        literalDown(a);
        console.log(a.constructor.name, length, n, show(a), show(b), beyond(a, n));
      }
for (const w of [1, 2, 7, -1, 0, 0.5, NaN]) {
  const a = new Float64Array(8);
  down(a, 22, w);
  up(a, 22, w);
  some(a, 22, w);
  console.log(w, show(a));
}
for (let t = 0; t < 3; t++) {
  const a = new Float64Array(30);
  down(a, 22, 1);
  console.log(show(a));
}
