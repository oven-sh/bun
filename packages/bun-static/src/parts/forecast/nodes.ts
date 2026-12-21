// Without a profile, the objects that get packed are the nodes of linked structures, since those tend to be many and to stay.
// A node is made with a null that is later replaced by an object.

import { RUNTIME } from "../../runtime";
import type { RegInstr } from "../../ssa";
import { TYPES, type Struct } from "../annotations";
import type { Flow } from "../flow";
import { flagsOf, functionOf, IS_SYSTEM, type IrFunction, type IrInstr } from "../ir";
import { arePackable, guessedWith, guessedWithName, lieAbout, PACKS_ALL, savingOf, type Guess } from "../packing";
import { KINDS, originOf, storedAt, usualOriginsAt } from "../predict";
import { targetOf } from "./callees";
import { familyOf, instanceOf } from "./layouts";
import { predictionOf } from "./scramble";

type Form = Pick<Guess, "name" | "isInstance" | "keys">;
/** Beside KINDS, of what a field is given. */
const [UNKNOWN, BITS, STARTS_NULL, IS_LINKED] = [512, 1024, 2048, 4096];
/** In bytes. It also has to be a quarter of the object. */
const MIN_SAVING = 16;
/** The objects with these keys. */
export interface Sighting extends Form {
  kinds: number[];
  /** They get other keys, or are reflected on. */
  isIrregular: boolean;
}

const formWith = (keys: string[], isInstance: boolean): Form | undefined =>
  arePackable(keys) ? { name: Bun.hash.crc32(isInstance + " " + keys) || 1, isInstance, keys } : undefined;
function formOfInstance(id: number) {
  const { struct, finished } = instanceOf(id);
  if (!(struct & RUNTIME.HIDES_THIS) || finished.size !== 1) return;
  const [{ keys, isOpen }] = finished.keys();
  return isOpen ? undefined : formWith(keys, true);
}
const forms = new WeakMap<object, Form | undefined>();
const formOf = (n: number) =>
  forms.getOrInsertComputed(originOf(n), ({ kind, fn }: any) => {
    if (kind === "instance") return formOfInstance(fn);
    const [stage] = (kind === "literal" && familyOf(n)?.finished.keys()) || [];
    return stage && formWith(stage.keys, false);
  });
function formOfNew(id: number, i: IrInstr) {
  const callee = targetOf(predictionOf(id, i.index))?.callee;
  return callee && functionOf(callee) ? formOfInstance(callee) : undefined;
}

const REFLECTS = /^p?((Object|Reflect|JSON)\.(?!is$|prototype|hasOwn)|structuredClone$|spreadSlowly$)/;
/** Whether it gets at fields other than by their names, which takes longer once they are packed. */
function reflects({ id, constants }: IrFunction, { op, x, args, index }: IrInstr) {
  if (op === "get") return !constants[args[1]];
  if (op === "runtime") return /^(clone|spread)$/.test(x);
  return op === "call" && REFLECTS.test(constants[args[0]]?.x?.name ?? predictionOf(id, index)?.targets[0]?.[0]);
}

