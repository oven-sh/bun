"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { type Aim, aim, aimed, oneOf } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../rust/vec.ts";
import { copyOver, int, staleU32, subarray, u64, wrapU64 } from "dough";
import { atomEq, atomicU32Default, idEq, u64Default } from "../common/answers.ts";
import { OfU644 } from "../common/manuals.ts";
import "../common/traits.ts";
import type { Prepared } from "./table.ts";
import "./types.ts";
import { isTooFull, slotValue, slotsFor } from "./util.ts";
import "./util/memory.ts";

abstract class Reusable {
  abstract clear(): void;
}

/** The values of an indirect table, indexed by handle without `LOCAL`. */
class ListInTask<T> extends Reusable {
  readonly it: Inline<Pinned<Vec<T>>> = new Vec<T>();

  clear(): void {
    clearCells(this.it);
  }
}

class HashedInTask<K, V, OfK extends { eq(self: K, other: K): boolean }> extends Reusable {
  constructor(readonly it: Inline<Pinned<Hashed<K, V, OfK>>>) {
    super();
  }

  clear(): void {
    this.it.clear();
  }
}

/** Set in the id of a type, signature, mapper, component list, atom or handle that belongs to a task. */
export const LOCAL: u32 = 1 << 30;

export function isLocalNumber(number: u32): boolean {
  return (number & LOCAL) !== 0;
}

const MIN_SLOTS: usize = 256;

/** Hashes the tag again, because its low bits make a poor index on their own. */
function startOf(tag: u32): u32 {
  "use inline";
  return int(wrapU64(u64(tag) * 0x9e3779b97f4a7c15n) >> 32n);
}

/** The slots of a `HashIndex`, and a mark for each slot. */
class MarkedSlots implements Value {
  constructor(
    /** See `slotValue`. A slot whose mark is 0 is free, whatever it contains. */
    readonly slots: Lasting<u64[]>,
    /**
     * 0 for a free slot, otherwise `markOf` the slot's tag. Both lists have the same length: 0 or a power of two.
     *
     * Most searches are for a key that hasn't been added yet, and they only read marks. The marks are an eighth of the
     * size of the slots, so they stay in the cache when a large table's slots don't.
     */
    readonly marks: Bytes,
  ) {}

  static default(): MarkedSlots {
    return new MarkedSlots([], NOTHING);
  }

  /** Returns the free slot for a new entry with `tag`. */
  freeSlot(tag: u32): usize {
    "use inline";
    const mask = (this.marks.length - 1) >>> 0;
    let at = (startOf(tag) & mask) >>> 0;
    while (this.marks[at] !== 0) at = ((at + 1) & mask) >>> 0;
    return at;
  }

  put(at: usize, packed: u64): MarkedSlots {
    "use inline";
    this.marks[at] = markOf(int(packed >> 32n));
    this.slots[at] = packed;
    return this;
  }

  findOrVacancy(spread: u64, isMatch: (a: u32) => boolean): u32 | ThrownVacancy {
    const slots = this.slots;
    const marks = this.marks;
    const tableLen = marks.length;
    if (tableLen === 0) return new ThrownVacancy(VACANCY_UNKNOWN);
    const tag = int(spread & 0xffffffffn);
    const mask = (tableLen - 1) >>> 0;
    for (let at = (startOf(tag) & mask) >>> 0; ; at = ((at + 1) & mask) >>> 0) {
      const mark = marks[at];
      if (mark === 0) return new ThrownVacancy(new Vacancy(at, tableLen));
      if (mark === markOf(tag)) {
        const packed = slots[at];
        if (int(packed >> 32n) === tag && isMatch((int(packed & 0xffffffffn) - 1) >>> 0)) return (int(packed & 0xffffffffn) - 1) >>> 0;
      }
    }
  }

  clear(count: usize): MarkedSlots {
    let self: MarkedSlots = this;
    if (count !== 0 && self.marks.length <= 4 * slotsFor(count, 0, MIN_SLOTS)) {
      self.marks.fill(0);
      return self;
    }
    if (count !== 0) {
      self = MarkedSlots.default();
      return self;
    }
    return self;
  }
}

/**
 * Returns the mark of an occupied slot with `tag`. It's never 0. `startOf` mixes all bits of the tag, so
 * neighboring slots rarely have the same mark.
 */
function markOf(tag: u32): u8 {
  return 128 | (tag >>> 25);
}

function markedSlotsGrow(self: Ref<MarkedSlots>, count: usize): void {
  "use cold";
  const len = slotsFor(count, self.value.marks.length, MIN_SLOTS);
  const list = pinned(vecOf(filled(len, 0n)));
  const buffer = pinned(Buf.filled(len, 0));
  let bigger: MarkedSlots = new MarkedSlots(list.all(), buffer.bytes());
  // If a zeroed page from the operating system is read before it's written, its first write causes a second page
  // fault, which interrupts every other thread. So write to each page first. A slot is only read after it's
  // written.
  const count2 = Math.trunc((bigger.marks.length + 0x1000 - 1) / 0x1000);
  for (let i = 0; i < count2; i++) {
    const page = cut(bigger.marks, i * 0x1000, Math.min(i * 0x1000 + 0x1000, bigger.marks.length));
    page[0] = 0;
  }
  const all = self.value.slots;
  const marks = self.value.marks;
  const count3 = Math.min(all.length, marks.length);
  for (let i = 0; i < count3; i++) {
    const packed = all[i];
    if (marks[i] === 0) continue;
    bigger = bigger.put(bigger.freeSlot(int(packed >> 32n)), packed);
  }
  self.value = bigger;
}

function markedSlotsFill(self: Ref<MarkedSlots>, count: usize, vacancy: Vacancy, spread: u64, number: u32): void {
  if (isTooFull(count, self.value.marks.length)) markedSlotsGrow(self, count);
  const vacancyAt = vacancy.at;
  const at =
    vacancyAt < self.value.marks.length && self.value.marks[vacancyAt] === 0 && vacancy.tableLen === self.value.marks.length
      ? vacancy.at
      : self.value.freeSlot(int(spread & 0xffffffffn));
  self.value = self.value.put(at, slotValue(spread, number));
}

