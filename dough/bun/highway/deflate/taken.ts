"use dough";
// Tokens for the samples that are useful
import { add, as16, as8, blocksBefore, floatBits, gtSigned, load16, load32, max16, min16, mulHigh16, oddBlocks, or, requires } from "dough";
import { shl, shr, shuffle, slide, splat8, store, store16, store32, sub, widenHigh16, widenLow16 } from "dough";
import { all, all16, halves } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { countOf, iota16, keptOf, packingOf, pairsOf, putLiterals, sixteen, storeKept } from "./common.ts";
import { FOUND_ENDS, FOUND_STARTS, LITERAL_ENDS, MAX_MATCH, NEAR, PLACES, POSITIONS, SLOTS, TOKENS, UNFINISHED, WORK } from "./layout.ts";
import type { Batch, Found } from "./layout.ts";
import { pieceOf } from "./put.ts";
import { scaledHalves } from "./walk.ts";

const COVERED = FOUND_ENDS - 2;
const LITERAL_STARTS = PLACES - 2;
const MATCHES = SLOTS;
const NONE = 511 << 7;

export function putTaken(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, count: Found): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { end, from } = b;
  store16(w, COVERED, from);
  store16(w, LITERAL_STARTS, 0);
  let at: u16 = Math.max(load16(w, COVERED + 2 * count), from);
  if (at === end && !b.endsInput && count !== 0) {
    const len = at - Math.max(load16(w, FOUND_STARTS + 2 * count - 2), load16(w, COVERED + 2 * count - 2), from);
    if (len >= MAX_MATCH) {
      b.runDistance = load16(w, POSITIONS + 2 * count - 2) + 1;
      at -= len % MAX_MATCH;
      store16(w, FOUND_ENDS + 2 * count - 2, at);
    }
  }
  // In halves of tokens. It takes no more, but this way nothing depends on that.
  const room = all16(d, at - from),
    nothing = splat8(d, 0);
  store(w, POSITIONS + 2 * count, all16(d, 0));
  store(w, FOUND_STARTS + 2 * count, all16(d, at));
  store(w, FOUND_ENDS + 2 * count, all16(d, at));
  let indices = iota16(d),
    carried = all16(d, 0),
    unfinished: Found = 0;
  for (let i = 0; i < count; i += 16) {
    const before = halves(d, w, COVERED + 2 * i);
    const starts = max16(halves(d, w, FOUND_STARTS + 2 * i), before);
    const literals = sub(starts, before),
      lens = add(sub(halves(d, w, FOUND_ENDS + 2 * i), starts), all16(d, 253));
    const scaled = scaledHalves(d, halves(d, w, POSITIONS + 2 * i));
    store(w, MATCHES + 4 * i, add(shl(floatBits(widenLow16(scaled)), 1), widenLow16(lens)));
    store(w, MATCHES + 4 * i + 32, add(shl(floatBits(widenHigh16(scaled)), 1), widenHigh16(lens)));
    // A division by 258
    const pieces = shr(mulHigh16(add(lens, all16(d, 4)), all16(d, 32514)), 7);
    const needed = shl(add(shr(add(literals, all16(d, 1)), 1), pieces), 1);
    let sums = add(needed, as16(slide(nothing, as8(needed), 14)));
    sums = add(sums, as16(slide(nothing, as8(sums), 12)));
    sums = add(sums, as16(slide(nothing, as8(sums), 8)));
    sums = add(sums, as16(blocksBefore(nothing, shuffle(as8(sums), as8(all16(d, 0x0f0e))))));
    const places = add(sums, carried);
    carried = as16(shuffle(as8(oddBlocks(places, places)), as8(all16(d, 0x0f0e))));
    store(w, PLACES + 2 * i, max16(min16(places, room), all16(d, 2)));
    store(w, LITERAL_ENDS + 2 * i, min16(add(sub(places, needed), literals), room));
    const kept = keptOf(d, or(gtSigned(literals, all16(d, 16)), gtSigned(pieces, all16(d, 1))));
    storeKept(w, UNFINISHED + 2 * unfinished, indices, packingOf(d, w, kept), kept);
    unfinished = (unfinished + countOf(kept)) & 4095;
    indices = add(indices, all16(d, 16));
  }
  const put = (literals: u16, place: Int<0, 70000>): void => {
    "use inline";
    store(w, TOKENS + 2 * place, pairsOf(d, sixteen(d, bytes, literals)));
  };
  const places = load16(w, LITERAL_STARTS + 2 * count);
  for (let some = 0; some < places; some += 32) {
    store(w, TOKENS + 2 * some, all(d, 0));
    store(w, TOKENS + 2 * some + 32, all(d, 0));
  }
  let place: u16 = 0;
  for (let i = 0; i < count; i++) {
    put(load16(w, COVERED + 2 * i), place);
    store16(w, TOKENS + 2 * load16(w, LITERAL_ENDS + 2 * i), NONE);
    place = load16(w, PLACES + 2 * i);
    store32(w, TOKENS + 2 * place - 4, load32(w, MATCHES + 4 * i));
  }
  for (let i = 0; i < unfinished; i++) {
    const match = load16(w, UNFINISHED + 2 * i) & 4095;
    const first = load16(w, LITERAL_STARTS + 2 * match),
      covered = load16(w, COVERED + 2 * match);
    const stop: u16 = Math.min(load16(w, LITERAL_ENDS + 2 * match), first + end - covered);
    const literals = covered - first;
    let next = (stop + 1) & ~1;
    for (let more = first + 16; more + 16 < next; more += 16) put((literals + more) & 0xffff, more);
    if (first + 16 < next) put((literals + next - 16) & 0xffff, next - 16);
    store16(w, TOKENS + 2 * stop, NONE);
    let len = load16(w, FOUND_ENDS + 2 * match) - (literals + stop);
    const distance = load32(w, MATCHES + 4 * match) - len;
    for (const last = load16(w, PLACES + 2 * match); next < last; next += 2) {
      const piece = pieceOf(len);
      store32(w, TOKENS + 2 * next, (distance + piece) >>> 0);
      len -= piece;
    }
  }
  b.tokens = at < b.to ? putLiterals(d, w, bytes, at, b.to - at, (place >> 1) & 16383) : (place >> 1) & 16383;
  b.position = Math.max(at, b.to);
}
