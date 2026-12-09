// Tail calls do not use up the stack, whatever they pass through.
const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]), section = (id, a) => [id, ...u(a.length), ...a], sized = c => [...u(c.length), ...c];
const [I, L, F, D, V] = [0x7f, 0x7e, 0x7d, 0x7c, 0x7b], get = n => [0x20, n], num = n => [0x41, n], less = [get(0), num(1), 0x6b], BOX = [0x63, 0];
// By what is handed on: the other parameters, the results, how the arguments change
const kinds = [
  [[I], [I], [get(1), get(0), 0x6a]], [[L], [L], [get(1), get(0), 0xad, 0x7c]], [[D], [D], [get(1), get(0), 0xb7, 0xa0]], [[F, I], [F], [get(2), 0xb2, get(0)]],
  [[I], [], [get(0), 0x24, 0, get(1)]], [[I, L], [I, L], [get(0), get(2), get(1), 0xad, 0x7c]], [[BOX], [BOX], [get(0), 0xfb, 0, 0]], [[0x6e], [0x6e], [get(0), 0xfb, 28]],
  [[I, I, I], [I], [get(2), get(3), get(1), get(0), 0x6a]], [[I, I, I, I, I, I], [I], [get(2), get(3), get(4), get(5), get(6), get(1), get(0), 0x6a]],
  [[D, D, D, D, D, D, D, D, D], [D], [get(2), get(3), get(4), get(5), get(6), get(7), get(8), get(9), get(1), get(0), 0xb7, 0xa0]], [[V], [V], [get(1), get(0), 0xfd, 17, 0xfd, 174, 1]],
];
const WAYS = 5, first = k => k * WAYS, padding = Array.from({ length: 12 }, (_, i) => [0x23, 1, num(i + 1), 0x73, 0x24, 1]);
const call = (k, way, to) => (way === 1 ? [num(to), 0x13, k + 1, 0] : way === 2 ? [0xd2, to, 0x15, k + 1] : [0x12, to]);
// 0 to 2 go round, each in its way. 3 calls itself. 4 is in a block that would catch, and goes to 0.
const bodies = kinds.flatMap(([, results, next], k) => Array.from({ length: WAYS }, (_, way) => {
  const on = [less, next, call(k, way, first(k) + (way < 3 ? (way + 1) % 3 : way === 3 ? 3 : 0))], done = results.map((_, i) => get(i + 1));
  return [0, padding, get(0), 0x45, 0x04, 0x40, 0x23, 2, 0x04, 0x40, 0x08, 0, 0x0b, done, 0x0f, 0x0b, way === 4 ? [0x02, 0x40, 0x1f, 0x40, 1, 2, 0, on, 0x0b, 0x0b, 0] : on, 0x0b];
}));
const zero = t => (t === I ? num(1) : t === L ? [0x42, 1] : t === F ? [0x43, 0, 0, 0, 0] : t === D ? [0x44, 0, 0, 0, 0, 0, 0, 0, 0] : t === V ? [0xfd, 12, Array(16).fill(0)] : [0xd0, t === BOX ? 0 : t]);
const number = t => (t === I ? 0xb7 : t === L ? 0xb9 : t === F ? 0xbb : t === D ? [] : t === V ? [0xfd, 27, 2, 0xb7] : t === BOX ? [0xfb, 2, 0, 0, 0xb7] : [0xfb, 22, 0x6c, 0xfb, 29, 0xb7]);
const starts = kinds.flatMap(([params, results], k) => [0, 3, 4].map(way => [0, get(0), params.map(zero), 0x10, first(k) + way,
  results.length > 1 ? [0xb9, 0x21, 1, 0xb7, get(1), 0xa0] : results.length === 0 ? [0x23, 0, 0xb7] : number(results[0]), 0x0b]));
const all = [...bodies, ...starts, [0, get(0), 0x24, 2, 0x0b]], START = kinds.length + 1, list = a => [...u(a.length), ...a.flat(9)];
const types = [[0x5f, 1, I, 0], ...kinds.map(([params, results]) => [0x60, params.length + 1, I, params, results.length, results]), [0x60, 2, I, D, 1, D], [0x60, 0, 0], [0x60, 1, I, 0]];
const bytes = [0, 97, 115, 109, 1, 0, 0, 0, section(1, list(types)), section(3, list([...bodies.map((_, i) => 1 + Math.floor(i / WAYS)), ...starts.map(() => START), START + 2])),
  section(4, [1, 0x70, 0, bodies.length]), section(13, [1, 0, START + 1]), section(6, list([0, 1, 2].map(() => [I, 1, num(0), 0x0b]))),
  section(7, list([...starts.map((_, i) => [sized([...Buffer.from("s" + i)]), 0, u(bodies.length + i)]), [1, 116, 0, u(all.length - 1)]])),
  section(9, [1, 0, 0x41, 0, 0x0b, ...list(bodies.map((_, i) => i))]), section(10, list(all.map(b => sized(b.flat(9)))))];
const e = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes.flat(9)))).exports;
for (const rounds of [5, 50, 3000, 1500000]) console.log(starts.map((_, i) => e["s" + i](rounds, 0)).join());
e.t(1);
console.log(starts.map((_, i) => { try { return e["s" + i](1000, 0); } catch (error) { return error instanceof WebAssembly.Exception; } }).join());
