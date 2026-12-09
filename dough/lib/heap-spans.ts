import { $write } from "./calls.ts";
import * as P from "./primitives.ts";
import { $addressesLeft } from "./room.ts";
import type { At, Block, Dir } from "./primitives.ts";
import { about, BLOCKS, cuts, entered, forms, held, lastWords, long, marks, places, spans, traits, within } from "./heap-tables.ts";
import type { Place } from "./heap-tables.ts";
import { accounts, note, Note } from "./heap-accounts.ts";
import { me } from "./heap-work.ts";
export { cuts, entered, forms, held, lastWords, long, marks, spans, traits, within };

// What the policy of the heap knows about blocks. A span is a row of blocks, and all of its cells have one kind and one size.

export const enum Is {
  Traced = 1,
  /** Weak, pairs or a stack. */
  Special = 2,
  Instance = 4,
  GivenBack = 8,
  Mine = 16,
  /** From another thread. */
  Received = 32,
  Shared = 64,
  Secret = 128,
}

export const enum Region {
  /** Blocks of 1 KB, for what may be needed just a few times. The others have 32 KB. */
  Small,
  Sparse,
  /** Large pages. */
  Dense,
  /** Short ones again, which only copies of a pattern are granted */
  Aside,
  Copies,
}

export const COPIES = 262144;
export const ASIDE = 770048;
export const SMALL = 786432;
export const SPARSE = SMALL + 24576;
export const DENSE = SMALL + 524288;
const DENSE_AT = 17179869184;

export let spanCount: Block = 0;
let bytes: int = 0;
let bytesAway: int = 0;
let highest: Block = 0;
P.$showMarks(marks);
/** From there on are the marks of a full collection that goes on beside the program. What was free when it began counts as marked. */
export const OTHER = 1073741312;
export let side: Int<0, 1073741312> = 0;
export let isBeside = false;
/** The thread for which a span has been entered, if threads collect by themselves, and bits for its kind */
export const PRIVATE = 0x20000, FRAMES = 0x10000;
export const whose = P.$reserve<u32>(BLOCKS);
export let longCount: Block = 0;

/** A bit for each word with the address of a cell. Above these: which word may point into a cell, and at which the tail of this one begins. */
export const WORDS = 0x3ffffffffffffn;
/** It takes a closer look. */
export const UNUSUAL = 0x4000000000000000n;
/** The words that may point into a cell are in `within`. */
export const SEVERAL = 0x8000000000000000n;
/** By the units of a cell: the marks of a block that is full. */
const starts = P.$reserve<u64>(8192);

/** Where the cell begins, or the last one of the span. */
export function cellBy(cut: u64, at: u64): At {
  "use inline";
  const start = wrapU64(wrapU64((at >> 15n) - (cut >> 50n)) << 15n);
  const i = wrapU64((wrapU64(at - start) >> 4n) * (cut & 0x3ffffffn)) >> 25n;
  const last = wrapU64(((cut >> 38n) & 4095n) - 1n);
  return int(wrapU64(start + (i < last ? i : last) * ((cut >> 26n) & 4095n) * 16n) & 0xffffffffffn);
}

function showCuts(head: Block, isShown: boolean): void {
  if (head < SMALL) return;
  const units = P.$unitsAt(head);
  const cut = units > 2048 ? 1n << 38n : wrapU64(u64(Math.trunc(roomOf(head, units) / units)) << 38n) | wrapU64(u64(units) << 26n) | u64(Math.trunc(33554432 / units) + 1);
  for (let i = Math.min(blocksOf(head, units), 16384) - 1; i >= 0; i--) cuts[head - SMALL + i] = isShown ? cut | wrapU64(u64(i) << 50n) : 0n;
}

/** In the form of the rows of a kind. */
export const INSIDE = 0x4000000000n;

export function learnForm(place: Place, dir: Dir, units: u32): void {
  const p = places[place];
  const begins = P.$form(dir, 1) >> 56n, hasTail = (dir & 127) !== 0 || begins >= 128n;
  const inside = P.$form(dir, 1) & 0xffffffffffffffn;
  const row = P.$form(dir, 2);
  const size = int(row >> 40n);
  let form = P.$form(dir, 0);
  let rows = 0n;
  p.units = units;
  p.lastWord = Math.min(units * 2 - 1, 32) & 63;
  if (P.$form(dir, 3) !== 0n || form > WORDS || (size > 0 && units > 25)) return void (p.form = UNUSUAL);
  for (let at = int((row >> 32n) & 63n); size > 0 && at + size <= units * 2; at += size) rows |= wrapU64((row & 0xffffffffn) << u64(at));
  p.lastWord = 0;
  for (let rest = form | rows | inside; rest !== 0n; rest &= rest - 1n) p.lastWord = P.$ctz64(rest);
  if ((row & INSIDE) === 0n) form |= rows;
  p.within = (row & INSIDE) === 0n ? inside : inside | rows;
  if ((row & INSIDE) !== 0n || P.$popcount(inside) > 1 || (inside !== 0n && size === 0 && !hasTail)) form |= SEVERAL;
  else if (inside !== 0n) form |= wrapU64(u64(P.$ctz64(inside)) << 50n) | wrapU64(((begins & 127n) - 1n) << 56n);
  p.form = form;
}

let smallShown: Int<0, 8192> = 0;

