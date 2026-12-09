// What an earlier pass has taken for an integer of 32 bits enters the loop as a longer one
function f(a, b, v, m, n, x) {
  let t = x, u = 1;
  for (let i = 0; i < v.byteLength; i++) {
    u += a[0] + a[1];
    u = (i + 1 < n ? t : m.get(i & 1)) + v.getUint16(0, true);
    t += b[0] + b[1];
  }
  return t + " " + u;
}
const seen = new Set(), bytes = n => new Uint8Array(n).map((_, i) => (i * 5 + 1) & 63).buffer;
for (let r = 0; r < 300; r++) seen.add(f(new Uint8Array(bytes(16), 2, 10), new Uint32Array(bytes(64), 8, 10), new DataView(bytes(48), 5, 24), new Map([[0, 3], [1, 3]]), 8, 2));
console.log([...seen].join());
