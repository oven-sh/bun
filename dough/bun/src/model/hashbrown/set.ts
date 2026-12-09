"use on demand";
import { u64 } from "dough";
import { HashMap } from "./map.ts";

export function hashSetWithHasherIn<T, OfK>(ofK: OfK): HashMap<T, true, OfK> {
  return HashMap.withHasherIn(ofK);
}

export function hashSetContains<T, U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(
  self: Pinned<HashMap<T, true, U>>,
  value: T,
): boolean {
  return self.containsKey(value);
}

export function hashSetInsert<T, U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(
  self: Pinned<HashMap<T, true, U>>,
  value: T,
): boolean {
  return self.insertTrue(value, true) === null;
}
