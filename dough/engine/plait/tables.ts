"use dough";
// Short lists that seem to stay as they are
import { heldAsInt32, identityHash, isAtom, placeOf, weak } from "dough";
import { isEager, JSArray, JSObject, O } from "../index.ts";
import type { JS } from "../index.ts";
import { newestSerial } from "./leave.ts";

export const LONGEST_TABLE = 9;
/** It has been taken for one. See `K.IsNoTable`. What else that mark stands for concerns functions. */
export const TABLE = O.Asked;
const MOST_LOOKS = 4096;
const NEVER = 0x7fffffff;

class Look {
  constructor(
    /** In `lookedAt` */
    readonly at: int,
    /** Of what it has had */
    readonly sum: i32,
    /** The plait that was being made */
    public since: int,
  ) {}

  get isOld(): boolean {
    return this.since < newestSerial() || (isEager && this.since !== NEVER);
  }
}

const looks = new Map<number, Look>();
const lookedAt = weak<JSArray>(MOST_LOOKS);

function canBeSewn(v: JS | Empty): boolean {
  if (typeof v === "number") return heldAsInt32(v) || (Number.isFinite(v) && v !== (v | 0));
  return typeof v === "string" ? isAtom(v) : typeof v === "boolean" || v instanceof JSObject;
}

function markOf(v: JS | Empty): i32 {
  if (typeof v === "number") return identityHash(+v) | 0;
  return typeof v === "string" ? identityHash(v) | 0 : v instanceof JSObject ? placeOf(v) | 0 : v === true ? 1 : 0;
}

function firstLookAt(list: JSArray, sum: i32): Look {
  const known = looks.get(placeOf(list));
  if (known !== undefined && lookedAt[known.at] === list) return known;
  const at = known?.at ?? looks.size, it = new Look(at, sum, at < MOST_LOOKS ? newestSerial() : NEVER);
  if (at < MOST_LOOKS) looks.set(placeOf(list), it), (lookedAt[at] = list);
  return it;
}

/** Since an earlier plait has been made, or `soFar`. The lists in it are looked at as well. */
export function hasStayed(list: JSArray, soFar: boolean, isInside = false): boolean {
  if (list.sparse || list.elems.length === 0 || list.elems.length > LONGEST_TABLE || !list.elems.every(canBeSewn)) return false;
  let sum: i32 = 0;
  for (const v of list.elems) {
    sum = (Math.imul(sum, 31) + markOf(v)) | 0;
    if (!isInside && v instanceof JSArray) hasStayed(v, soFar, true);
  }
  const it = firstLookAt(list, sum);
  if (it.sum !== sum) it.since = NEVER;
  return soFar ? it.since !== NEVER : it.isOld;
}

/** Whether it has passed for a table. */
export function noteWritten(list: JS | Empty): boolean {
  if (!(list instanceof JSArray) || list.elems.length > LONGEST_TABLE) return false;
  const known = looks.get(placeOf(list)), it = firstLookAt(list, 0), was = known === it && it.isOld;
  it.since = NEVER;
  return was;
}
