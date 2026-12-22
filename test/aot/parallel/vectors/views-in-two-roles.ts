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

function run(v0: Uint8Array, v1: Int8Array, v2: Uint8Array, n: number, q: number) {
  q = q | 0;
  for (let i = 0; i < n; i++) {
    v0[i] = v1[i] | v0[i] | v0[i + 2];
  }
  return 0;
}
{
  const buffer = new ArrayBuffer(680);
  const v0 = new Uint8Array(50);
  const v1 = new Int8Array(54);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(0, run(v0, v1, v2, 45, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 45, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(488);
  const v0 = new Uint8Array(buffer, 17, 24);
  const v1 = new Int8Array(buffer, 2, 21);
  const v2 = new Uint8Array(buffer, 0, 21);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(1, run(v0, v1, v2, 21, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 21, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Uint8Array(266);
  const v1 = new Int8Array(262);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(2, run(v0, v1, v2, 257, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(472);
  const v0 = new Uint8Array(buffer, 10, 19);
  const v1 = new Int8Array(buffer, 10, 19);
  const v2 = new Uint8Array(buffer, 0, 18);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(3, run(v0, v1, v2, 19, 1000003), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 19, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(1120);
  const v0 = new Uint8Array(106);
  const v1 = new Int8Array(106);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(4, run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(1120);
  const v0 = new Uint8Array(buffer, 0, 100);
  const v1 = new Int8Array(buffer, 3, 100);
  const v2 = new Uint8Array(buffer, 3, 99);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(5, run(v0, v1, v2, 100, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Uint8Array(buffer, 8, 257);
  const v1 = new Int8Array(buffer, 17, 257);
  const v2 = new Uint8Array(buffer, 2, 256);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(6, run(v0, v1, v2, 257, 1000003), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(688, { maxByteLength: 688 });
  const v0 = new Uint8Array(buffer);
  const v1 = new Int8Array(buffer);
  const v2 = new Uint8Array(buffer);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(7, run(v0, v1, v2, 46, 1000003), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 46, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(352);
  const v0 = new Uint8Array(buffer, 4, 3);
  const v1 = new Int8Array(buffer, 10, 3);
  const v2 = new Uint8Array(buffer, 1, 10);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(8, run(v0, v1, v2, 4, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 4, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(560);
  const v0 = new Uint8Array(36);
  const v1 = new Int8Array(42);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(9, run(v0, v1, v2, 30, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 30, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(496);
  const v0 = new Uint8Array(buffer, 10, 28);
  const v1 = new Int8Array(buffer, 17, 21);
  const v2 = new Uint8Array(buffer, 3, 25);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(10, run(v0, v1, v2, 22, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 22, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(368);
  const v0 = new Uint8Array(11);
  const v1 = new Int8Array(11);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(11, run(v0, v1, v2, 6, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 6, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(672);
  const v0 = new Uint8Array(buffer, 8, 44);
  const v1 = new Int8Array(buffer, 0, 47);
  const v2 = new Uint8Array(buffer, 10, 47);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(12, run(v0, v1, v2, 44, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 44, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(1120);
  const v0 = new Uint8Array(buffer, 10, 106);
  const v1 = new Int8Array(buffer, 16, 103);
  const v2 = new Uint8Array(buffer, 4, 100);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 1234567.5;
  console.log(13, run(v0, v1, v2, 100, 1000003), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(600, { maxByteLength: 600 });
  const v0 = new Uint8Array(buffer, 0, 34);
  const v1 = new Int8Array(buffer);
  const v2 = new Uint8Array(buffer, 0, 35);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(14, run(v0, v1, v2, 35, -7), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 35, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(744);
  const v0 = new Uint8Array(buffer, 4, 52);
  const v1 = new Int8Array(buffer, 2, 53);
  const v2 = new Uint8Array(buffer, 5, 53);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(15, run(v0, v1, v2, 53, 0.5), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 53, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(744);
  const v0 = new Uint8Array(buffer, 0, 56);
  const v1 = new Int8Array(buffer, 2, 53);
  const v2 = new Uint8Array(buffer, 0, 53);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(16, run(v0, v1, v2, 53, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 53, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(696);
  const v0 = new Uint8Array(buffer, 16, 47);
  const v1 = new Int8Array(buffer, 4, 47);
  const v2 = new Uint8Array(buffer, 5, 46);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i & 1 ? -i : i;
  console.log(17, run(v0, v1, v2, 47, -7), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 47, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(1120);
  const v0 = new Uint8Array(buffer, 10, 103);
  const v1 = new Int8Array(buffer, 2, 99);
  const v2 = new Uint8Array(buffer, 8, 106);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(18, run(v0, v1, v2, 100, 1000003), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 100, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(400);
  const v0 = new Uint8Array(16);
  const v1 = new Int8Array(15);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = 2 ** 53 - i;
  console.log(19, run(v0, v1, v2, 10, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 10, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(464);
  const v0 = new Uint8Array(buffer, 17, 18);
  const v1 = new Int8Array(buffer, 3, 17);
  const v2 = new Uint8Array(buffer, 17, 24);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i * 37 - 11;
  console.log(20, run(v0, v1, v2, 18, -7), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 18, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(2376);
  const v0 = new Uint8Array(buffer, 2, 263);
  const v1 = new Int8Array(buffer, 1, 256);
  const v2 = new Uint8Array(buffer, 16, 260);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(21, run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 257, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(744);
  const v0 = new Uint8Array(buffer, 0, 59);
  const v1 = new Int8Array(buffer, 8, 59);
  const v2 = new Uint8Array(buffer, 3, 53);
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = i % 5 ? i * 0.1 : -0;
  console.log(22, run(v0, v1, v2, 53, 0.5), show(v0), show(v1), show(v2));
  try {
    structuredClone(buffer, { transfer: [buffer] });
  } catch {}
  console.log(run(v0, v1, v2, 53, 3), show(v0), show(v1), show(v2));
}
{
  const buffer = new ArrayBuffer(584);
  const v0 = new Uint8Array(42);
  const v1 = new Int8Array(42);
  const v2 = v0;
  for (const v of [v0, v1, v2]) for (let i = 0; i < v.length; i++) v[i] = Math.sin(i) * 1e6;
  console.log(23, run(v0, v1, v2, 33, 3), show(v0), show(v1), show(v2));
  console.log(run(v0, v1, v2, 33, 3), show(v0), show(v1), show(v2));
}
