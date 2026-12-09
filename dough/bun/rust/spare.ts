// Lists with exactly so much room, which may have been somebody else's. For what tools/from-rust/exact makes.
"use on demand";
import { copyOver, isWithThreads, lastingOf, Ordered, soft, staleBytes, staleU16, staleU32, staleU64, subarray, withUnits } from "dough";
import { Buf } from "./buf.ts";
import { kept, NOTHING } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import { storeUnits } from "./units.ts";
import { pinned, vecOf } from "./vec.ts";
import type { Vec } from "./vec.ts";

class Room<T extends Copy> {
  constructor(readonly room: Lasting<T[]>) {}
}

class ByteRoom {
  constructor(readonly room: Bytes) {}
}

class Shelf<T extends Copy> {
  private readonly all: Lasting<(T | null)[]>;

  constructor(most: u8 = 128) {
    this.all = lastingOf<T | null>(most, null);
  }

  put(it: T): void {
    for (let i = 0; i < this.all.length && Ordered.compareExchange<T | null>(this.all, i, null, it) !== null; i++);
  }

  take(fits: (it: T) => boolean): T | null {
    for (let i = 0; i < this.all.length; i++) {
      const it = Ordered.load<T | null>(this.all, i);
      if (it !== null && fits(it) && Ordered.compareExchange<T | null>(this.all, i, it, null) === it) return it;
    }
    return null;
  }
}

class Shelves {
  readonly bytes = new Shelf<ByteRoom>();
  readonly prepared = new Shelf<ByteRoom>();
  readonly filled = new Shelf<ByteRoom>(32);
  readonly halves = new Shelf<Room<u16>>();
  readonly words = new Shelf<Room<u32>>();
  readonly longs = new Shelf<Room<u64>>();
}

/** For threads, which do without unless these have been lent */
const shelves = soft<Shelves>(1);
let lent: Shelves | null = null;
let spells: int = 1;

export function lendRoomsToThreads(): void {
  if (isWithThreads()) return;
  lent = shelves[0] ?? new Shelves();
  shelves[0] = lent;
}

export function takeRoomsBack(): void {
  if (isWithThreads() || lent === null) return;
  for (let it = lent.filled.take(() => true); it !== null; it = lent.filled.take(() => true)) lent.bytes.put(it);
  lent = null;
  spells++;
}

/** It is another one each time, and 0 if nothing is lent. */
export const spell = (): int => (isWithThreads() && lent !== null ? spells : 0);

/** Good until the rooms are taken back */
export function bytesForSpell(size: usize): Bytes {
  const room = spareBytes(size);
  lent?.filled.put(new ByteRoom(room));
  return room;
}

/** Until the collector wants them */
const MOST = 64;
const bytes = soft<ByteRoom>(MOST),
  halves = soft<Room<u16>>(MOST),
  words = soft<Room<u32>>(MOST),
  longs = soft<Room<u64>>(MOST);
let turn: u8 = 0;
/** There has never been anything beyond. */
let reach: u8 = 0;

function put<T extends Copy>(spare: Weak<T>, shelf: Shelf<T> | undefined, it: T): void {
  if (isWithThreads()) return shelf?.put(it);
  for (let i = 0; i < MOST; i++) {
    if (spare[i]) continue;
    spare[i] = it;
    reach = Math.max(reach, i + 1);
    return;
  }
  turn = (turn + 1) % MOST;
  spare[turn] = it;
}

function take<T extends Copy>(spare: Weak<T>, shelf: Shelf<T> | undefined, fits: (it: T) => boolean): T | null {
  if (isWithThreads()) return shelf?.take(fits) ?? null;
  for (let i = 0; i < reach; i++) {
    const it = spare[i];
    if (!it || !fits(it)) continue;
    spare[i] = null;
    return it;
  }
  return null;
}

type Rooms<T extends Copy> = Shelf<Room<T>> | undefined;

