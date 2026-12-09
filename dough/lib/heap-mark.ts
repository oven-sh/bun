import * as P from "./primitives.ts";
import type { At } from "./primitives.ts";
import { bitOf, blockOf, bytesReached, canTrace, cellAt, fill, forms, Is, isBeside, isReached, lastWords, marks, setting, side, traits } from "./heap-spans.ts";
import { cellBy, cuts, frozenEnd, inherited, INSIDE, isSurelyFrozen, OTHER, SEVERAL, UNUSUAL, whose, within, WORDS } from "./heap-spans.ts";
import { asked, becomeAide, bottom, clearWork, done, isAide, me, noteTold, pause, pending, pop, popOldest, push, putOff } from "./heap-work.ts";
import { takeBackAsked, top, work } from "./heap-work.ts";

export type Index = Int<0, 67108863>;
const ALL = 0xffffffffffn;

/** Of a table: where it is, and from where to where it has to be looked at. */
const weak = P.$reserve<At>(1 << 26);
let weakCount: Index = 0;
const pairs = P.$reserve<At>(1 << 26);
let pairsCount: Index = 0;
let partFrom: At = 0;
let partTo: At = 1099511627775;
const stacks = P.$reserve<At>(65536);
let stacksCount: u16 = 0;
/** The tags of the weak tables that have lost an element. */
const gone = P.$reserve<u32>(1 << 26);
let goneCount: Index = 0;
/** The tags of the guarded tables without which something would be gone, and how much that was when all was marked. */
const lonely = P.$reserve<u32>(1 << 20);
let lonelyCount: Index = 0;
export let heldBack: int = 0;

/** Also what leads nowhere is put on the list. */
let listsAll = false;

export function listAll(yes: boolean): void {
  listsAll = yes;
}

/** What has been found by chance may be free, and so may what that has referred to. The thread may be about to take it. */
function isForMe(at: At): boolean {
  "use total";
  if ((whose[blockOf(at)] & 0xffff) !== me) return false;
  P.$passOver(at);
  if (side === 0) return true;
  marks[Math.trunc(at / 1024)] |= bitOf(at);
  noteTold();
  return true;
}

export function $mark(at: At): void {
  "use total";
  if (isSurelyFrozen(at)) return;
  const word = Math.trunc(at / 1024);
  const before = marks[side + word];
  if ((before & bitOf(at)) !== 0n || (me !== 0 && !isForMe(at))) return;
  if (!isShared) marks[side + word] = before | bitOf(at);
  else if (!P.$setsBit(marks, side + word, bitOf(at))) return;
  if (forms[Math.trunc(at / 32768)] !== 0n || listsAll) push(at);
}

/** The list of long cells may be changing. */
export function $markInside(at: At): void {
  "use total";
  if ((me !== 0 && (whose[blockOf(at)] & 0xffff) !== me) || isSurelyFrozen(at) || isReached(at)) return;
  const cut = cuts[Math.trunc(at / 32768)];
  if (me !== 0) return $mark(cut !== 0n ? cellBy(cut, u64(at)) : cellAt(at));
  if (cut !== 0n) return $mark(cellBy(cut, u64(at)));
  if (isBeside && isAide && P.$unitsAt(blockOf(at)) === 0) return defer(at, Left.Address);
  const cell = cellAt(at);
  if (cell !== 0) $mark(cell);
}

function markRef(e: int): void {
  const at = P.$refAt(e);
  if (at !== 0) $mark(at);
}

function markRefs(from: int, end: int): void {
  let e = from;
  for (; e + 32 <= end; e += 32) {
    const at = Math.min(e, 1099511627775);
    P.$prefetch(at + 512);
    if ((P.$offsetIn(at, 0) & P.$offsetIn(at, 1) & P.$offsetIn(at, 2) & P.$offsetIn(at, 3)) >> 40n !== 0n) continue;
    for (let i = 0; i < 32; i += 8) markRef(e + i);
  }
  for (; e < end; e += 8) markRef(e);
}

function isDead(e: int): boolean {
  const at = P.$refAt(e);
  return at !== 0 && (traits[blockOf(at)] & Is.Mine) !== 0 && !isReached(at);
}

