"use dough";
import * as V from "dough";
import { load32 } from "dough";
import type { Cpu } from "dough";

export function averageDown<W extends Width>(d: Cpu<W>, a: U8<W>, b: U8<W>): U8<W> {
  "use inline";
  return V.sub(V.average8(a, b), V.and(V.xor(a, b), V.splat8(d, 1)));
}

export function apart<W extends Width>(a: U8<W>, b: U8<W>): U8<W> {
  "use inline";
  return V.or(V.subSaturated(a, b), V.subSaturated(b, a));
}

/** `left + above - aboveLeft`, kept between 0 and 255 */
export function gradients<W extends Width>(left: U8<W>, aboveLeft: U8<W>, above: U8<W>): U8<W> {
  "use inline";
  return V.subSaturated(V.addSaturated(left, V.subSaturated(above, aboveLeft)), V.subSaturated(aboveLeft, above));
}

/** Four bytes, and zeros */
export function pixelAt(bytes: Uint8Array, at: usize): u8x16 {
  "use inline";
  return V.as8(V.u32x4(load32(bytes, at), 0, 0, 0));
}
