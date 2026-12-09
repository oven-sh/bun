// Embedded values are evaluated, read and replaced in the order that the source says, also where the optimizer sees every use.
// STATISTIC: FieldsWithEmbeddedValues = 3
import type { Exact, Value, int32 } from "bun";

enum Unit { Pixel, Em }
type Point = Value<{ x: number; y: number }>;
type Shape = Exact<{ id: int32; at: Point; style?: Value<{ unit: Unit; shown: boolean; edges: Value<[int32, Point]> }>; next: Shape | null }>;

const log = <T>(value: T): T => (console.log("evaluated", value), value);
const make = (id: int32, x: number): Shape => ({ id, at: { x, y: x / 2 }, next: null });
const constants: Shape[] = [{ id: 1, at: { x: 1, y: 2 }, next: { id: 2, at: { x: 3, y: 4 }, next: null } }];
console.log(constants[0].next!.at.y, constants[0].next?.next?.at.y, constants[0]["at"]["x"]);

const ordered: Shape = { next: log(null), at: { x: log(1.5), y: log(-0) }, id: log(3) | 0 };
log(ordered).style = { unit: log(Unit.Em), shown: log(true), edges: [log(4) | 0, { x: Infinity, y: NaN }] };
console.log(ordered.style!.edges[1].x, ordered.style?.shown, ordered.style?.unit, ordered);

function neverEscapes(count: int32) {
  const shape = make(count, 1);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    shape.at = { x: shape.at.y, y: shape.at.x + i };
    if (i % 3 === 0) shape.style = { unit: Unit.Pixel, shown: i % 2 === 0, edges: [i | 0, { x: i, y: i }] };
    if (i % 5 === 0) delete shape.style;
    if (i % 7 === 0) shape.style = undefined;
    sum += shape.at.x + (shape.style && shape.style.shown ? shape.style.edges[0] : 0) + Object.keys(shape).length;
  }
  return sum;
}
console.log(neverEscapes(0), neverEscapes(1000));

function readRightAfterBirth(x: number) {
  const fresh: Exact<{ only: Point }> = { only: { x, y: x } };
  return [(fresh as any).only.x, typeof (fresh as any).only, { ...(fresh as any) }, fresh.only.y];
}
for (let i = 0; i < 3; i++) console.log(readRightAfterBirth(i));

const move = (shape: Shape) => { shape.at = { x: shape.at.x + 1, y: 0 }; };
function changedBetweenReads(a: Shape, b: Shape) {
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(a.at.x);
    if (i & 1) (b as any).at.x += 10;
    else move(b);
    seen.push(a.at.x);
  }
  return seen.join();
}
const aliased = make(1, 1);
console.log(changedBetweenReads(aliased, aliased), changedBetweenReads(make(1, 1), aliased));

const length = (point: Point) => Math.hypot(point.x, point.y);
const apart = make(5, 8);
const { y, x: across } = apart.at;
console.log(y, across, length({ ...apart.at }), apart.style === undefined, apart.style != null, !apart.at, apart.at ? 1 : 2);

for (const lie of ["1", null, undefined, 1n, { valueOf: () => log(1) }, [2]] as any[]) {
  const shape: Shape = { id: 0, at: { x: lie, y: 1 }, next: lie };
  shape.style = { unit: lie, shown: lie, edges: [0, { x: 0, y: 0 }] };
  console.log(shape.at.x === lie, shape.style.shown === lie, shape.style.unit === lie, shape.next === lie, shape.at.y);
}

const kept = make(6, 6);
try { kept.at = { x: 100, y: ((): number => { throw new Error("half way"); })() }; } catch {}
console.log(kept.at.x);

function* walk(shape: Shape): Generator<number, void, number> {
  for (let i = 0; i < 3; i++) shape.at = { x: shape.at.x + 1, y: (yield shape.at.x) ?? i };
}
for (const x of walk(kept) as Iterable<number>) console.log(x, kept.at.y);
const later = async (): Promise<Shape> => ({ id: 7, at: { x: await 1, y: await 2 }, next: await null });
console.log((await later()).at.y, await later());

function dot(a: Shape, b: Shape, scale: number) {
  return a.at.x * b.at.x * scale + a.at.y / b.at.y - 1;
}
const moved = make(8, 8), withGetter = { get at() { return log({ x: 2, y: "4" }); } };
console.log(dot(moved, apart, 0.5), dot(moved, withGetter as any, 1), dot(moved, moved, { valueOf: () => (move(moved), 2) } as any), dot(make(0, 0), make(0, -0), 1));
try { dot(moved, null as any, 1); } catch (error) { console.log((error as Error).name); }

moved.at = { x: (() => {}) as any, y: class {} as any };
console.log((moved.at.x as any).name, (moved.at.y as any).name);