export function markWords(at: At, words: u64, mayBeInside: boolean): void {
  for (let rest = words; rest !== 0n; rest &= rest - 1n) {
    const to = P.$offsetIn(at, P.$ctz64(rest));
    if (to >> 40n !== 0n) continue;
    if (mayBeInside) $markInside(int(to & ALL));
    else $mark(int(to & ALL));
  }
}

export function trace(at: At): void {
  const dir = P.$dirAt(blockOf(at));
  if (P.$form(dir, 3) !== 0n) return P.$trace(at);
  markWords(at, P.$form(dir, 0), false);
  markWords(at, P.$form(dir, 1) & 0xffffffffffffffn, true);
  const row = P.$form(dir, 2);
  const size = int(row >> 40n) * 8;
  const end = at + P.$unitsAt(blockOf(at)) * 16;
  const from = at + int((row >> 32n) & 63n) * 8;
  if (size > 0 && end - at > 32768) fill(blockOf(at));
  if (size > 0 && end - from > PIECE * 2 && isShared && !isBeside) offerRows(from, end, Math.trunc(PIECE / size) * size);
  else markRows(from, end, row);
}

/** So much of a long cell is for one thread. */
const PIECE = 8192;

function markRows(from: int, end: int, row: u64): void {
  const size = int(row >> 40n) * 8;
  if (size === 8 && (row & INSIDE) === 0n) markRefs(from, end);
  else for (let e = from; size > 0 && e + size <= end; e += size) markWords(Math.min(e, 1099511627775), row & 0xffffffffn, (row & INSIDE) !== 0n);
}

function endOfCellAt(at: At): int {
  const cell = cellAt(at);
  return cell + P.$unitsAt(blockOf(cell)) * 16;
}

function markPiece(from: At): void {
  const row = P.$form(P.$dirAt(blockOf(cellAt(from))), 2);
  const size = Math.max(int(row >> 40n) * 8, 8);
  markRows(from, Math.min(from + Math.trunc(PIECE / size) * size, endOfCellAt(from)), row);
}

/** What may be addresses */
export function markBetween(from: At, to: int): void {
  for (let e: int = from; e < to; e += 8) {
    const at = P.$refAt(e);
    if (at !== 0) $markInside(at);
  }
}

/** Up to 64 cells. It calls nothing, so that all is in registers. */
function traceSome<S extends Exact<boolean>, C extends Exact<boolean>, O extends Exact<boolean>>(isShared: S, isCopy: C, isOwn: O): void {
  "use noinline";
  const bits = marks;
  const list = work;
  const known = forms;
  const lasts = lastWords;
  const least = bottom;
  const here = side;
  const frozen = u64(inherited());
  let last = top;
  let next = done;
  let ahead = asked;
  let later: Int<0, 64> = 0;
  for (;;) {
    if (last > least) {
      const at = list[--last];
      const far = lasts[Math.trunc(at / 32768)] * 8;
      P.$prefetch(at);
      P.$prefetch(at + Math.min(far, 64));
      P.$prefetch(at + Math.min(far, 128));
      P.$prefetch(at + Math.min(far, 192));
      P.$prefetch(at + far);
      list[(next + ahead) & 31] = at;
      if (ahead < 31) {
        ahead++;
        continue;
      }
    } else {
      if (ahead === 0) break;
      ahead--;
    }
    const at = list[next & 31];
    let rest = known[Math.trunc(at / 32768)];
    if (rest >= SEVERAL && !isOwn) {
      for (let more = within[Math.trunc(at / 32768)]; more !== 0n; more &= more - 1n) {
        const offset = P.$offsetIn(at, P.$ctz64(more));
        if (offset >> 40n !== 0n || (isCopy && wrapU64(offset - 0x40000000n) < frozen)) continue;
        if ((bits[here + int((offset & ALL) >> 10n)] & bitOf(int(offset & ALL))) !== 0n) continue;
        const cut = cuts[int((offset & ALL) >> 15n)];
        if (cut === 0n) {
          list[32 + (later & 63)] = at;
          later = (later & 63) + 1;
          break;
        }
        const to = cellBy(cut, offset);
        const word = here + Math.trunc(to / 1024);
        const before = bits[word];
        const after = before | bitOf(to);
        if (after === before) continue;
        if (!isShared) bits[word] = after;
        else if (!P.$setsBit(bits, word, bitOf(to))) continue;
        list[last] = to;
        last = (last + (known[Math.trunc(to / 32768)] !== 0n ? 1 : 0)) & 0x1fffffff;
      }
      rest &= WORDS;
    } else if (rest >= UNUSUAL) {
      list[32 + (later & 63)] = at;
      later = (later & 63) + 1;
      rest = 0n;
    } else if (rest > WORDS) {
      const to = P.$offsetIn(at, int((rest >> 50n) & 63n));
      const isElsewhere = to !== u64(at) + (rest >> 56n) * 8n && to >> 40n === 0n && !(isCopy && wrapU64(to - 0x40000000n) < frozen);
      if (isElsewhere && (bits[here + int((to & ALL) >> 10n)] & bitOf(int(to & ALL))) === 0n) {
        list[32 + (later & 63)] = int((to & ALL) | 1n);
        later = (later & 63) + 1;
      }
      rest &= WORDS;
    }
    for (; rest !== 0n; rest &= rest - 1n) {
      const offset = P.$offsetIn(at, P.$ctz64(rest));
      if (offset >> 40n !== 0n || (isCopy && wrapU64(offset - 0x40000000n) < frozen)) continue;
      const to = int(offset & ALL);
      const word = here + Math.trunc(to / 1024);
      const before = bits[word];
      const after = before | bitOf(to);
      if (after === before || (isOwn && !isForMe(to))) continue;
      if (!isShared) bits[word] = after;
      else if (!P.$setsBit(bits, word, bitOf(to))) continue;
      list[last] = to;
      last = (last + (known[Math.trunc(to / 32768)] !== 0n ? 1 : 0)) & 0x1fffffff;
    }
    next = (next + 1) >>> 0;
    if ((next & 63) === 0) break;
  }
  pause(last, next, ahead, later);
}

