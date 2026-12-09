"use dough";
"use on demand";
// What is translated from Rust reads and writes bytes that last.
import { hasRoomFor, isWithThreads, offsetWithin, staleBytes, soft } from "dough";
import { bytesForSpell, spareBytes, spell } from "../rust/spare.ts";

type Bytes = Lasting<Uint8Array>;
export const NOTHING: Bytes = new Uint8Array(0);

class Room {
  constructor(readonly bytes: Bytes) {}
}

export const enum Side {
  Input,
  Output,
}

const kept = soft<Room>(2);

function newRoom(size: usize): Room {
  const more = Math.max(size + (size >>> 3), 65536);
  if (!hasRoomFor(more)) throw new RangeError("Out of memory");
  return new Room(staleBytes(more));
}

/** Good until it is asked for again. */
export function roomFor(side: Side, size: usize): Bytes {
  const old = kept[side]?.bytes ?? NOTHING;
  if (size <= old.length) return old.subarray(0, size);
  const room = newRoom(size);
  kept[side] = room;
  return room.bytes.subarray(0, size);
}

/** What a part of a file in a zip takes at most. Pages that are not touched cost nothing. */
const USUAL = 1114112;
let ofThread: PerThread<Room | null> = null;

/** What is short goes one after the other. */
const ROW = 262080;
let row: PerThread<Room | null> = null;
let usedOfRow: PerThread<usize> = 0;
let spellOfRow: PerThread<int> = 0;

function restOfRow(size: usize): Bytes {
  if (row === null || spellOfRow !== spell() || usedOfRow + size > ROW) {
    row = new Room(bytesForSpell(ROW));
    usedOfRow = 0;
    spellOfRow = spell();
  }
  return row.bytes.subarray(usedOfRow, usedOfRow + size);
}

/** Whether the output that has just been made can stay where it is */
export function keepsOutput(made: Uint8Array): boolean {
  if (row === null || spellOfRow !== spell() || offsetWithin(row.bytes, made) !== usedOfRow) return false;
  usedOfRow += made.length;
  return true;
}

export function roomForOutput(size: usize): Bytes {
  if (!isWithThreads()) return roomFor(Side.Output, size);
  if (size <= ROW / 4 && spell() !== 0) return restOfRow(size);
  if (ofThread === null || ofThread.bytes.length < size) ofThread = size <= USUAL ? new Room(spareBytes(USUAL)) : newRoom(size);
  return ofThread.bytes.subarray(0, size);
}

export function giveUpRoomForOutput(): Bytes {
  const bytes = ofThread?.bytes ?? NOTHING;
  ofThread = null;
  return bytes.length === USUAL ? bytes : NOTHING;
}

const BEFORE = 64;
const AFTER = 65536 + 256;

export function stage(size: usize): Bytes {
  const room = roomFor(Side.Input, BEFORE + size + AFTER);
  room.fill(0, 0, BEFORE);
  return room.subarray(BEFORE, BEFORE + size);
}

export function staged(input: Uint8Array): Bytes {
  const room = stage(input.length);
  room.set(input);
  return room;
}

/** What has been staged, from so much `before` a part of it on and far beyond its end. Nothing if it is no such part. */
export function around(part: Bytes, before: usize): Bytes {
  const all = isWithThreads() ? NOTHING : (kept[Side.Input]?.bytes ?? NOTHING);
  const at = offsetWithin(all, part);
  return at >= before ? all.subarray(at - before) : NOTHING;
}

/** All that `step` writes. It says how much that was, and whether there is more. Good until the next time */
export function gathered(expected: usize, step: (room: Bytes) => [usize, boolean]): Bytes {
  let room = roomFor(Side.Output, expected),
    length: usize = 0;
  for (;;) {
    const [written, isMore] = step(room.subarray(length));
    length += written;
    if (!isMore) return room.subarray(0, length);
    const old = room;
    kept[Side.Output] = null;
    room = roomFor(Side.Output, 2 * old.length);
    room.set(old.subarray(0, length));
  }
}
