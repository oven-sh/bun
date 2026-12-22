// Values that are converted, or cannot be, go into clamped views, also detached and resized ones.
const out = [];
const t = f => {
  try {
    out.push(String(f()));
  } catch (e) {
    out.push(e.name);
  }
};
const c = new Uint8ClampedArray(4);
for (const v of [
  undefined,
  null,
  true,
  "7.5",
  "",
  "x",
  [],
  {},
  {
    valueOf() {
      out.push("v");
      return 3.5;
    },
  },
  5n,
  Symbol(),
  () => 1,
]) {
  t(() => {
    c[0] = v;
    return c[0];
  });
  t(() => {
    for (let i = 0; i < 4; i++) c[i] = v;
    return c.join();
  });
}
const d = new Uint8ClampedArray(8);
structuredClone(d.buffer, { transfer: [d.buffer] });
t(() => {
  for (let i = 0; i < 3; i++) d[i] = i + 0.5;
  return d.length;
});
const rb = new ArrayBuffer(8, { maxByteLength: 16 }),
  rc = new Uint8ClampedArray(rb);
for (const n of [8, 4, 16, 0]) {
  rb.resize(n);
  t(() => {
    for (let i = 0; i < 8; i++) rc[i] = i + 0.5;
    return rc.join();
  });
}
let hh = 7;
for (const x of out) for (const c of x) hh = (Math.imul(hh, 31) + c.charCodeAt(0)) | 0;
console.log(out.length + " " + hh + " " + out.slice(0, 12).join("|"));
