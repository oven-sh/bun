// Leaves of the wrong type, leaves of each size in each order, and Exact types that share a layout and differ in a member's type.
// STATISTIC: FieldsWithEmbeddedValues = 9
import type { Exact, Value, int32 } from "bun";

type Leaves = Value<{ n: number; b: boolean }>;
type Holder = Exact<{ v: Value<{ inner: Leaves; pair: Value<[number, boolean]> }> }>;
const make = (n: number, b: boolean): Holder => ({ v: { inner: { n, b }, pair: [n, b] } });
function store(it: Holder, n: number, b: boolean) { it.v = { inner: { n, b }, pair: [n, b] }; }
function add(leaves: Leaves) { let sum = leaves.n; for (let i = 0; i < 3; i++) sum += leaves.n; return [sum, typeof leaves.n, leaves.b === true, leaves.b]; }
const show = (it: Holder) => [it.v.inner.n + it.v.pair[0], it.v.inner.b, it.v.pair[1], add({ ...it.v.inner }), add((it as any).v.inner)];
const anything: any[] = [1.5, 7, true, "text", -0, 5n, null, undefined, { valueOf: () => 2 }, [3]];
const holders = anything.flatMap(n => anything.flatMap(b => { const stored = make(0, false); store(stored, n, b); return [make(n, b), stored]; }));
holders.push({ v: { inner: { n: "written" as any, b: {} as any }, pair: [[] as any, 0.5 as any] } });
Bun.gc(true);
for (const it of holders) console.log(Bun.inspect(show(it)).replace(/\s+/g, " "));

type Counted = Exact<{ count: Value<{ i: int32 }> }>;
const counted = (): Counted => ({ count: { i: 1 } });
for (const wrong of anything) {
  const from = counted(), to = counted();
  (from as any).count["i" + "".repeat(process.argv.length)] = wrong;
  to.count = { i: from.count.i };
  console.log(to.count.i);
}

type Orders = Exact<{
  a: Value<[int32, number, boolean]>; b: Value<[int32, boolean, number]>; c: Value<[number, int32, boolean]>;
  d: Value<[number, boolean, int32]>; e: Value<[boolean, int32, number]>; f: Value<[boolean, number, int32]>;
}>;
const orders = (i: int32, n: number, t: boolean): Orders => ({ a: [i, n, t], b: [~i, !t, -n], c: [n / 3, i ^ 1, t], d: [n / 7, !t, i ^ 2], e: [t, i ^ 4, n / 9], f: [!t, n / 11, i ^ 8] });
const neighbors = [orders(-1, Math.PI, true), orders(0x7fffffff, -1e300, false), orders(0, 0.1, true)];
Bun.gc(true);
for (const o of neighbors) {
  console.log(o.a[0], o.a[1], o.a[2], o.b[0], o.b[1], o.b[2], o.c[0], o.c[1], o.c[2], o.d[0], o.d[1], o.d[2], o.e[0], o.e[1], o.e[2], o.f[0], o.f[1], o.f[2]);
  console.log(JSON.stringify(o), Object.values(o).join());
}

type Box<T> = Exact<{ held: T; at: Value<[number]> }>;
const ofInt = (): Box<int32> => ({ held: 0x41414141, at: [1] });
const ofText = (): Box<string> => ({ held: "text", at: [2] });
const ofFlag = (): Box<boolean> => ({ held: true, at: [3] });
const ofObject = (): Box<{ length: number }> => ({ held: { length: 1 }, at: [4] });
const readAsText = (box: Box<string>) => [box.held?.length, box.at[0]];
for (const create of [ofInt, ofText, ofFlag, ofObject] as (() => any)[]) {
  const boxes = [create(), ...anything.map(held => { const box = create(); box.held = held; return box; })];
  Bun.gc(true);
  console.log(JSON.stringify(boxes[0]), boxes.map(box => `${typeof box.held} ${box.held} ${readAsText(box)} ${box.at[0]}`).join());
}
