// For what is the same on Latin-1 and on UTF-16.
import { load, makeLatin1, makeUtf16, pack16, unzip64 } from "dough";
import type { Cpu } from "dough";

export type Units = Uint8Array | Uint16Array;

/** As many units as a vector has bytes. Those above 255 become 255 or 0. */
export function narrowed<W extends Width, A extends Units>(d: Cpu<W>, s: A, at: usize): U8<W> {
  "use inline";
  const ofBytes = (bytes: Uint8Array): U8<W> => load(d, bytes, at);
  const ofUnits = (units: Uint16Array): U8<W> => unzip64(pack16(load(d, units, at), load(d, units, at + (d.bytes >> 1))));
  return s instanceof Uint16Array ? ofUnits(s) : ofBytes(s);
}

/** Half of a pair stands for itself. */
export function codePointAt<A extends Units>(s: A, i: usize): u32 {
  const c = s[i];
  return c >> 10 === 0x36 && i + 1 < s.length && s[i + 1] >> 10 === 0x37 ? 0x10000 + ((c & 0x3ff) << 10) + (s[i + 1] & 0x3ff) : c;
}

/** A string with units as wide as those of `like`. */
export function made<A extends Units>(like: A, length: usize, fill: <B extends Units>(units: B) => void): string {
  return like instanceof Uint8Array ? makeLatin1(length, units => fill(units)) : makeUtf16(length, units => fill(units));
}
