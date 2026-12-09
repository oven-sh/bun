"use dough";
"use on demand";
import { check, load, loadBlock, requires, shuffle, store } from "dough";
import type { Cpu } from "dough";

/** How far behind its end a copy may scribble */
export const OVERRUN = 32;

/** For each period up to 16, where in it each of 32 bytes is. From the width of a vector on, how much of it whole periods take. */
const PLACES: Inline<Uint8Array, 544> = new Uint8Array(544);
const STEPS: Inline<Uint8Array, 64> = new Uint8Array(64);
for (let period = 1; period < 32; period++) {
  for (let i = 0; i < 32 && period <= 16; i++) PLACES[period * 32 + i] = i % period;
  if (period < 16) STEPS[16 + period] = 16 - (16 % period);
  STEPS[32 + period] = 32 - (32 % period);
}

/** Fills `out` from `at` to `end` with what starts at `from`, which may reach into what it writes. */
export function copyMatch<W extends Width>(d: Cpu<W>, out: Uint8Array, from: usize, at: usize, end: usize): void {
  "use inline";
  check(from < at && end + OVERRUN <= out.length);
  const period = at - from;
  if (at >= end) return;
  if (period < d.bytes) {
    const pattern = period > 16 ? load(d, out, from) : shuffle(loadBlock(d, out, from), load(d, PLACES, period * 32));
    const step = STEPS[(d.bytes + period) & 63] & 63;
    for (let to: usize = at; to < end; to += step) store(out, to, pattern);
  } else {
    for (let to: usize = at, source: usize = from; to < end && source < end; to += d.bytes, source += d.bytes)
      store(out, to, load(d, out, source));
  }
}

/** The same without scribbling */
export function copyExactly(out: Uint8Array, from: usize, at: usize, end: usize): void {
  requires(from < at && end <= out.length);
  if (from + 1 === at && at < end) return void out.fill(out[from], at, end);
  let to = at;
  for (; to + 32 <= end; to += Math.min(to - from, end - to)) out.copyWithin(to, from, Math.min(to, from + end - to));
  for (let source = to - (at - from); to < end && source < to; to++, source++) out[to] = out[source];
}