/**
 * A hash index: finds a value's index by the value's hash. The one thread that owns it adds entries through a shared
 * reference.
 */
export class HashIndex implements Value {
  constructor(
    /**
     * No other thread reads the table, so its pointers and lengths are stored right here, and it's freed as soon as a
     * bigger one replaces it.
     */
    public table: MarkedSlots,
    public count: usize,
  ) {}

  moved(): HashIndex {
    return new HashIndex(this.table, this.count);
  }

  static default(): HashIndex {
    return new HashIndex(MarkedSlots.default(), 0);
  }

  /** `isMatch` must not add to this `HashIndex`. */
  find(this: Pinned<HashIndex>, spread: u64, isMatch: (a: u32) => boolean): u32 | null {
    "use inline";
    const orVacancy = this.findOrVacancy(spread, isMatch);
    if (orVacancy instanceof ThrownVacancy) return null;
    return orVacancy;
  }

  /** Like `find`, but a miss returns the `Vacancy` to pass to `fill`. */
  findOrVacancy(this: Pinned<HashIndex>, spread: u64, isMatch: (a: u32) => boolean): u32 | ThrownVacancy {
    "use inline";
    const result = this.table.findOrVacancy(spread, isMatch);
    if (result instanceof ThrownVacancy) return result;
    return result;
  }

  add(this: Pinned<HashIndex>, spread: u64, number: u32): void {
    "use inline";
    this.fill(VACANCY_UNKNOWN, spread, number);
  }

  /**
   * Like `add`, for use after `findOrVacancy` returned `vacancy` for `spread`, with no `clear` in between. Entries
   * may have been added since. A slot is never freed, so if that slot is still free and the table still has that
   * size, it's still the first free slot a search for `spread` reaches.
   */
  fill(this: Pinned<HashIndex>, vacancy: Vacancy, spread: u64, number: u32): void {
    "use inline";
    const count = this.count + 1;
    this.count = count;
    const ref = new Ref<MarkedSlots>(this.table);
    markedSlotsFill(ref, count, vacancy, spread, number);
    this.table = ref.value;
  }

  /**
   * Keeps the table for the next task, so it doesn't have to regrow the table step by step or allocate fresh memory.
   * A table that this task barely used is freed instead, so clearing takes time proportional to what was added.
   */
  clear(this: Pinned<HashIndex>): void {
    "use inline";
    const count = this.count;
    this.count = 0;
    this.table = this.table.clear(count);
  }
}

/** Where an unsuccessful search of a `HashIndex` ended. */
export class Vacancy implements Value {
  constructor(
    /** The free slot. */
    readonly at: usize,
    /** The number of slots at the time. */
    readonly tableLen: usize,
  ) {}
}

/** No search was done. */
const VACANCY_UNKNOWN: Vacancy = new Vacancy(0, 0);

/**
 * A hash map that iterates in insertion order. The entries are in a vector and the hash index stores indices into it.
 * Equivalent to `ArrayHashMap`, which this crate doesn't depend on, and which can't insert with a
 * precomputed hash when the key has no `Default`.
 */
export class Hashed<K_, V, OfK extends { eq(self: K_, other: K_): boolean }> implements Value {
  constructor(
    readonly entries: Inline<Pinned<Vec<[K_, V]>>>,
    public found: MarkedSlots,
    readonly ofK: OfK,
  ) {}

  moved(): Hashed<K_, V, OfK> {
    return new Hashed<K_, V, OfK>(this.entries.moved(), this.found, this.ofK);
  }

  become(this: Pinned<Hashed<K_, V, OfK>>, other: Hashed<K_, V, OfK>): void {
    this.entries.become(other.entries);
    this.found = other.found;
  }

  static default<K_, V, OfK extends { eq(self: K_, other: K_): boolean }>(ofK: OfK): Hashed<K_, V, OfK> {
    "use inline";
    return new Hashed<K_, V, OfK>(new Vec<[K_, V]>(), MarkedSlots.default(), ofK);
  }

  /** Here and below, `spread` is the hash of `key`. */
  lookUp(this: Pinned<Hashed<K_, V, OfK>>, spread: u64, key: K_): V | undefined {
    "use inline";
    const index = this.indexOrVacancy(spread, key);
    return index instanceof ThrownVacancy ? undefined : this.entries.room[index][1];
  }

  /** Doesn't overwrite an existing entry. Returns the stored value. */
  insert(this: Pinned<Hashed<K_, V, OfK>>, spread: u64, key: K_, value: V): V {
    const index = this.indexOrVacancy(spread, key);
    if (!(index instanceof ThrownVacancy)) return this.entries.room[index][1];
    this.add(index.error, spread, key, value);
    return value;
  }

  /** Overwrites any existing value for `key`. The entry keeps its position in the insertion order. */
  replace(this: Pinned<Hashed<K_, V, OfK>>, spread: u64, key: K_, value: V): void {
    const index = this.indexOrVacancy(spread, key);
    if (index instanceof ThrownVacancy) this.add(index.error, spread, key, value);
    else this.entries.room[index] = [this.entries.room[index][0], value];
  }

  vacancyFor(this: Pinned<Hashed<K_, V, OfK>>, spread: u64, key: K_): Vacancy | null {
    "use inline";
    const index = this.indexOrVacancy(spread, key);
    return index instanceof ThrownVacancy ? index.error : null;
  }

  private indexOrVacancy(this: Pinned<Hashed<K_, V, OfK>>, spread: u64, key: K_): u32 | ThrownVacancy {
    "use inline";
    return this.found.findOrVacancy(spread, index => this.ofK.eq(this.entries.room[index][0], key));
  }

  add(this: Pinned<Hashed<K_, V, OfK>>, vacancy: Vacancy, spread: u64, key: K_, value: V): void {
    const ref = new Ref<MarkedSlots>(this.found);
    markedSlotsFill(ref, this.entries.length + 1, vacancy, spread, this.entries.length);
    this.found = ref.value;
    this.entries.push([key, value]);
  }

  isEmpty(this: Pinned<Hashed<K_, V, OfK>>): boolean {
    return this.entries.length === 0;
  }

  len(this: Pinned<Hashed<K_, V, OfK>>): usize {
    return this.entries.length;
  }

