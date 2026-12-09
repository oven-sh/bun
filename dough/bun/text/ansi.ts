// Escape sequences of terminals, from ANSIHelpers.h and stripANSI.cpp
import {
  and,
  ch,
  ctz64,
  equalBits,
  gt,
  load,
  min8,
  simd128,
  splat8,
  staleBytes,
  store,
  sub,
  topBits,
  u64,
  wideFor,
  withKeptUnits,
  withUnits,
  wrapU64,
  xor,
} from "dough";
import { made, narrowed } from "./units.ts";
import type { Units } from "./units.ts";

export const ESC = 0x1b;
const BEL = 0x07;
const CAN = 0x18;
const SUB = 0x1a;
const CSI = 0x9b;
const ST = 0x9c;
const OSC = 0x9d;

/** It introduces a sequence. */
export function isEscape(c: u16): boolean {
  return c === ESC || c === 0x90 || c === 0x98 || (c >= CSI && c <= 0x9f && c !== ST);
}

/** What ends the style that has this code, or 0. */
export function closeCodeOf(code: u32): u8 {
  if (code < 10) return [0, 22, 22, 23, 24, 25, 25, 27, 28, 29][code];
  if (code === 20 || code === 21) return code + 3;
  if ((code >= 30 && code <= 38) || (code >= 90 && code <= 97)) return 39;
  if ((code >= 40 && code <= 48) || (code >= 100 && code <= 107)) return 49;
  return code === 51 || code === 52 ? 54 : code === 53 ? 55 : code === 58 ? 59 : code === 73 || code === 74 ? 75 : 0;
}

/** The first unit from `from` on that introduces a sequence or is ST, or the length. */
export function indexOfEscape<A extends Units>(s: A, from: usize): usize {
  let i = wideFor(s.length, d => {
    let at = from;
    // 0 for 0x10 to 0x1f and 0x90 to 0x9f
    const unlike = (i: usize) => xor(and(narrowed(d, s, i), splat8(d, 0x70)), splat8(d, 0x10));
    for (const n = d.bytes; at + 4 * n <= s.length; at += 4 * n) {
      if (equalBits(min8(min8(unlike(at), unlike(at + n)), min8(unlike(at + 2 * n), unlike(at + 3 * n))), splat8(d, 0)) !== 0n) break;
    }
    for (; at + d.bytes <= s.length; at += d.bytes) {
      let suspects = equalBits(unlike(at), splat8(d, 0));
      for (; suspects !== 0n; suspects &= suspects - 1n) {
        const found = at + ctz64(suspects);
        if (isEscape(s[found]) || s[found] === ST) return found;
      }
    }
    return at;
  });
  while (i < s.length && !isEscape(s[i]) && s[i] !== ST) i++;
  return i;
}

const aborts = (c: u16): boolean => c === ESC || c === CAN || c === SUB || c === ST;

function endOfParameters<A extends Units>(s: A, from: usize): usize {
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= s.length; i += d.bytes) {
    const v = narrowed(d, s, i);
    const is = (c: u8): u64 => equalBits(v, splat8(d, c));
    const found = (topBits(gt(sub(v, splat8(d, 0x40)), splat8(d, 0x3e))) ^ 0xffffn) | is(ESC) | is(CAN) | is(SUB) | is(ST);
    if (found !== 0n) return i + ctz64(found);
  }
  while (i < s.length && !(s[i] >= 0x40 && s[i] <= 0x7e) && !aborts(s[i])) i++;
  return i;
}

/** `also` ends it too. */
function endOfPayload<A extends Units>(s: A, from: usize, also: u8): usize {
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= s.length; i += d.bytes) {
    const v = narrowed(d, s, i);
    const is = (c: u8): u64 => equalBits(v, splat8(d, c));
    const found = is(also) | is(ESC) | is(CAN) | is(SUB) | is(ST);
    if (found !== 0n) return i + ctz64(found);
  }
  while (i < s.length && s[i] !== also && !aborts(s[i])) i++;
  return i;
}

const enum State {
  Start,
  GotEsc,
  IgnoreNext,
  InCsi,
  InOsc,
  NeedSt,
}

