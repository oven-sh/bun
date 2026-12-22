// @ts-nocheck
const B = new DataView(new ArrayBuffer(8));
function show(v) {
  let t = 17;
  if (v instanceof Float32Array || v instanceof Float64Array) {
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (x !== x) t = (Math.imul(t, 31) + 7) | 0;
      else {
        B.setFloat64(0, x);
        t = (Math.imul(t, 31) + B.getInt32(0)) | 0;
        t = (Math.imul(t, 31) + B.getInt32(4)) | 0;
      }
    }
  } else for (let i = 0; i < v.length; i++) t = (Math.imul(t, 31) + v[i]) | 0;
  return v.length + ":" + t;
}

function run(v0: Float64Array, v1: Float64Array, v2: Float64Array, n: number, q: number) {
  for (let i = 0; i < n; i++) {
    v1[i] = v2[i];
    v0[i + 5] = v1[i + 5];
  }
  return 0;
}
{
  const buffer = new ArrayBuffer(552);
  const v0 = new Float64Array(buffer, 80, 32);
  const v1 = new Float64Array(buffer, 40, 29);
  const v2 = new Float64Array(buffer, 64, 28);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(0, run(v0, v1, v2, 29, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 29, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(512);
  const v0 = new Float64Array(buffer, 8, 24);
  const v1 = new Float64Array(buffer, 16, 30);
  const v2 = new Float64Array(buffer, 64, 24);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(1, run(v0, v1, v2, 24, 1000003), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 24, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(568);
  const v0 = new Float64Array(buffer, 24, 31);
  const v1 = new Float64Array(buffer, 0, 31);
  const v2 = new Float64Array(buffer, 24, 30);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(2, run(v0, v1, v2, 31, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 31, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(792);
  const v0 = new Float64Array(buffer, 80, 65);
  const v1 = new Float64Array(buffer, 32, 65);
  const v2 = new Float64Array(buffer, 80, 58);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(3, run(v0, v1, v2, 59, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 59, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(632);
  const v0 = new Float64Array(buffer, 32, 39);
  const v1 = new Float64Array(buffer, 0, 45);
  const v2 = new Float64Array(buffer, 0, 39);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(4, run(v0, v1, v2, 39, 77), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 39, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(488);
  const v0 = new Float64Array(27);
  const v1 = v0;
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(5, run(v0, v1, v2, 21, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 21, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Float64Array(257);
  const v1 = new Float64Array(256);
  const v2 = new Float64Array(257);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(6, run(v0, v1, v2, 257, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(1120);
  const v0 = new Float64Array(100);
  const v1 = new Float64Array(100);
  const v2 = new Float64Array(100);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(7, run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(640);
  const v0 = new Float64Array(46);
  const v1 = v0;
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(8, run(v0, v1, v2, 40, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 40, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(320);
  const v0 = new Float64Array(0);
  const v1 = new Float64Array(6);
  const v2 = new Float64Array(6);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(9, run(v0, v1, v2, 0, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 0, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Float64Array(buffer, 16, 263);
  const v1 = new Float64Array(buffer, 8, 260);
  const v2 = new Float64Array(buffer, 16, 256);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(10, run(v0, v1, v2, 257, 0.5), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Float64Array(buffer, 16, 257);
  const v1 = new Float64Array(buffer, 80, 263);
  const v2 = new Float64Array(buffer, 64, 257);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(11, run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(360);
  const v0 = new Float64Array(buffer, 8, 11);
  const v1 = new Float64Array(buffer, 40, 4);
  const v2 = new Float64Array(buffer, 24, 5);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(12, run(v0, v1, v2, 5, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 5, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(488);
  const v0 = new Float64Array(buffer, 16, 20);
  const v1 = new Float64Array(buffer, 40, 20);
  const v2 = new Float64Array(buffer, 0, 21);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(13, run(v0, v1, v2, 21, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 21, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(384);
  const v0 = new Float64Array(buffer, 0, 8);
  const v1 = new Float64Array(buffer, 16, 11);
  const v2 = new Float64Array(buffer, 80, 14);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(14, run(v0, v1, v2, 8, -7), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 8, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(560, { maxByteLength: 560 });
  const v0 = new Float64Array(buffer, 0, 29);
  const v1 = new Float64Array(buffer, 0, 29);
  const v2 = new Float64Array(buffer, 0, 36);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(15, run(v0, v1, v2, 30, -7), show(v0), show(v1), show(v2));
  buffer.resize?.(buffer.byteLength >> 1);
  console.log(run(v0, v1, v2, 30, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(480);
  const v0 = new Float64Array(buffer, 24, 19);
  const v1 = new Float64Array(buffer, 128, 20);
  const v2 = new Float64Array(buffer, 128, 26);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(16, run(v0, v1, v2, 20, 77), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 20, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(576);
  const v0 = new Float64Array(buffer, 80, 31);
  const v1 = new Float64Array(buffer, 128, 35);
  const v2 = new Float64Array(buffer, 24, 35);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(17, run(v0, v1, v2, 32, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 32, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(376);
  const v0 = new Float64Array(buffer, 40, 7);
  const v1 = new Float64Array(buffer, 24, 10);
  const v2 = new Float64Array(buffer, 80, 13);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(18, run(v0, v1, v2, 7, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 7, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(352);
  const v0 = new Float64Array(buffer, 16, 4);
  const v1 = new Float64Array(buffer, 32, 4);
  const v2 = new Float64Array(buffer, 64, 4);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(19, run(v0, v1, v2, 4, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 4, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Float64Array(262);
  const v1 = v0;
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(20, run(v0, v1, v2, 257, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(536);
  const v0 = new Float64Array(buffer, 0, 27);
  const v1 = new Float64Array(buffer, 8, 27);
  const v2 = new Float64Array(buffer, 32, 33);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(21, run(v0, v1, v2, 27, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 27, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(648);
  const v0 = new Float64Array(buffer, 128, 47);
  const v1 = new Float64Array(buffer, 64, 40);
  const v2 = new Float64Array(buffer, 128, 40);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(22, run(v0, v1, v2, 41, 77), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 41, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Float64Array(256);
  const v1 = new Float64Array(257);
  const v2 = new Float64Array(257);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(23, run(v0, v1, v2, 257, 1000003), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
