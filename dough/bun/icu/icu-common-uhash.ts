// Made by tools/from-rust/bun.sh.
import { int, u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import { Vec, pinned, vecCopied } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { usizeOfFloat } from "../rust/formatting.ts";
import { DEFAULT_SIZE } from "./constants.ts";
import { OCCUPIED } from "./constants-2.ts";
import { U_MEMORY_ALLOCATION_ERROR } from "./constants-3.ts";
import { HashtableBytesViewU162s7 } from "./records-4.ts";
import { Slot } from "./records-9.ts";
import { SuccessorsUsizeFn, UhashSlots } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { UHASH_PRIMES } from "./tables-3.ts";
import { optionSoftSome_VecU16AndBytesViewU162s7, slicesEqual_U16 } from "./icu-common-slice-ext.ts";
import { successorsNext_UsizeFn } from "./model-core-iter.ts";

export function slotDefault(): Slot {
  "use inline";
  return new Slot(0, 0);
}

export function uhashSlotsDefault(): UhashSlots {
  "use inline";
  return new UhashSlots(new Vec<Slot>(), 0);
}

export function uhashSlotsFindSlot(uhashSlots: Pinned<UhashSlots>, hash: i32, matches: (a: usize) => boolean): [usize, Slot] | null {
  const code = (hash | OCCUPIED) >>> 0;
  const hash2 = code & ~OCCUPIED;
  const length = Math.max(uhashSlots.slots.length, 2);
  const jump = (hash2 % (length - 1)) + 1;
  const first = int(u64(hash2) ^ 0x4000000n) % length;
  let iterator: Pinned<SuccessorsUsizeFn> = pinned(new SuccessorsUsizeFn(first, (index: usize): usize | null => (index + jump) % length));
  const most = uhashSlots.slots.length;
  let found: [usize, Slot] | null = null;
  let count = 0;
  for (;;) {
    if (!(count < most)) break;
    const next: usize | null = successorsNext_UsizeFn(iterator);
    if (next === null) break;
    count++;
    let x: Slot;
    if (next < uhashSlots.slots.length) {
      const value = uhashSlots.slots.room[next];
      x = value;
    } else {
      x = slotDefault();
    }
    if (!(x.code >= OCCUPIED)) break;
    if (x.code === code && matches(x.entry)) {
      found = [next, x];
      break;
    }
  }
  const result: [usize, Slot] | null = found;
  return result;
}

/** `highWaterMark` is a `float`, which rounds for large tables. */
export function uhashSlotsNeedsRehash(uhashSlots: Pinned<UhashSlots>): boolean {
  "use inline";
  return (
    uhashSlots.slots.length === 0 ||
    uhashSlots.count > usizeOfFloat(+Math.fround(+Math.fround(uhashSlots.slots.length) * +Math.fround(0.5)))
  );
}

/** Makes room for one more entry. */
export function uhashSlotsReserveOne(uhashSlots: Pinned<UhashSlots>): void {
  if (uhashSlotsNeedsRehash(uhashSlots)) {
    const size = uhashSlots.slots.length === 0 ? DEFAULT_SIZE : uhashSlots.slots.length + 1;
    const x = slotDefault();
    let found: usize | null = null;
    for (const item of UHASH_PRIMES) {
      if (item >= size) {
        found = item;
        break;
      }
    }
    const result: usize | null = found;
    const all = pinned(new Vec<Slot>());
    all.resize(result !== null ? result : 0, x);
    const old = pinned(uhashSlots.slots.moved());
    uhashSlots.slots.become(all);
    const all2: Lasting<Slot[]> = old.all();
    for (let i = all2.length - 1; i >= 0; i--) {
      const item = all2[i];
      if (!(item.code >= OCCUPIED)) continue;
      uhashSlotsPlace(uhashSlots, item);
    }
  }
}

/** Inserts an entry that does not exist yet. Call `reserve_one` first. */
export function uhashSlotsInsert(uhashSlots: Pinned<UhashSlots>, hash: i32, entry: usize): void {
  "use inline";
  uhashSlotsPlace(uhashSlots, new Slot((hash | OCCUPIED) >>> 0, entry >>> 0));
  uhashSlots.count++;
}

export function uhashSlotsPlace(uhashSlots: Pinned<UhashSlots>, slot: Slot): void {
  const hash = slot.code & ~OCCUPIED;
  const length = Math.max(uhashSlots.slots.length, 2);
  const jump = (hash % (length - 1)) + 1;
  const first = int(u64(hash) ^ 0x4000000n) % length;
  let iterator: Pinned<SuccessorsUsizeFn> = pinned(new SuccessorsUsizeFn(first, (index: usize): usize | null => (index + jump) % length));
  const most = uhashSlots.slots.length;
  let found: usize | null = null;
  let count = 0;
  for (;;) {
    if (!(count < most)) break;
    const next: usize | null = successorsNext_UsizeFn(iterator);
    if (next === null) break;
    count++;
    let x: Slot;
    if (next < uhashSlots.slots.length) {
      const value = uhashSlots.slots.room[next];
      x = value;
    } else {
      x = slotDefault();
    }
    if (!(x.code >= OCCUPIED)) {
      found = next;
      break;
    }
  }
  const result: usize | null = found;
  const free = result !== null ? result : 0;
  if (free < uhashSlots.slots.length) uhashSlots.slots.room[free] = slot;
}

/** Hashes at most 63 evenly spaced units. ICU4C: ustring.cpp, ustr_hashUCharsN */
export function hashCode(key: Lasting<u16[]>): i32 {
  const step = Math.max(0 + Math.trunc(key.length / 32), 1);
  let sum: u32 = 0;
  for (let i = 0; i < key.length; i += step) {
    sum = ((Math.imul(sum, 37) >>> 0) + key[i]) >>> 0;
  }
  return Math.max(sum, 1) | 0;
}

export function hashtableDefault_BytesViewU162s7(): HashtableBytesViewU162s7 {
  "use inline";
  return new HashtableBytesViewU162s7(new Vec<[Pinned<Vec<u16>>, Lasting<Bytes[]>]>(), uhashSlotsDefault());
}

export function hashtableGet_BytesViewU162s7(hashtable: Pinned<HashtableBytesViewU162s7>, key: Lasting<u16[]>): Lasting<Bytes[]> | null {
  const x: [usize, Slot] | null = uhashSlotsFindSlot(hashtable.slots, hashCode(key), (entry: usize): boolean => {
    const x: [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null = optionSoftSome_VecU16AndBytesViewU162s7(
      entry < hashtable.entries.length ? hashtable.entries.room[entry] : null,
    );
    return x !== null && slicesEqual_U16(x[0].all(), key);
  });
  if (x === null) return null;
  const at = x[1].entry;
  const x2: [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null = optionSoftSome_VecU16AndBytesViewU162s7(
    at < hashtable.entries.length ? hashtable.entries.room[at] : null,
  );
  return x2 !== null ? x2[1] : null;
}

export function hashtableAdd_BytesViewU162s7(
  hashtable: Pinned<HashtableBytesViewU162s7>,
  key: Lasting<u16[]>,
  hash: i32,
  value: Lasting<Bytes[]>,
): usize {
  const entry = hashtable.entries.length;
  hashtable.entries.push([pinned(vecCopied<u16>(key)), value.slice()]);
  uhashSlotsInsert(hashtable.slots, hash, entry);
  return entry;
}

export function hashtableGetOrPut_BytesViewU162s7Fn(
  hashtable: Pinned<HashtableBytesViewU162s7>,
  key: Lasting<u16[]>,
  make: () => Lasting<Bytes[]>,
): Lasting<Bytes[]> {
  const hash = hashCode(key);
  const x: [usize, Slot] | null = uhashSlotsFindSlot(hashtable.slots, hash, (entry2: usize): boolean => {
    const x: [Pinned<Vec<u16>>, Lasting<Bytes[]>] | null = optionSoftSome_VecU16AndBytesViewU162s7(
      entry2 < hashtable.entries.length ? hashtable.entries.room[entry2] : null,
    );
    return x !== null && slicesEqual_U16(x[0].all(), key);
  });
  let entry: usize;
  if (x !== null) {
    const entry2 = x[1].entry;
    entry = entry2;
  } else {
    uhashSlotsReserveOne(hashtable.slots);
    entry = hashtableAdd_BytesViewU162s7(hashtable, key, hash, make());
  }
  const self: One<[Pinned<Vec<u16>>, Lasting<Bytes[]>]> | null =
    entry < hashtable.entries.length ? oneOf<[Pinned<Vec<u16>>, Lasting<Bytes[]>]>(hashtable.entries.room, entry) : null;
  if (self === null) throw new ThrownUErrorCode(U_MEMORY_ALLOCATION_ERROR);
  return self[0][1];
}
