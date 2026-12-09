import { measure } from "./harness.ts";

type Value = null | boolean | number | string | Value[] | Map<string, Value>;

let x: i32 = 1;
function make(depth: int): Value {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const kind = (x >>> 16) % (depth > 0 ? 6 : 4);
  if (kind < 4 && depth < 4) return kind === 0 ? null : kind === 1 ? (x & 256) !== 0 : kind === 2 ? (x >> 12) / 4 : "s" + (x >>> 24);
  const list: Value[] = [];
  for (let i = 0; i < 5; i++) list.push(make(depth - 1));
  if ((kind & 1) === 0) return list;
  const map = new Map<string, Value>();
  while (list.length > 0) map.set("k" + list.length, list.pop() ?? null);
  return map;
}

function clone(v: Value): Value {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(clone);
  const out = new Map<string, Value>();
  for (const [k, e] of v) out.set(k, clone(e));
  return out;
}

function same(a: Value, b: Value): boolean {
  if (a === null || typeof a !== "object") return (b === null || typeof b !== "object") && a === b;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((e, i) => same(e, b[i]));
  if (!(b instanceof Map) || a.size !== b.size) return false;
  for (const [k, e] of a) {
    const other = b.get(k);
    if (other === undefined || !same(e, other)) return false;
  }
  return true;
}

function weight(v: Value): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.length;
  if (v === null || typeof v === "boolean") return v ? 1 : 0;
  let sum: number = 0;
  if (Array.isArray(v)) for (const e of v) sum += weight(e);
  else for (const e of v.values()) sum += weight(e);
  return sum;
}

const root = make(8);
measure(8, () => {
  let sum: number = 0;
  for (let round = 0; round < 10; round++) {
    const copy = clone(root);
    sum += weight(copy) + (same(root, copy) ? 1 : 0);
  }
  return sum;
});
