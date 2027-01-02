// It keeps more bytes than the heap has, and touches few of them.
const count = +process.argv[2];
const ballast = Array.from({ length: count }, () => new Uint8Array(1e6));
const kept = [];
let [seed, sum, stale] = [1, 0, 0];
const random = limit => (seed = (seed * 48271) % 2147483647) % limit;
for (let n = 0; n < 5 * count; n++) {
  const bytes = new Uint8Array(64 + random(2 << random(18)));
  for (let at = 0; at < bytes.length; at += 61) stale += bytes[at];
  bytes.fill(1 + (n % 200))[bytes.length - 3] = 255;
  const at = n < 500 ? n : random(500);
  if (n >= 500) sum += kept[at][0] + kept[at].indexOf(255) + kept[at].lastIndexOf(255);
  // Only a view may be left of it.
  kept[at] = n % 3 ? bytes : n % 2 ? bytes.subarray(bytes.length - 40) : bytes.slice(1);
}
// The library has typed arrays of its own.
const map = new Map();
for (let n = 0; n < 3 * count; n++) map.set(n, n);
for (const [key, value] of map)
  if (((sum += map.get(key) + value), key < 20 * count)) (map.delete(key), map.set(key + 3 * count, 1));
const last = ballast[count - 1];
const [words, buffer] = [new Int32Array(last.buffer, 8), Buffer.from(last.buffer)];
words[1000] = buffer.write("caf\u00e9", 5e5);
console.log(sum, stale, words.indexOf(5), buffer.indexOf("af"), buffer.toString("utf8", 5e5, 5e5 + 5));
console.log(new DataView(last.buffer).getInt32(4008, true), ballast.length);