  /** Returns the entry at index `entryIndex` in insertion order. */
  entry(this: Pinned<Hashed<K_, V, OfK>>, entryIndex: u32): [K_, V] | null {
    "use inline";
    return entryIndex < this.entries.length ? this.entries.room[entryIndex] : null;
  }

  clear(this: Pinned<Hashed<K_, V, OfK>>): void {
    this.found = this.found.clear(this.entries.length);
    clearCells(this.entries);
  }
}

/**
 * Hashes a one-word key. `HashIndex` uses the low half, so that half has to depend on both halves of the word, and on
 * more than their XOR: as many nodes (file, index) share one `file ^ index` as the task has files.
 */
function spreadWord(word: u64): u64 {
  "use inline";
  const product = wrapU64(word * 0x9e3779b97f4a7c15n);
  return product ^ (product >> 32n);
}

function putInIfEmpty(cells: Pinned<Vec<u32>>, index: u32, raw: u32): u32 {
  "use inline";
  if (index >= cells.length) cells.resize(index + 1, 0);
  if (atomEq(cells.room[index], atomicU32Default())) cells.room[index] = raw;
  return cells.room[index];
}

function putInIfEmpty_U64(cells: Pinned<Vec<u64>>, index: u32, raw: u64): u64 {
  "use inline";
  if (index >= cells.length) cells.resize(index + 1, 0n);
  if (idEq(cells.room[index], u64Default())) cells.room[index] = raw;
  return cells.room[index];
}

function clearCells<C>(cells: Pinned<Vec<C>>): void {
  "use inline";
  if (cells.capacity() > 0x100000) {
    cells.become(new Vec<C>());
    return;
  }
  cells.length = 0;
}

/** The number of cells in a page, and of page numbers in a list of pages. */
const PAGE: usize = 64;

/**
 * Sparse cells over a large range of numbers. A cell is 0 until it's written. All of a task's tables allocate their
 * pages here, so a task pays for what it touches, 256 bytes at a time, rather than for the size of the program.
 *
 * Each table has a directory, a `Vec<u32>`. Cell `at` is found in three steps: `directory[at / PAGE / PAGE]` is the
 * number of a list, entry `at / PAGE % PAGE` of that list is the number of a page, and entry `at % PAGE` of that page
 * is the cell. A number is 0 where nothing was written, which ends the search.
 */
class Pages implements Value {
  constructor(
    /** The lists and the pages. Entry 0 is unused, because the number 0 means "nothing written". */
    readonly pool: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): Pages {
    return new Pages(new Vec<u32>());
  }

  get(this: Pinned<Pages>, directory: Lasting<u32[]>, at: usize): u32 {
    "use inline";
    const at2 = Math.trunc(Math.trunc(at / PAGE) / PAGE);
    const list = at2 < directory.length ? directory[at2] : 0;
    if (list === 0) return 0;
    const page = this.pool.room[list * 64 + (Math.trunc(at / PAGE) % PAGE)];
    if (page === 0) return 0;
    return this.pool.room[page * 64 + (at % PAGE)];
  }

  add(this: Pinned<Pages>): u32 {
    "use cold";
    if (Math.trunc(this.pool.length / 64) === 0) this.pool.resize(this.pool.length + 64, 0);
    this.pool.resize(this.pool.length + 64, 0);
    return Math.trunc(this.pool.length / 64) - 1;
  }

  addCell(this: Pinned<Pages>, directory: Pinned<Vec<u32>>, at: usize): Aim<u32> {
    "use cold";
    const index = Math.trunc(Math.trunc(at / PAGE) / PAGE);
    if (index >= directory.length) directory.resize(index + 1, 0);
    if (directory.room[index] === 0) {
      const next = this.add();
      directory.room[index] = next;
    }
    const list = directory.room[index];
    let page: u32 = this.pool.room[list * 64 + (Math.trunc(at / PAGE) % PAGE)];
    if (page === 0) {
      page = this.add();
      this.pool.room[list * 64 + (Math.trunc(at / PAGE) % PAGE)] = page;
    }
    const at3 = at % PAGE;
    return oneOf<u32>(this.pool.room, page * 64 + at3);
  }

  /** Calls `take` for each nonzero cell in `range` and resets those cells to 0. */
  takeRange(this: Pinned<Pages>, directory: Lasting<u32[]>, range: [usize, usize], take: (a: usize, b: u32) => void): void {
    let at: usize = range[0];
    while (at < range[1]) {
      const at2 = Math.trunc(Math.trunc(at / PAGE) / PAGE);
      const list = at2 < directory.length ? directory[at2] : 0;
      if (list === 0) {
        at = (Math.trunc(Math.trunc(at / PAGE) / PAGE) + 1) * PAGE * PAGE;
        continue;
      }
      const page = this.pool.room[list * 64 + (Math.trunc(at / PAGE) % PAGE)];
      const end = Math.min((Math.trunc(at / PAGE) + 1) * PAGE, range[1]);
      if (page !== 0) {
        const from = at;
        for (let at = from; at < end; at++) {
          const at2 = at % PAGE;
          const raw = this.pool.room[page * 64 + at2];
          this.pool.room[page * 64 + at2] = 0;
          if (raw !== 0) take(at, raw);
        }
      }
      at = end;
    }
  }

  clear(this: Pinned<Pages>): void {
    "use inline";
    if (Math.trunc(this.pool.capacity() / 64) > PAGES_MOST_KEPT) {
      this.pool.become(new Vec<u32>());
      return;
    }
    this.pool.length = 0;
  }
}

const PAGES_MOST_KEPT: usize = 0x4000;

const NO_FILE: u32 = 0xffffffff;

/** How much of a file's published entries `Half.dense` already includes. */
const enum PublishedInRow {
  /** Not copied yet, so a lookup may still have to check the published part. */
  Unknown,
  /** `Buffer.setWhole` ran and the task saw no published entry for the file. */
  None,
  /** `Buffer.setWhole` ran and `Buffer.seed` copied at least one published entry. */
  Some,
}

/**
 * The task-local part of one `Buffered` table. A cell holds a packed value, 0 for empty.
 *
 * The fields that a lookup of a node of `file` reads come first and share one cache line.
 */
