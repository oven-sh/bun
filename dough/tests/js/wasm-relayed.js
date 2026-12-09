// An exception leaves a copy that a braid has called, from a function that has no copy. With DOUGH_WASM_TRIAL=132, braids do not use the copy of every third function.
const leb = n => (n < 64 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]);
const section = (id, all) => [id, ...leb(all.length), ...all], body = code => [...leb(code.length + 4), 1, 1, 0x7f, ...code, 0x0b];
const I = 0x7f, X = 0x6f, get = i => [0x20, i], k = n => [0x41, ...leb(n)], call = f => [0x10, f];
const types = [[0x60, 1, I, 1, I], [0x60, 2, X, I, 1, I], [0x60, 5, I, I, I, I, I, 1, I], [0x60, 4, I, I, I, I, 0], [0x60, 1, I, 0], [0x60, 6, I, I, I, I, I, I, 0], [0x60, 1, I, 1, X]];
const pad = from => Array.from({ length: 40 }, (_, i) => [...k(i & 31), ...get(from), 0x36, 2, 0]).flat();
const passing = (from, when, count, to) => [...pad(from), ...get(from), ...k(when), 0x46, 0x04, 0x40, ...Array.from({ length: count }, () => get(from)).flat(), ...call(to), 0x0b];
const throwing = [...pad(0), ...get(1), 0x08, 0];
const funcs = [
  [0, [0x03, 0x40, ...get(1), ...k(3), 0x6c, ...get(0), ...call(3), 0x6a, 0x21, 1, ...get(0), ...k(1), 0x6b, 0x22, 0, 0x0d, 0, 0x0b, ...get(1)]],
  [1, [...passing(1, 7, 4, 5), ...get(1)]],
  [2, [...passing(0, 9, 6, 7), ...get(4)]],
  [0, [0x02, I, 0x1f, I, 1, 0, 0, 0, ...get(0), ...call(6), 0x0b, 0x0f, 0x0b, ...k(50), 0x6a]],
  [6, [...passing(0, 11, 4, 8), 0xd0, X]],
  [3, throwing],
  [0, [0xd0, X, ...get(0), ...call(1), ...get(0), ...k(1), ...k(2), ...k(3), ...k(4), ...call(2), 0x6a, ...get(0), ...call(4), 0xd1, 0x6a]],
  [5, throwing],
  [3, throwing],
];
const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [types.length, ...types.flat()]), ...section(3, [funcs.length, ...funcs.map(f => f[0])]), ...section(5, [1, 0, 1]),
  ...section(13, [1, 0, 4]), ...section(7, [1, 1, 97, 0, 0]), ...section(10, [funcs.length, ...funcs.flatMap(f => body(f[1]))])];
const { a } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports;
console.log(a(20000), a(7), a(9), a(11));