export function sightNodes(ids: Int32Array): Sighting[] {
  const all = new Map<number, Sighting>();
  const of = (form: Form) =>
    all.getOrInsertComputed(form.name, () => ({ ...form, kinds: form.keys.map(() => 0), isIrregular: false }));
  for (const id of ids) {
    if (flagsOf(id) & IS_SYSTEM) continue;
    const code = functionOf(id)!;
    const { blocks, constants } = code;
    const bits = new Set<number>();
    for (const { instrs } of blocks)
      for (const i of instrs) {
        if (i.op === "binary" && /^([|&^]|<<|>>)$/.test(i.x)) bits.add(i.dst);
        if (reflects(code, i))
          for (const form of usualOriginsAt(id, i.index).map(formOf)) if (form) of(form).isIrregular = true;
        if (i.op !== "object" && i.op !== "set") continue;
        const prediction = predictionOf(id, i.index);
        const stored = storedAt(id, i.index);
        const kindsAt = (n: number, isFirst: boolean) => {
          const kinds = stored?.[i.op === "set" ? 0 : n] || UNKNOWN;
          if (constants[i.args[n]]?.x === null) return isFirst ? STARTS_NULL : 0;
          return (
            kinds | (bits.has(i.args[n]) ? BITS : 0) | (!isFirst && kinds & (KINDS.record | UNKNOWN) ? IS_LINKED : 0)
          );
        };
        if (i.op === "object") {
          const form = stored && formWith(i.x.keys, false);
          form?.keys.forEach((_, n) => (of(form).kinds[n] |= kindsAt(n, true)));
          continue;
        }
        const key = constants[i.args[1]]?.x;
        for (const [origin, share] of prediction?.receivers ?? []) {
          const form = formOf(origin);
          if (!form) continue;
          const n = form.keys.indexOf(key);
          if (n >= 0) of(form).kinds[n] |= kindsAt(2, form.isInstance && originOf(origin).fn === id);
          else if (share > 0.5) of(form).isIrregular = true;
        }
      }
  }
  return [...all.values()];
}

function typeOf(kinds: number) {
  if (kinds & BITS) return TYPES.int;
  if (kinds & KINDS.number || !(kinds & ~(UNKNOWN | IS_LINKED))) return TYPES.any;
  // Such a field takes whatever it is given.
  if (kinds & UNKNOWN && kinds & KINDS.boolean) return TYPES.any;
  return (kinds & ~KINDS.nullish) === KINDS.boolean ? TYPES.boolean : TYPES.null;
}
export function guessNodes(sightings: Sighting[]): Guess[] {
  const all = new Map<number, Sighting>();
  for (const more of sightings) {
    const sum = all.getOrInsert(more.name, more);
    sum.isIrregular ||= more.isIrregular;
    sum.kinds = sum.kinds.map((kinds, n) => kinds | more.kinds[n]);
  }
  return [...all.values()].flatMap(({ name, isInstance, keys, kinds, isIrregular }) => {
    const isNode = !isIrregular && kinds.some(k => k & STARTS_NULL && k & IS_LINKED);
    const guess = { name, isInstance, keys, types: keys.map((key, n) => lieAbout(key, keys) || typeOf(kinds[n])) };
    return PACKS_ALL || (isNode && 4 * savingOf(guess) >= Math.max(20 + 8 * keys.length, 4 * MIN_SAVING)) ? guess : [];
  });
}

export const nodeMadeBy = (flow: Flow, i: RegInstr) => guessedWithName(formOfNew(flow.code.id, i as IrInstr)?.name);

const keysByRegister = new WeakMap<Flow, Map<number, string[]>>();
function keysIn({ blocks, constants }: Flow) {
  const keys = new Map<number, string[]>();
  for (const { instrs } of blocks)
    for (const { op, args } of instrs)
      if ((op === "get" || op === "set") && constants[args[1]])
        keys.getOrInsert(args[0], []).push(constants[args[1]]!.x);
  return keys;
}
/** Those that an access may meet, from the likeliest. */
export function nodesAt(flow: Flow, i: RegInstr, key: string): Struct[] {
  const all = guessedWith(key);
  if (!all.length) return all;
  const prediction = predictionOf(flow.code.id, (i as IrInstr).index);
  const met = (prediction?.receivers ?? []).flatMap(([n]) => all.find(({ id }) => id === formOf(n)?.name) ?? []);
  if (prediction?.receivers.length && !prediction.unknownReceivers && !prediction.manyReceivers)
    return [...new Set(met)];
  const keys = keysByRegister.getOrInsertComputed(flow, keysIn).get(i.args[0]) ?? [];
  return [...new Set([...met, ...all.filter(({ names }) => keys.every(key => names.includes(key)))])];
}