class Half implements Value {
  constructor(
    /**
     * In a table keyed by id: one cell per task-local id, indexed by the id without `LOCAL`.
     * In a table keyed by node: the row of `file`, with one cell per node, indexed by node number.
     */
    readonly dense: Inline<Pinned<Vec<u32>>>,
    /** In a table keyed by node: the file that `dense` covers, and its `Buffer.ordinal`. */
    public file: u32,
    public ordinal: u32,
    public publishedInRow: PublishedInRow,
    /** In a table keyed by node: the number of nodes in `file`. */
    public nodes: u32,
    /**
     * The directory of the table's cells in `Buffer.pages`. A table keyed by node indexes them by the node's number
     * among the nodes of all files. A table keyed by id indexes them by the number of a published id.
     */
    readonly directory: Inline<Pinned<Vec<u32>>>,
    /**
     * In a table keyed by node: the former `dense` vectors of the files the task visited earlier, each with its file,
     * indexed by ordinal minus one. A vector is saved as is, so nothing is copied when the task moves on to the next
     * file. `NO_FILE` means there's no vector for that ordinal.
     */
    readonly earlier: Inline<Pinned<Vec<[u32, Lasting<u32[]>]>>>,
    /** In a table keyed by node: the entries of `Buffer.shadow`, keyed by `nodeWord`. */
    readonly sparse: Inline<Pinned<Hashed<u64, u32, typeof OfU644>>>,
    /** A `ListInTask` for an indirect table, a `HashedInTask` for a `ByKey`. */
    public typed: Reusable | null,
  ) {}

  static new(): Half {
    "use inline";
    return new Half(
      /* dense */ new Vec<u32>(),
      NO_FILE,
      /* ordinal */ 0,
      PublishedInRow.Unknown,
      /* nodes */ 0,
      /* directory */ new Vec<u32>(),
      /* earlier */ new Vec<[u32, Lasting<u32[]>]>(),
      /* sparse */ Hashed.default(OfU644),
      /* typed */ null,
    );
  }

  sparseCell(this: Pinned<Half>, word: u64): u32 {
    "use cold";
    return this.sparse.lookUp(spreadWord(word), word) ?? 0;
  }

  /** Its pages stay in `Buffer.pages` until the task ends. */
  clearCells(this: Pinned<Half>): void {
    // Destructure every field, so adding one without handling it here is a compile error.
    const { dense, directory, earlier, sparse } = this;
    if (this.file !== NO_FILE) dense.become(new Vec<u32>());
    else clearCells(dense);
    this.file = NO_FILE;
    this.ordinal = 0;
    this.nodes = 0;
    this.publishedInRow = PublishedInRow.Unknown;
    directory.length = 0;
    if (earlier.length !== 0) earlier.length = 0;
    sparse.clear();
  }

  growRow(this: Pinned<Half>, index: u32, rows: Pinned<RowRoom>): void {
    "use cold";
    const cells = Math.max(this.nodes, index + 1);
    if (this.dense.length === 0) {
      this.dense.become(vecOf(rows.filled(cells, 0)));
      return;
    }
    this.dense.resize(cells, 0);
  }

  /** True if `earlier` has the row of `file`. `ordinal` is the file's ordinal, or 0 if it has none. */
  hasEarlierRow(this: Pinned<Half>, file: u32, ordinal: u32): boolean {
    "use inline";
    return ordinal >= 1 && ordinal - 1 < this.earlier.length && this.earlier.room[ordinal - 1][0] === file;
  }

  /** Makes `cells` the row of `file` in `earlier`. `ordinal` is the file's ordinal and isn't 0. */
  saveRow(this: Pinned<Half>, file: u32, ordinal: u32, cells: Lasting<u32[]>): void {
    if (ordinal > this.earlier.length) this.earlier.resize(ordinal, [NO_FILE, []]);
    this.earlier.room[ordinal - 1] = [file, cells];
  }

  cellOfEarlierRow(this: Pinned<Half>, ordinal: u32, index: u32): Aim<u32> {
    const [file, row] = this.earlier.room[ordinal - 1];
    if (index < row.length) return oneOf<u32>(row, index);
    const longer = filled<u32>(Math.max(index + 1, row.length * 2), 0);
    copyOver(longer, 0, row);
    this.earlier.room[ordinal - 1] = [file, longer];
    return oneOf<u32>(longer, index);
  }
}

const CELLS_OF_CHUNK: usize = 1 << 16;

const MOST_CHUNKS: usize = 16;

/** Where numbers lie that go together: the rows of a task's tables keyed by node, a checker's indexes of files. */
export class RowRoom implements Value {
  private readonly chunks: Inline<Pinned<Vec<Lasting<u32[]>>>> = new Vec<Lasting<u32[]>>();
  private begun: usize = 0;
  private rest: Lasting<u32[]> = [];

  filled(this: Pinned<RowRoom>, cells: usize, value: u32): Lasting<u32[]> {
    while (cells > this.rest.length) {
      if (cells > CELLS_OF_CHUNK || this.begun === MOST_CHUNKS) return filled<u32>(cells, value);
      if (this.begun === this.chunks.length) {
        this.chunks.push(staleU32(Math.max(cells, this.begun < 3 ? CELLS_OF_CHUNK >> (3 - this.begun) : CELLS_OF_CHUNK)));
      }
      this.rest = this.chunks.room[this.begun++];
    }
    const row = subarray(this.rest, 0, cells);
    this.rest = subarray(this.rest, cells);
    return row.fill(value);
  }

  clear(this: Pinned<RowRoom>): void {
    this.begun = 0;
    this.rest = [];
  }

  takeRoomOf(this: Pinned<RowRoom>, other: Pinned<RowRoom>): void {
    this.chunks.become(other.chunks);
  }
}

/** Room for the lists that the calls in progress work with, one above the other */
export class RowStack implements Value {
  private room: Lasting<u32[]> = [];
  private used: usize = 0;

  /** Gives `list` room for `count` if it has less. Returns what `release` takes. */
  lend(this: Pinned<RowStack>, list: Pinned<Vec<u32>>, count: usize): usize {
    const mark = this.used;
    if (count <= list.room.length) return mark;
    if (mark + count > this.room.length) this.room = staleU32((mark + count) * 2);
    list.moveTo(subarray(this.room, mark, mark + count));
    this.used = mark + count;
    return mark;
  }

