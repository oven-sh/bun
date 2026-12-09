"use dough";
// Streams that are packed or unpacked by another thread, which keeps their contexts. This is what that thread does.
import type { Context, Mode } from "../lz/context.ts";
import { ZlibContext } from "../zlib/context.ts";
import { contextWith } from "./packing.ts";
import { COPIED } from "./rooms.ts";

/** There and back */
export type Visit = {
  guest: int;
  begins: boolean;
  dictionary: Uint8Array;
  pledged: int;
  /** Level and strategy, if they change */
  change: i32[];
  /** Null to go on with what is left. What comes back is not needed any more. */
  input: Uint8Array | null;
  size: int;
  /** So much of it passes for read, and so much has been handed out already. */
  taken: int;
  seen: int;
  putsAside: boolean;
  flush: int;
  /** For the first step, for each of the others, and how many of these there may be */
  room: int;
  next: int;
  more: int;
  /** After each step: how much has been written, and how much is left to read */
  ends: int[];
  left: int[];
  isFull: boolean;
  leavesJunk: boolean;
  isInFrame: boolean;
  isSpent: boolean;
  roomAside: int;
  /** Empty if all is well */
  code: string;
  message: string;
  errno: int;
};

class Guest {
  /** Until it has all been read */
  kept: Uint8Array | null = null;
  size: int = 0;
  read: usize = 0;
  seen: int = 0;
  made: usize = 0;
  isSpent = true;

  constructor(readonly context: Context) {}

  step(input: Uint8Array, out: Uint8Array, limit: int, flush: int): boolean {
    const { context, made } = this;
    if (!context.proceed(input.subarray(this.read), out.subarray(made, limit), flush)) return false;
    const dropped = Math.min(this.seen, context.written);
    if (dropped > 0) out.copyWithin(made, made + dropped, made + context.written);
    this.seen -= dropped;
    this.made += context.written - dropped;
    this.read += context.read;
    return true;
  }

  catchUp(taken: Uint8Array, putsAside: boolean, out: Uint8Array): boolean {
    while (this.read < taken.length) {
      if (putsAside) this.context.mayPutAside(taken.length - this.read, 0);
      if (!this.step(taken, out, out.length, 0)) return false;
      if (this.context.read === 0) return this.context.lacksMemory();
    }
    return true;
  }

  goOn(v: Visit, input: Uint8Array, out: Uint8Array): boolean {
    const context = this.context;
    this.made = 0;
    if (context.isEncoder && !this.catchUp(input.subarray(0, v.taken), v.putsAside, out)) return false;
    for (let limit = Math.max(v.room, this.made); ; ) {
      const room = Math.min(limit, out.length) - this.made, from = this.read;
      if (!this.step(input, out, limit, v.flush)) return false;
      v.isFull = context.written === room;
      if (v.isFull && this.made < Math.min(limit, out.length)) continue;
      v.ends.push(this.made);
      v.left.push(input.length - this.read);
      v.leavesJunk = !v.isFull && context.leavesJunk(input.subarray(from), v.flush === context.lastFlush);
      if (!v.isFull || v.ends.length > v.more || limit >= out.length) return true;
      limit += v.next;
    }
  }
}

const guests = new Map<int, Guest>();
let underWay = 0;

function note(guest: Guest, isSpent: boolean): void {
  if (guest.isSpent !== isSpent) underWay += isSpent ? -1 : 1;
  guest.isSpent = isSpent;
}

export function hasGuests(): boolean {
  return underWay > 0;
}

export function sendOff(guest: int): int {
  const it = guests.get(guest);
  if (it !== undefined) note(it, true), it.context.free();
  guests.delete(guest);
  return 0;
}

function serve(guest: Guest, v: Visit, input: Own<Uint8Array>, out: Uint8Array): int {
  const context = guest.context;
  if (v.change.length === 2 && context instanceof ZlibContext) context.change(v.change[0], v.change[1]);
  guest.seen += v.seen;
  if (!guest.goOn(v, input.subarray(0, guest.size), out)) {
    v.code = context.code;
    v.message = context.message;
    v.errno = context.errno;
  }
  v.roomAside = context.roomAside;
  v.isInFrame = context.isInFrame;
  v.isSpent = context.isSpent && guest.read >= guest.size;
  note(guest, v.isSpent);
  if (underWay > 2) context.stepAside();
  if (guest.read < guest.size) guest.kept = input;
  else if (input.length > COPIED) v.input = input;
  return 0;
}

export function receive(v: Visit, mode: Mode, settings: BigInt64Array, out: Uint8Array): int {
  const made = v.begins ? contextWith(mode, settings, v.dictionary, v.pledged) : null;
  if (made !== null) guests.set(v.guest, new Guest(made));
  const guest = guests.get(v.guest);
  if (guest === undefined) return -1;
  const kept = guest.kept;
  guest.kept = null;
  if (kept !== null && v.input === null) return serve(guest, v, kept, out);
  const given = v.input;
  v.input = null;
  guest.read = 0;
  guest.size = v.size;
  return given === null ? serve(guest, v, new Uint8Array(0), out) : serve(guest, v, given, out);
}
