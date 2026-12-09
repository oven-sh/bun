"use dough";
// Replaces matches by others that go on where those meet
import { bitOf, check, int, isInside, load32, load64, requires, store32, u64, wrapU64 } from "dough";
import { equal, log2, lowest, matchEnd, signed32 } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { CHUNK, LAST, LOCAL, PATH_DISTANCES, PATH_ENDS, PATH_START, WORK } from "./layout.ts";
import type { Path, Position, Step } from "./layout.ts";
import { copyMatches, putMatch } from "./repeat.ts";
import { SEAMS } from "./state.ts";
import type { Quick } from "./state.ts";

/** Some distances that depend on the place, and then the latest */
const TRIED = LOCAL;
const LATEST = 4;
const REPEATED = 28;

/** How many bytes to skip until `distance` matches again */
function pause(d: D, bytes: Uint8Array, at: int, distance: u32): Int<0, 63> {
  "use inline";
  const same = equal(d, bytes, at, at - distance);
  const two = same & (same >>> 1);
  return lowest((two & (two >>> 2) & (two >>> 4)) | 256);
}

function hashAt(bytes: Uint8Array, at: int): u64 {
  "use inline";
  return wrapU64(load64(bytes, at - 8) * 0x9e3779b97f4a7c15n + load64(bytes, at) * 0xc2b2ae3d27d4eb4fn);
}