function step(): void {
  if (isShared) traceSome(true, false, false);
  else if (frozenEnd > 0) traceSome(false, true, false);
  else if (me !== 0) traceSome(false, false, true);
  else traceSome(false, false, false);
  for (let i = 0; i < putOff; i++) {
    const at = work[32 + i];
    if ((at & 1) !== 0) $markInside(at - 1);
    else if (canTrace(at)) trace(at);
  }
}

export function traceOwn(): void {
  while (hasWork()) step();
  clearWork();
}

export function traceFew(count: int, isDeep: boolean): void {
  for (let k = count; k >= 0 && pending() > 0; k--) {
    const at = isDeep ? pop() : popOldest();
    if (canTrace(at)) trace(at);
  }
}

export function hasWork(): boolean {
  return pending() > 0 || asked > 0;
}

/** After about so many cells what is left is forgotten. 0 if there is no such limit. */
let most = 0;

function isTooMuch(): boolean {
  if (!isShared && done >= most) board[Board.Traced] = u64(most);
  if (isShared && (done & 1023) === 0) P.$fetchAdd(board, Board.Traced, 1024n);
  return P.$fetch(board, Board.Traced) >= u64(most);
}

function traceAll(): void {
  while (hasWork()) {
    step();
    if (most > 0 && isTooMuch()) {
      takeBackAsked();
      return clearWork();
    }
    if (pending() > 3) share(done);
  }
}

// ── with the help of other threads ──

const enum Board {
  Lock = 0,
  Offered = 8,
  /** What is offered, and the threads that have something to do. */
  Load = 9,
  Deferred = 16,
  IsOver = 24,
  /** A thread that marks alone is asked to take care, and says that it does. */
  Knock = 32,
  Answer = 33,
  Traced = 40,
  Drained = 41,
  /** The threads that have nothing to do. What others keep lies together, and so do its marks. */
  Idle = 48,
}
const board = P.$reserve<u64>(56);
const offered = P.$reserve<At>(1 << 27);

/** What one thread leaves to another. */
const enum Left {
  Marked,
  Address,
  Table,
  Rows,
  /** Up to the end of the card, or of the cell */
  Part,
}
/** What cells have referred to before the program has changed them. */
const noted = P.$reserve<At>(1 << 27);
let notedCount: Int<0, 134217727> = 0;
let goesOn = false;
const deferred = P.$reserve<At>(1 << 27);
let settled = 0;
let isShared = false;
let mayAsk = true;
/** When the others have been asked, and the ms that this thread has been waiting for them since */
let askedAt: number = 0;
let waited: number = 0;
/** They may not get a processor. So many times they are not asked, and so many it is going to be the next time. */
let alone = 0;
let penalty = 0;
let worthIt = setting("DOUGH_GC_ALONE=") >= 0 ? setting("DOUGH_GC_ALONE=") : 16384;
const LESS = 0xffffffffffffffffn;

