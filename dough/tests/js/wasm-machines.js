// Loops that begin with a table, small tables, truths that are turned round, and addresses that cannot wrap.
const leb = n => (n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)]), sleb = n => (n >= -64 && n < 64 ? [n & 127] : [(n & 127) | 128, ...sleb(n >> 7)]);
const section = (id, all) => [id, ...leb(all.length), ...all], body = code => [...leb(code.length + 6), 2, 4, 0x7f, 1, 0x7e, ...code, 0x0b];
const [LEFT, STATE, SUM, AT, SPARE, LONG] = [0, 1, 2, 3, 4, 5];
const get = i => [0x20, i], set = i => [0x21, i], k = n => [0x41, ...sleb(n)], br = n => [0x0c, n], brIf = n => [0x0d, n];
const add = (v, n) => [...get(v), ...k(n), 0x6a, ...set(v)], mix = n => [...get(SUM), ...k(31), 0x6c, ...k(n), 0x6a, ...set(SUM)];
const fetch = [...get(AT), ...k(255), 0x71, 0x2d, 0, 0, ...k(7), 0x71];
// Behind case n there are count - 1 - n blocks, then the tail, the loop and the way out.
function machine(first, index, rows, ends, tail) {
  const count = ends.length, pay = out => [...add(LEFT, -1), ...get(LEFT), ...k(1), 0x48, ...brIf(out)];
  const cases = ends.flatMap((end, n) => [0x0b, ...pay(count + 1 - n), ...mix(n + 1), ...end(count - 1 - n, count - n)]);
  return [2, 0x40, 3, 0x40, ...first, 2, 0x40, ...ends.flatMap(() => [2, 0x40]), ...index, 0x0e, rows.length - 1, ...rows, ...cases, 0x0b, ...pay(1), ...tail, 0x0b, 0x0b, ...get(SUM)];
}
const to = n => (tail, loop) => [...k(n), ...set(STATE), ...br(loop)], byTail = n => tail => [...k(n), ...set(STATE), ...br(tail)];
const round = (tail, loop) => [...add(AT, 1), ...br(loop)], ahead = tail => br(tail), on = () => [], calls = tail => [...get(SUM), 0x10, 0, ...set(SUM), ...br(tail)];
const funcs = [[...get(0), ...k(5), 0x73]];
for (const rows of [[0, 1, 2, 3, 4, 5], [4, 3, 2, 1, 0, 0], [0, 1, 0, 1, 2, 3, 4], [1, 1, 1, 2, 3, 0]]) {
  funcs.push(machine([], get(STATE), rows, [to(1), to(4), to(-1), to(2), to(3)], [...k(0), ...set(STATE), ...br(0)]));
  funcs.push(machine(add(SPARE, 3), get(STATE), rows, [byTail(3), byTail(0), on, byTail(9), byTail(1)], [...mix(7), ...br(0)]));
  funcs.push(machine(add(STATE, 1), get(STATE), rows, [to(1), byTail(2), to(-1), on, to(0)], br(0)));
  funcs.push(machine([], get(STATE), rows, [byTail(1), ahead, calls, (tail, loop) => [...k(4), ...set(STATE), ...get(LEFT), ...set(STATE), ...br(loop)], to(2)], [...add(STATE, 1), ...br(0)]));
  for (const next of [0, 1, 2, 3, 4, 5]) funcs.push(machine([], get(STATE), rows, [() => br(1), () => br(0), to(next), () => br(0), to(1)], [...k(0), ...set(STATE), ...br(0)]));
  funcs.push(machine(add(SPARE, 1), fetch, rows, [round, round, ahead, calls, round], [...add(AT, 3), ...br(0)]));
}
const asLong = v => [...get(v), 0xac];
const tests = [
  ...Array.from({ length: 10 }, (_, i) => [[...get(LEFT), ...get(SPARE), 0x46 + i], [...get(LEFT), ...k(40), 0x46 + i], [...k(40), ...get(LEFT), 0x46 + i]]).flat(),
  ...Array.from({ length: 10 }, (_, i) => [[...asLong(LEFT), ...get(LONG), 0x51 + i], [...asLong(LEFT), 0x42, 40, 0x51 + i], [...asLong(LEFT), 0x42, ...sleb(2 ** 30), 0x42, 8, 0x86, 0x51 + i]]).flat(),
  ...Array.from({ length: 6 }, (_, i) => [[...get(LEFT), 0xb2, ...get(SPARE), 0xb2, 0x5b + i], [...get(LEFT), 0xb7, 0x9a, 0x9f, ...get(SPARE), 0xb7, 0x61 + i]]).flat(),
  get(LEFT), [...get(LEFT), 0x45], [...get(LEFT), ...k(63), 0x71], [...get(LEFT), ...k(64), 0x71, 0x45],
];
const known = [...k(40), ...set(SPARE), 0x42, 40, ...set(LONG)];
for (const test of tests) {
  funcs.push([...known, ...machine([], fetch, [0, 1, 2, 3, 2, 4], [ahead, round, calls, ahead], [...add(AT, 1), ...test, ...brIf(0), ...mix(99)])]);
  for (const after of [[...k(1), 0x73], [...k(1), 0x71], [...k(1), 0x73, ...k(1), 0x73], [...k(1), 0x73, 0x45], [...k(2), 0x73], [...k(2), 0x71], [...k(1), 0x73, ...k(1), 0x71]]) {
    funcs.push([...known, 3, 0x40, ...test, ...after, 4, 0x40, ...mix(3), 5, ...mix(4), 0x0b, ...add(LEFT, -1), ...get(LEFT), ...brIf(0), 0x0b, ...get(SUM)]);
  }
}
for (const rows of [[0], [1, 0], [0, 0], [0, 1, 2], [2, 2, 0, 2], [0, 2, 1, 2], [0, 1, 2, 0], [2, 1, 0, 1, 2]]) {
  funcs.push([3, 0x40, 2, 0x40, 2, 0x40, 2, 0x40, ...get(LEFT), ...k(7), 0x71, ...k(1), 0x6b, 0x0e, rows.length - 1, ...rows, 0x0b, ...mix(1), 0x0b, ...mix(2), 0x0b, ...mix(3),
    ...add(LEFT, -1), ...get(LEFT), ...brIf(0), 0x0b, ...get(SUM)]);
}
const narrow = [[0x2d, 0, 0], [0x2f, 0, 0], [0x2c, 0, 0], [0x2d, 0, 0, ...k(2), 0x74], [0x2d, 0, 0, ...k(24), 0x74], [0x2f, 0, 0, ...k(9), 0x76], [...k(-16), 0x71], [...k(15), 0x71], [0x2d, 0, 0, ...k(7), 0x6a]];
for (const how of narrow) for (const base of [[...k(100), 0x6a], [...k(-1), 0x6a], [...k(1), 0x6b], [...k(-100), 0x6b], [...k(65400), 0x6a], [...k(2 ** 29), 0x6a], [...k(-(2 ** 31)), 0x6a]]) {
  funcs.push([3, 0x40, ...get(LEFT), ...k(255), 0x71, ...how, ...base, 0x2d, 0, 3, ...get(SUM), ...k(31), 0x6c, 0x6a, ...set(SUM), ...add(LEFT, -1), ...get(LEFT), ...brIf(0), 0x0b, ...get(SUM)]);
}
const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 0x60, 1, 0x7f, 1, 0x7f]), ...section(3, [...leb(funcs.length), ...funcs.map(() => 0)]), ...section(5, [1, 0, 1]),
  ...section(7, [...leb(funcs.length + 1), 1, 109, 2, 0, ...funcs.flatMap((_, f) => [3, ...[...String(f).padStart(3)].map(c => c.charCodeAt(0)), 0, ...leb(f)])]),
  ...section(10, [...leb(funcs.length), ...funcs.flatMap(body)])];
const all = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports, memory = new Uint8Array(all.m.buffer);
for (let i = 0; i < memory.length; i++) memory[i] = (i * 37 + (i >> 3)) & (i < 128 ? 127 : 255);
const lines = [];
for (let f = 1; f < funcs.length; f++) {
  let sum = 0;
  for (const n of [3000, 1, 39, 40, 41, 100, 130, 3000]) {
    try {
      sum = (Math.imul(sum, 33) + all[String(f).padStart(3)](n)) | 0;
    } catch (e) {
      sum = (sum + e.name.length) | 0;
    }
  }
  (lines[f >> 4] ??= []).push(sum);
}
for (const line of lines) console.log(line.join());
