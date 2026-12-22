// Numbers of every kind go into clamped views, in loops and outside: ties go to the even, what is below or above is cut.
const out = [];
const t = f => {
  try {
    out.push(String(f()));
  } catch (e) {
    out.push(e.name);
  }
};
const vs = [
  0,
  -0,
  NaN,
  Infinity,
  -Infinity,
  -0.5,
  -1e-320,
  1e-320,
  0.49999999999999994,
  0.5,
  0.5000000000000001,
  1.5,
  2.5,
  3.5,
  127.5,
  253.5,
  254.49999999999997,
  254.5,
  254.50000000000003,
  255,
  255.4,
  255.5,
  256,
  1e300,
  2 ** 52,
  2 ** 53,
  -(2 ** 53),
  4294967296.5,
];
for (let k = 0; k < 512; k++) vs.push(k / 2 - 0.25, k / 2, k / 2 + 1e-13);
const c = new Uint8ClampedArray(16),
  f = new Float64Array(vs);
for (let r = 0; r < 2; r++)
  for (let i = 0; i < f.length; i++) {
    c[i & 15] = f[i];
    t(() => c[i & 15]);
    c[(i + 1) & 15] = f[i] * 1;
    t(() => c[(i + 1) & 15]);
    c[20] = f[i];
    c[-1] = f[i];
  }
function one(x) {
  c[3] = x / 3;
  return c[3];
}
for (const v of vs) t(() => one(v * 3));
let hh = 7;
for (const x of out) for (const c of x) hh = (Math.imul(hh, 31) + c.charCodeAt(0)) | 0;
console.log(out.length + " " + hh + " " + out.slice(0, 12).join("|"));
