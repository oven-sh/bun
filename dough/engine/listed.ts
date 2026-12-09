"use dough";
import { Fitted } from "./index.ts";
import { isAtStage, isMarked, makeRoom } from "dough";
import { Code, getProp, initProp, JSArray, JSObject, knownCaches, NativeFunction, newArray, Op, PlainObject, realm, storedAsPlanned } from "./index.ts";
import { assignFrom, canAdd, hasLeftStage, isOrdinary, NO_SHAPE, Shape, summaryOf } from "./index.ts";
import type { JS } from "./index.ts";

/** What an instruction does with all properties of an object, which a profile has listed. */
export const enum Listing {
  No,
  Spread,
  Assign,
  Keys,
  Values,
  Entries,
  HasOwn,
  HasOwnProperty,
}

/** A case in `Code.listed`. */
export const enum Listed {
  Stage,
  Layout,
  /** Of the properties. For `HasOwn`: whether it has it. */
  Count,
  /** In `knownCaches`: to read and to write each property. */
  First,
  Size,
}

export const MOST_LISTINGS = 4;

const CALLED: Atom[] = ["assign", "keys", "values", "entries", "hasOwn", "hasOwnProperty"];
const ARGUMENTS: u8[] = [2, 1, 1, 1, 2, 1];

/** To go by how it looks. */
export function listingAt(code: Code, op: Op, pc: u32): Listing {
  if (op !== Op.CallMethod) return op === Op.CopyProps ? Listing.Spread : Listing.No;
  const i = CALLED.findIndex(name => name === code.at.calleeNames.get(pc));
  return i >= 0 && code.ops[pc + 5] === ARGUMENTS[i] ? ((Listing.Assign + i) as Listing) : Listing.No;
}

export function originalFor(listing: Listing): NativeFunction {
  return (listing === Listing.HasOwnProperty ? realm.objectProto : realm.objectConstructor!).getProp(CALLED[listing - Listing.Assign]) as NativeFunction;
}

/** The register with the object whose properties are listed. */
export function listedIn(ops: Fixed<u16>, pc: u32, listing: Listing): u16 {
  "use inline";
  if (listing === Listing.Spread) return ops[pc + 2];
  return listing === Listing.HasOwnProperty ? ops[pc + 3] : listing === Listing.Assign ? (ops[pc + 4] + 1) & 0xffff : ops[pc + 4];
}

/** The register with the object that gets them, or with the name that is asked for. */
export function otherIn(ops: Fixed<u16>, pc: u32, listing: Listing): u16 {
  "use inline";
  return listing === Listing.Spread ? ops[pc + 1] : listing === Listing.HasOwn ? (ops[pc + 4] + 1) & 0xffff : ops[pc + 4];
}

export function hasNothing(v: JS): boolean {
  "use inline";
  return v == null || typeof v === "boolean";
}

export function shapeToList(v: JS): Shape {
  return isOrdinary(v) && !hasLeftStage(v) && !v.shape.isDict && !v.shape.hasIndices && summaryOf(v) !== null ? v.shape : NO_SHAPE;
}

export function shapeToFill(v: JS, source: JS): Shape {
  const shape = shapeToList(v);
  return shapeToList(source).names().every(name => shape.find(name) >= 0 || canAdd(shape, name)) ? shape : NO_SHAPE;
}

function isListed(code: Code, at: int, v: JS): boolean {
  "use inline";
  const stage = code.listed[at + Listed.Stage];
  const layout = code.listed[at + Listed.Layout];
  return (stage !== 0 && isAtStage(v, stage, stage) && (v as Fitted).spill === null) || (layout !== 0 && v instanceof PlainObject && isMarked(v, v.ownShape.layout, layout, layout));
}

/** Where the case of `v` is in `Code.listed`, or -1. */
export function caseOf(code: Code, pc: u32, v: JS): int {
  "use inline";
  for (let i = 0; i < code.listings[pc]; i++) if (isListed(code, (pc * MOST_LISTINGS + i) * Listed.Size, v)) return (pc * MOST_LISTINGS + i) * Listed.Size;
  return -1;
}

export function spreadAsListed(code: Code, at: int, source: JS, target: JS): void {
  "use inline";
  const first = code.listed[at + Listed.First];
  const count = code.listed[at + Listed.Count];
  for (let i = 0; i < count; i++) initProp(target, knownCaches[first + 2 * i + 1], getProp(source, knownCaches[first + 2 * i]));
}

function assign(code: Code, at: int, source: JS, target: JSObject): JS {
  "use inline";
  const first = code.listed[at + Listed.First];
  const count = code.listed[at + Listed.Count];
  const shape = (source as JSObject).shape;
  for (let i = 0; i < count; i++) {
    if (!storedAsPlanned(target, knownCaches[first + 2 * i + 1], getProp(source, knownCaches[first + 2 * i]))) return assignFrom(target, source as JSObject, shape, i);
  }
  return target;
}

function pair(name: string, value: JS): JSArray {
  "use inline";
  const elems: (JS | Empty)[] = [];
  makeRoom(elems, 2);
  elems.push(name);
  elems.push(value);
  return newArray(elems);
}

function list(code: Code, at: int, listing: Listing, source: JS): JSArray {
  "use inline";
  const first = code.listed[at + Listed.First];
  const count = code.listed[at + Listed.Count];
  const elems: (JS | Empty)[] = [];
  if (count > 0) makeRoom(elems, count);
  for (let i = 0; i < count; i++) {
    const c = knownCaches[first + 2 * i];
    elems.push(listing === Listing.Keys ? c.spelling : listing === Listing.Values ? getProp(source, c) : pair(c.spelling, getProp(source, c)));
  }
  return newArray(elems);
}

/** Whether the call is what it looks like. */
export function isAsListed(code: Code, pc: u32, f: JS, other: JS): boolean {
  "use inline";
  if (!(f instanceof NativeFunction) || f.serial !== code.originals[pc] || f.realm !== realm) return false;
  const listing = code.listing[pc];
  if (listing === Listing.Assign) return other instanceof JSObject;
  return listing < Listing.HasOwn || other === knownCaches[code.listed[pc * MOST_LISTINGS * Listed.Size + Listed.First]].spelling;
}

export function resultOf(code: Code, pc: u32, at: int, source: JS, other: JS): JS {
  "use inline";
  const listing = code.listing[pc] as Listing;
  if (listing === Listing.Assign) return assign(code, at, source, other as JSObject);
  return listing < Listing.HasOwn ? list(code, at, listing, source) : code.listed[at + Listed.Count] !== 0;
}