/** Copies of a process are made to use the other cores. */
export function neverAsk(): void {
  worthIt = 4294967296;
}

function lock(): void {
  while (!P.$setsBit(board, Board.Lock, 1n)) P.$pause();
}

function unlock(): void {
  P.$fetchAdd(board, Board.Lock, LESS);
}

function offer(count: int): void {
  lock();
  const from = int(board[Board.Offered]);
  for (let i = 0; i < count; i++) offered[from + i] = popOldest();
  P.$fetchAdd(board, Board.Load, u64(count));
  P.$fetchAdd(board, Board.Offered, u64(count));
  unlock();
}

function offerRows(from: int, end: int, step: int): void {
  lock();
  const first = int(board[Board.Offered]);
  let count = 0;
  for (let e = from; e < end; e += Math.max(step, 8)) offered[first + count++] = tagged(Math.min(Math.max(e, 0), 1099511627775), Left.Rows);
  P.$fetchAdd(board, Board.Load, u64(count));
  P.$fetchAdd(board, Board.Offered, u64(count));
  unlock();
}

/** Those that it has not offered stay in the list. How long that is. */
export function offerParts(list: P.Table<At>, count: Index): Index {
  if (!isShared || isBeside || count < 96) return count;
  lock();
  const first = int(board[Board.Offered]);
  let given = 0;
  let left: Index = 0;
  for (let i = 0; i < count; i += 3) {
    if ((traits[blockOf(list[i])] & Is.Special) === 0) offered[first + given++] = tagged(list[i + 1], Left.Part);
    else left = notePart(list, left, list[i], list[i + 1], list[i + 2]);
  }
  P.$fetchAdd(board, Board.Load, u64(given));
  P.$fetchAdd(board, Board.Offered, u64(given));
  unlock();
  return left;
}

function answers(): boolean {
  if (P.$fetch(board, Board.Knock) === 0n) return false;
  isShared = true;
  P.$fetchAdd(board, Board.Answer, 1n);
  return true;
}

function asks(most: Int<0, 7> = 7): boolean {
  if (!mayAsk || (isBeside && side === 0)) return false;
  askedAt = P.$clock(false);
  waited = 0;
  board[Board.Load] = 1n;
  board[Board.IsOver] = 0n;
  board[Board.Traced] += u64(done);
  isShared = true;
  P.$hold();
  isShared = P.$summon(most, false);
  mayAsk = isShared || most === 0;
  if (!isShared) P.$letBe();
  return isShared;
}

/** The others take a while to come, so they are asked at once if much is to be expected. */
export function beginMarking(limit: int, isMuch: boolean, someWait: boolean): void {
  most = limit;
  board[Board.Traced] = 0n;
  mayAsk ||= someWait;
  if ((isMuch || someWait) && worthIt < 4294967296) asks(isMuch ? 7 : 0);
}

function share(traced: u32): void {
  "use noinline";
  if (!isShared && !(isAide ? answers() : traced >= worthIt && asks())) return;
  if (P.$fetch(board, Board.Idle) !== 0n && P.$fetch(board, Board.Offered) === 0n) offer(Math.min(pending() >> 1, 4096));
}

function takeOffer(): boolean {
  if (P.$fetch(board, Board.Offered) === 0n) return false;
  lock();
  const all = int(board[Board.Offered]);
  const share = Math.min(Math.trunc(all / Math.max(int(P.$fetch(board, Board.Idle) & 255n), 1)) + 1, all, 1024);
  let count = 0;
  let others = 0;
  for (let weight = 0; count < share && weight < 64; count++) {
    const left = offered[all - 1 - count];
    weight += (left & 7) === Left.Marked ? 0 : (left & 7) === Left.Rows ? 16 : 1;
    if ((left & 7) === Left.Marked) push(left);
    else work[32 + others++] = left;
  }
  if (count > 0) P.$fetchAdd(board, Board.Load, wrapU64(1n - u64(count)));
  P.$fetchAdd(board, Board.Offered, wrapU64(0n - u64(count)));
  unlock();
  for (let i = 0; i < others; i++) takeUp(work[32 + i]);
  return count > 0;
}