function showPart(i: int): void {
  forms[i] = UNUSUAL;
  lastWords[i] = 14;
}

export function showSmall(upTo: Int<0, 262143>): void {
  for (; smallShown <= upTo >> 5; smallShown++) showPart(smallShown);
}

function showForm(head: Block, isShown: boolean): void {
  const units = P.$unitsAt(head);
  if (head < COPIES) showSmall(head);
  else if (head < SMALL) for (let i = head >> 5; i <= (head + blocksOf(head, units) - 1) >> 5; i++) showPart(i);
  for (let b = head + (units > 2048 ? 0 : blocksOf(head, units) - 1); b >= head && head >= SMALL; b--) {
    if (places[about[head].place].form >= SEVERAL) within[b - SMALL] = places[about[head].place].within;
    lastWords[b - SMALL] = places[about[head].place].lastWord;
    forms[b - SMALL] = isShown ? places[about[head].place].form : 0n;
  }
}

export function headOf(cell: At): Block {
  const block = blockOf(cell);
  return Math.max(block - P.$backAt(block), 0);
}

export function canTrace(cell: At): boolean {
  return (traits[headOf(cell)] & (Is.Traced | Is.GivenBack | Is.Mine)) === (Is.Traced | Is.Mine);
}

export function setBeside(yes: boolean): void {
  isBeside = yes;
  P.$setMarking(yes);
}

export function markOn(which: Int<0, 1073741312>): void {
  side = which;
}

/** Where in `starts` the marks of the span are. */
function startsOf(head: Block, units: u32): Int<0, 4160> {
  const isKept = units <= 128 && head >= SPARSE;
  const row = isKept ? units * 32 : 4160;
  if (isKept && starts[row] !== 0n) return row;
  for (let w = wordsOf(head, units) - 1; w >= 0; w--) starts[row + w] = 0n;
  const last = units > 2048 ? 0 : roomOf(head, units) - units;
  for (let at = 0; at <= last; at += units) starts[row + (at >> 6)] |= bitOf(at * 16);
  return row;
}

/** Up to `next`, if that is in it. The units that have not been marked. */
export function markWhole(head: Block, next: At): int {
  const units = P.$unitsAt(head);
  const from = Math.trunc(startOf(head) / 1024);
  const row = startsOf(head, units);
  const end = Math.min(next > startOf(head) ? Math.trunc((next - startOf(head)) / 16) : 16384, wordsOf(head, units) * 64);
  let count = 0;
  for (let w = 0; w * 64 < end; w++) {
    if (((about[head].passedOver >> u64(w & 63)) & 1n) !== 0n) continue;
    const all = end - w * 64 < 64 ? starts[row + w] & (bitOf(end * 16) - 1n) : starts[row + w];
    count += P.$popcount(all & (marks[from + w] ^ 0xffffffffffffffffn));
    marks[from + w] |= all;
  }
  return count * units;
}

function setAside(head: Block): void {
  const units = P.$unitsAt(head);
  const from = Math.trunc(startOf(head) / 1024);
  const row = startsOf(head, units);
  const count = Math.min(wordsOf(head, units), 256);
  const flip = about[head].isKept !== 0 ? 0n : 0xffffffffffffffffn;
  for (let w = 0; w < count; w++) marks[OTHER + from + w] = starts[row + w] & (marks[from + w] ^ flip);
}

/** What is kept may be dead, and refer to what its owner has freed. */
export function markFree(head: Block, asWell: boolean): void {
  const from = Math.trunc(startOf(head) / 1024);
  const row = startsOf(head, P.$unitsAt(head));
  const others = asWell ? 0n : 0xffffffffffffffffn;
  for (let w = Math.min(wordsOf(head, P.$unitsAt(head)), 256) - 1; w >= 0; w--) marks[from + w] = starts[row + w] ^ (marks[from + w] & others);
}

export function setAllAside(): void {
  for (let i = 0; i < spanCount; i++) setAside(spans[i]);
}

export function keepReached(): void {
  for (let i = 0; i < spanCount; i++) {
    const from = Math.trunc(startOf(spans[i]) / 1024);
    const count = Math.min(wordsOf(spans[i], P.$unitsAt(spans[i])), 256);
    for (let w = 0; w < count; w++) marks[from + w] &= marks[OTHER + from + w];
  }
}

/** By region: the blocks before these are from the process of which this one is a copy. They are neither allocated from nor collected. */
const frozen = P.$reserve<Block>(3);

/** Of the large pages. */
export let frozenEnd: At = 0;

export function isSurelyFrozen(at: At): boolean {
  "use inline";
  return at < frozenEnd && at >= DENSE_AT;
}

export function inherited(): int {
  return Math.max(frozenEnd - DENSE_AT, 0);
}

function isBefore(block: Block, ends: P.Table<Block>): boolean {
  if (block >= COPIES && block < SMALL) return ends[Region.Small] !== 0;
  return block < ends[block < SMALL ? Region.Small : block < DENSE ? Region.Sparse : Region.Dense];
}

export function isFrozen(block: Block): boolean {
  return isBefore(block, frozen);
}

/** A page that is read before it is written has to be taken away again from all threads. */
export function fill(head: Block): void {
  if (head < DENSE && P.$unitsAt(head) <= 262144 && P.$threads() > 0 && !isFrozen(head)) P.$fill(head);
}

