// Room for what is downloaded, which is used again when all have done with it. For the first thread.
import { addressOfBytes, staleBytes } from "dough";
import type { Buf } from "./buf.ts";
import type { Bytes } from "./bytes.ts";

const STEP = 1 << 20;
/** What nobody has let go of is left to the collector at some time. */
const MOST = 64;

class Slab {
  readonly address: usize;
  used: usize = 0;
  holds: int = 0;

  constructor(readonly room: Bytes) {
    this.address = addressOfBytes(room);
  }
}

const slabs: Slab[] = [];
/** For what is small */
let shared: Slab | null = null;
let waiting = 0;

function unused(size: usize): Slab {
  let best: Slab | null = null;
  for (const it of slabs) if (it.holds === 0 && it !== shared && it.room.length >= size && it.room.length < (best?.room.length ?? Infinity)) best = it;
  if (best !== null) return ((best.used = 0), best);
  if (slabs.length === MOST) slabs.splice(slabs[0] === shared ? 1 : 0, 1);
  const made = new Slab(staleBytes((size + STEP - 1) & -STEP));
  slabs.push(made);
  return made;
}

function withRoomFor(size: usize): Slab {
  if (size > STEP / 4) return unused(size);
  if (shared !== null && shared.holds === 0) shared.used = 0;
  return shared !== null && shared.used + size <= shared.room.length ? shared : (shared = unused(size));
}

/** For a list that has none */
export function makeRoomForBody(list: Pinned<Buf>, size: usize): void {
  if (size === 0 || size > STEP * 4 || list.room.length > 0) return list.reserveExactly(size);
  const slab = withRoomFor(size);
  list.borrow(slab.room.subarray(slab.used, slab.used + size));
  slab.used += (size + 63) & -64;
  slab.holds++;
}

function slabOf(part: Bytes): Slab | undefined {
  const at = addressOfBytes(part);
  return part.length === 0 ? undefined : slabs.find(it => at >= it.address && at < it.address + it.room.length);
}

function count(part: Bytes, more: int): void {
  const slab = slabOf(part);
  if (slab !== undefined) slab.holds += more;
}

export const isHeldBody = (part: Bytes): boolean => slabOf(part) !== undefined;
export const holdBody = (part: Bytes): void => count(part, 1);
export const letGoOfBody = (part: Bytes): void => count(part, -1);
export const countWaiting = (bytes: int): void => void (waiting += bytes);
export const bytesWaiting = (): int => waiting;
