// A cache whose entries get old and are replaced, in a heap that is nearly full.
const ballast = [];
try {
  while (ballast.length < 256) ballast.push(new Uint8Array(16 << 20));
} catch {}
ballast.length -= 16;
Bun.gc(true);
const entry = id => ({ id, name: "entry " + id, list: [id, id + 1, id + 2] });
const cache = Array.from({ length: 1e6 }, (_, n) => entry(n));
for (let n = 0, at = 1; n < 8e6; n++) {
  cache[(at = (at * 48271) % 2147483647) % cache.length] = entry(n);
  globalThis.last = "garbage".repeat(40) + n;
}
console.log(cache.every(({ id, name }) => name === "entry " + id) && ballast.length > 0);
