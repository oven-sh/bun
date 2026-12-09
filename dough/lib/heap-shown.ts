import * as P from "./primitives.ts";
import type { Shown } from "./primitives.ts";

// What threads that work beside this one can load, 8 bytes to a bit. After the heap come the variables of modules. Unlike the rest of the policy, this has to be right.

const enum Plane {
  All,
  /** Until they stop. */
  Lasts,
  /** On the way from the value at hand. */
  Met,
  /** They can load a part of the same cell. */
  Near,
}
const LOG = 1 << 22;
const VALUES = 2048;
const EVERY = 0xffffffffffffffffn;
type Count = Int<0, 281474976710655>;

/** Stretches, as where they begin and end. Those that do not last are in the order of the values that have led there. */
const once = P.$reserve<Shown>(LOG * 2);
const lasting = P.$reserve<Shown>(LOG * 2);
let onceCount: Count = 0;
let lastingCount: Count = 0;
/** By the number of a value: from where to where in `once`. */
const starts = P.$reserve<Count>(VALUES);
const ends = P.$reserve<Count>(VALUES);
const isHidden = P.$reserve<boolean>(VALUES);
let oldest: Count = 1;
let now: Count = 0;
let isTooMuch = false;

function bitsOf(at: Shown, to: Shown): u64 {
  "use inline";
  const below = Math.trunc((to - 1) / 512) > Math.trunc(at / 512) ? EVERY : EVERY >> u64(63 - (Math.trunc((to - 1) / 8) & 63));
  return wrapU64(EVERY << u64(Math.trunc(at / 8) & 63)) & below;
}

function nextWord(at: Shown): Shown {
  "use inline";
  return Math.trunc(at / 512) * 512 + 512;
}

function hasRoom(): boolean {
  isTooMuch ||= lastingCount >= LOG || onceCount - starts[oldest % VALUES] >= LOG;
  return !isTooMuch;
}

function keep(from: Shown, to: Shown): void {
  lasting[lastingCount * 2] = from;
  lasting[lastingCount++ * 2 + 1] = to;
}

export function $paint(from: Shown, to: Shown, lasts: boolean): void {
  if (!hasRoom()) return;
  let added = 0n;
  let kept = 0n;
  for (let at = from; at < to; at = nextWord(at)) {
    const bits = bitsOf(at, to), all = P.$shown(at, Plane.All), met = P.$shown(at, Plane.Met), before = P.$shown(at, Plane.Lasts);
    const again = bits & (before ^ EVERY) & (lasts ? EVERY : all & (met ^ EVERY)), fresh = lasts ? 0n : bits & (all ^ EVERY);
    P.$setShown(at, Plane.Lasts, before | again);
    P.$setShown(at, Plane.Met, met | fresh);
    P.$setShown(at, Plane.All, all | bits);
    P.$flag(at);
    kept |= again;
    added |= fresh;
  }
  if (kept !== 0n) keep(from, to);
  if (added === 0n) return;
  once[(onceCount % LOG) * 2] = from;
  once[(onceCount++ % LOG) * 2 + 1] = to;
}

/** Who writes to a part of the cell goes by where that begins. */
export function $paintAround(from: Shown, to: Shown): void {
  if ((P.$shown(from, Plane.Near) & bitsOf(from, from + 1)) !== 0n || (from % 1024) + to - from <= 1024 || !hasRoom()) return;
  for (let at = from; at < to; at = nextWord(at)) {
    P.$setShown(at, Plane.Near, P.$shown(at, Plane.Near) | bitsOf(at, at + 1));
    P.$flag(at);
  }
  keep(from, to);
}

function hide(from: Shown, to: Shown, all: boolean): void {
  for (let at = from; at < to; at = nextWord(at)) {
    if (all) P.$setShown(at, Plane.Lasts, 0n), P.$setShown(at, Plane.Near, 0n);
    P.$setShown(at, Plane.All, P.$shown(at, Plane.All) & ((bitsOf(at, to) ^ EVERY) | P.$shown(at, Plane.Lasts)));
    P.$flag(at);
  }
}