export function $assist(): void {
  becomeAide();
  P.$fetchAdd(board, Board.Idle, 1n);
  while ((P.$fetch(board, goesOn ? Board.Load : Board.IsOver) !== 0n) === goesOn) {
    if (!isShared) answers();
    if (!takeOffer()) {
      P.$pause();
      continue;
    }
    P.$fetchAdd(board, Board.Idle, LESS);
    traceAll();
    P.$fetchAdd(board, Board.Drained, u64(done));
    clearWork();
    P.$fetchAdd(board, Board.Idle, 1n);
    lock();
    P.$fetchAdd(board, Board.Load, LESS);
    unlock();
  }
  P.$fetchAdd(board, Board.Idle, LESS);
}

function tagged(at: At, what: Left): At {
  return Math.min(Math.max(at - (at & 7) + what, 0), 1099511627775);
}

function takeUp(left: At): void {
  const at = left - (left & 7);
  if ((left & 7) === Left.Marked) push(at);
  else if ((left & 7) === Left.Address) $markInside(at);
  else if ((left & 7) === Left.Table) P.$trace(at);
  else if ((left & 7) === Left.Rows) markPiece(at);
  else markBetween(at, Math.min(at + 512, endOfCellAt(at)));
}

function defer(at: At, what: Left): void {
  lock();
  deferred[int(board[Board.Deferred] & 0x7ffffffn)] = tagged(at, what);
  P.$fetchAdd(board, Board.Deferred, 1n);
  unlock();
}

/** At the end of a collection beside the program they are looked for. */
function defers(table: At): boolean {
  if (goesOn || isPuttingOff) return true;
  if (isAide) defer(table, Left.Table);
  return isAide;
}

/** It has been overwritten, or read from a weak table. To mark it is for the other threads. */
export function $seen(at: At): void {
  if ((marks[OTHER + Math.trunc(at / 1024)] & bitOf(at)) !== 0n) return;
  noted[notedCount] = at;
  notedCount = (notedCount + 1) & 0x7ffffff;
}

let isPuttingOff = false;

/** This thread does what is for the others. */
export function standIn(yes: boolean): void {
  isPuttingOff = yes;
}

export function notes(): int {
  return notedCount;
}

export function takeUpNotes(): void {
  while (notedCount > 0) $markInside(noted[--notedCount]);
}

function settle(): void {
  takeUp(deferred[settled++]);
}

/** While no other thread marks. */
export function settleAll(): void {
  while (board[Board.Deferred] > u64(settled)) settle();
  board[Board.Deferred] = 0n;
  settled = 0;
}

/** False once nobody has anything to do. */
function findsMore(): boolean {
  const since = P.$clock(false);
  P.$fetchAdd(board, Board.Idle, 1n);
  const finds = looksForMore();
  waited += P.$clock(false) - since;
  P.$fetchAdd(board, Board.Idle, LESS);
  return finds;
}

function looksForMore(): boolean {
  P.$fetchAdd(board, Board.Load, LESS);
  for (;;) {
    if (takeOffer()) return true;
    const isQuiet = P.$fetch(board, Board.Load) === 0n;
    const isLeft = !goesOn && P.$fetch(board, Board.Deferred) > u64(settled);
    if (isQuiet || isLeft) P.$fetchAdd(board, Board.Load, 1n);
    if (isLeft) settle();
    if (isQuiet || isLeft) return isLeft;
    P.$pause();
  }
}

export function drain(): void {
  do traceAll();
  while (isShared && findsMore());
  P.$fetchAdd(board, Board.Drained, u64(done));
  clearWork();
}

/** The cells that all have traced up to the last `drain` */
export function drained(): number {
  return Number(P.$fetch(board, Board.Drained));
}

/** False if it has given up. */
export function finishMarking(isAll: boolean): boolean {
  drain();
  markPairs();
  if (most === 0 || P.$fetch(board, Board.Traced) < u64(most)) markGuarded(isAll);
  const isComplete = most === 0 || P.$fetch(board, Board.Traced) < u64(most);
  most = 0;
  alone = Math.max(alone - 1, 0);
  mayAsk = alone === 0;
  if (isShared) dismissAides();
  return isComplete;
}

