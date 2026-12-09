"use dough";
// Code that outlasts the realms and classes that it meets lets go of what its caches know of these.
import { heapLeft, weak } from "dough";
import { collectAll, NativeFunction } from "./index.ts";
import { Cache, Closure, Code, Fill, hashOfName, isMadeAnew, isObjectPrototype, NO_SHAPE, NOBODY, Op, opAt, Realm, Shape } from "./index.ts";
import type { JS, JSObject } from "./index.ts";

/** What gets caches in that realm is noted. */
export const staying = { realm: null as Realm | null };
let codes = weak<Code>(0);
let count = 0;

export function noteStaying(code: Code): void {
  "use cold";
  if (count === codes.length) {
    const old = codes;
    let left = 0;
    for (let i = 0; i < count; i++) if (old[i] != null) left++;
    codes = weak<Code>(2 * left + 1024);
    count = 0;
    for (let i = 0; i < old.length; i++) if (old[i] != null) codes[count++] = old[i];
  }
  codes[count++] = code;
}

function makerOf(proto: JSObject): JS {
  const slot = proto.shape.find("constructor");
  return slot < 0 ? undefined : proto.slot(slot);
}

function isOfClassMadeAnew(proto: JSObject): boolean {
  const maker = makerOf(proto);
  return maker instanceof Closure && isMadeAnew(maker);
}

/** They are of two classes that the same text has made, or two realms. */
export function areKindred(a: Shape, b: Shape): boolean {
  if (a.proto === b.proto || a.proto === null || b.proto === null) return false;
  const isAbove = a.proto instanceof Closure, x = isAbove ? a.proto : makerOf(a.proto), y = isAbove ? b.proto : makerOf(b.proto);
  if (x instanceof Closure) return y instanceof Closure && x.code === y.code;
  return x instanceof NativeFunction && y instanceof NativeFunction && x.realm !== y.realm && x.name === y.name;
}

const MANY = 2048;
let [passers, leftOver] = [0, 0];

export function notePassing(proto: JSObject): void {
  if (isOfClassMadeAnew(proto) || isObjectPrototype(proto)) passers += isObjectPrototype(proto) ? MANY >> 3 : 1;
}

/** Nothing is running. */
export function collectWhatHasPassed(): void {
  if (passers < MANY || heapLeft() < leftOver * 1.5) return;
  collectAll();
  [passers, leftOver] = [0, heapLeft()];
}

function isPassing(shape: Shape): boolean {
  const first = shape.proto, home = staying.realm!.objectProto;
  if (first === null || first === home) return false;
  if (isOfClassMadeAnew(first)) return true;
  for (let o: JSObject | null = first; o !== null; o = o.shape.proto) if (isObjectPrototype(o)) return o !== home;
  return false;
}

function isOfProperty(c: Cache, code: Code): boolean {
  if (c.usedAt === 0 || c.usedAt + 3 >= code.ops.length || typeof c.key !== "string" || c.key === "length") return false;
  const op = opAt(code, c.usedAt), number = code.ops[c.usedAt + (op === Op.GetProp ? 3 : 2)];
  return (op === Op.GetProp || op === Op.SetProp) && number < code.caches.length && code.caches[number] === c;
}

function letGo(c: Cache, code: Code): void {
  const isOwn = isPassing(c.own), isOther = isPassing(c.other) || isPassing(c.known) || isPassing(c.holder.ownShape);
  if (!(c.more?.forgetIf(isPassing) === true || isOwn || isOther)) return;
  if (isOwn) c.own = NO_SHAPE;
  if (isOther) [c.other, c.known, c.holder] = [NO_SHAPE, NO_SHAPE, NOBODY];
  if (isOther && !c.isPrivate) c.value = c.isCrowded ? c.key : undefined;
  if (c.hasLetGo && c.known === NO_SHAPE && isOfProperty(c, code)) {
    c.hash = hashOfName(c.key as string) & 0xffff;
    c.fill |= Fill.Full | Fill.Crowded;
    c.value = c.key;
  } else if (!c.isCrowded) c.fill = 0;
  c.hasLetGo = true;
  c.show();
}

export function letGoOfPassing(): void {
  for (let i = 0; i < count; i++) {
    const code = codes[i];
    for (let at = 0; code != null && at < code.caches.length; at++) {
      for (let c: Cache | null = code.caches[at]; c !== null; c = c.copies) if (!c.isRelied && c.path === 0 && !c.isInChain) letGo(c, code);
    }
  }
}