/** Where the result ends in `out`, where it starts at `PATH_START` */
export function join(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  limit: Position,
  stop: Position,
  literalCost: i16,
  path: Path,
  from: Step,
  to: Step,
  out: Path,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  check(from >= 2 && from < to);
  const seams = q.table(SEAMS);
  const { origin, joinToll } = q;
  const kept = 4 << q.seamBits,
    shift = u64((64 - q.seamBits) & 63);
  const isFirst = !q.hasSeams;
  if (isFirst) seams.fill(0, 0, kept + 64);
  w.set(seams.subarray(kept, kept + 64), TRIED);
  q.hasSeams = true;
  const startOf = (of: Path, i: Int<0, 4096>): u32 => load32(w, of + 4 * i);
  const endOf = (of: Path, i: Int<-2, 4096>): u32 => load32(w, of + PATH_ENDS + 4 * i);
  const distanceOf = (of: Path, i: Int<-2, 4096>): u32 => load32(w, of + PATH_DISTANCES + 4 * i);
  const cost = (distance: u32, a: u32, b: u32): u8 =>
    distance === a ? REPEATED : distance === b ? 36 : 40 + 4 * log2((distance | 1) >>> 0);
  const isSame = (i: int, other: u32): Int<0, 1> => bitOf(load32(bytes, i) === load32(bytes, i - other));
  const least = Math.max(q.covered, origin + 32);
  let count: Step = PATH_START,
    next = from;
  const toll = Math.min(joinToll, 2 + Math.trunc((to - from) / (q.radius !== 0 ? Math.trunc(144 / (joinToll | 1)) + 1 : 24)));
  // What it has saved, and an allowance, less the effort. The first time, there is little to find.
  const allowance = 12 * toll,
    failures = signed32(w, TRIED + 4);
  const saved = isFirst ? (to - from > 128 ? 0 - allowance - 1 : 4 * allowance) : signed32(w, TRIED);
  let credit: i32 = Math.min((saved + Math.max(allowance, (200 - 3 * (to - from)) * toll)) | 0, 1500);
  store32(w, out + PATH_ENDS + 4 * (PATH_START - 1), q.covered);
  for (const back of [1, 2] as const) {
    store32(w, out + PATH_DISTANCES + 4 * (2 - back), load32(w, LAST + 4 * back - 4));
    store32(w, path + PATH_DISTANCES + 4 * (from - back), load32(w, LAST + 4 * back - 4));
  }
  if (credit >= 0) store32(w, path + PATH_ENDS + 4 * to - 4, matchEnd(d, bytes, endOf(path, to - 1), distanceOf(path, to - 1), stop));
  store32(w, path + PATH_DISTANCES + 4 * to, 0);
  while (next < to && credit >= 0) {
    putMatch(w, out, count, Math.max(startOf(path, next), endOf(out, count - 1)), endOf(path, next), distanceOf(path, next));
    count++;
    next++;
    for (;;) {
      let at: int = endOf(out, count - 1);
      if (at + 8 > stop || at < least) break;
      check(count > 0);
      const distance = distanceOf(out, count - 1),
        own = startOf(out, count - 1) + 1,
        following = distanceOf(path, next),
        position = q.lowPositionOf(at);
      const near = hashAt(bytes, at);
      const far = wrapU64(near + (u64(distance) | wrapU64(u64((at + 1 - own) >>> 0) << 32n)) * 0x165667b19e3779f9n);
      for (const which of [0, 1] as const) {
        const slot = 4 * int(((which === 0 ? near : far) >> shift) & 0xffffffn);
        store32(w, TRIED + 4 * which, (position - load32(seams, slot)) >>> 0);
        store32(seams, slot, position);
      }
      credit = (credit - toll) | 0;
      store32(w, TRIED + 8, (distance + following) >>> 0);
      store32(w, TRIED + 12, (load32(w, TRIED + 4 * LATEST) + distance) >>> 0);
      let moved = distance;
      for (let i = LATEST; i < 16; i++) {
        const old = load32(w, TRIED + 4 * i);
        store32(w, TRIED + 4 * i, moved);
        moved = old;
        if (moved === distance) break;
      }
      const reach = Math.min(at - origin - 32, q.maxBackward);
      const early = Math.min(Math.max(own, at - 32), at - 2),
        late = next < to ? endOf(path, next) - 5 : at;
      let good = bitOf(isInside(distance - 1, reach) && pause(d, bytes, at, distance) < 8) << LATEST;
      const around = load32(bytes, at - 2);
      for (const half of [0, 8] as const) {
        for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
          const other = load32(w, TRIED + 4 * (half + i));
          const isValid = isInside(other - 1, reach);
          good |= (bitOf(isValid) & bitOf(around === load32(bytes, at - 2 - (isValid ? other : 0)))) << (half + i);
        }
      }
      let best: i32 = 16;
      let first: Step = 0,
        last: Step = 0;
      let chosenStart = 0,
        chosenEnd = 0,
        chosen: u32 = 0;
      for (; good !== 0; good &= good - 1) {
        const other = load32(w, TRIED + 4 * lowest(good & 0xffff));
        if (other === following || (isSame(early, other) | isSame(late, other)) === 0) continue;
        const floor = Math.max(least, origin + other + 32);
        let start = at,
          before = count,
          after = next,
          end = at;
        let gain: i32 = 0;
        if (other !== distance) {
          if (other === chosen || (chosenEnd > at + 64 && load64(bytes, chosenEnd - 7) !== load64(bytes, chosenEnd - 7 - other))) continue;
          end = matchEnd(d, bytes, at, other, stop);
          let back = own + 128 > at || (own >= floor && equal(d, bytes, own, own - other) === 0xffffffff) ? 32 : 0;
          for (; back === 32 && start > floor && at - start < 8 * CHUNK; start -= back) {
            back = Math.clz32(~equal(d, bytes, start - 32, start - 32 - other));
          }
          start = Math.min(Math.max(start, floor), at);
          for (; before > PATH_START && startOf(out, before - 1) + 1 >= start; before--) {
            const literals = startOf(out, before - 1) - Math.max(endOf(out, before - 2), start);
            const price = cost(distanceOf(out, before - 1), distanceOf(out, before - 2), distanceOf(out, Math.max(before, 3) - 3));
            gain = (gain + price + Math.imul(literals, literalCost)) | 0;
          }
          gain = (gain - cost(other, distanceOf(out, before - 1), distanceOf(out, before - 2))) | 0;
        }
        for (let covered = at, most = gain; ;) {
          for (; after < to && endOf(path, after) <= end + 1; after++) {
            const price = cost(distanceOf(path, after), distanceOf(path, after - 1), distanceOf(path, after - 2));
            gain = (gain + price + Math.imul(Math.max(startOf(path, after) - covered, 0), literalCost)) | 0;
            covered = endOf(path, after);
          }
          // Past the path, there would be another match.
          const upTo = Math.min(end, after < to ? Math.max(startOf(path, after), covered) : covered + 4);
          const total = (gain + Math.imul(upTo - covered, literalCost)) | 0;
          if (total + bitOf(end > chosenEnd) > best && end >= at + 2 && (at <= limit || before < count)) {
            best = total;
            first = before;
            last = after;
            chosenStart = start;
            chosenEnd = end;
            chosen = other;
          }
          credit = (credit - toll) | 0;
          most = Math.max(most, total);
          const skipped = pause(d, bytes, end, other);
          if (skipped === 8 || end + 16 > limit || total + 80 < most) break;
          gain = (gain - REPEATED - skipped * literalCost) | 0;
          end = Math.max(end + 6, matchEnd(d, bytes, end + skipped, other, stop));
        }
      }
      if (chosen === 0) break;
      credit = (credit + best) | 0;
      count = first;
      next = last;
      let start: int = Math.max(chosenStart, endOf(out, count - 1));
      if (chosen === distance) start = at += Math.min(pause(d, bytes, at, distance), chosenEnd - 2 - at);
      for (;;) {
        at = Math.max(at + 2, matchEnd(d, bytes, at, chosen, chosenEnd));
        at = at + 6 > chosenEnd || at + 16 > limit ? chosenEnd : at;
        putMatch(w, out, count, start, at, chosen);
        count++;
        if (at === chosenEnd) break;
        start = at += Math.min(pause(d, bytes, at, chosen), chosenEnd - 2 - at);
      }
      if (at > limit) {
        next = to;
        break;
      }
    }
  }
  const hasFailed = next > from && next < to;
  const left = credit < 0 && credit + allowance >= 0 ? 5 * allowance : credit;
  store32(w, TRIED, (hasFailed ? Math.imul(0 - allowance, 3 << failures) : left) >>> 0);
  store32(w, TRIED + 4, Math.min(Math.max(failures + bitOf(hasFailed) - bitOf(credit > 8 * allowance), 0), q.isBinary ? 1 : 4));
  seams.set(w.subarray(TRIED, TRIED + 64), kept);
  for (let i = next; i + 1 < to && endOf(path, i) + 8 <= stop; i++) {
    store32(seams, 4 * int((hashAt(bytes, Math.max(endOf(path, i), 8)) >> shift) & 0xffffffn), q.lowPositionOf(endOf(path, i)));
  }
  copyMatches(d, w, path, next, to - next, out, count);
  count += to - next;
  check(count > 0);
  const most = Math.max(limit, Math.max(startOf(out, count - 1), endOf(out, count - 2)) + 2);
  store32(w, out + PATH_ENDS + 4 * count - 4, Math.min(endOf(out, count - 1), most));
  return count;
}
