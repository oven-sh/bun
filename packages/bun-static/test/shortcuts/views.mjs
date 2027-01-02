import { fresh, noisy, ODD, steps, table } from "./show.mjs";

const CLASSES = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64"
  .split(" ")
  .map(name => globalThis[name + "Array"]);
const ITEMS = [1, -2, 300.5, 0, 2 ** 32 + 5, NaN];
const POSITIONS = [undefined, 0, -0, 1, 2, 1.5, -2, 6, 8, 16, 17, 2 ** 32, NaN, null, "1"];
const text = view => `${view.constructor.name} ${view.byteOffset} ${view.byteLength} ${view.buffer.byteLength} ${view}`;
const detach = view => (view.buffer.transfer(), view);
class Derived extends Int16Array {}
const MAKERS = [
  ...CLASSES.map(C => () => new C(ITEMS)),
  () => new Uint16Array([9, 9, ...ITEMS]).subarray(2),
  () => new Uint8Array(0),
  () => detach(new Int32Array(ITEMS)),
  () => new Derived(ITEMS),
  () => new Uint8Array(new ArrayBuffer(6, { maxByteLength: 9 })).fill(3),
  () => Buffer.from(new Uint8Array(ITEMS).buffer),
  () => Object.assign(new Uint8Array(ITEMS), { constructor: Int8Array }),
];
export const FEW = MAKERS.slice(8);
const SOURCES = [
  ...MAKERS,
  ...[ITEMS, [], [1, , 3], [1, "2", noisy("item", 3)], [1n], { length: 2 }, { length: 2, 1: 5 }].map(x => () => x),
  ...[fresh("12\u{1f600}"), new Set([4]), 3, 2.5, -1, -0, ...ODD].map(x => () => x),
];

export function all() {
  table("new", (make, C) => text(new C(make())), SOURCES, CLASSES);
  table("call", C => C(new ArrayBuffer(8)), [Uint8Array, Float64Array]);
  const over = (C, start, count) => {
    const view = new C(new ArrayBuffer(16), start, count);
    return [view.byteOffset, view.byteLength, view instanceof C];
  };
  table(
    "over",
    over,
    [Uint8Array, Int16Array, Float64Array, Derived, DataView],
    POSITIONS,
    POSITIONS.filter(n => n !== -2),
  );
  table("uneven", C => new C(new ArrayBuffer(6)).length, CLASSES);
  const maps = [undefined, (x, n) => n, x => noisy("result", x), () => 1n, x => x.a.b, 5];
  table("from", (make, C, f) => text(C.from(make(), f)), SOURCES, [Uint8Array, Float32Array, Derived], maps);
  table("alloc", a => [Buffer.alloc(a), Buffer.allocUnsafe(a).length], [0, 3, 2.5, -1, "3", undefined]);
  const others = [() => new DataView(new ArrayBuffer(1)), () => new ArrayBuffer(1), () => detach];
  others.push(() => Object.setPrototypeOf(others[0](), Object.prototype));
  table("isView", make => ArrayBuffer.isView(make()), [...SOURCES, ...others]);
  table("subarray", (make, a, b) => text(make().subarray(0).subarray(a, b)), FEW.toSpliced(3, 1), POSITIONS, POSITIONS);
  table("slice", (make, a, b) => text(make().slice(a, b)), FEW, POSITIONS, POSITIONS);
  function set(make, source, at) {
    const view = make();
    return (view.set(source(), at), `${view}`);
  }
  table("set", set, FEW, SOURCES, [undefined, 0, 1, 1.5, 6, 7, -1]);
  function copy(at, from, to) {
    const bytes = Buffer.from("abcdefgh");
    return [bytes.copy(bytes, at, from, to), `${bytes}`];
  }
  table("copy", copy, POSITIONS, POSITIONS, POSITIONS);

  const callbacks = [
    (x, n, view) => (steps.push(x, n, view.length), x < 0),
    x => x !== 7,
    (x, n, view) => (steps.push(x), n === 1 && detach(view), 0),
    x => noisy("result", x),
    x => x.a.b,
    null,
  ];
  for (const name of ["forEach", "some", "every", "find", "findIndex", "map"])
    table(name, (make, f) => make()[name](f), MAKERS, callbacks);
  const add = (sum, x, n, view) => (n === 3 && detach(view), `${sum},${x}`);
  table("reduce", make => [make().reduce(add, undefined), make().reduce(add)], MAKERS);

  function sum(make, change) {
    let [view, total, count] = [make(), 0, 0];
    for (const x of view) {
      total += (x | 0) * 2;
      if (++count === 2 && change(view)) break;
    }
    return total;
  }
  table("of", sum, MAKERS, [() => false, () => true, view => !detach(view), view => !view.fill(1), view => view.a.b]);
  return sum;
}
export const sum = all();