  mark(this: Pinned<RowStack>): usize {
    return this.used;
  }

  filled(this: Pinned<RowStack>, count: usize, value: u32): Lasting<u32[]> {
    const from = this.used;
    if (from + count > this.room.length) this.room = staleU32((from + count) * 2);
    this.used = from + count;
    return subarray(this.room, from, from + count).fill(value);
  }

  release(this: Pinned<RowStack>, mark: usize): void {
    this.used = mark;
  }

  takeRoomOf(this: Pinned<RowStack>, other: Pinned<RowStack>): void {
    this.room = other.room;
  }
}

export const filledIn = (room: Pinned<RowRoom> | null, cells: usize, value: u32): Lasting<u32[]> =>
  room !== null ? room.filled(cells, value) : filled<u32>(cells, value);

/** Packs a node into a key for `Half.sparse`. */
export function nodeWord(file: u32, index: u32): u64 {
  "use inline";
  return wrapU64(u64(file) << 32n) | u64(index);
}

/**
 * The keys a task has stored entries under since its last commit, in order. The values stay where the task's lookups
 * find them, and a commit publishes whatever value each key has at that point. See `commit`.
 */
export class Log implements Value {
  constructor(
    /** A slot, and either the number of a published id or the index of an entry in a `Hashed`. */
    readonly recordKeys: Inline<Pinned<Vec<[u32, u32]>>>,
    /** A slot, a file, and the number of a node in the file. */
    readonly nodeKeys: Inline<Pinned<Vec<[u32, u32, u32]>>>,
  ) {}

  moved(): Log {
    return new Log(this.recordKeys.moved(), this.nodeKeys.moved());
  }

  become(this: Pinned<Log>, other: Log): void {
    this.recordKeys.become(other.recordKeys);
    this.nodeKeys.become(other.nodeKeys);
  }

  static default(): Log {
    "use inline";
    return new Log(new Vec<[u32, u32]>(), new Vec<[u32, u32, u32]>());
  }

  len(this: Pinned<Log>): usize {
    return this.recordKeys.length + this.nodeKeys.length;
  }
}

/** A `Buffer` has room for this many tables. */
const MAX_TABLES: usize = 80;

/**
 * The task-local parts of all `Buffered` tables, indexed by slot. A field of the `Task`. They're stored inline in the
 * task, not behind a pointer, so a table whose slot is a compile-time constant finds its part at a fixed offset from
 * the task.
 */
export class LocalBuffer implements Value {
  readonly rows: Inline<Pinned<RowRoom>> = new RowRoom();
  private readonly roomOfLog: Pinned<Log> = Log.default();

  constructor(
    /** The file the task is visiting (`NO_FILE` if none) and its ordinal. */
    public file: u32,
    public ordinal: u32,
    /** True if another file can refer to `file`. */
    public isImported: boolean,
    /** `Some` if the task commits while it runs. */
    public log: Pinned<Log> | null,
    readonly sparePrepared: Inline<Pinned<Vec<Prepared>>>,
    /**
     * Indexed by file: 1 for the first file the task visited, 2 for the second, and so on. 0 or out of range means the
     * task hasn't visited the file.
     */
    readonly ordinals: Inline<Pinned<Vec<u32>>>,
    /** The number of files that have an ordinal. */
    public files: u32,
    readonly pages: Inline<Pinned<Pages>>,
    readonly halves: Inline<Lasting<Pinned<Half>[]>, 80>,
  ) {}

  static new(): LocalBuffer {
    const all = pinned(new Vec<Pinned<Half>>());
    all.reserve(80);
    for (let i = 0; i < 80; i++) all.push(Half.new());
    return new LocalBuffer(
      NO_FILE,
      /* ordinal */ 0,
      /* isImported */ false,
      /* log */ null,
      /* sparePrepared */ new Vec<Prepared>(),
      /* ordinals */ new Vec<u32>(),
      /* files */ 0,
      Pages.default(),
      /* halves */ all.all().slice(),
    );
  }

  /** Starts logging the keys of new entries. */
  beginLog(this: Pinned<LocalBuffer>): void {
    this.log = this.roomOfLog;
    clearCells(this.log.recordKeys);
    clearCells(this.log.nodeKeys);
  }

  /** The number of logged keys. */
  logged(this: Pinned<LocalBuffer>): usize {
    "use inline";
    const log = this.log;
    return log !== null ? log.len() : 0;
  }

  /** The number of logged keys of each kind: records, then nodes. */
  logLengths(this: Pinned<LocalBuffer>): [usize, usize] {
    "use inline";
    const log = this.log;
    return log !== null ? [log.recordKeys.length, log.nodeKeys.length] : [0, 0];
  }

  /** The keys logged since `logLengths` returned `from`. */
  loggedSince(this: Pinned<LocalBuffer>, from: [usize, usize]): [Lasting<[u32, u32][]>, Lasting<[u32, u32, u32][]>] {
    const log = this.log;
    if (log === null) return [[], []];
    const from2 = from[0];
    const all = from2 <= log.recordKeys.length ? subarray(log.recordKeys.room, from2, log.recordKeys.length) : log.recordKeys.all();
    const from3 = from[1];
    return [all, from3 <= log.nodeKeys.length ? subarray(log.nodeKeys.room, from3, log.nodeKeys.length) : log.nodeKeys.all()];
  }

  /** Returns the log and replaces it with an empty one. */
  takeLog(this: Pinned<LocalBuffer>): Log {
    const log = this.log;
    let log2: Pinned<Log> | null;
    if (log !== null) {
      const old = pinned(log.moved());
      log.become(Log.default());
      log2 = old;
    } else {
      log2 = null;
    }
    return (log2 ?? pinned(Log.default())).moved();
  }

  /** Hands back the log that `takeLog` returned, so its memory is reused. */
  recycleLog(this: Pinned<LocalBuffer>, oldLog: Pinned<Log>): void {
    "use inline";
    const log = this.log;
    if (log !== null && log.len() === 0) {
      oldLog.recordKeys.length = 0;
      oldLog.nodeKeys.length = 0;
      log.become(oldLog);
    }
  }