/** Null if `c` cannot continue a sequence. */
function afterEsc(c: u16): State | null {
  switch (c) {
    case ESC:
      return State.GotEsc;
    case CAN:
    case SUB:
    case ST:
      return State.Start;
    case ch("["):
      return State.InCsi;
    case ch("]"):
      return State.InOsc;
    case ch("P"):
    case ch("X"):
    case ch("^"):
    case ch("_"):
      return State.NeedSt;
  }
  return c >= 0x20 && c <= 0x2f ? State.IgnoreNext : c >= 0x30 && c <= 0x7e ? State.Start : null;
}

/** Where the sequences that start at `start` end. What is in progress is aborted as terminals do it. */
export function consumeAnsi<A extends Units>(s: A, start: usize): usize {
  let state: State = State.Start;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    switch (state) {
      case State.Start:
        if (!isEscape(c)) return i;
        state = c === ESC ? State.GotEsc : c === CSI ? State.InCsi : c === OSC ? State.InOsc : State.NeedSt;
        break;
      case State.GotEsc: {
        const next = afterEsc(c);
        if (next === null) return i;
        state = next;
        break;
      }
      case State.IgnoreNext:
        state = c === ESC ? State.GotEsc : State.Start;
        break;
      default:
        i = state === State.InCsi ? endOfParameters(s, i) : endOfPayload(s, i, state === State.InOsc ? BEL : ESC);
        if (i >= s.length) return s.length;
        state = s[i] === ESC ? State.GotEsc : State.Start;
    }
  }
  return s.length;
}

/** A vector is classified once, which does for the sequences that begin with `ESC [` and end in it. It says how far it has read and written. */
function copyVectors(s: Uint8Array, first: usize, out: Uint8Array): [usize, usize] {
  let from = first;
  let o = first;
  wideFor(s.length, d => {
    const n = d.bytes;
    next: for (let at = first; at + 2 * n <= s.length; at = from) {
      const v = load(d, s, at);
      const is = (c: u8): u64 => equalBits(v, splat8(d, c));
      const within = (least: u8, most: u8): u64 =>
        equalBits(min8(sub(v, splat8(d, least)), splat8(d, most - least)), sub(v, splat8(d, least)));
      const finals = within(0x40, 0x7e);
      const ends = finals | is(CAN) | is(SUB) | is(ST) | is(ESC);
      const brackets = (is(ch("[")) >> 1n) & is(ESC);
      for (let starts = is(ESC) | within(0x90, 0x9f); ;) {
        const start = Math.min(ctz64(starts), n);
        if (o + n > out.length || from + n > s.length || at + start < from) return;
        store(out, o, load(d, s, from));
        o += at + start - from;
        from = at + start;
        if (starts === 0n) continue next;
        const end = start + 2 + ctz64((ends >> u64(start & 63)) >> 2n);
        if (((brackets >> u64(start & 63)) & 1n) === 0n || end >= n || ((finals >> u64(end & 63)) & 1n) === 0n) break;
        from = at + end + 1;
        starts &= wrapU64(0xfffffffffffffffen << u64(end & 63));
      }
      const after = consumeAnsi(s, from);
      if (after === from) out[o++] = s[from++];
      else from = after;
    }
  });
  return [from, o];
}

/** It says how much it has written. */
function copyVisible<A extends Units, B extends Units>(s: A, first: usize, out: B): usize {
  out.set(s.subarray(0, first));
  let [start, o] = s instanceof Uint8Array && out instanceof Uint8Array ? copyVectors(s, first, out) : [first, first];
  while (start < s.length) {
    const escape = indexOfEscape(s, start);
    const after = consumeAnsi(s, escape);
    const end = after === escape && escape < s.length ? escape + 1 : escape;
    out.set(s.subarray(start, end), o);
    o += end - start;
    start = Math.max(after, end);
  }
  return o;
}

function stripped<A extends Units>(text: string, s: A, first: usize, room: (length: usize) => A): string {
  const buffer = room(s.length);
  const length = copyVisible(s, first, buffer);
  return length === s.length ? text : made(s, length, out => out.set(buffer.subarray(0, length)));
}

/** Null if it takes room for more than `most` characters. */
export function stripAnsi(text: string, most: int): string | null {
  const first = withKeptUnits(text, s => indexOfEscape(s, 0), s => indexOfEscape(s, 0));
  if (first === text.length) return text;
  if (text.length > most) return null;
  return withUnits(
    text,
    s => stripped(text, s, first, n => staleBytes(n)),
    s => stripped(text, s, first, n => new Uint16Array(n)),
  );
}
