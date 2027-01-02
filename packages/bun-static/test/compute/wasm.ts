// A program with a module that has a function for each instruction, and random ones with control flow.

let seed = 1;
const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
const count = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...count(n >> 7)]);
const sized = (bytes: number[]) => [...count(bytes.length), ...bytes];
const section = (id: number, entries: number[][]) => [id, ...sized([...count(entries.length), ...entries.flat()])];
const range = (from: number, to: number) => Array.from({ length: to + 1 - from }, (_, n) => from + n);
const [I32, I64, END, WRAP, WIDEN] = [0x7f, 0x7e, 0x0b, 0xa7, 0xac];
const [A, B] = [0, 1].map(n => [0x20, n]);
const small = (n: number) => [0x41, n];

/** Leaves an i32. Each of the `depth` blocks around it takes one. */
function expression(size: number, depth: number): number[] {
  const next = (more = 0) => expression(size - 1, depth + more);
  // prettier-ignore
  switch (size > 0 ? random(13) : 99) {
    case 0: return [0x02, I32, ...next(1), END];
    case 1: return [...next(), 0x04, I32, ...next(1), 0x05, ...next(1), END];
    case 2: return [...next(), ...next(), 0x0d, random(depth)];
    case 3: return [0x02, I32, ...next(1), ...next(1), ...small(3), 0x71, 0x0e, 2, 0, random(depth), 0, ...next(1), END];
    case 4: return [...next(), ...next(), ...next(), 0x1b];
    case 5: return [...next(), 0x22, random(3)];
    case 6: return [...next(), 0x24, 0, ...next(), 0x23, 0, 0x6a];
    case 7: return [...next(), ...next(), ...(random(2) ? [0x10, random(8)] : [...small(random(2)), 0x11, 0, 0])];
    case 8: return [...small(3), 0x21, 2, 0x03, I32, ...A, ...B, 0x6c, 0x22, 0, 0x20, 2, ...small(1), 0x6b, 0x22, 2, 0x0d, 0, END];
    case 9: return [...next(), 0x45, 0x04, 0x40, ...B, 0x0f, END, ...next()];
    case 99: return random(3) ? [0x20, random(3)] : small(random(128));
  }
  return [...next(), ...next(), [0x6a, 0x6b, 0x73, 0x77, 0x48][random(5)]];
}
const narrow = [
  ...[...range(0x46, 0x4f), ...range(0x6a, 0x78)].flatMap(op => [
    [...A, ...B, op],
    [...A, ...small(7), op],
  ]),
  ...[0x45, 0x67, 0x68, 0x69, 0xc0, 0xc1].map(op => [...A, op]),
  ...[0x28, ...range(0x2c, 0x2f)].map(op => [...A, op, 0, 1]),
  ...[0x36, 0x3a, 0x3b].map(op => [...A, ...B, op, 0, 2, 0x3f, 0]),
  [...A, ...B, ...small(9), 0xfc, 10, 0, 0, ...A],
  [...A, ...small(5), ...B, ...small(7), 0x71, 0xfc, 11, 0, ...A],
  [...A, ...B, ...B, 0x11, 0, 0],
  [0x00],
  ...range(1, 60).map(() => expression(4, 1)),
];
const wide = [
  ...range(0x51, 0x5a).map(op => [...A, ...B, op, WIDEN]),
  ...range(0x7c, 0x8a).map(op => [...A, ...B, op]),
  ...[[0x50, WIDEN], [WRAP, 0xad], [0x79], [0x7a], [0x7b], [0xc2], [0xc3], [0xc4]].map(ops => [...A, ...ops]),
  ...[0x29, ...range(0x30, 0x35)].map(op => [...A, WRAP, op, 0, 0]),
  ...[0x37, 0x3c, 0x3d, 0x3e].map(op => [...A, WRAP, ...B, op, 0, 0, ...B]),
];
const all = [...narrow, ...wide];
const named = (name: string, kind: number, index: number) => [...sized([...Buffer.from(name)]), kind, ...count(index)];
const bytes = [
  [0, 97, 115, 109, 1, 0, 0, 0],
  section(
    1,
    [I32, I64].map(type => [0x60, 2, type, type, 1, type]),
  ),
  section(3, [...all.map(body => [+wide.includes(body)]), [0]]),
  section(4, [[0x70, 0, 4]]),
  section(5, [[1, 1, 2]]),
  section(6, [[I32, 1, ...small(5), END]]),
  section(7, [
    named("memory", 2, 0),
    named("global", 3, 0),
    named("endless", 0, all.length),
    ...all.map((_, n) => named(`f${n}`, 0, n)),
  ]),
  section(9, [[0, ...small(0), END, 3, 20, 22, ...count(narrow.length)]]),
  section(
    10,
    [...all, [...A, ...B, 0x10, ...count(all.length)]].map(body => sized([1, 1, I32, ...body, END])),
  ),
  section(11, [[0, ...small(1), END, ...sized(range(120, 140))]]),
].flat();

export default `
const bytes = Buffer.from("${Buffer.from(bytes).toString("base64")}", "base64");
const { exports } = new WebAssembly.Instance(await WebAssembly.compile(bytes), {});
const attempt = f => { try { return f(); } catch (e) { return e.name + e.message.replace(/ \\(.*/, ""); } };
const numbers = [0, 1, 2, 3, -1, 33, 65531, 65535, 2 ** 31, 0x12345678];
const longs = [...numbers.map(BigInt), 2n ** 63n, 0x123456789abcdefn];
const view = new Uint8Array(exports.memory.buffer);
for (let n = 0; n < ${all.length}; n++) {
  const values = n < ${narrow.length} ? numbers : longs;
  console.log(n, values.map(a => values.map(b => attempt(() => exports["f" + n](a, b)))).join(), exports.global.value++, view.subarray(0, 16).join());
}
console.log(attempt(exports.endless), exports.memory.grow(1), view.length, attempt(() => exports.memory.grow(1)), exports.f56(65535), exports.f56(1));
console.log((await WebAssembly.instantiate(bytes.slice())).instance.exports.global.value, String(exports.memory), exports.f0.length);
if (process.argv[2]) {
  bytes[bytes.length - 1] = 0;
  console.log(new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.f20(1, 2), (await WebAssembly.instantiate(bytes)).instance.exports.f20(3, 4));
}`;
