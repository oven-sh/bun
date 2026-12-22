// Booleans, comparisons, what may be a number beside, undefined and null go into views whose class is in sight, in loops, at the end, beyond it, through functions that take a view.
"use strict";
const hex = v => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("hex"),
  out = [],
  t = f => {
    try {
      return String(f());
    } catch (e) {
      return e.name;
    }
  };
const u8 = new Uint8Array(8),
  i8 = new Int8Array(8),
  c8 = new Uint8ClampedArray(8),
  u16 = new Uint16Array(8),
  i32 = new Int32Array(8),
  u32 = new Uint32Array(8),
  f32 = new Float32Array(8),
  f64 = new Float64Array(8),
  f16 = new Float16Array(8),
  b64 = new BigInt64Array(8),
  grid = new Uint8Array(36);
function mark(n) {
  for (let i = 0; i < n; i++) {
    u8[i] = true;
    i8[i] = false;
    c8[i] = true;
    u16[i] = true;
    i32[i] = true;
    u32[i] = true;
    f32[i] = true;
    f64[i] = true;
    f16[i] = true;
  }
}
function compare(n, k) {
  for (let i = 0; i < n; i++) {
    u8[i] = i > k;
    i8[i] = i === k;
    c8[i] = i < k;
    u16[i] = !(i & 1);
    i32[i] = i !== k && i > 2;
    u32[i] = i >= k;
    f32[i] = i > k;
    f64[i] = i > k || i === 0;
    f16[i] = i > k;
  }
}
function mixed(n, k) {
  for (let i = 0; i < n; i++) {
    u8[i] = i > k || i;
    i8[i] = i > k ? i - 9 : false;
    c8[i] = i > k ? 300 : true;
    u16[i] = i > k && i * 70000;
    i32[i] = i > k ? 1.5 : true;
    u32[i] = i > k ? -1 : false;
    f32[i] = i > k ? 0.1 : true;
    f64[i] = i > k || NaN;
    f16[i] = i > k ? 2.5 : false;
  }
}
function nothing(n, k) {
  for (let i = 0; i < n; i++) {
    u8[i] = undefined;
    i8[i] = null;
    c8[i] = i > k ? undefined : true;
    u16[i] = i > k ? null : true;
    i32[i] = i > k ? undefined : i;
    u32[i] = undefined;
    f32[i] = undefined;
    f64[i] = i > k ? undefined : true;
    f16[i] = null;
  }
}
function life(a, b, w) {
  for (let y = 1; y < w - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x,
        n = a[p - 1] + a[p + 1] + a[p - w] + a[p + w] + a[p - w - 1] + a[p - w + 1] + a[p + w - 1] + a[p + w + 1];
      b[p] = n === 3 || (n === 2 && a[p]);
    }
}
function handed(v, n, k) {
  for (let i = 0; i < n; i++) v[i] = i > k;
  v[0] = true;
  return hex(v);
}
const all = () => [u8, i8, c8, u16, i32, u32, f32, f64, f16].map(hex).join(" ");
for (let round = 0; round < 40; round++) {
  out.length = 0;
  for (const n of [0, 3, 8, 12]) {
    mark(n);
    out.push(all());
    for (const k of [-1, 2, 20]) {
      compare(n, k);
      out.push(all());
      mixed(n, k);
      out.push(all());
      nothing(n, k);
      out.push(all());
    }
  }
  grid.fill(0);
  for (const p of [8, 14, 20, 15]) grid[p] = true;
  const next = new Uint8Array(36);
  life(grid, next, 6);
  life(next, grid, 6);
  out.push(
    hex(grid),
    hex(next),
    handed(u8, 9, 3),
    handed(new Int16Array(4), 9, 1),
    handed(Buffer.alloc(5), 4, 0),
    handed(new Float32Array(3), 5, 1),
    t(() => {
      b64[0] = true;
      return b64[0];
    }),
    t(() => {
      b64[0] = undefined;
    }),
    t(() => {
      b64[9] = null;
    }),
    t(() => {
      u8[-1] = true;
      return u8[-1];
    }),
    t(() => (u8[2] = true)),
    t(() => (f64[1] = undefined)),
    t(() => {
      u8["3"] = true;
      return u8[3];
    }),
    t(() => {
      u8[1.5] = true;
      return u8[1.5];
    }),
  );
}
console.log(out.join("\n"));
{
  const b = new ArrayBuffer(4, { maxByteLength: 16 }),
    v = new Uint8Array(b),
    d = new Uint8Array(4);
  for (const n of [4, 2, 8]) {
    b.resize(n);
    for (let i = 0; i < 9; i++) v[i] = i > 1;
    console.log(hex(v));
  }
  structuredClone(d.buffer, { transfer: [d.buffer] });
  for (let i = 0; i < 5; i++) d[i] = true;
  console.log(d.length, d[0]);
}