  takeSparePrepared(this: Pinned<LocalBuffer>): Vec<Prepared> {
    "use inline";
    return this.sparePrepared.taken().moved();
  }

  recyclePrepared(this: Pinned<LocalBuffer>, prepared: Pinned<Vec<Prepared>>): void {
    "use inline";
    clearCells(prepared);
    this.sparePrepared.become(prepared);
  }

  /** Logs that an entry was stored under a published id or at an index of a `Hashed`. */
  logRecord(this: Pinned<LocalBuffer>, slot: u32, key: u32): void {
    "use inline";
    const log = this.log;
    if (log !== null) log.recordKeys.push([slot, key]);
  }

  /**
   * Logs that an entry was stored under a node. Skips a file that no other file can refer to, because nothing is
   * ever published under its nodes.
   */
  logNode(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32): void {
    "use inline";
    const log = this.log;
    if (log !== null && (file !== this.file || this.isImported)) log.nodeKeys.push([slot, file, index]);
  }

  /**
   * From now on, new entries under nodes of `file` are stored densely. Nothing is dropped. `isImported` is true if
   * another file can refer to `file`.
   */
  beginFile(this: Pinned<LocalBuffer>, file: u32, isImported: boolean): void {
    const ref = new Ref<u32>(this.files);
    const ordinal = ordinalOrNew(this.ordinals, ref, file);
    this.files = ref.value;
    this.ordinal = ordinal;
    this.file = file;
    this.isImported = isImported;
    // For a task that sees commits, the published entries it sees in a file only stay the same while it visits that
    // file.
    if (this.log !== null) {
      for (const half of this.halves) half.publishedInRow = PublishedInRow.Unknown;
    }
  }

  /** Drops every entry. */
  clear(this: Pinned<LocalBuffer>): void {
    // Destructure every field, so adding one without handling it here is a compile error.
    const { ordinals, pages } = this;
    const halves = this.halves;
    this.file = NO_FILE;
    this.ordinal = 0;
    this.files = 0;
    this.isImported = false;
    this.log = null;
    clearCells(ordinals);
    pages.clear();
    this.rows.clear();
    for (const half of halves) {
      half.clearCells();
      const typed = half.typed;
      if (typed !== null) typed.clear();
    }
  }

  /** Returns `null` if the table has no slot. */
  half(this: Pinned<LocalBuffer>, slot: u32): Pinned<Half> | null {
    return slot < 80 ? this.halves[slot] : null;
  }

  halfMut(this: Pinned<LocalBuffer>, slot: u32): Pinned<Half> {
    "use inline";
    if (slot >= MAX_TABLES) unreachable();
    return this.halves[slot];
  }

  /** Of a table that has stored a value in the task. */
  list<T>(this: Pinned<LocalBuffer>, slot: u32): Pinned<Vec<T>> {
    "use inline";
    return (this.halves[slot].typed as ListInTask<T>).it;
  }

  listOrNew<T>(this: Pinned<LocalBuffer>, slot: u32): Pinned<Vec<T>> {
    this.halves[slot].typed ??= new ListInTask<T>();
    return this.list<T>(slot);
  }

  hashed<K, V, OfK extends { eq(self: K, other: K): boolean }>(this: Pinned<LocalBuffer>, slot: u32): Pinned<Hashed<K, V, OfK>> | null {
    "use inline";
    const typed = this.halves[slot].typed;
    return typed !== null ? (typed as HashedInTask<K, V, OfK>).it : null;
  }

  hashedOrNew<K, V, OfK extends { eq(self: K, other: K): boolean }>(
    this: Pinned<LocalBuffer>,
    slot: u32,
    ofK: OfK,
  ): Pinned<Hashed<K, V, OfK>> {
    this.halves[slot].typed ??= new HashedInTask<K, V, OfK>(Hashed.default<K, V, OfK>(ofK));
    return this.hashed<K, V, OfK>(slot)!;
  }

  /** Returns the cell of the task-local id `number`, passed without `LOCAL`. */
  ownId(this: Pinned<LocalBuffer>, slot: u32, number: u32): u32 {
    "use inline";
    const half = this.half(slot);
    return half !== null ? (number < half.dense.length ? half.dense.room[number] : 0) : 0;
  }

  /** Returns the cell's value afterwards: `raw`, or the existing value. */
  putOwnIdIfEmpty(this: Pinned<LocalBuffer>, slot: u32, number: u32, raw: u32): u32 {
    "use inline";
    return putInIfEmpty(this.halfMut(slot).dense, number, raw);
  }

  storeOwnId(this: Pinned<LocalBuffer>, slot: u32, number: u32, raw: u32): void {
    "use inline";
    const result = this.halfMut(slot);
    if (number >= result.dense.length) result.dense.resize(number + 1, 0);
    result.dense.room[number] = raw;
  }

  publishedId(this: Pinned<LocalBuffer>, slot: u32, number: u32): u32 {
    const half = this.half(slot);
    if (half === null) return 0;
    return this.pages.get(half.directory.all(), number);
  }

  putPublishedIdIfEmpty(this: Pinned<LocalBuffer>, slot: u32, number: u32, raw: u32): u32 {
    const directory = this.halves[slot].directory;
    const at = Math.trunc(Math.trunc(number / PAGE) / PAGE);
    const list = at < directory.length ? directory.room[at] : 0;
    const page = list === 0 ? 0 : this.pages.pool.room[list * 64 + (Math.trunc(number / PAGE) % PAGE)];
    let x: Aim<u32>;
    if (page === 0) {
      const to = this.pages.addCell(directory, number);
      x = to;
    } else {
      const at = number % PAGE;
      x = oneOf(this.pages.pool.room, page * 64 + at);
    }
    const existing = aimed<u32>(x);
    if (existing !== 0) return existing;
    aim<u32>(x, raw);
    this.logRecord(slot, number);
    return raw;
  }

