// Made by tools/from-rust/bun.sh.
import { copyOver, int, subarray, u64, wrapU64 } from "dough";
import { filled, pinned, vecOf } from "../rust/vec.ts";
import { Places } from "./records-8.ts";

export function placesFind_Fn(places: Pinned<Places>, hash: u64, isIt: (a: usize) => boolean): usize | null {
  "use inline";
  if (places.slots.length === 0) return null;
  const hash2 = int(wrapU64(hash * 0x9e3779b97f4a7c15n) >> 32n);
  const mask = (places.slots.length - 1) >>> 0;
  let at: u32 = (hash2 & mask) >>> 0;
  for (;;) {
    const slot = places.slots[at];
    if (slot === 0) return null;
    if ((slot ^ hash2) >>> 0 <= mask && isIt(((slot & mask) >>> 0) - 1)) return ((slot & mask) >>> 0) - 1;
    at = ((at + 1) & mask) >>> 0;
  }
}

/** The slot that has the entry `wanted`, or none if that is 0 */
export function placesSlotWith(places: Pinned<Places>, hash: u32, wanted: u32): usize {
  "use inline";
  const mask = (places.slots.length - 1) >>> 0;
  let at: u32 = (hash & mask) >>> 0;
  while ((places.slots[at] & mask) >>> 0 !== wanted) {
    at = ((at + 1) & mask) >>> 0;
  }
  return at;
}

export function placesFilledBy(places: Pinned<Places>, hash: u32, i: u32): u32 {
  "use inline";
  return ((hash & ~(places.slots.length - 1)) | (i + 1)) >>> 0;
}

export function placesGrow(places: Pinned<Places>): void {
  "use noinline";
  const size = Math.max(places.slots.length * 2, 8);
  const list = pinned(vecOf<u32>(filled<u32>(size + (0 + Math.trunc(size / 2)), 0)));
  const slots: Lasting<u32[]> = subarray(list.room, 0, size);
  const hashes: Lasting<u32[]> = subarray(list.room, size, list.length);
  copyOver(hashes, 0, places.hashes);
  places.slots = slots;
  places.hashes = hashes;
  const end = places.count;
  for (let i = 0; i < end; i++) {
    const hash = places.hashes[i];
    places.slots[placesSlotWith(places, hash, 0)] = placesFilledBy(places, hash, i);
  }
}

export function placesAdd(places: Pinned<Places>, hash: u64): usize {
  if (places.count === places.hashes.length) placesGrow(places);
  const hash2 = int(wrapU64(hash * 0x9e3779b97f4a7c15n) >> 32n);
  const i = places.count as u32;
  places.hashes[i] = hash2 as u32;
  places.slots[placesSlotWith(places, hash2, 0)] = placesFilledBy(places, hash2, i);
  places.count = (i + 1) >>> 0;
  return i;
}

export function placesClear(places: Pinned<Places>): void {
  "use inline";
  if (places.count > 0) {
    places.slots.fill(0);
    places.count = 0;
    return;
  }
}
