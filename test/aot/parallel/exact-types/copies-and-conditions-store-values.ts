// A spread and a conditional store what they store under `bun run`, whatever they are given.
// STATISTIC: FieldsWithEmbeddedValues = 3
// COUNTER: operationAOTHasOnlyNames >= 50
import type { Exact, Value } from "bun";
import { runInNewContext } from "node:vm";

type Point = Value<{ x: number; y: number }>;
type Shape = Exact<{ at: Point; box?: Value<{ from: Point; to: Point }> | null; size: Value<[number, number]> }>;

const make = (): Shape => ({ at: { x: 1, y: 2 }, size: [3, 4] });
const show = (value: unknown) => console.log(Bun.inspect(value, { depth: 9 }).replace(/\s+/g, " "));
const note = <T>(value: T) => (show(["evaluated", value]), value);
const attempt = (f: () => void) => { try { f(); } catch (error) { show([(error as Error).name, (error as Error).stack!.split("\n")[1].match(/\d+:\d+/)![0]]); } };

class Made { x = 1; y = 2; }
const sources: any[] = [
  { x: 5, y: 6 }, { y: 6, x: 5 }, { x: 5 }, {}, { x: 5, y: 6, z: 7 }, { "x,y": 1 }, { x: 5, y: 6, 0: 7 }, { x: 5, y: 6, [Symbol.for("s")]: 7 }, { x: 5, [Symbol("y")]: 6 },
  { x: "a", y: null }, { get x() { return note(5); }, y: 6 }, { x: 5, get y() { throw new RangeError(); } }, Object.create({ x: 5, y: 6 }), Object.freeze({ x: 5, y: 6 }),
  ...[{ enumerable: false }, { writable: false }, { get: () => note(6) }].flatMap(how => [{ x: 5, y: 6 }, JSON.parse('{"x":5,"y":6}'), runInNewContext("({ x: 5, y: 6 })")].map(it => Object.defineProperty(it, "y", how))),
  ...[{ z: 7 }, { 0: 7 }, { [Symbol.for("s")]: 7 }].map(more => Object.assign({ x: 5, y: 6 }, more)), Object.assign(() => {}, { x: 5, y: 6 }), Object.assign([7], { x: 5, y: 6 }), 5, make(),
  new Proxy({ x: 5, y: 6 }, { get: (_, key) => note(key).toString().length }), new Made(), null, undefined, "ab", [5, 6],
  ...['{"x":5,"y":6}', '{"y":6,"x":5}', '{"x":5}', '{"x":5,"y":6,"z":7}', '{"x":5,"y":6,"0":7}', '{"x":5,"y":6,"__proto__":7}'].map(text => JSON.parse(text)),
];
for (const source of sources as Point[]) attempt(() => {
  const a = make(), b = make();
  a.at = { ...source };
  b.at = { ...source, y: note(8), x: b.at.x + b.at.y };
  b.box = { from: { ...a.at, x: note(9) }, to: { ...b.at } };
  show([a, b, (a as any).at === source]);
});
for (const source of sources) {
  const shape = make();
  Object.assign(shape, { at: source, box: { from: source } });
  attempt(() => { const { y = note(0), x } = shape.at; show([x, y]); });
  attempt(() => { const { from: { x }, to: { y } = note({ x: 0, y: x }) } = shape.box!; show([x, y]); });
  attempt(() => { try { var { at: { x, y } } = shape; } finally { show([x!, y!]); } });
}
for (const source of [null, [5, 6], [5], [5, 6, 7], [5, , ], "ab", new Set([5, 6])]) {
  const b = make();
  if (source) (b as any).size = source;
  const [width, height = note(0)] = b.size;
  show([width, height, b.size.length, Math.max(...b.size), b]);
}

function* breaks() { try { yield note(5); throw new RangeError(); } finally { note("closed"); } }
for (const create of [null, () => [5], () => "ab", breaks, () => 5, () => undefined]) {
  const shape = make();
  const reset = () => create && ((shape as any).size = create());
  attempt(() => { reset(); const [width, height] = shape.size; show([width, height]); });
  attempt(() => { reset(); let [width] = shape.size; show(++width); });
  attempt(() => { reset(); const [, height] = shape.size; show(height); });
  attempt(() => { reset(); try { var [width, height] = shape.size; } finally { show([width!, height!]); } });
  let peek = () => 0;
  attempt(() => { reset(); peek = () => width; const [width, height] = shape.size; show(height); });
  attempt(() => show(peek()));
}

// A copy is taken before what follows it runs.
const moved = make();
function move() { moved.at = { x: 10, y: 20 }; return 30; }
moved.at = { ...moved.at, y: move() };
moved.box = { from: { ...moved.at }, to: { x: move(), y: moved.at.y } };
show(moved);

for (const choice of [0, 1, 2, 3]) {
  const shape: Shape = {
    at: note(choice) ? { x: note(1), y: await 2 } : { ...moved.at },
    box: choice > 2 ? undefined : choice > 1 ? null : { from: choice ? { x: 1, y: 1 } : { x: 2, y: 2 }, to: { x: 3, y: 3 } },
    size: 1 > 2 ? [0, 0] : [note(choice), 1],
  };
  show([typeof shape.box, JSON.stringify(shape)]);
  shape.box &&= { from: { x: note(4), y: 4 }, to: { ...shape.at } };
  shape.box ??= { from: { x: note(5), y: 5 }, to: { ...shape.at } };
  const { from: { x }, to: { y } } = shape.box;
  show([x, y, [shape].map(({ at: { x }, size: [, height] }) => x + height), shape]);
}

for (const start of [1, "a", 1n, { valueOf: () => note(2) }] as number[]) attempt(() => {
  const shape = make();
  let sum = start;
  sum += shape.at.x * shape.at.y;
  sum *= shape.size[1];
  show(sum);
});