export function noteEnds(into: P.Table<Block>): void {
  for (let region = 0; region < 3; region++) {
    const used = P.$usedIn(region);
    const end = region === Region.Dense ? BLOCKS - 1 : region === Region.Small ? COPIES : DENSE;
    into[region] = used >> 40n === 0n ? Math.min(blockOf(int(used & 0xffffffffffn)), end) : end;
  }
}

/** The same for what a copy of this process has too. To write there costs a copy of the page. */
const lent = P.$reserve<Block>(3);

export function isLent(block: Block): boolean {
  return isBefore(block, lent);
}

export function setLent(yes: boolean): void {
  if (yes) noteEnds(lent);
  else lent[0] = lent[1] = lent[2] = 0;
}

export function inherit(): void {
  noteEnds(frozen);
  highest = frozen[Region.Dense];
  frozenEnd = startOf(highest);
}

/** In blocks. */
export let longestInstance: Block = 0;

/** Finds out about the frozen span that it belongs to, if that begins no further back. */
export function learnAbout(block: Block, farthest: Block = 0): void {
  if (traits[block] !== 0 || !isFrozen(block) || cellAt(startOf(block)) !== 0) return;
  let some = block;
  while (some > farthest && P.$unitsAt(some) === 0) some--;
  if (P.$unitsAt(some) === 0) return;
  const head = headOf(startOf(some));
  const units = P.$unitsAt(head);
  const is = int(P.$form(P.$dirAt(head), 6) & 7n);
  if ((is & Is.Traced) === 0 || traits[head] !== 0 || P.$isAway(head)) return;
  for (let b = head + (units > 2048 ? 0 : blocksOf(head, units) - 1); b >= head; b--) traits[b] = is;
  if (units > 2048) listLong(head);
}

const spansOfStacks = P.$reserve<Block>(65536);
let spansOfStacksCount: u16 = 0;

export function noteSpanOfStacks(head: Block): void {
  spansOfStacks[spansOfStacksCount++] = head;
}

/** -1 after the last one. */
export function $spanOfStacks(i: int): Int<-1, 34340863> {
  "use noinline";
  return i < 0 || i >= spansOfStacksCount ? -1 : (traits[spansOfStacks[i]] & Is.Special) !== 0 ? spansOfStacks[i] : 0;
}

export function startOf(block: Block): At {
  return block < SMALL ? block * 1024 : (block - SMALL) * 32768;
}

/** A program with many kinds of things has many roots, and makes much that lasts as it starts. */
export const isLarge = P.$form(4096 * 128, 10) !== 0n;

export function blockOf(at: At): Block {
  return at < SMALL * 1024 ? Math.trunc(at / 1024) : Math.trunc(at / 32768) + SMALL;
}

export function blocksOf(head: Block, units: u32): u32 {
  if (head < SMALL) return Math.trunc((units + 63) / 64);
  return units <= 128 ? 1 : units <= 2048 ? (units + 255) >>> 8 : Math.trunc((units + 2047) / 2048);
}

/** In units of 16 bytes. */
export function roomOf(head: Block, units: u32): int {
  return blocksOf(head, units) * (head < SMALL ? 64 : 2048);
}

/** Without those that have been given back. */
export function bytesInSpans(): int {
  return bytes - bytesAway;
}

export function hasMuchAway(): boolean {
  return bytesAway * 3 > bytes * 2 || $addressesLeft() < startOf(highest) - DENSE_AT;
}

/** What a copy has inherited comes here as a long cell that has been with another thread. It is not marked, so it stays. */
let areKindsNoted = false;
let notedInImage = 0;

function noteKind(head: Block): void {
  const bits = (P.$form(P.$dirAt(head), 8) !== 0n ? PRIVATE : 0) | (P.$form(P.$dirAt(head), 4) !== 0n ? FRAMES : 0);
  for (let b = head + Math.min(blocksOf(head, P.$unitsAt(head)), 16384) - 1; b >= head && bits !== 0; b--) whose[b] = bits;
}

export function noteKinds(): void {
  if (areKindsNoted) return;
  P.$bring(whose);
  for (let i = notedInImage; i < spanCount; i++) noteKind(spans[i]);
  areKindsNoted = true;
}

export function noteKindsForImage(): void {
  areKindsNoted = false;
  noteKinds();
  areKindsNoted = false;
  notedInImage = keptSpans;
}

export function addSpan(head: Block, place: Place, is: u8, isNew: boolean = false): void {
  const units = P.$unitsAt(head);
  about[head].place = place;
  about[head].passedOver = 0n;
  const from = Math.trunc(startOf(head) / 1024);
  const clears = !isNew || head >= SMALL || hadThreads;
  if (clears) marks[from] = marks[from + wordsOf(head, units) - 1] = 0n;
  for (let w = from + wordsOf(head, units) - 2; clears && w > from; w--) if (marks[w] !== 0n) marks[w] = 0n;
  if (isFrozen(head)) marks[from] = u64((about[head].isKept = 1));
  if (isBeside) setAside(head);
  for (let b = head + (units > 2048 ? 0 : blocksOf(head, units) - 1); b >= head; b--) traits[b] = is | Is.Mine;
  if (isNew && hadThreads) whose[head] = 0;
  if (areKindsNoted) noteKind(head);
  if (P.$isAway(head)) traits[head] |= Is.GivenBack;
  if (P.$isAway(head)) bytesAway += roomOf(head, units) * 16;
  showForm(head, (traits[head] & (Is.Traced | Is.GivenBack)) === Is.Traced);
  showCuts(head, true);
  if (me !== 0) return note(Note.Fresh, head);
  listSpan(head, is, isNew);
}

