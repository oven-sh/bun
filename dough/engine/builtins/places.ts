"use dough";
// Where a short text occurs in a long one, many places at a time.
import { fixed, Narrow, noteTexts, simd256, TextBuilder, textWith, withSpansReplaced } from "dough";
import type { Cpu } from "dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";

const MOST = 1024;
const operands = fixed<u32>(11, 0);
const places = new Uint32Array(MOST * 2);

/** False if it is not a short and narrow text. */
export function aimAt(what: string): boolean {
  if (what.length === 0 || what.length > 16) return false;
  operands.fill(0);
  for (let i = 0; i < what.length; i++) {
    const c = what.charCodeAt(i);
    if (c > 255) return false;
    operands[3 + (i >> 2)] = (operands[3 + (i >> 2)] | (255 << ((i & 3) * 8))) >>> 0;
    operands[7 + (i >> 2)] = (operands[7 + (i >> 2)] | (c << ((i & 3) * 8))) >>> 0;
  }
  operands[0] = what.length - 1;
  operands[1] = 255 + what.charCodeAt(0) * 65536;
  operands[2] = 255 + what.charCodeAt(what.length - 1) * 65536;
  return true;
}

/** `take` is told how much of `places` is used, and how far the text has been looked through. It must not run code. */
function inStretches(units: Narrow, begin: u32, end: u32, take: (count: u32, from: u32, to: u32) => void): void {
  "use inline";
  const back = operands[0] & 15;
  for (let from = begin; from < end; ) {
    const limit = Math.min(from + MOST * (back + 1), end) >>> 0;
    const count = Math.min(noteTexts(units, from, Math.min(limit + back, end) >>> 0, operands, 0, places), MOST * 2);
    const to = count > 0 ? Math.max(limit, places[count - 1]) : limit;
    take(count, from, to);
    from = to;
  }
}

function pushWith(d: Cpu<256>, parts: (JS | Empty)[], units: Narrow, from: u32, count: u32): u32 {
  let done = from;
  for (let i = 0; i + 1 < count; i += 2) {
    parts.push(textWith(d, units, done, places[i]));
    done = places[i + 1];
  }
  return done;
}

function pushParts(parts: (JS | Empty)[], units: Narrow, from: u32, count: u32): u32 {
  const d = simd256();
  if (d !== null) return pushWith(d, parts, units, from, count);
  let done = from;
  for (let i = 0; i + 1 < count; i += 2) {
    parts.push(units.text(done, places[i]));
    done = places[i + 1];
  }
  return done;
}

export function partsBetweenPlaces(units: Narrow, begin: u32, end: u32): E.JSArray {
  const parts: (JS | Empty)[] = [];
  let done = begin;
  inStretches(units, begin, end, count => {
    E.checkRoom(parts.length + MOST + 1);
    done = pushParts(parts, units, done, count);
  });
  parts.push(units.text(done, end));
  return E.newArray(parts);
}

export function withPlacesReplaced(units: Narrow, begin: u32, end: u32, by: string): string {
  const atOnce = end - begin <= MOST ? withSpansReplaced(units, begin, end, places, noteTexts(units, begin, end, operands, 0, places), 2, by) : null;
  if (atOnce !== null) return atOnce;
  const out = new TextBuilder();
  inStretches(units, begin, end, (count, from, to) => {
    const whole = count > 0 ? withSpansReplaced(units, from, to, places, count, 2, by) : null;
    if (whole !== null) return out.add(whole);
    let done = from;
    for (let i = 0; i + 1 < count; i += 2) {
      out.addUnits(units, done, places[i]);
      out.add(by);
      done = places[i + 1];
    }
    out.addUnits(units, done, to);
  });
  return out.finish();
}