  /** `putPublishedIdIfEmpty` for an entry that no commit publishes. */
  putUnloggedIfEmpty(this: Pinned<LocalBuffer>, slot: u32, number: u32, raw: u32): u32 {
    const directory = this.halves[slot].directory;
    const at = Math.trunc(Math.trunc(number / PAGE) / PAGE);
    const list = at < directory.length ? directory.room[at] : 0;
    const page = list === 0 ? 0 : this.pages.pool.room[list * 64 + (Math.trunc(number / PAGE) % PAGE)];
    let x: Aim<u32>;
    if (page === 0) {
      const to = this.pages.addCell(directory, number);
      x = to;
    } else {
      const at = number % PAGE;
      x = oneOf(this.pages.pool.room, page * 64 + at);
    }
    if (aimed<u32>(x) === 0) aim<u32>(x, raw);
    return aimed<u32>(x);
  }

  storePublishedId(this: Pinned<LocalBuffer>, slot: u32, number: u32, raw: u32): void {
    const directory = this.halves[slot].directory;
    const at = Math.trunc(Math.trunc(number / PAGE) / PAGE);
    const list = at < directory.length ? directory.room[at] : 0;
    const page = list === 0 ? 0 : this.pages.pool.room[list * 64 + (Math.trunc(number / PAGE) % PAGE)];
    let x: Aim<u32>;
    if (page === 0) {
      const to = this.pages.addCell(directory, number);
      x = to;
    } else {
      const at = number % PAGE;
      x = oneOf(this.pages.pool.room, page * 64 + at);
    }
    aim<u32>(x, raw);
    this.logRecord(slot, number);
  }

  /** True if `dense` is the row of `file`. */
  covers(this: Pinned<LocalBuffer>, slot: u32, file: u32): boolean {
    "use inline";
    const half = this.half(slot);
    return half !== null && half.file === file;
  }

  /** True if `dense` is the row of `file` and `setWhole` has been called since it became that row. */
  hasWholeRow(this: Pinned<LocalBuffer>, slot: u32, file: u32): boolean {
    "use inline";
    const half = this.half(slot);
    return half !== null && half.file === file && half.publishedInRow !== PublishedInRow.Unknown;
  }

  /** True if `setWhole` was called with `hasSeeds`. */
  hasSeeds(this: Pinned<LocalBuffer>, slot: u32): boolean {
    "use inline";
    const half = this.half(slot);
    return half !== null && half.publishedInRow === PublishedInRow.Some;
  }

  /**
   * Returns the cell of `dense` for a node of `file`. Returns `null` if `dense` isn't the row of `file`, or if the
   * row isn't whole and the published part has to be checked. That's the case when the cell is 0, or when the task
   * sees commits, because a published entry may have appeared next to the task's own.
   */
  inRow(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32): u32 | null {
    "use inline";
    const half = this.half(slot);
    if (half === null) return null;
    if (half.file !== file) return null;
    const raw = index < half.dense.length ? half.dense.room[index] : 0;
    const isWhole = half.publishedInRow !== PublishedInRow.Unknown;
    return isWhole || (raw !== 0 && this.log === null) ? raw : null;
  }

  /**
   * Makes `dense` the row of `file`, which the task is visiting, and saves the previous file's row. `nodes` is the
   * range of the file's nodes among the nodes of all files. `count` is how many nodes `file` has.
   */
  cover(this: Pinned<LocalBuffer>, slot: u32, file: u32, nodes: [usize, usize], count: usize): void {
    "use cold";
    const half = this.halves[slot];
    const ordinal = this.ordinal;
    if (half.file === file) return;
    const halfRow = half.dense.all();
    half.dense.become(new Vec<u32>(0));
    // An empty row isn't saved, so it costs nothing. Later entries under that file's nodes go into pages.
    if (half.ordinal !== 0 && halfRow.length !== 0) half.saveRow(half.file, half.ordinal, halfRow);
    half.file = file;
    half.ordinal = ordinal;
    half.nodes = count >>> 0;
    half.publishedInRow = PublishedInRow.Unknown;
    if (half.hasEarlierRow(file, ordinal)) {
      // The task has visited the file before.
      const at = ordinal - 1;
      const old = half.earlier.room[at];
      half.earlier.room[at] = [NO_FILE, []];
      half.dense.become(vecOf(old[1]));
      return;
    }
    const row = half.dense;
    const first = nodes[0];
    this.pages.takeRange(half.directory.all(), nodes, (at, raw) => {
      const index = at - first;
      if (index >= row.length) half.growRow(index, this.rows);
      row.room[index] = raw;
    });
  }

  /**
   * Copies a node's published entry into `dense`. Returns the previous value, which is 0 unless the task sees
   * commits and stored its own entry before it saw this one.
   */
  seed(this: Pinned<LocalBuffer>, slot: u32, index: u32, raw: u32): u32 {
    "use inline";
    const result = this.halfMut(slot);
    if (index >= result.dense.length) result.growRow(index, this.rows);
    const old = result.dense.room[index];
    result.dense.room[index] = raw;
    return old;
  }

  /**
   * Call once `seed` has run for every node with a published entry that the task sees. From then on the row also
   * covers the published part. `hasSeeds` is true if there was such a node.
   */
  setWhole(this: Pinned<LocalBuffer>, slot: u32, hasSeeds: boolean): void {
    "use inline";
    const half = this.halfMut(slot);
    half.publishedInRow = hasSeeds ? PublishedInRow.Some : PublishedInRow.None;
  }

  /** Returns 0 if the task hasn't visited `file`. */
  ordinalOf(this: Pinned<LocalBuffer>, file: u32): u32 {
    "use inline";
    return file < this.ordinals.length ? this.ordinals.room[file] : 0;
  }

  /** Returns the task's entry for a node of `file`, wherever it's stored, or 0 if there is none. */
  nodeAnywhere(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32, at: usize | null): u32 {
    const half = this.half(slot);
    if (half === null) return 0;
    if (half.file === file) return index < half.dense.length ? half.dense.room[index] : 0;
    const ordinal = this.ordinalOf(file);
    if (half.hasEarlierRow(file, ordinal)) {
      const row = half.earlier.room[ordinal - 1][1];
      return index < row.length ? row[index] : 0;
    }
    return at !== null ? this.pages.get(half.directory.all(), at) : 0;
  }