function listSpan(head: Block, is: u8, isNew: boolean): void {
  const units = P.$unitsAt(head);
  bytes += roomOf(head, units) * 16;
  if (units >= VAST) bytesAtFirst += roomOf(head, units) * 16;
  if (!isNew && about[head].isListed !== 0) return;
  about[head].isListed = 1;
  if ((is & Is.Special) !== 0 && P.$form(P.$dirAt(head), 5) === 10n) noteSpanOfStacks(head);
  spans[spanCount++] = head;
  highest = Math.max(highest, head + blocksOf(head, units));
  if (units > 2048) listLong(head);
}

/** A thread has got it without its turn. */
export function countIn(head: Block): void {
  const units = P.$unitsAt(head);
  if (head < SMALL) takeSmall(units);
  fresh += roomOf(head, units) * 16;
  if (units <= 2048) freshAndShort += roomOf(head, units) * 16;
  // It may have left meanwhile, and come back.
  if (traits[head] === 0) bytes += roomOf(head, units) * 16;
  else listSpan(head, 0, false);
}

function listLong(head: Block): void {
  if ((traits[head] & Is.Instance) !== 0) longestInstance = Math.max(longestInstance, blocksOf(head, P.$unitsAt(head)));
  let at = longCount++;
  for (; at > 0 && long[at - 1] > head; at--) long[at] = long[at - 1];
  long[at] = head;
}

/** It is struck off the lists by `tidy`. */
export function dropSpan(head: Block): void {
  const units = P.$unitsAt(head);
  if ((traits[head] & Is.GivenBack) !== 0) bytesAway -= roomOf(head, units) * 16;
  for (let b = head + (units > 2048 ? 0 : blocksOf(head, units) - 1); b >= head; b--) traits[b] = 0;
  if (units >= VAST) bytesAtFirst -= roomOf(head, units) * 16;
  endTable(head);
  about[head].isKept = about[head].wasKept = 0;
  showForm(head, false);
  showCuts(head, false);
  bytes -= roomOf(head, units) * 16;
}

function keepMine(list: P.Table<Block>, count: Block): Block {
  let kept: Block = 0;
  for (let i = 0; i < count; i++) {
    if (traits[list[i]] !== 0) list[kept++] = list[i];
    else about[list[i]].isListed = 0;
  }
  return kept;
}

export function tidy(): void {
  spanCount = keepMine(spans, spanCount);
  longCount = keepMine(long, longCount);
}

/** All that has been taken from the system. */
export let fresh: int = 0;
let early: u32 = 64;
export let isHurried = false;
let hurries = 0;

export function hurry(more: int, isAnew: boolean = false): void {
  hurries = isAnew ? more : hurries + more;
  isHurried = hurries > 0;
}

/** Of `fresh`, what is not for long cells. */
let freshAndShort: int = 0;
let bytesAtFirst: int = 0;
let freshAtFirst: int = 0;

/** The same as for places, by kind */
const triedOf = P.$reserve<Block>(65536);
const trustOf = P.$reserve<u8>(65536);
const TRUST = 15;

/** It may be a table that is hardly used. */
function isToBeFilled(place: Place): boolean {
  const p = places[place];
  const kind = (p.dir >> 7) & 65535;
  if (p.tried !== 0 && P.$isFilled(p.tried)) (p.trust = TRUST), (p.tried = 0);
  if (p.trust > 0) return p.trust-- > 0;
  if (p.tried !== 0 || p.granted >= 3) return false;
  if (triedOf[kind] !== 0 && P.$isFilled(triedOf[kind])) (trustOf[kind] = TRUST), (triedOf[kind] = 0);
  return trustOf[kind] > 0 && trustOf[kind]-- > 0;
}

let isSparing = false;

export function beSparing(yes: boolean): void {
  isSparing = yes;
}

/** Each thread would waste the end of it. */
function isLargeForOne(units: u32): boolean {
  return units >= 16384 && units < 262144 && P.$threads() > 0;
}

/** A list has asked for much more than it holds. That counts as an eighth. */
export function isHollow(place: Place, units: u32): boolean {
  if (!isSparing || units <= 2048) return false;
  const held = P.$form(places[place].dir, 13);
  return held < u64(units) * 4n && (held !== 0n ? units < 1 << 22 : isLargeForOne(units));
}

let isReserved = false;

export function onlyReserve(yes: boolean): void {
  isReserved = yes;
}

function staysEmptyInPart(place: Place, units: u32): boolean {
  if (isReserved || !isSparing) return isReserved;
  const held = P.$form(places[place].dir, 13);
  return (held !== 0n && held < u64(units) * 4n && units < 1 << 22) || (isLargeForOne(units) && held * 10n < u64(units) * 112n);
}

export const VAST = (1 << 28) + 1;

/** Its size says nothing about the memory that it takes. */
export function isVast(head: Block): boolean {
  return P.$unitsAt(head) >= VAST || about[head].isTable !== 0;
}

