function f(a, n, w) {
  let s = 0;
  for (let i = n - 1; i >= 0; i--) {
    a[i % w]++;
  }
  return s;
}
for (let t = 0; t < 3; t++) {
  const a = new Float64Array(30);
  f(a, 22, 1);
  console.log(Array.from(a).join());
}
function up(a, n) {
  for (let i = 0; i < n; i++) a[i % 1] += i;
}
function shifted(a, n) {
  for (let i = 0; i < n; i++) a[(i % 1) + 3] += 0.5;
}
function masked(a, n) {
  for (let i = 0; i < n; i++) a[i & 0] += i;
}
const b = new Float64Array(30);
up(b, 22);
shifted(b, 22);
masked(b, 22);
console.log(Array.from(b).join());
const short = new Float64Array(2);
up(short, 9);
shifted(short, 9);
up(new Float64Array(0), 9);
up(short, 0);
console.log(short.join());
