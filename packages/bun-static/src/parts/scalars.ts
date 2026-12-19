// Literals that are never made, because the program only takes them apart. This needs sealed built-ins.
//
// A register that may have one gets a variable for each key that is read, and one more that says whether those count. If they do, the
// register itself has some other object, which is only tested. So it can have any real value too, and nothing need be known of those.

import type { Reg } from "../lower";
import { HIDDEN } from "../scope";
import type { RegInstr } from "../ssa";
import { isWithin, typeOfStruct, TYPES, type Struct } from "./annotations";
import { isReturnedAtOnce } from "./escape";
import type { Block, Flow } from "./flow";
import { HOLE, VARIABLES } from "./lower";

/** A pattern has ITERATES among its keys, and a cast the complement of its type. */
export type Key = string | number;
const ITERATES = -1;
const [MAX_KEYS, MAX_COPIES] = [8, 12];

const nameOf = ({ op, x }: RegInstr) => (op === "runtime" ? x : op);
export const isCopy = (i: RegInstr) =>
  i.op === "mov" || (i.op === "cast" && !!(i.x & TYPES.object)) || nameOf(i) === "take";
export const isLiteral = ({ op, x }: RegInstr) =>
  op === "object" || op === "packed" || op === "make" || (op === "array" && !x);
/** Those of a record go by their offsets. */
export const keysOf = ({ op, x, args }: RegInstr) =>
  op === "make" ? args.map((_, n) => `@${VARIABLES + 8 * n}`) : x?.keys;
/** The key that an instruction reads of its first operand. */
export function keyReadBy(i: RegInstr, flow: Flow): Key | undefined {
  if (i.op === "field") return `@${flow.constants[i.args[1]]!.x}`;
  if (i.op !== "get" && nameOf(i) !== "taken") return;
  const key = flow.constants[i.args[1]]?.x;
  if (typeof key === "number") return Object.is(key, key >>> 0) ? key : undefined;
  return typeof key === "string" && !key.startsWith(HIDDEN) && !(key in Object.prototype) ? key : undefined;
}
function isTest(i: RegInstr, flow: Flow) {
  if (i.op === "is") return i.x === "undefined" || i.x === "%nullish";
  if (i.op === "seq") return i.args.some(r => flow.constants[r] && flow.constants[r].x == null);
  return /^(br|not|nonnull|close)$/.test(nameOf(i));
}

/** The registers that the value may get to and the keys that are read there, if that is all. "returned" is the same for the caller. */
function usesOf(flow: Flow, first: Reg, returned?: Key[]) {
  const [copies, keys] = [new Set([first]), new Set<Key>()];
  for (const r of copies) {
    if (flow.slots.has(r) || r <= flow.lowering.sentValue || copies.size > MAX_COPIES) return;
    for (const i of flow.usersOf(r)) {
      const key = keyReadBy(i, flow);
      if (nameOf(i) === "take") keys.add(ITERATES);
      if (i.op === "cast") keys.add(~i.x);
      if (key !== undefined) keys.add(key);
      else if (isCopy(i)) copies.add(i.dst);
      else if (i.op === "ret" && returned) for (const key of returned) keys.add(key);
      else if (!isTest(i, flow)) return;
    }
  }
  return keys.size <= MAX_KEYS ? { copies, keys: [...keys] } : undefined;
}

/** The keys of each such register. A copy has no more than its original. */
export function findScalars(flow: Flow, blocks: Block[], isSource: (i: RegInstr) => boolean, returned?: Key[]) {
  const found = new Map<Reg, Key[]>();
  for (const b of blocks)
    for (const i of b.instrs) {
      const uses = (isLiteral(i) || i.op === "call" || i.op === "argument") && usesOf(flow, i.dst, returned);
      if (uses && uses.keys.length && isSource(i))
        for (const r of uses.copies) found.getOrInsertComputed(r, () => usesOf(flow, r, returned)!.keys);
    }
  return found;
}
export const returnsLiteral = ({ blocks }: Flow) =>
  blocks.some(b => b.instrs.some(i => isLiteral(i) && isReturnedAtOnce(b, i)));

/** What a literal has for the keys, unless a prototype has a say. An array has no "names". */
export function fieldsOf<V extends { constant?: unknown }>(
  keys: Key[],
  names: unknown[] | undefined,
  values: V[],
  constant: (x: unknown) => V,
  struct?: Struct,
) {
  if (names?.some(name => typeof name !== "string") || values.some(v => v.constant === HOLE)) return;
  const fields = new Map<Key, V>();
  if (struct?.owned.length) return;
  const type = struct ? typeOfStruct(struct) : TYPES.object;
  for (const key of keys) {
    const found =
      typeof key === "number" && key < ITERATES
        ? isWithin(type, ~key) && constant(undefined)
        : names
          ? typeof key === "string" && !/^\d/.test(key) && (values[names.lastIndexOf(key)] ?? constant(undefined))
          : key === "length" || key === ITERATES
            ? constant(values.length)
            : typeof key === "number" && values[key];
    if (!found) return;
    fields.set(key, found);
  }
  return fields;
}