export function endTable(head: Block): void {
  if (about[head].isTable !== 0) bytesAtFirst -= roomOf(head, P.$unitsAt(head)) * 16;
  about[head].isTable = 0;
}

export function takeForTable(head: Block): void {
  const size = roomOf(head, P.$unitsAt(head)) * 16;
  about[head].isTable = 1;
  fresh -= size;
  bytesAtFirst += size;
}

export function takeOffFresh(bytes: int): void {
  fresh -= bytes;
}

/** Two fifths of it are about to be written. */
function isBeingFilled(place: Place, units: u32): boolean {
  return P.$form(places[place].dir, 13) * 5n >= u64(units) * 32n;
}

/** The small blocks that this heap has had. They are never given back, and other isolates want some too. */
let smallTaken: int = 0;
let isSmallLarge = false;
/** What is made right after a start from an image fills a large page. */
let packsUpTo: int = 0;

function hasSmall(megabytes: int): boolean {
  return smallTaken < megabytes * 1024 && P.$usedIn(Region.Small) < 224n << 20n;
}

function takeSmall(units: u32): void {
  smallTaken += blocksOf(0, units);
  if (hadThreads && !isSmallLarge && smallTaken > 4096 && me === 0) P.$beginLarge((isSmallLarge = true));
}

function grantSmall(units: u32): Block {
  takeSmall(units);
  return P.$grant(Region.Small);
}

/** A copy has a large page for itself, which is not full. */
export function packAtFirst(): void {
  packsUpTo = 512;
}

/** What `freshSpan` comes to for the first 2 MB, or 0 */
export function spanAtOnce(units: u32, before: int): Block {
  const small = Math.trunc((units > 2048 ? 0 : smallTaken < packsUpTo ? (units <= 256 ? 20 : 64) : units <= 256 ? 4 : 0) / blocksOf(0, units));
  const isEarly = before < small + 4 || units > 2048 || (early > 0 && early-- > 0);
  if (!isEarly || isHurried || fresh - freshAtFirst + units * 16 > 2 << 20 || !hasSmall(2)) return 0;
  const head = before < small ? grantSmall(units) : P.$grant(Region.Sparse);
  if (head !== 0) fresh += roomOf(head, units) * 16;
  if (head !== 0 && units <= 2048) freshAndShort += roomOf(head, units) * 16;
  return head;
}

/** Those of which an image has something. Any other is there from the start. */
export function bringTables(): void {
  P.$bring(traits);
  P.$bring(lastWords);
  P.$bring(spans);
  P.$bring(about);
  P.$bring(forms);
  P.$bring(within);
  P.$bring(cuts);
  P.$bring(long);
  P.$bring(held);
  P.$bring(marks);
  P.$bring(heldShort);
}

export function noteGranted(place: Place, head: Block, units: u32): void {
  if (head !== 0 && units > 2048) places[place].tried = triedOf[(places[place].dir >> 7) & 65535] = head;
  places[place].granted++;
}

/** What would have been worth large pages */
let busy: int = 0;

export function hurryAtOnce(): void {
  busy = Math.max(busy, 2 << 20);
}

/** So much more does not open a large page. */
let toEnd: int = 0;

export function mayEndWithin(bytes: int): void {
  toEnd = bytes;
}

function isTooLate(units: u32): boolean {
  if (toEnd <= 0) return false;
  toEnd -= roomOf(SPARSE, units) * 16 * (me === 0 ? 1 : P.$threads() + 1);
  return true;
}

/** Several threads begin as many large pages, and each waits for its own. */
function isTooEarly(units: u32): boolean {
  if (busy >= (isHurried ? 2 << 20 : hadThreads ? 4 << 20 : 0) || P.$isTask()) return false;
  busy += roomOf(SPARSE, units) * 16;
  if (me !== 0) accounts[me & 1023].busy += roomOf(SPARSE, units) * 16;
  return true;
}

const news = P.$reserve<int>(6);

/** For the thread whose turn it is */
export function tellNews(moreBusy: int): void {
  news[0] = smallTaken;
  news[1] = busy += moreBusy;
  showSmall(Math.min(int((P.$usedIn(Region.Small) >> 10n) & 0xfffffn) + 4096, COPIES - 1));
  news[2] = smallShown;
  news[3] = bytes;
  news[4] = bytesAway;
  news[5] = freshAndShort;
}

export function takeNews(): void {
  smallTaken = news[0];
  busy = news[1];
  bytes = news[3];
  bytesAway = news[4];
  freshAndShort = news[5];
  smallShown = Math.min(Math.max(news[2], 0), 8192);
}

/** A thread that collects by itself needs few cells of most sizes, again and again. */
function smallForOne(units: u32): int {
  if (units > 2048 || !hasSmall(64)) return 0;
  return units <= 64 ? 2 : Math.max(Math.trunc(32 / blocksOf(0, units)), 3);
}

/** The first 4 KB of a directory, 8 among threads, are packed with others. The next four spans, or one, are kept away from large pages, and so are the long cells of a small heap.
 * A larger one has large pages for what lasts, for what does not, and for long cells.
 * A page that is kept away costs this thread a fault. So once it is under way it packs more, and has large pages after that. */
