// Random valid modules, of the instructions that src/wasm.ts compiles.

import type { Case } from "./programs";
// @ts-expect-error It has no types, since the generated programs import it too.
import { below, bigint, int32, pick, rarely } from "./values.js";

type Bytes = (number | Bytes)[];
const [I32, I64, VOID, END] = [0x7f, 0x7e, 0x40, 0x0b];
const list = <T>(length: number, make: (n: number) => T) => Array.from({ length }, (_, n) => make(n));
const flat = (bytes: Bytes): number[] => bytes.flatMap(b => (typeof b === "number" ? b : flat(b)));
const count = (n: number): Bytes => (n < 128 ? [n] : [(n & 127) | 128, count(n >>> 7)]);
const integer = (n: bigint): Bytes =>
  n >= -64n && n < 64n ? [Number(n & 127n)] : [Number(n & 127n) | 128, integer(n >> 7n)];
const vector = (items: Bytes): Bytes => [count(items.length), items];
const section = (id: number, items: Bytes): Bytes => [id, vector(flat(vector(items)))];
const small = (n: number): Bytes => [0x41, integer(BigInt(n))];
const constant = (type: number): Bytes =>
  type === I32
    ? small(rarely(2) ? below(70) - 2 : int32())
    : [0x42, integer(rarely(3) ? BigInt(int32()) : BigInt.asIntN(64, bigint()))];
const anyType = () => pick([I32, I64]);

const BETWEEN = [
  "const old = new Uint8Array(e.memory.buffer); out.push(show([e.memory.grow(below(4) - 1), old.length, old[3], old.buffer.byteLength]));",
  "e.g.value = odd();",
  "new Uint8Array(e.memory.buffer).set(bytes(), below(99));",
  "Buffer.from(e.memory.buffer, 8).write(text());",
];

