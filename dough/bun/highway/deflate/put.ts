"use dough";
// From matches to tokens
import { and, eq, int, load, load16, load32, requires, splat8, store16, store32, topBits } from "dough";
import type { D } from "../lanes.ts";
import { endOfMatch, leadingZeros, putLiterals, scaled, unscaled } from "./common.ts";
import { BASE, BEFORE_STARTS, DISTANCES, ENDS, MAX_MATCH, MAX_MATCHES, NEAR, NEXT, ORIGIN, STARTS, TOKENS, WORK } from "./layout.ts";
import type { Batch, Distance, Match, Position, Token } from "./layout.ts";

export function pieceOf(len: int): int {
  return len <= MAX_MATCH ? len : len < MAX_MATCH + 3 ? MAX_MATCH - 3 : MAX_MATCH;
}

/** A distance up to 32 that serves as well as `distance`, or that */
function shortPeriod(d: D, bytes: Uint8Array, at: Position, len: Int<1, 258>, distance: Distance): Distance {
  requires(bytes.length >= NEAR);
  const isEqual = (ahead: Int<0, 257>): u8x32 => eq(load(d, bytes, BASE + at + ahead - 32), splat8(d, bytes[BASE + at + ahead]));
  let alike = int(topBits(and(and(isEqual(0), isEqual(Math.trunc(len / 3))), and(isEqual(len >> 1), isEqual(len - 1)))) & 0xffffffffn);
  for (let tries = 0; tries < 3 && alike !== 0; tries++) {
    const period = 1 + leadingZeros(alike);
    if (period < distance && endOfMatch(d, bytes, at, at + len, period) >= at + len) return period;
    alike = (alike ^ (1 << (32 - period))) >>> 0;
  }
  return distance;
}

/** Leaves where they end in front of the starts. */
function putPieces(
  d: D,
  b: Batch,
  w: Uint8Array,
  bytes: Uint8Array,
  start: u16,
  end: u16,
  half: u32,
  match: Match,
  cutAt: u16,
  isHasty: boolean,
  first: Token,
): Token {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  let at = end,
    len = at - start,
    token = first;
  const far = unscaled(half),
    whole = at - (len % MAX_MATCH),
    next = match !== 0 ? unscaled(load32(w, DISTANCES + 4 * match)) : 0;
  if (at === cutAt) b.runDistance = far;
  // The next match may cover the rest.
  const isNear = match !== 0 && load16(w, STARTS + 2 * match) <= at && next <= b.history + whole - ORIGIN;
  if (at === cutAt || (isNear && endOfMatch(d, bytes, whole, at, next) >= at)) {
    store16(w, STARTS + 2 * match, (at = whole));
    len = at - start;
  }
  while (len !== 0) {
    const piece = pieceOf(len);
    const period = far > 4 ? shortPeriod(d, bytes, at - len, piece, far) : far;
    store32(w, TOKENS + 4 * token, (2 * scaled(period) + 253 + piece) >>> 0);
    token = (token + 1) & 16383;
    if (period !== far && len !== piece && !isHasty) b.runDistance = 0;
    len -= piece;
  }
  store16(w, BEFORE_STARTS, at);
  return token;
}

export function putTokens(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, first: Match, cutAt: u16, isHasty: boolean): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  let at: u16 = b.from,
    match = first,
    token: Token = 0;
  while (match !== 0) {
    const start = Math.max(load16(w, STARTS + 2 * match), at),
      half = load32(w, DISTANCES + 4 * match);
    token = putLiterals(d, w, bytes, at, start - at, token);
    at = load16(w, ENDS + 2 * match);
    match = load16(w, NEXT + 2 * match) & MAX_MATCHES;
    const len = at - start;
    if (len >= MAX_MATCH) {
      token = putPieces(d, b, w, bytes, start, at, half, match, cutAt, isHasty, token);
      at = load16(w, BEFORE_STARTS);
      continue;
    }
    store32(w, TOKENS + 4 * token, (2 * half + 253 + len) >>> 0);
    token = (token + 1) & 16383;
  }
  if (at < b.to) token = putLiterals(d, w, bytes, at, b.to - at, token);
  b.tokens = token;
  b.position = Math.max(at, b.to);
}