export function freshSpan(place: Place, units: u32, mayBeSmall: boolean, isApart: boolean): Block {
  const before = places[place].granted, lasts = places[place].lasting >= 16;
  const isAlone = mayBeSmall && !isApart && !hadThreads;
  const isUnderWay = isAlone && !isHurried && freshAndShort >= (isLarge ? 2 << 20 : 4 << 20) && units <= 2048 && hasSmall(32);
  const atFirst = units <= 256 && mayBeSmall ? (hasSmall(48) ? Math.trunc((isAlone || isApart ? 4 : 8) / blocksOf(0, units)) : 1) : 0;
  const small = isApart && P.$isAloof() ? smallForOne(units) : isUnderWay || (smallTaken < packsUpTo && mayBeSmall && units <= 2048) ? Math.trunc((units <= 256 ? 20 : 64) / blocksOf(0, units)) : atFirst;
  let head = before < small ? grantSmall(units) : 0;
  const isFirst = before < small + (hadThreads ? 1 : 4), isEarly = isFirst || (mayBeSmall && early > 0 && early-- > 0);
  const isSparse = isApart && P.$isAloof() && units <= 2048 ? before <= small && (units <= 64 || small === 0) : units > 2048
    ? bytesInSpans() - bytesAtFirst + units * 16 < (hadThreads ? 4 : 8) << 20
      || staysEmptyInPart(place, units)
      || (units < 131072 && !isBeingFilled(place, units) && ((mayBeSmall && !isToBeFilled(place)) || (units < 8192 && (units & 2047) !== 0 && P.$threads() > 0)))
    : isEarly && inherited() < 64 << 20 && (isFirst || (units > 256 ? bytes < 64 << 20 : freshAndShort < 4 << 20));
  if (head === 0 && !keeps && !isUnderWay && ((isSparse && (!isHurried || busy < 2 << 20 || (units > 128 && units <= 2048 && before <= small))) || (units < 131072 && (isTooEarly(units) || isTooLate(units))))) head = P.$grant(Region.Sparse);
  noteGranted(place, head, units);
  const mixed = !isHurried && P.$threads() > 0 ? 2 : 0;
  if (head === 0) head = P.$grant(Region.Dense + (isApart || bytes - bytesAtFirst < 96 << 20 ? mixed : units > 2048 ? 3 : isHurried ? 0 : lasts ? 1 : 2));
  if (head !== 0 && units < 1 << 28) fresh += roomOf(head, units) * 16;
  if (head !== 0 && units <= 2048) freshAndShort += roomOf(head, units) * 16;
  else if (head !== 0 && isHollow(place, units)) me === 0 ? (fresh -= units * 14) : (accounts[me & 1023].hollow += units * 14);
  if (head !== 0 || me !== 0) return head;
  say("trap: out of memory");
  endLine();
  P.$abort();
}

/** For so many units of such cells, and no more. */
export function spanFor(like: At, units: u32, all: int, otherwise: Region): Block {
  P.$want(like);
  const head = units <= 2048 && all < Math.max(1536, units * 8) && hasSmall(48) ? grantSmall(units) : P.$grant(otherwise);
  if (head === 0) P.$abort();
  return head;
}

/** So that an image has no pages for it. */
export function leaveNoTrace(head: Block): void {
  const units = P.$unitsAt(head);
  const from = Math.trunc(startOf(head) / 1024);
  for (let w = from + wordsOf(head, units) - 1; w >= from; w--) marks[w] = marks[OTHER + w] = 0n;
  clean(head);
  dropSpan(head);
  for (let b = head - SMALL + (units > 2048 ? 0 : blocksOf(head, units) - 1); b >= head - SMALL && b >= 0; b--) within[b] = u64((lastWords[b] = 0));
  about[head].place = about[head].enteredIn = 0;
  about[head].passedOver = 0n;
}

/** Spans that follow each other go back in one piece. */
let leavingFrom: Block = 0;
let leavingTo: Block = 0;

let releases: u32 = 0;
let released: number = 0;

export function releaseAll(): void {
  if (leavingFrom === 0) return;
  P.$release(leavingFrom, leavingTo);
  releases = (releases + 1) >>> 0;
  released += startOf(leavingTo) - startOf(leavingFrom);
  leavingFrom = leavingTo = 0;
}

/** How often memory has been given back to the system */
export function heapReleases(): u32 {
  "use noinline";
  return releases;
}

export function heapReleased(): number {
  "use noinline";
  return released;
}

/** At the latest with `releaseAll`. */
export function giveBack(head: Block): void {
  if (keeps) return;
  if (head !== leavingTo || P.$unitsAt(head) > 2048 || P.$unitsAt(leavingFrom) > 2048) releaseAll();
  if (leavingFrom === 0) leavingFrom = head;
  leavingTo = head + blocksOf(head, P.$unitsAt(head));
  traits[head] |= Is.GivenBack;
  bytesAway += roomOf(head, P.$unitsAt(head)) * 16;
  showForm(head, false);
}

export function takeBack(head: Block): void {
  if ((traits[head] & Is.GivenBack) === 0) return;
  traits[head] &= ~Is.GivenBack;
  bytesAway -= roomOf(head, P.$unitsAt(head)) * 16;
  fresh += roomOf(head, P.$unitsAt(head)) * (isHollow(about[head].place, P.$unitsAt(head)) ? 2 : 16);
  showForm(head, (traits[head] & Is.Traced) !== 0);
}