export function wasmCase(): Case {
  const functions = list(1 + below(4), () => ({
    params: list(below(rarely(4) ? 17 : 4), anyType),
    result: pick([I32, I64, I32, I64, VOID]),
  }));
  // The first global is fuel, which loops and calls use up.
  const burn = [0x23, 0, small(1), 0x6b, 0x24, 0, 0x23, 0, small(0), 0x4a];
  const bodyOf = ({ params, result }: (typeof functions)[0]) => {
    const own = [I32, I64, ...list(below(rarely(3) ? 40 : 3), anyType)];
    const locals = [...params, ...own];
    const local = (type: number) => pick([...locals.keys()].filter(n => locals[n] === type));
    const labels: (number | undefined)[] = [result];
    const within = (type: number | undefined, make: () => Bytes) => (
      labels.unshift(type),
      [make(), (labels.shift(), END)]
    );
    const labelsOf = (type?: number) => [...labels.keys()].filter(n => labels[n] === type);
    const code = (type: number, depth: number): Bytes => {
      const [of, is64] = [(type: number) => code(type, depth - 1 - below(2)), +(type === I64)];
      if (depth <= 0)
        return type === VOID ? [1] : rarely(3) ? constant(type) : rarely(6) ? [0x23, 1 + is64] : [0x20, local(type)];
      const address = () => (rarely(60) ? of(I32) : rarely(40) ? small(65520 + below(20)) : [of(I32), small(63), 0x71]);
      const offset = () => [0, count(rarely(90) ? int32() >>> 0 : below(20))];
      const other = anyType();
      const callee = pick([...functions.keys()].filter(n => functions[n].result === type));
      const control = [
        () => [2, type, within(type, () => [of(VOID), of(VOID), of(type)])],
        () => [of(I32), 4, type, within(type, () => [of(type), type === VOID && rarely(2) ? [] : [5, of(type)]])],
        () => [3, type, within(undefined, () => [of(VOID), of(I32), small(0), 0x47, burn, 0x71, 0x0d, 0, of(type)])],
        () => (labelsOf(type).length ? [of(type), of(I32), 0x0d, pick(labelsOf(type))] : of(type)),
        () => [of(type), of(VOID)],
        () => {
          const to = pick(labels.filter(Boolean));
          const target = () => pick(labelsOf(to));
          const table = () => [
            of(I32),
            rarely(2) ? [] : [small(7), 0x71],
            0x0e,
            vector(list(below(9), target)),
            target(),
          ];
          return !rarely(3)
            ? of(type)
            : [
                rarely(2) ? of(other) : [],
                rarely(12) ? 0 : rarely(5) ? [of(result), 0x0f] : [of(to), rarely(2) ? [0x0c, target()] : table()],
                rarely(2) ? of(type) : [],
              ];
        },
        () =>
          callee === undefined
            ? of(type)
            : [
                burn,
                4,
                type,
                within(type, () => [
                  functions[callee].params.map(p => code(p, 1)),
                  rarely(2) ? [0x10, callee] : [rarely(9) ? of(I32) : small(callee), 0x11, callee, 0],
                  5,
                  of(type),
                ]),
              ],
      ];
      if (rarely(3)) return pick(control)();
      if (type === VOID)
        return pick([
          () => [of(other), 0x21, local(other)],
          () => [of(other), 0x21, local(other)],
          () => [of(other), rarely(4) ? 0x1a : [0x24, 1 + +(other === I64)]],
          () => [address(), of(other), pick(other === I32 ? [0x36, 0x3a, 0x3b] : [0x37, 0x3c, 0x3d, 0x3e]), offset()],
          () => [address(), address(), address(), 0xfc, rarely(2) ? [10, 0, 0] : [11, 0]],
        ])();
      const binary = (op = below(15)) => [
        of(type),
        of(type),
        op > 2 && op < 7 && !rarely(6) ? [0x41 + is64, 1, 0x72 + 18 * is64] : [],
        0x6a + 18 * is64 + op,
      ];
      return pick([
        binary,
        binary,
        binary,
        () => [of(type), constant(type), 0x6a + 18 * is64 + below(15)],
        () => [of(type), pick(is64 ? [0x79, 0x7a, 0x7b, 0xc2, 0xc3, 0xc4] : [0x67, 0x68, 0x69, 0xc0, 0xc1, 0x45])],
        () => (is64 ? [of(I32), 0xac + below(2)] : rarely(9) ? [0x3f, 0] : [of(I64), pick([0xa7, 0xa7, 0x50])]),
        () => (is64 ? binary() : [of(other), of(other), (other === I32 ? 0x46 : 0x51) + below(10)]),
        () => [
          address(),
          pick(is64 ? [0x29, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35] : [0x28, 0x2c, 0x2d, 0x2e, 0x2f]),
          offset(),
        ],
        () => [of(type), of(type), of(I32), 0x1b],
        () => [of(type), 0x22, local(type)],
      ])();
    };
    const saved = locals.map((type, n) => [small(160 + 8 * n), 0x20, n, type === I32 ? 0x36 : 0x37, 0, 0]);
    return vector(
      flat([vector(own.map(type => [1, type])), list(below(6), () => code(VOID, 6)), saved, code(result, 6), END]),
    );
  };
  const exported = (name: string, what: number, n: number) => [vector([...Buffer.from(name)]), what, n];
  const bytes = Buffer.from(
    flat([
      [0, 97, 115, 109, 1, 0, 0, 0],
      section(
        1,
        functions.map(f => [0x60, vector(f.params), vector(f.result === VOID ? [] : [f.result])]),
      ),
      section(3, [...functions.keys()]),
      section(4, [[0x70, 0, functions.length + 1]]),
      section(5, [rarely(2) ? [0, 1] : [1, 1, 1 + below(3)]]),
      section(6, [[I32, 1, small(40), END], ...[I32, I64].map(type => [type, 1, constant(type), END])]),
      section(7, [exported("memory", 2, 0), exported("g", 3, 1), ...functions.map((_, n) => exported("f" + n, 0, n))]),
      section(9, [[0, small(0), END, vector([...functions.keys()])]]),
      section(10, functions.map(bodyOf)),
      section(11, [[0, small(3), END, vector(list(80, () => below(256)))]]),
    ]),
  );
  new WebAssembly.Module(bytes);
  return {
    label: "wasm",
    setup: [
      `const e = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from("${bytes.toString("base64")}", "base64"))).exports, out = [];`,
    ],
    steps: functions.map(
      ({ params }, n) =>
        `try { ${rarely(5) ? pick(BETWEEN) : ""} out.push(show(e.f${n}(${params.map(p => (rarely(9) ? "odd()" : p === I32 ? "int32()" : "bigint()")).slice(+rarely(20))}))); } catch (error) { out.push(error.name); }`,
    ),
    result:
      "[...out, show(e.g.value), show(new Int32Array(e.memory.buffer, 0, 160)), show(new Int32Array(e.memory.buffer, 65504))]",
  };
}
