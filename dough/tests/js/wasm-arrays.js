// Arrays are made, filled and copied, tables and further memories are read and written.
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), list = a => [...u(a.length), ...a.flat(9)], section = (id, a) => [id, ...list(list(a))];
const [I, L, F, D, V] = [0x7f, 0x7e, 0x7d, 0x7c, 0x7b], get = n => [0x20, n], set = n => [0x21, n], num = n => [0x41, n], gc = (...a) => [0xfb, ...a];
// By element: how it is made of an i32, how it is read, and how it gets back
const kinds = [[0x78, [], 13, []], [0x77, [], 12, []], [I, [], 11, []], [L, [0xac, 0x42, 33, 0x89], 11, [0x42, 29, 0x88, 0xa7]], [F, 0xb2, 11, 0xbc], [D, 0xb7, 11, [0xbd, 0x42, 32, 0x88, 0xa7]],
  [V, [0xfd, 17], 11, [0xfd, 27, 3]], [0x6e, gc(28), 11, [gc(22, 0x6c), gc(29)]], [[0x63, 9], gc(0, 9), 11, gc(2, 9, 0)]];
const sum = (k, a) => [0x02, 0x40, 0x03, 0x40, get(7), get(a), gc(15), 0x4f, 0x0d, 1, get(6), num(31), 0x6c, get(a), get(7), gc(kinds[k][2], k), kinds[k][3], 0x6a, set(6),
  get(7), num(1), 0x6a, set(7), 0x0c, 0, 0x0b, 0x0b, num(0), set(7)];
// (length, place, count, value)
const arrays = kinds.map(([, from], k) => [[[2, 0x63, k], [2, I]], get(3), from, get(0), gc(6, k), set(4), num(5), from, get(0), gc(6, k), set(5), get(4), get(1), get(3), num(1), 0x6a, from, get(2), gc(16, k),
  get(5), get(1), get(4), num(1), get(2), gc(17, k, k), get(4), num(1), get(4), num(0), get(2), gc(17, k, k), sum(k, 4), sum(k, 5), get(6)]);
const accesses = [[0x36, 0x28], [0x3a, 0x2c], [0x3a, 0x2d], [0x3b, 0x2e], [0x3b, 0x2f]].map(([store, load]) => [[], get(0), get(3), store, 0x40, 1, 7, get(1), load, 0x40, 1, 7, get(0), load, 0, 7, 0x6a]);
const tables = [[[], get(0), get(3), gc(28), 0x26, 0, get(1), 0x25, 0, 0xd1, get(0), 0x25, 0, gc(22, 0x6c), gc(29), 0x6a], [[], get(0), 0x25, 1, 0xd1, get(1), get(0), 0x25, 1, 0x26, 1]];
const vector = [[], 0x23, 0, get(3), 0xfd, 17, 0xfd, 174, 1, get(0), 0xfd, 28, 1, 0x24, 0, 0x23, 0, 0xfd, 27, 1, 0x23, 0, 0xfd, 27, 2, 0x73];
const empty = [16, 17].map(op => [[], 0xd0, 2, num(0), op === 16 ? [num(0), num(0), gc(16, 2)] : [0xd0, 2, num(0), num(0), gc(17, 2, 2)], num(1)]);
const bodies = [...arrays, ...accesses, ...tables, vector, ...empty];
const bytes = [0, 97, 115, 109, 1, 0, 0, 0, section(1, [...kinds.map(([t]) => [0x5e, t, 1]), [0x5f, 1, I, 0], [0x60, 4, I, I, I, I, 1, I]].map((t, i, all) => (i === 0 ? [0x4e, 10, all.slice(0, 10)] : i < 10 ? null : t)).filter(t => t)),
  section(3, bodies.map(() => 10)), section(4, [[0x6e, 0, 40], [0x70, 0, 40]]), section(5, [[0, 1], [0, 1]]), section(6, [[V, 1, 0xfd, 12, Array(16).fill(3), 0x0b]]),
  section(7, bodies.map((_, i) => [1, 97 + i, 0, i])), section(9, [[2, 1, num(3), 0x0b, 0, 2, 0, 1]]), section(10, bodies.map(([vars, ...code]) => list([list(vars), code, 0x0b].flat(9))))];
const e = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes.flat(9)))).exports;
for (const f of Object.values(e)) {
  let all = 0, traps = 0;
  for (let round = 0; round < 4; round++) {
    for (let length = 0; length < 70; length += 1 + (length >> 3)) for (let at = 0; at < 9; at += 2) for (let count = 0; count <= length + 1; count++) try { all = (all * 7 + f(length, at, count, 0x12345 * round - length)) | 0; } catch { traps++; }
    for (const at of [65520, 65525, 65526, 65528, 65529, 65536, -1, -7]) for (const order of [[at, 0], [0, at]]) try { all = (all * 7 + f(...order, -1, round)) | 0; } catch { traps++; }
  }
  console.log(all, traps);
}
// Not every integer from outside is an i31.
const tests = [[get(0), gc(20, 0x6c)], [get(0), gc(21, 0x6c)], [get(0), gc(22, 0x6c), gc(29)], [0x02, 0x64, 0x6c, get(0), gc(24, 1, 0, 0x6e, 0x6c), 0x1a, num(9), 0x0f, 0x0b, gc(30)],
  [0x02, 0x6e, get(0), gc(25, 1, 0, 0x6e, 0x6c), gc(29), 0x0f, 0x0b, 0xd1], [get(0), gc(20, 0x6d)]];
const small = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, section(1, [[0x60, 1, 0x6e, 1, I]]), section(3, tests.map(() => 0)),
  section(7, tests.map((_, i) => [1, 97 + i, 0, i])), section(10, tests.map(code => list([0, code, 0x0b].flat(9))))].flat(9)))).exports;
for (const f of Object.values(small)) {
  const seen = new Set();
  for (let i = 0; i < 3000; i++) seen.add([0, -1, 2 ** 30 - 1, 2 ** 30, -(2 ** 30), -(2 ** 30) - 1, 2 ** 31 - 1, -(2 ** 31), 1.5, null, "a"].map(v => { try { return f(v); } catch { return "-"; } }).join());
  console.log(...seen);
}
