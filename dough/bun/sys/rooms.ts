"use dough";
// Bytes that go to another thread and come back, for the next time
import { hasRoomFor, setToSend, soft, staleBytes } from "dough";

export class Room {
  constructor(public bytes: Uint8Array) {}

  take(): Uint8Array {
    const nothing = new Uint8Array(0), all = this.bytes;
    this.bytes = nothing;
    return all;
  }
}

const ROOMS = 64;
/** What is no longer is copied on the way. */
export const COPIED = 32768;
export const LARGEST_ROOM = 1 << 22;
const rooms = soft<Room>(ROOMS);
let oldest = 0;

export function roomFor(size: int): Uint8Array {
  for (let i = 0; i < ROOMS && size > COPIED; i++) {
    const room = rooms[i] ?? null;
    if (room === null || room.bytes.length < size || room.bytes.length > 2 * size + 65536) continue;
    rooms[i] = null;
    return room.take();
  }
  return staleBytes(size);
}

export function copyToSend(bytes: Uint8Array): Uint8Array {
  if (bytes.length <= COPIED) return bytes.slice();
  const all = staleBytes(bytes.length);
  setToSend(all, bytes);
  return all;
}

/** What is going to be sent in one piece */
export class Gathering {
  bytes: Uint8Array = new Uint8Array(0);
  length: usize = 0;
  /** Else it may never be sent. */
  isRegular = false;

  append(part: Uint8Array): void {
    const size = this.length + part.length;
    if (size > this.bytes.length) this.makeRoom(size);
    setToSend(this.bytes.subarray(this.length), part);
    this.length = size;
  }

  private makeRoom(size: int): void {
    const length = this.length, isShort = this.isRegular ? size < 4096 : size <= COPIED;
    const room = isShort ? Math.min(size + length, COPIED) : Math.max(size + length, COPIED + 1);
    if (!hasRoomFor(room)) throw new RangeError("Out of memory");
    const larger = roomFor(room);
    setToSend(larger, this.bytes.subarray(0, length));
    leave(this.take());
    this.bytes = larger;
    this.length = length;
  }

  /** With what is left of the room */
  take(): Uint8Array {
    const nothing = new Uint8Array(0), all = this.bytes;
    this.bytes = nothing;
    this.length = 0;
    return all;
  }
}

export function leave(bytes: Own<Uint8Array>): void {
  if (bytes.length <= COPIED || bytes.length > LARGEST_ROOM) return;
  let at = 0;
  while (at < ROOMS && rooms[at] != null) at++;
  rooms[at < ROOMS ? at : (oldest = (oldest + 1) % ROOMS)] = new Room(bytes);
}