/** How, where, how many and when. The tables of each size come one after the other. */
const visits = P.$reserve<u64>(LOG * 8);
let room: Int<1024, 4194304> = 1024;
let visited: Count = 0;

function visitAt(how: u64, at: u64, count: u64): int {
  for (let i = int(wrapU64(wrapU64(at + wrapU64(count + how)) * 0x9e3779b97f4a7c15n) >> 40n); ; i++) {
    const v = (room + (i & (room - 1))) * 4;
    if (visits[v + 3] === 0n || (visits[v] === how && visits[v + 1] === at && visits[v + 2] === count)) return v;
  }
}

function makeRoom(size: Int<1024, 4194304>): void {
  for (let i = size * 4; i < size * 8; i++) visits[i] = 0n;
  room = size;
}

function moreVisits(): void {
  const old = room;
  makeRoom(old * 2);
  for (let v = old * 4; v < old * 8; v += 4) {
    if (visits[v + 3] === 0n) continue;
    const to = visitAt(visits[v], visits[v + 1], visits[v + 2]);
    for (let i = 0; i < 4; i++) visits[to + i] = visits[v + i];
  }
}

/** 0 if it is known. 2 if it lasts, with all that it leads to, as does what is met again from another value. */
export function $visit(how: u64, at: u64, count: u64, lasts: boolean): Int<0, 2> {
  isTooMuch ||= visited * 2 >= LOG;
  if (isTooMuch) return 0;
  if (visited * 2 >= room) moreVisits();
  const v = visitAt(how, at, count), when = visits[v + 3];
  if (when === EVERY || (!lasts && when === u64(now))) return 0;
  if (when === 0n) visited++;
  const stays = lasts || (when >= u64(oldest) && !isHidden[int(when & 2047n)]);
  visits[v] = how;
  visits[v + 1] = at;
  visits[v + 2] = count;
  visits[v + 3] = stays ? EVERY : u64(now);
  return stays ? 2 : 1;
}

export function $showing(): void {
  now++;
  isTooMuch = now - oldest >= VALUES;
  if (isTooMuch) return;
  starts[now % VALUES] = ends[now % VALUES] = onceCount;
  isHidden[now % VALUES] = false;
}

/** The number of the value, or -1 if it leads to too much. */
export function $shownAll(): Int<-1, 281474976710655> {
  if (now - oldest >= VALUES) return -1;
  ends[now % VALUES] = onceCount;
  for (let i = starts[now % VALUES]; i < onceCount; i++) {
    for (let at = once[(i % LOG) * 2]; at < once[(i % LOG) * 2 + 1]; at = nextWord(at)) P.$setShown(at, Plane.Met, 0n);
  }
  if (starts[now % VALUES] === onceCount) $unshow(now);
  return isTooMuch ? -1 : now;
}

export function $unshow(value: Count): void {
  "use noinline";
  if (value < oldest || value > now || isHidden[value % VALUES]) return;
  for (let i = starts[value % VALUES]; i < ends[value % VALUES]; i++) hide(once[(i % LOG) * 2], once[(i % LOG) * 2 + 1], false);
  isHidden[value % VALUES] = true;
  while (oldest <= now && isHidden[oldest % VALUES]) oldest++;
  if (oldest > now) starts[oldest % VALUES] = onceCount;
}

export function $hideAll(): void {
  for (let i = starts[oldest % VALUES]; i < onceCount; i++) hide(once[(i % LOG) * 2], once[(i % LOG) * 2 + 1], true);
  for (; lastingCount > 0; lastingCount--) hide(lasting[lastingCount * 2 - 2], lasting[lastingCount * 2 - 1], true);
  oldest = now + 1;
  starts[oldest % VALUES] = onceCount;
  visited = 0;
  makeRoom(1024);
}
