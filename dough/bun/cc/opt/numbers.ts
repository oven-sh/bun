// What the pools of many functions have is there once.
import { latin1 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import { Emitted, IN_PART, Part } from "./emit.ts";

export class Numbers {
  readonly bytes: u8[] = [];
  private readonly places = new Map<string, i32>();

  private placeOf(what: Bytes, step: int): i32 {
    const key = latin1(what);
    const known = this.places.get(key);
    if (known !== undefined && known % step === 0) return known;
    while (this.bytes.length % step !== 0) this.bytes.push(0);
    this.places.set(key, this.bytes.length);
    for (const it of what) this.bytes.push(it);
    return this.bytes.length - what.length;
  }

  /** What stays closes up, by multiples of 8. */
  takeFrom(it: Emitted): Emitted {
    if (it.numbers.length === 0) return it;
    const [all, fixes, shared] = [it.numbers, it.fixes, new Map<i32, i32>()];
    const bytes: Bytes = new Uint8Array(it.bytes.length);
    const now = new Int32Array(it.bytes.length - it.pool + 1);
    bytes.set(it.bytes.subarray(0, it.pool));
    let size = 0;
    for (let n = 0, at = 0; n <= all.length; n += 3) {
      const until = n < all.length ? all[n] : now.length - 1;
      const isUsed = (k: int): boolean => fixes[k] >= it.pool + at && fixes[k] < it.pool + until;
      let stays = false;
      for (let k = fixes.length - 4; until > at && !stays && k >= 0 && fixes[k] >= it.pool; k -= 4) stays = isUsed(k);
      if (stays) size += (at - size) & 7;
      for (; stays && at < until; at++) bytes[it.pool + (now[at] = size++)] = it.bytes[it.pool + at];
      if (n === all.length) break;
      at = until + all[n + 1];
      shared.set(until, this.placeOf(it.bytes.subarray(it.pool + until, it.pool + at), all[n + 2]));
    }
    for (let k = 0; k < fixes.length; k += 4) {
      if (fixes[k] >= it.pool) fixes[k] = it.pool + now[fixes[k] - it.pool];
      if (fixes[k + 1] !== IN_PART + Part.Pool) continue;
      const place = shared.get(fixes[k + 2]);
      if (place !== undefined) fixes[k + 1] = IN_PART + Part.Shared;
      fixes[k + 2] = place ?? now[fixes[k + 2]];
    }
    const left = bytes.subarray(0, it.pool + size);
    return new Emitted(
      left,
      it.cold,
      it.pool,
      it.alignment,
      fixes,
      it.changes,
      it.pieces,
      new Uint16Array(0),
      [],
      [],
      0,
      it.near,
      it.goals,
    );
  }
}
