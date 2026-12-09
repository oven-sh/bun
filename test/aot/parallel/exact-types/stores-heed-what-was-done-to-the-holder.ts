// A typed store of a Value does what an ordinary store does, whatever the slot holds and whichever two things were done to the holder.
// STATISTIC: FieldsWithEmbeddedValues = 1
// COUNTER: operationAOTTryCreateEmbeddedValue >= 1000
import type { Exact, Value, int32 } from "bun";

type Holder = Exact<{ id: int32; at?: Value<{ x: number }> | null }>;

const make = (): Holder => ({ id: 1, at: { x: 1 } });
function store(holder: Holder, x: number) { holder.at = { x }; }
const read = (holder: Holder) => holder.at?.x;

let seen: unknown[] = [];
const states: (() => Holder)[] = [make, () => ({ id: 1 }), () => ({ id: 1, at: null }), () => { const it = make(); seen.push((it as any).at); return it; }];
function Returns(o: object) { return o; }
class Stamps extends (Returns as any) { #own = 1; more = () => this.#own; }
class Defines extends (Returns as any) { at = { x: 9 }; }
const changes: ((o: any) => unknown)[] = [
  o => o, Object.freeze, Object.seal, Object.preventExtensions,
  o => Object.defineProperty(o, "at", { writable: false }), o => Object.defineProperty(o, "at", { enumerable: false }), o => Object.defineProperty(o, "at", { configurable: false }),
  o => Object.defineProperty(o, "at", { configurable: true, get: () => ({ x: 7 }), set: v => { seen.push(v); } }), o => Object.defineProperty(o, "id", { writable: false }),
  o => Object.setPrototypeOf(o, { set at(v: unknown) { seen.push(v); } }), o => Object.setPrototypeOf(o, Object.freeze({ at: { x: 8 } })), o => Object.setPrototypeOf(o, null),
  o => delete o.at, o => delete o.id, o => (o.other = 1), o => (o.at = 5), o => (o.id = "a"),
  o => new (Stamps as any)(o), o => new (Defines as any)(o),
];
const attempt = (f: () => unknown) => { try { f(); } catch (error) { seen.push((error as Error).name); } };
for (const state of states) for (const first of changes) for (const second of changes) for (const hasHeir of [false, true]) {
  seen = [];
  const holder = state(), heir = hasHeir ? Object.create(holder) : null;
  attempt(() => first(holder));
  attempt(() => second(holder));
  for (let x = 2; x < 5; x++) {
    seen.push(read(holder), heir?.at?.x);
    attempt(() => store(holder, x));
  }
  console.log(Bun.inspect([seen, read(holder), Object.getOwnPropertyDescriptors(holder)], { depth: 9 }).replace(/\s+/g, " "));
}