  /** Returns the cell with the task's entry, or the cell where a new entry belongs. */
  cellAnywhere(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32, at: usize | null): Aim<u32> {
    const ordinal = this.ordinalOf(file);
    const half = this.halves[slot];
    if (half.file === file) {
      if (index >= half.dense.length) half.growRow(index, this.rows);
      return oneOf<u32>(half.dense.room, index);
    }
    if (half.hasEarlierRow(file, ordinal)) return half.cellOfEarlierRow(ordinal, index);
    if (at === null) {
      const ref = new Ref<u32>(this.files);
      const ordinal = ordinalOrNew(this.ordinals, ref, file);
      this.files = ref.value;
      half.saveRow(file, ordinal, []);
      return half.cellOfEarlierRow(ordinal, index);
    }
    const at2 = Math.trunc(Math.trunc(at / PAGE) / PAGE);
    const list = at2 < half.directory.length ? half.directory.room[at2] : 0;
    const page = list === 0 ? 0 : this.pages.pool.room[list * 64 + (Math.trunc(at / PAGE) % PAGE)];
    if (page === 0) {
      const to = this.pages.addCell(half.directory, at);
      return to;
    }
    const at3 = at % PAGE;
    return oneOf<u32>(this.pages.pool.room, page * 64 + at3);
  }

  /**
   * Saves the task's entry for a node that already has a published entry the task sees. Lookups never find it,
   * because the published entry wins. It's only saved for the commit, where it loses the race.
   */
  shadow(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32, raw: u32): void {
    "use cold";
    const word = nodeWord(file, index);
    this.halfMut(slot).sparse.replace(spreadWord(word), word, raw);
  }

  /** Returns what `shadow` saved for the node, or 0. */
  shadowed(this: Pinned<LocalBuffer>, slot: u32, file: u32, index: u32): u32 {
    "use inline";
    const half = this.half(slot);
    if (half !== null && !half.sparse.isEmpty()) return half.sparseCell(nodeWord(file, index));
    return 0;
  }
}

/** Returns the ordinal of `file` in `ordinals`, assigning the next one after `files` if it has none. */
function ordinalOrNew(ordinals: Pinned<Vec<u32>>, files: Ref<u32>, file: u32): u32 {
  "use inline";
  if (file >= ordinals.length) ordinals.resize(file + 1, 0);
  if (ordinals.room[file] === 0) {
    files.value = (files.value + 1) >>> 0;
    ordinals.room[file] = files.value;
  }
  return ordinals.room[file];
}

/** One task's entries for one `FileLocal` table. */
class FileLocalTable implements Value {
  constructor(
    /** One word per node of the task's file, 0 for empty. */
    readonly cells: Inline<Pinned<Vec<u64>>>,
    /** Words for the nodes of other files, keyed by `nodeWord`. */
    readonly sparse: Inline<Pinned<Hashed<u64, u64, typeof OfU644>>>,
  ) {}

  moved(): FileLocalTable {
    return new FileLocalTable(this.cells.moved(), this.sparse.moved());
  }

  become(this: Pinned<FileLocalTable>, other: FileLocalTable): void {
    this.cells.become(other.cells);
    this.sparse.become(other.sparse);
  }
}

/**
 * One task's entries for all `FileLocal` tables, indexed by slot. A field of the `Task`. A node of the task's file has
 * a word in a vector, indexed by its number. Every other key is hashed.
 */
export class FileLocalTables implements Value {
  constructor(
    /** The file the task is visiting, or `NO_FILE`. */
    public file: u32,
    readonly tables: Inline<Pinned<Records<FileLocalTable>>>,
  ) {}

  static new(): FileLocalTables {
    return new FileLocalTables(NO_FILE, new Records<FileLocalTable>());
  }

  /** Drops every entry. From now on, nodes of `file` are stored densely. */
  beginFile(this: Pinned<FileLocalTables>, file: u32): void {
    for (const table of this.tables.all()) {
      clearCells(table.cells);
      table.sparse.clear();
    }
    this.file = file;
  }

  /** Drops every entry. */
  clear(this: Pinned<FileLocalTables>): void {
    this.beginFile(NO_FILE);
  }

  tableMut(this: Pinned<FileLocalTables>, slot: u32): Pinned<FileLocalTable> {
    "use inline";
    if (slot >= this.tables.length) this.grow(slot);
    return this.tables.room[slot];
  }

  grow(this: Pinned<FileLocalTables>, slot: u32): void {
    "use cold";
    if (slot === 0xffffffff) unreachable();
    const x = slot + 1;
    const fileLocalTable = (): Pinned<FileLocalTable> => new FileLocalTable(new Vec<u64>(), Hashed.default(OfU644));
    this.tables.resizeWith(x, fileLocalTable);
  }

  /** Returns 0 if there's no entry. */
  cell(this: Pinned<FileLocalTables>, slot: u32, file: u32, index: u32): u64 {
    if (slot >= this.tables.length) return 0n;
    const table = this.tables.room[slot];
    if (file === this.file) return index < table.cells.length ? table.cells.room[index] : 0n;
    const word = nodeWord(file, index);
    return table.sparse.lookUp(spreadWord(word), word) ?? 0n;
  }

  /** Returns the cell's value afterwards: `raw`, or the existing value. */
  putIfEmpty(this: Pinned<FileLocalTables>, slot: u32, file: u32, index: u32, raw: u64): u64 {
    const isDense = file === this.file;
    const table = this.tableMut(slot);
    if (isDense) return putInIfEmpty_U64(table.cells, index, raw);
    const word = nodeWord(file, index);
    return table.sparse.insert(spreadWord(word), word, raw);
  }

  /** Overwrites the cell. */
  store(this: Pinned<FileLocalTables>, slot: u32, file: u32, index: u32, raw: u64): void {
    const isDense = file === this.file;
    const table = this.tableMut(slot);
    if (isDense) {
      if (index >= table.cells.length) table.cells.resize(index + 1, 0n);
      table.cells.room[index] = raw;
      return;
    }
    const word = nodeWord(file, index);
    table.sparse.replace(spreadWord(word), word, raw);
  }
}

export class ThrownVacancy implements Value {
  constructor(readonly error: Vacancy) {}
}