function dismissAides(): void {
  const since = P.$clock(false);
  P.$fetchAdd(board, Board.IsOver, 1n);
  P.$dismiss();
  const now = P.$clock(false);
  waited += now - since;
  const isInVain = waited > 0.5 && waited * 3 > now - askedAt;
  penalty = isInVain ? Math.min(penalty * 2 + 1, 63) : penalty >> 1;
  alone = isInVain ? penalty : 0;
  mayAsk = alone === 0;
  P.$letBe();
  settleAll();
  isShared = false;
}

/** They go on while the program does. */
export function handOver(): boolean {
  board[Board.Load] = board[Board.Knock] = board[Board.Answer] = 0n;
  takeBackAsked();
  offer(pending());
  clearWork();
  isShared = P.$crewSize() > 2;
  if (isShared) board[Board.Answer] = 1n;
  goesOn = true;
  const isTaken = P.$summon(7, true);
  isShared = goesOn = false;
  if (isTaken) return true;
  while (takeOffer());
  board[Board.Load] = 0n;
  return false;
}

/** To those that are still at work. */
export function passNotes(): void {
  P.$hold();
  lock();
  const from = int(board[Board.Offered]);
  const count = areDone() ? 0 : notedCount;
  for (let i = 0; i < count; i++) offered[from + i] = tagged(noted[i], Left.Address);
  P.$fetchAdd(board, Board.Load, u64(count));
  P.$fetchAdd(board, Board.Offered, u64(count));
  unlock();
  P.$letBe();
  notedCount -= count;
}

export function areDone(): boolean {
  return P.$fetch(board, Board.Load) === 0n;
}

export function takeOver(): void {
  if (areDone()) return P.$dismiss();
  P.$hold();
  P.$fetchAdd(board, Board.Knock, 1n);
  while (!areDone() && P.$fetch(board, Board.Answer) === 0n) P.$pause();
  isShared = goesOn = true;
  P.$fetchAdd(board, Board.Load, 1n);
  drain();
  P.$fetchAdd(board, Board.Load, LESS);
  isShared = goesOn = false;
  P.$dismiss();
  P.$letBe();
}

// ── tables ──

function endOf(table: At): At {
  return table + 8 + int(P.$peek(table) >> 32n) * 8;
}

export function notePart(list: P.Table<At>, count: Index, table: At, from: At, to: At): Index {
  list[count] = table;
  list[count + 1] = from;
  list[count + 2] = to;
  return count + 3;
}

export function $weak(table: At): void {
  if (defers(table)) return;
  weakCount = notePart(weak, weakCount, table, Math.max(table + 8, partFrom), Math.min(endOf(table), partTo));
}

export function $pairs(table: At): void {
  if (defers(table)) return;
  pairsCount = notePart(pairs, pairsCount, table, Math.max(table + 8, partFrom - 8), Math.min(endOf(table) - 8, partTo));
}

export function $stack(table: At): void {
  if (defers(table)) return;
  noteStack(table);
  markStack(table, true);
}

export function noteStack(table: At): void {
  if (!isStack(table)) stacks[stacksCount++] = table;
}

export function isStack(table: At): boolean {
  for (let i = 0; i < stacksCount; i++) if (stacks[i] === table) return true;
  return false;
}

let deepest: u32 = 0;

/** Above what is in use, it goes on until there has been nothing to clear for a while, or else nothing that has ever been written. */
function markStack(table: At, isThorough: boolean): void {
  const last = endOf(table);
  const inUse = Math.min(table + 8 + int(P.$peek(table) & 0xffffffffn) * 8, last);
  for (let e = table + 8; e < inUse; e += 8) markRef(e);
  let stale = inUse;
  let seen = inUse;
  for (let e = inUse; e < last && e < seen + (isThorough ? 8192 : 2048); e += 8) {
    if (P.$refAt(e) !== 0) seen = stale = e + 8;
    else if (isThorough && P.$peek(e) !== 0n) seen = e;
  }
  P.$erase(table, inUse, stale);
  P.$setSeen((deepest = Math.max(deepest, int(P.$peek(table) & 0xffffffffn))));
}

export function markStacks(isThorough: boolean): void {
  deepest = 0;
  for (let i = 0; i < stacksCount; i++) markStack(stacks[i], isThorough);
}

