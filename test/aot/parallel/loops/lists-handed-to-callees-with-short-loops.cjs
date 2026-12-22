"use strict";
// Lists in constants of the file are handed in loops to callees with short loops: of every kind, short, holed, changed by another call, read again behind, in their dead zone.
const out = [],
  show = x => (Object.is(x, -0) ? "-0" : String(x)),
  say = f => {
    try {
      out.push(show(f()));
    } catch (e) {
      out.push(e.name);
    }
  };
function early(n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += dot3(A, B);
  return s;
}
say(() => early(0));
say(() => early(1));
function dot2(a, b) {
  let s = 0;
  for (let i = 0; i < 2; i++) s += a[i] * b[i];
  return s;
}
function dot3(a, b) {
  let s = 0;
  for (let i = 0; i < 3; i++) s += a[i] * b[i];
  return s;
}
function down(a) {
  let s = "";
  for (let i = 3; i >= 0; i--) s += a[i];
  return s;
}
function bounded(a, n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i];
  return s;
}
function store3(a, v) {
  for (let i = 0; i < 3; i++) a[i] += v;
  return a[0];
}
function first(a, k) {
  for (let i = 0; i < 4; i++) if (a[i] === k) return i;
  return -1;
}
function plain(a, b) {
  return a[0] * b[0] + a[1];
}
function two(a, b) {
  return dot2(a, b) + dot3(b, a);
}
const A = [0.5, 1.5, 2.5, 3.5],
  B = [1, 2, 3, 4],
  T = ["a", "b"],
  H = [1, , 3, 4],
  E = [],
  F = Object.freeze([1, 2, 3]),
  V = new Float64Array(4).fill(1.5),
  lists = [A, B, T, H, E, F, V];
function over(a, n) {
  let s = "";
  for (let k = 0; k < n; k++) s += dot3(a, B) + down(a) + bounded(a, k) + first(a, 2) + plain(a, B) + two(a, A);
  return s;
}
function all(n) {
  let s = 0;
  for (let k = 0; k < n; k++) s += dot3(A, B) + dot2(B, A) + bounded(A, 3);
  return s;
}
function texts(n) {
  let s = "";
  for (let k = 0; k < n; k++) s += down(T) + down(H) + first(B, 3);
  return s;
}
function changed(n, f) {
  let s = 0;
  for (let k = 0; k < n; k++) {
    if (k === 2) f();
    s += dot3(A, B);
  }
  return s;
}
function stored(n) {
  let s = 0;
  for (let k = 0; k < n; k++) s += store3(A, k) + dot3(A, B);
  return s;
}
function inner(n) {
  let s = 0;
  for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) s += dot3(A, B) * j;
  return s;
}
for (let r = 0; r < 40; r++) {
  out.length = 0;
  say(() => all(5));
  say(() => texts(3));
  say(() => stored(3));
  say(() => inner(4));
  for (const l of lists) say(() => over(l, 3));
  say(() => early(2));
  say(() =>
    changed(5, () => {
      A[1] = "x";
    }),
  );
  A[1] = 1.5;
  say(() =>
    changed(5, () => {
      B.length = 2;
    }),
  );
  B.push(3, 4);
  say(() =>
    changed(5, () => {
      delete A[0];
    }),
  );
  A[0] = 0.5;
  say(() =>
    changed(5, () => {
      A.push(1);
      A.pop();
    }),
  );
}
console.log(out.join("|"));