/** The last one that starts before `block`. */
function longBefore(block: Block): Block {
  let lo: Block = 0;
  let hi = longCount;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (long[mid] <= block) lo = mid;
    else hi = mid;
  }
  return long[lo];
}

/** Where the cell begins, or 0 if this thread has none there. */
export function cellAt(at: At): At {
  "use inline";
  const block = blockOf(at);
  const units = traits[block] === 0 ? 0 : P.$unitsAt(block);
  if (units === 0) {
    const head = longBefore(block);
    return longCount > 0 && head < block && block < head + blocksOf(head, P.$unitsAt(head)) ? startOf(head) : 0;
  }
  if (units > 2048) return startOf(block);
  const head = Math.max(block - P.$backAt(block), 0);
  const cell = Math.trunc((((at - startOf(head)) >> 4) & 0xfffff) / units) * units;
  return cell + units <= roomOf(head, units) ? Math.min(startOf(head) + cell * 16, at) : 0;
}

export let epoch: u32 = 1;

/** Since the last collection, several threads have been given cells. */
export let hadThreads = false;

export let enteredCount: Block = 0;

export function enterSpan(head: Block): void {
  if (about[head].enteredIn === epoch) return;
  about[head].enteredIn = epoch;
  if (me !== 0) note(Note.Entered, head);
  else listEntered(head);
}

export function listEntered(head: Block): void {
  entered[enteredCount++] = head;
}

export function claim(head: Block, who: u16): void {
  const units = P.$unitsAt(head);
  for (let b = head + Math.min(blocksOf(head, units), 16384) - 1; b >= head; b--) whose[b] = (whose[b] & 0x30000) | who;
  const from = Math.trunc(startOf(head) / 1024);
  for (let w = from + wordsOf(head, units) - 1; w >= from && who !== 0; w--) marks[OTHER + w] = marks[w];
}

/** Those that it has got since, but not from others */
export function countOwnMarks(head: Block, units: u32): u32 {
  const from = Math.trunc(startOf(head) / 1024);
  let count: u32 = 0;
  for (let w = from + Math.min(wordsOf(head, units), 256) - 1; w >= from; w--) count = (count + P.$popcount(marks[w] & (marks[OTHER + w] ^ 0xffffffffffffffffn))) & 0xffff;
  return count;
}

/** What is left are the marks that it had then, and those of what others can find. */
export function unmarkOwn(head: Block): void {
  const from = Math.trunc(startOf(head) / 1024);
  for (let w = from + wordsOf(head, P.$unitsAt(head)) - 1; w >= from; w--) if (marks[w] !== marks[OTHER + w]) marks[w] = marks[OTHER + w];
}

export function isEntered(head: Block): boolean {
  return about[head].enteredIn === epoch;
}

export function isLeftAlone(head: Block): boolean {
  return (epoch - about[head].enteredIn) >>> 0 > 1;
}

/** It is about to be entered. */
export function holdBack(head: Block): void {
  if (!isLeftAlone(head)) return;
  about[head].enteredIn = (epoch - 1) >>> 0;
  about[head].isBare = 0;
}

export function noteThreads(): void {
  hadThreads ||= P.$threads() > 0;
}

export function nextEpoch(): void {
  hadThreads = false;
  enteredCount = 0;
  epoch = (epoch + 1) >>> 0;
}

/** What is known about the span that comes a little later in the list */
export function lookAhead(list: P.Table<Block>, i: int, count: int): void {
  "use inline";
  if (i + 6 >= count) return;
  P.$expect(list[i + 6]);
  P.$expectIn(about, list[i + 6]);
}

/** False if it is known to be free. What is in it may be of any age. */
export function mayBeUsed(cell: At): boolean {
  if (isMarked(cell)) return true;
  const head = headOf(cell);
  const next = P.$next(P.$dirAt(head));
  if ((traits[head] & (Is.Mine | Is.Received)) !== Is.Mine) return true;
  return isEntered(head) && (cell < next || next <= startOf(head) || hadThreads) && ((about[head].passedOver >> u64((cell >> 10) & 31)) & 1n) === 0n;
}

export function bitOf(at: At): u64 {
  return wrapU64(1n << u64((at >> 4) & 63));
}

export function isMarked(at: At): boolean {
  return (marks[Math.trunc(at / 1024)] & bitOf(at)) !== 0n;
}

/** By the collection that is under way. */
export function isReached(at: At): boolean {
  return (marks[side + Math.trunc(at / 1024)] & bitOf(at)) !== 0n;
}

/** The words of `marks` for a span are these many, from `startOf(head) / 1024` on. */
export function wordsOf(head: Block, units: u32): int {
  return units > 2048 ? 1 : roomOf(head, units) >> 6;
}

export function countMarks(head: Block, units: u32): u32 {
  const from = Math.trunc(startOf(head) / 1024);
  const words = Math.min(wordsOf(head, units), 256);
  let count: u32 = 0;
  if (words === 32) for (let w = 0; w < 32; w++) count = (count + P.$popcount(marks[from + w])) & 0xffff;
  else for (let w = 0; w < words; w++) count = (count + P.$popcount(marks[from + w])) & 0xffff;
  return count;
}

