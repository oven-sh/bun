// Made by tools/from-rust/bun.sh.
import { subarray, swap } from "dough";
import { Ref } from "../rust/core.ts";
import { Vec, filled, isSameList, pinned, reversePart, vecOf } from "../rust/vec.ts";
import { saturatingAddUsize } from "../rust/formatting.ts";
import { SMALL_USTRING_INLINE_CAPACITY } from "./constants-2.ts";
import { ReprKind } from "./records-8.ts";
import type { Repr } from "./records-8.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { trySplice_U16 } from "./icu-common-memory.ts";

export function smallUStringSetToUnits_CopiedIterU16(smallUString: Ref<Repr>, text: Lasting<u16[]>): void {
  let x: Repr;
  if (text.length <= SMALL_USTRING_INLINE_CAPACITY) {
    const length = text.length & 255;
    const units: Lasting<u16[]> = filled<u16>(7, 0);
    const count = Math.min(7, text.length);
    for (let i = 0; i < count; i++) {
      const from = text[i];
      units[i] = from;
    }
    x = { kind: ReprKind.Inline, length, units: units.slice() };
  } else {
    x = { kind: ReprKind.Heap, value: pinned(vecOf<u16>(text.slice())) };
  }
  smallUString.value = x as Repr;
}

export function smallUStringSetToUnits_MapIterU8s2Fn(smallUString: Ref<Repr>, text: Lasting<u16[]>): void {
  let x: Repr;
  if (text.length <= SMALL_USTRING_INLINE_CAPACITY) {
    const length = text.length & 255;
    const units: Lasting<u16[]> = filled<u16>(7, 0);
    const count = Math.min(7, text.length);
    for (let i = 0; i < count; i++) {
      const from = text[i];
      units[i] = from as u16;
    }
    x = { kind: ReprKind.Inline, length, units: units.slice() };
  } else {
    x = { kind: ReprKind.Heap, value: pinned(vecOf<u16>(text.slice())) };
  }
  smallUString.value = x as Repr;
}

export function smallUStringDeref(smallUString: Repr): Lasting<u16[]> {
  "use inline";
  if (smallUString.kind === ReprKind.Inline) {
    const length = smallUString.length;
    const units: Lasting<u16[]> = smallUString.units;
    let x: Lasting<u16[]>;
    if (length <= 7) {
      const value: Lasting<u16[]> = subarray(units, 0, length);
      x = value;
    } else {
      x = [];
    }
    return x;
  }
  const units = smallUString.value;
  return units.all();
}

export function u16sTempSubString(self: Lasting<u16[]>, start: usize, length: usize): Lasting<u16[]> {
  "use inline";
  const rest: Lasting<u16[]> = start <= self.length ? subarray(self, start) : [];
  return length <= rest.length ? subarray(rest, 0, length) : rest;
}

export function vecFindAndReplace(self: Pinned<Vec<u16>>, oldText: Lasting<u16[]>, newText: Lasting<u16[]>): void {
  let start: usize = 0;
  for (;;) {
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([start, self.length]);
    const from = lent.value[0];
    const end = lent.value[1];
    let found: usize | null = null;
    for (let item = from; item < end; item++) {
      let x: Lasting<u16[]>;
      if (item <= self.length) {
        const value: Lasting<u16[]> = subarray(self.room, item, self.length);
        x = value;
      } else {
        x = [];
      }
      if (x.length >= oldText.length && isSameList<u16>(subarray(x, 0, oldText.length), oldText, (x, y) => x === y)) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    if (result === null) break;
    let result2: true | ThrownUErrorCode;
    try {
      trySplice_U16(self, result, saturatingAddUsize(result, oldText.length), newText);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    start = result + newText.length;
  }
}

export function vecReverseCodePoints(self: Pinned<Vec<u16>>): void {
  reversePart(self.room, 0, self.length);
  let i: usize = 0;
  while (i + 1 < self.length) {
    const at = i;
    let x: u16;
    if (at < self.length) {
      const value = self.room[at];
      x = value;
    } else {
      x = 0;
    }
    let holds: boolean = (x & 0xfffffc00) >>> 0 === 56320;
    if (holds) {
      const at6 = i + 1;
      let x2: u16;
      if (at6 < self.length) {
        const value = self.room[at6];
        x2 = value;
      } else {
        x2 = 0;
      }
      holds = (x2 & 0xfffffc00) >>> 0 === 55296;
    }
    if (holds) {
      swap(self.room, i, i + 1);
      i += 2;
    } else {
      i++;
    }
  }
}