function reserve<T extends Copy>(
  list: Pinned<Vec<T>>, more: usize, make: (size: u32) => Lasting<T[]>, spare: Weak<Room<T>>, shelf: Rooms<T>,
): void {
  const size = list.length + more;
  if (size <= list.room.length) return;
  const old = list.all(), was = list.room;
  const found = take<Room<T>>(spare, shelf, it => it.room.length === size);
  list.room = found !== null ? found.room : make(size);
  copyOver(list.room, 0, old);
  if (was.length !== 0) put<Room<T>>(spare, shelf, new Room<T>(was));
}

function giveBack<T extends Copy>(list: Pinned<Vec<T>>, spare: Weak<Room<T>>, shelf: Rooms<T>): void {
  if (list.room.length !== 0) put<Room<T>>(spare, shelf, new Room<T>(list.room));
  list.room = [];
  list.length = 0;
}

export const reserveExactlyU16 = (list: Pinned<Vec<u16>>, more: usize): void => reserve<u16>(list, more, staleU16, halves, lent?.halves);
export const reserveExactlyU32 = (list: Pinned<Vec<u32>>, more: usize): void => reserve<u32>(list, more, staleU32, words, lent?.words);
export const reserveExactlyU64 = (list: Pinned<Vec<u64>>, more: usize): void => reserve<u64>(list, more, staleU64, longs, lent?.longs);
export const giveBackU64 = (list: Pinned<Vec<u64>>): void => giveBack<u64>(list, longs, lent?.longs);
export const giveBackU16 = (list: Pinned<Vec<u16>>): void => giveBack<u16>(list, halves, lent?.halves);
export const giveBackU32 = (list: Pinned<Vec<u32>>): void => giveBack<u32>(list, words, lent?.words);

export function spareBytes(size: usize): Bytes {
  const found = take<ByteRoom>(bytes, lent?.bytes, it => it.room.length === size);
  return found !== null ? found.room : staleBytes(size);
}

export function leaveBytes(room: Bytes): void {
  if (room.length !== 0) put<ByteRoom>(bytes, lent?.bytes, new ByteRoom(room));
}

const LOANS_FROM = 1024, LOANS_TO = 1 << 24;

/** The units of a text, which are good until it ends */
export class Loan implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly units: Lasting<u16[]> | null,
    private readonly byteRoom: Bytes,
    private readonly unitRoom: Lasting<u16[]>,
  ) {}

  static of(text: string): Loan {
    const length = text.length, isWorth = length >= LOANS_FROM && length < LOANS_TO, size = 2 << (31 - Math.clz32(length));
    return withUnits<Loan>(
      text,
      from => {
        if (!isWorth) return new Loan(kept(from), null, NOTHING, []);
        const room = spareBytes(size);
        room.set(from);
        return new Loan(room.subarray(0, length), null, room, []);
      },
      () => {
        const found = isWorth ? take<Room<u16>>(halves, lent?.halves, it => it.room.length === size) : null;
        const room = found !== null ? found.room : staleU16(isWorth ? size : length);
        storeUnits(room, text);
        return new Loan(NOTHING, subarray(room, 0, length), NOTHING, isWorth ? room : []);
      },
    );
  }

  end(): void {
    leaveBytes(this.byteRoom);
    if (this.unitRoom.length !== 0) put<Room<u16>>(halves, lent?.halves, new Room<u16>(this.unitRoom));
  }
}

/** With the tables that are in it */
export const leavePrepared = (room: Bytes): void => lent?.prepared.put(new ByteRoom(room));

export function takePrepared(): Bytes {
  const found = isWithThreads() ? lent?.prepared.take(() => true) : null;
  return found ? found.room : NOTHING;
}

export function reserveExactlyU8(list: Pinned<Buf>, more: usize): void {
  const size = list.length + more;
  if (size <= list.room.length) return;
  const old = list.bytes(),
    was = list.room;
  list.room = spareBytes(size);
  list.room.set(old);
  leaveBytes(was);
}

/** What is large is not touched before it is used. */
export const zeroedWords = (length: usize): Pinned<Vec<u32>> => pinned(vecOf<u32>(lastingOf<u32>(length, 0)));

export const zeroedBytes = (length: usize): Pinned<Buf> => pinned(Buf.over(new Uint8Array(length), length));

export function giveBackU8(list: Pinned<Buf>): void {
  leaveBytes(list.room);
  list.room = NOTHING;
  list.length = 0;
}