/** By a sample, and without what is kept */
export function bytesReached(): int {
  const step = ((spanCount - keptSpans) >> 9) + 1;
  let all = 0;
  for (let i = keptSpans; i < spanCount; i += step) {
    const units = P.$unitsAt(spans[i]);
    const from = side + Math.trunc(startOf(spans[i]) / 1024);
    for (let w = from + wordsOf(spans[i], units) - 1; w >= from; w--) all += P.$popcount(marks[w]) * Math.min(units, 2048);
  }
  return all * 16 * step;
}

/** Of a block of 32 KB: a bit for each 1 KB that has a mark. */
export function wordsInUse(block: Block): u64 {
  const from = Math.trunc(startOf(block) / 1024);
  let all = 0n;
  for (let w = 0; w < 32; w++) if (marks[from + w] !== 0n) all |= wrapU64(1n << u64(w));
  return all;
}

export let heldCount: Block = 0;
/** Like `held`, those of one block */
export const heldShort = P.$reserve<Block>(BLOCKS);
export let heldShortCount: Block = 0;

export function clean(head: Block): void {
  for (let b = head + blocksOf(head, P.$unitsAt(head)) - 1; b >= head; b--) {
    if (b < SPARSE) P.$cleanSmall(b);
    else for (let page = 0; page < 8; page++) P.$clean((b - SMALL) * 8 + page);
  }
}

/** When nothing that can be reached is young. */
export function hold(head: Block, cleans: boolean = true): void {
  if (about[head].isHeld !== 0 || (traits[head] & Is.Traced) === 0 || P.$unitsAt(head) > 2048) return;
  about[head].isHeld = 1;
  if (blocksOf(head, P.$unitsAt(head)) === 1) heldShort[heldShortCount++] = head;
  else held[heldCount++] = head;
  if (about[head].isKept === 0 && cleans) clean(head);
}

/** So many come first in these lists, and need no look as long as they are kept. */
export let keptSpans: Block = 0;
let keptHeld: Block = 0;
let keptHeldShort: Block = 0;

function putFirst(list: P.Table<Block>, count: Block): Block {
  let first: Block = 0;
  for (let i = 0; i < count; i++) {
    const head = list[i];
    if (about[head].isKept === 0 || about[head].place !== 0 || (traits[head] & Is.Special) !== 0 || P.$unitsAt(head) > 2048) continue;
    list[i] = list[first];
    list[first++] = head;
  }
  return first;
}

export let hasKept = false;

export function blankGuesses(): void {
  P.$blank(triedOf);
  P.$blank(trustOf);
  P.$blank(starts);
  P.$blank(whose);
  areKindsNoted = false;
  text.fill(0);
  showSmall(COPIES - 1);
}

export function putKeptFirst(areKept: boolean): void {
  hasKept = areKept;
  notedInImage = 0;
  keptSpans = areKept ? putFirst(spans, spanCount) : 0;
  keptHeld = areKept ? putFirst(held, heldCount) : 0;
  keptHeldShort = areKept ? putFirst(heldShort, heldShortCount) : 0;
}

export function holdNone(): void {
  while (heldCount > keptHeld) about[held[--heldCount]].isHeld = 0;
  while (heldShortCount > keptHeldShort) about[heldShort[--heldShortCount]].isHeld = 0;
}

/** A small table or a stack, as against a table of which the cards are gone by */
export function isReadWhole(head: Block): boolean {
  return (traits[head] & Is.Special) !== 0 && (P.$unitsAt(head) <= 64 || P.$form(P.$dirAt(head), 5) === 10n);
}

// ── settings and messages ──

const text = P.$reserveBytes(4096);

let hasSettings = lookUp("DOUGH_GC_") >= 0;

/** A process that has started from an image may not need much more. */
export function beginSmall(): void {
  early = 64;
  freshAndShort = busy = smallTaken = 0;
  isSmallLarge = false;
  packsUpTo = 2048;
  bytesAtFirst = bytes;
  freshAtFirst = fresh;
}

export function lookForSettings(): void {
  hasSettings = lookUp("DOUGH_GC_") >= 0;
}

/** The number that the environment has for it, or -1. */
export function setting(name: string): int {
  return hasSettings ? lookUp(name) : -1;
}

/** It is quick to copy a process that has only large pages. */
export const keeps = setting("DOUGH_GC_KEEPS=") >= 0;

function lookUp(name: string): int {
  "use noinline";
  const bytes = text.subarray(0, 48);
  for (let i = 0; ; i++) {
    const length = Math.min(P.$environment(i, bytes), 48);
    for (let k = 0; length < 0 && k < bytes.length; k++) bytes[k] = 0;
    if (length < 0) return -1;
    let k = 0;
    while (k < name.length && k < length && bytes[k] === (name as Str8).chars[k]) k++;
    if (k < name.length) continue;
    let n = 0;
    for (; k < length; k++) n = (n * 10 + (bytes[k] & 15)) % 1000000000000;
    return n;
  }
}

let said = 0;
export function say(s: string): void {
  for (let i = 0; i < s.length; i++) text[said++] = (s as Str8).chars[i];
}

/** `n` hundredths. */
export function sayNumber(n: int): void {
  let unit = 100;
  while (unit * 10 <= n) unit *= 10;
  for (; unit > 0; unit = Math.trunc(unit / 10)) {
    if (unit === 10) say(".");
    text[said++] = 48 + (Math.trunc(n / unit) % 10);
  }
}

export function endLine(): void {
  say("\n");
  $write(2, text.subarray(0, said));
  said = 0;
}
