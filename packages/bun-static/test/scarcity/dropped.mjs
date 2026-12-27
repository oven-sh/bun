// A cache that can be dropped without allocating. A stale word could only keep a small part of it.
const cache = [];
export function fill() {
  const rows = [];
  for (let n = 0; n < 2e4; n++) rows.push({ id: n, name: "row number " + n, tags: [n, n + 1], rows });
  return cache.push({ rows });
}
export function drop() {
  let sum = 0;
  for (const part of cache) {
    const { id, name, tags } = part.rows[0].rows[9];
    sum += id + name.length + tags[1];
    part.rows = null;
  }
  return sum / cache.length;
}
// Too much for a program that mostly waits.
export function work() {
  for (const end = Date.now() + 40; Date.now() < end;);
  return cache.length;
}
