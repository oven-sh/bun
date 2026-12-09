// A function with more calls than a processor remembers
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), s = n => (n < 64 ? [n] : [(n % 128) | 128, ...s(n >> 7)]);
const list = a => [...u(a.length), ...a.flat(9)], section = (id, a) => [id, ...list(list(a))];
const [I, D] = [0x7f, 0x7c], get = n => [0x20, n], set = n => [0x21, n], num = n => [0x41, s(n)], call = f => [0x10, f];
const [OUT, MIX, DIVIDE, HALF, THROW, DEEP, GROW, MAIN] = [0, 1, 2, 3, 4, 5, 6, 7];
const steps = [
  i => [get(2), num(i), call(MIX), set(2)],
  i => [get(2), get(1), num(i), 0x73, call(DIVIDE), get(2), 0x6a, set(2)],
  i => [get(2), 0xb7, call(HALF), 0xaa, num(i), call(MIX), set(2)],
  i => [0x02, I, 0x1f, I, 1, 0, 0, 0, get(2), num(i), call(THROW), 0x0b, 0x0b, set(2)],
  i => [get(2), get(0), num(i), 0x46, 0x04, I, num(1 << 29), 0x05, num(3), 0x0b, call(DEEP), set(2)],
  i => [get(2), num(i), call(GROW), set(2)],
  i => (i % 11 === 0 ? [get(0), num(i), 0x46, 0x04, 0x40, get(2), num(i), call(MAIN), set(2), 0x0b] : []),
];
const bodies = [
  [0, [], get(0), num(31), 0x6c, get(1), 0x6a],
  [0, [], get(0), get(1), 0x6d],
  [1, [], get(0), 0x44, 0, 0, 0, 0, 0, 0, 0xe0, 0x3f, 0xa2],
  [0, [], get(0), num(7), 0x71, 0x45, 0x04, 0x40, get(1), 0x08, 0, 0x0b, get(0), get(1), call(OUT)],
  [0, [], get(1), 0x04, I, get(0), num(1), 0x6a, get(1), num(1), 0x6b, call(DEEP), num(1), 0x73, 0x05, get(0), 0x0b],
  [0, [], get(0), num(4095), 0x71, 0x45, 0x04, 0x40, num(1), 0x40, 0, 0x1a, 0x0b, 0x3f, 0, num(16), 0x74, num(4), 0x6b, get(0), 0x36, 2, 0, get(0), 0x3f, 0, 0x6a],
  [0, [[1, I]], get(0), set(2), Array.from({ length: 1400 }, (_, i) => steps[i % 7](i)), get(2)],
];
const bytes = [0, 97, 115, 109, 1, 0, 0, 0, section(1, [[0x60, 2, I, I, 1, I], [0x60, 1, D, 1, D], [0x60, 1, I, 0]]), section(2, [[1, 109, 1, 102, 0, 0]]),
  section(3, bodies.map(b => b[0])), section(5, [[1, 1, 40]]), section(13, [[0, 2]]), section(7, [[1, 102, 0, MAIN]]),
  section(10, bodies.map(([, vars, ...code]) => list([list(vars), code, 0x0b].flat(9))))];
const outside = (a, b) => {
  if (b === 703 && a % 9 === 0) throw new Error("from outside");
  return a - b;
};
const { f } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes.flat(9))), { m: { f: outside } }).exports;
const said = new Map();
let sum = 0;
for (let i = 0; i < 3000; i++) {
  try {
    sum = (sum * 7 + f(i, i % 40 === 0 ? i % 1400 : -1)) | 0;
  } catch (e) {
    const what = e.name + " " + e.message.replace(/ \(.*/, "");
    said.set(what, (said.get(what) ?? 0) + 1);
  }
}
console.log(sum, [...said].sort().join("; "));