export function forgetStacks(all: boolean): void {
  let kept: u16 = 0;
  for (let i = 0; i < stacksCount; i++) {
    if ((traits[blockOf(stacks[i])] & (Is.Traced | Is.Mine)) === Is.Traced || (!all && isReached(stacks[i]))) stacks[kept++] = stacks[i];
  }
  stacksCount = kept;
}

export function blankLists(): void {
  forgetTables();
  P.$blank(work);
  P.$blank(offered);
  P.$blank(noted);
  P.$blank(deferred);
  P.$blank(weak);
  P.$blank(pairs);
  for (let i = 0; i < 56; i++) board[i] = 0n;
}

export function forgetTables(): void {
  weakCount = pairsCount = 0;
}

export function tracePart(table: At, from: At, to: At): void {
  partFrom = from;
  partTo = to;
  P.$trace(table);
  partFrom = 0;
  partTo = 1099511627775;
}

/** A key, then a value that lives for as long as the key does. */
function markPairs(): void {
  for (let more = true; more; drain()) {
    for (let i = 0; i < pairsCount; i += 3) for (let e = pairs[i + 1]; e < pairs[i + 2]; e += 16) if (!isDead(e)) markRef(e + 8);
    more = pending() > 0;
  }
}

/** Without a tag beside it, only while the young are collected. */
export const GUARDED = 0x40000000;

function isSoft(table: At): boolean {
  return (P.$peek(table) & 0xffffffffn) === u64(GUARDED);
}

function noteIfLonely(table: At, from: At, to: At): void {
  for (let e = Math.max(from, table + 16); e < to; e += 8) {
    if (isDead(e)) return void (lonelyCount < 1 << 20 && (lonely[lonelyCount++] = int(P.$peek(table) & 0x3fffffffn)));
  }
}

function putGuardedOnList(from: Index, end: Index, isFirst: boolean, isAll: boolean): void {
  if (isFirst) heldBack = lonelyCount = 0;
  for (let i = from; i < end; i += 3) {
    if ((P.$peek(weak[i]) & u64(GUARDED)) !== 0n && !isSoft(weak[i])) noteIfLonely(weak[i], weak[i + 1], weak[i + 2]);
  }
  if (isFirst && lonelyCount > 0) heldBack = 0 - bytesReached();
  for (let i = from; i < end; i += 3) {
    if ((P.$peek(weak[i]) & u64(GUARDED)) !== 0n && !(isAll && isSoft(weak[i]))) markRefs(weak[i + 1], weak[i + 2]);
  }
}

let hasBegun = false;

/** Once in a full collection. False if it has been done after so many cells. */
export function beginsWithGuarded(few: int): boolean {
  if (hasBegun) return false;
  drain();
  markPairs();
  if (isShared) dismissAides();
  drain();
  putGuardedOnList(0, weakCount, (hasBegun = true), true);
  traceFew(few, true);
  return pending() > 0;
}

function markGuarded(isAll: boolean): void {
  for (let from = 0, end = weakCount; from < end; from = end, end = weakCount) {
    putGuardedOnList(from, end, isAll && from === 0 && !hasBegun, isAll);
    drain();
    markPairs();
  }
  if (!isAll) return;
  if (heldBack < 0) heldBack += bytesReached();
  hasBegun = false;
}

export function isToBeTaken(): boolean {
  return goneCount + lonelyCount > 0;
}

export function takeLonely(): u32 {
  return lonelyCount > 0 ? lonely[--lonelyCount] : 0;
}

/** The last collection has seen a table whose owner is in a hurry. */
export let isAwaited = false;

function eraseDead(list: P.Table<At>, count: Index, size: Int<8, 16>): void {
  for (let i = 0; i < count; i += 3) {
    for (let e = list[i + 1]; e < list[i + 2]; e += size) {
      const tag = int(P.$peek(list[i]) & 0xffffffffn);
      isAwaited ||= tag >= 0x80000000 && P.$refAt(e) !== 0;
      if (!isDead(e)) continue;
      P.$erase(list[i], e, e + size);
      if (tag !== 0 && tag !== GUARDED) gone[goneCount++] = tag;
    }
  }
}

export function eraseWeak(): void {
  isAwaited = false;
  eraseDead(pairs, pairsCount, 16);
  eraseDead(weak, weakCount, 8);
}

export function $takeGone(): u32 {
  return goneCount > 0 ? gone[--goneCount] : 0;
}
