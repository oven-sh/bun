"use on demand";
"use among threads";
import { type Aim, aim, aimed, oneOf } from "../../rust/pointers.ts";
import { Ordered, Relaxed, catchUp, int, u64 } from "dough";
import { Cells } from "../model/sema/util/memory.ts";
import type { CommitView } from "./check/commit.ts";
import type { Slot, Stored, Task } from "./check/task.ts";
import { LOCAL, type LocalBuffer, isLocalNumber } from "./local.ts";
import type { FileId, Sym } from "./program.ts";
import type { Packing } from "./table/packing.ts";
import type { Kind, OwnStore } from "./types.ts";

export function localNumber(id: u32): u32 | null {
  "use inline";
  return isLocalNumber(id) ? (id & ~LOCAL) >>> 0 : null;
}

/**
 * For each file, the start index of its nodes of one kind when the nodes of all files are
 * concatenated. The last entry is the end index.
 *
 * The second list is empty, or has each file's real node count. It differs for a file that gets no range in the
 * concatenation.
 */
export class Bases implements Value {
  constructor(
    readonly first: Lasting<u32[]>,
    readonly second: Lasting<u32[]>,
  ) {}

  /** Returns the bases for a table in which no file has a node. */
  static none(): Bases {
    return new Bases([0], []);
  }

  /** Returns the number of nodes in `file`. */
  countIn(file: FileId): usize {
    if (file < this.second.length) return this.second[file];
    const range = this.rangeOf(file);
    return Math.max(range[1] - range[0], 0);
  }

  total(): usize {
    return this.first[this.first.length - 1];
  }

  /**
   * Returns the node's index in the concatenation, or `null` if there's no such node. Callers
   * occasionally pass `NONE`.
   */
  at(file: FileId, index: u32): u32 | null {
    "use inline";
    // Reads the higher index first. If it's in bounds, so is the lower one, which then isn't
    // bounds-checked.
    const end = this.first[file + 1];
    const start = this.first[file];
    return index < (end - start) >>> 0 ? (start + index) >>> 0 : null;
  }

  /** Returns the range of `file`'s nodes in the concatenation. */
  rangeOf(file: FileId): [usize, usize] {
    "use inline";
    const end = this.first[file + 1];
    const start = this.first[file];
    return [start, end];
  }
}

/** The index of a value in an indirect table. With `LOCAL` set, it indexes the task-local part. */
export type Handle = u32;

// ───────────────────────────── Buffered ─────────────────────────────
//
// The default for a field of `Program`. A task stores into the table's task-local part (`Half`), which no other task
// sees. The table holds the shared part. Commits write to it (`Publish.storePrepared`), and so does `insert` where
// `Task.mayWriteImmediately` allows it. The slot is part of the table's type, so its task-local part is at a fixed
// offset from the task.
//
// `get`: a hit on a published entry is one load. The task-local part is searched only if the cell is
// empty. An id with `LOCAL` has no shared cell, so it's looked up in the dense task-local part.
// `lookUp`: the same where null is a value.
// `insert`: stores into the task-local part. It doesn't overwrite an existing entry, published or
// not, and returns the stored value, which `get` returns from then on.
// `rewrite`: replaces the task-local entry. A published entry is unchanged.
//
// A checker without a task runs while nothing commits, so its loads are relaxed. A task that sees commits
// (`Task.view`) reads the shared part while it's being written, so its loads are ordered, and:
// - A published entry can appear at any time. From then on `get` returns it, even if the task already has its own
//   entry.
// - An entry under a node or a symbol counts as absent, for `get` and for `insert`, if it was stored by a commit that
//   the task doesn't see in that file (`NodeTable.seen`). The task computes its own entry, which loses when it commits.
// - A value that's stored out of line goes to the shared `values` when it's inserted, unless the entry is bound. A
//   commit stores only the handle.
// - `insert` and `rewrite` of a table keyed by a record store into the shared part immediately where
//   `Task.mayWriteImmediately` allows it. `get` doesn't change. It reads the shared part, then the task-local part,
//   which has the entries that are bound or waiting for a commit.
// - What the task sees under the nodes of the file it's visiting doesn't change during the visit. It's copied into the
//   task-local part, which then answers without the shared part (`NodeTable.adopt`).

/** An entry of a task's `Log` that `Publish.prepareLogged` has looked up, with all that `Publish.storePrepared` needs. */
export class Prepared implements Value {
  constructor(
    /** In a table with one cell per key, the shared-part key. In a `ByKey`, the key's hash. */
    readonly key: u64,
    /** In a table with one cell per key, the packed value. In a `ByKey`, what `WindowedMap.push` returned. */
    readonly value: u32,
    /** The table's slot. */
    readonly slot: u32,
  ) {}
}

/**
 * The part of a buffered table's interface that commits use.
 *
 * A commit stores `task`'s entry under a key of its `Log` in the shared part, unless the entry is bound or the shared part
 * already has one. The task keeps its entry. That takes two calls, on the task's thread, with nothing in progress in the
 * task in between.
 */
export abstract class Publish {
  /** `number` is the slot, for the code that all tables share. */
  constructor(readonly number: u32) {}

  /**
   * Does everything that doesn't depend on the order of the commits, so the caller doesn't hold the commit mutex. It
   * looks up the entry, and it touches the memory that `storePrepared` writes to, so that the page faults and the
   * cache misses happen here. No lookup finds anything that it writes.
   *
   * Returns `null` if there's nothing to store. An entry in the shared part stays, so one that's there now is there
   * when the commit stores.
   */
  abstract prepareLogged(task: Task, key: u64): Prepared | null;

  /**
   * Stores the entry unless the shared part has one by now. Returns true if it was stored. Runs under the commit
   * mutex, while other tasks read the table. `commit` is the commit's number.
   */
  abstract storePrepared(prepared: Prepared, commit: u32): boolean;

  /** Frees the shared part. The table isn't used again. */
  abstract release(): void;

  /**
   * Returns a number that identifies the entry `task` has logged under `key`, and that's the same in every task that
   * stores an entry for the same thing. A published id and a node are already such numbers.
   */
  identityOfLogged(task: Task, key: u64): u64 {
    return key;
  }
}

/** Callers occasionally pass it as the index of a node. */
export const NO_NODE: u32 = 0xffffffff;

/**
 * Set in a cell of `NodeTable.stamps`, beside the commit's number, once a task other than the one that stored the entry has
 * found it. See `Program.countEntriesFound`.
 */
const FOUND: u32 = (1 << 31) >>> 0;

/** `stamps[at]`: of an entry that the task of `view` has found. */
function noteFoundUnder(view: Pinned<CommitView>, stamps: Lasting<u32[]>, at: u32): void {
  "use cold";
  const commit = stamps[at];
  if (commit !== 0 && (commit & FOUND) === 0 && !view.isOwn(commit) && (Relaxed.or(stamps, at, FOUND) & FOUND) === 0) view.noteFound();
}

/**
 * True if the row of `file`, which `task` is visiting, can answer for the published part too. It can if what the
 * task sees of the published part doesn't change while it visits the file.
 */
function hasAWholeRow(task: Task, file: FileId): boolean {
  "use inline";
  const view = task.getView();
  return view === null || view.isPinned(file);
}

/** A cell, or a part of one, for each node of one kind in the program. */
export abstract class NodeTable extends Publish {
  private readonly cells: Inline<Pinned<Cells<u32>>>;
  /**
   * For each key, the number of the commit that stored its entry (see `commit`). 0 or a missing cell
   * means that no commit has.
   */
  private readonly stamps: Inline<Pinned<Cells<u32>>>;
  /** `1 << keysPerCell` keys share a cell. */
  private readonly keysPerCell: u32;
  /** For one key's bits after they're shifted down. */
  private readonly mask: u32;

  constructor(
    number: u32,
    protected bases: Bases,
    private readonly bits: u32,
    /**
     * If true, entries that a task stores under a node of the file it's visiting never
     * leave the task. Used for results about expressions. Nearly all of those are computed by the task that checks the
     * file, which is the only one that looks up all of them. Another task only reaches an expression on the way to a
     * declaration's type. Its entries are shared, and the task that checks the file finds them.
     */
    private readonly keepsVisitedFileLocal: boolean,
  ) {
    super(number);
    this.keysPerCell = bits === 0 ? 0 : 6 - bits;
    this.mask = bits === 0 ? 0xffffffff : ((1 << bits) - 1) >>> 0;
    this.cells = Cells.new<u32>((bases.total() >>> this.keysPerCell) + 1);
    this.stamps = Cells.new<u32>(bases.total());
  }

  /** `Packing.isBound` of what `raw` stands for. */
  protected abstract isBound(raw: u32, own: Pinned<OwnStore>): boolean;

  /** False for an entry that means nothing to another task. */
  protected canBeShared(raw: u32): boolean {
    return true;
  }

  release(): void {
    this.bases = Bases.none();
    this.cells.become(Cells.new<u32>());
    this.stamps.become(Cells.new<u32>());
  }

  /** The bit offset of the key at `at`, in the concatenation of all keys, in its cell. */
  private shiftOf(at: u32): u32 {
    "use inline";
    return Math.imul(at & ((1 << this.keysPerCell) - 1), this.bits) & 31;
  }

  /** Returns the published entry of the key at `at`, or 0 if there is none. */
  private publishedAt(at: u32): u32 {
    "use inline";
    const cell = at >>> this.keysPerCell;
    const run = this.cells.run(cell);
    return run !== null ? ((Ordered.load(run.cells, cell & 63) >>> this.shiftOf(at)) & this.mask) >>> 0 : 0;
  }

  /** `publishedAt`, limited to what `task` sees. `file` is the key's file. */
  private seenAt(task: Task, file: FileId, at: u32): u32 {
    const view = task.getView();
    if (view === null) return this.publishedAt(at);
    // `snapshotOf` runs before the load, because a miss counts as a look at the file too.
    const snapshot = view.snapshotOf(file);
    const raw = this.publishedAt(at);
    if (raw === 0) return 0;
    catchUp();
    const stamps = this.stamps.run(at);
    const markedCommit = stamps !== null ? stamps.cells[at & 63] : 0;
    const commit = (markedCommit & ~FOUND) >>> 0;
    if (commit > snapshot || view.hides(file, commit)) return 0;
    if (view.countsFound && markedCommit === commit && stamps !== null) noteFoundUnder(view, stamps.cells, at & 63);
    return raw;
  }

  /**
   * Returns the number of the commit that stored the entry of the node, or `null` if nothing is published there.
   * Call it only while no commit is storing.
   */
  protected commitAt(file: FileId, index: u32): u32 | null {
    const at = this.bases.at(file, index);
    if (at === null || this.publishedAt(at) === 0) return null;
    catchUp();
    const stamps = this.stamps.run(at);
    return stamps !== null ? (stamps.cells[at & 63] & ~FOUND) >>> 0 : 0;
  }

  /** For when `LocalBuffer.inRow` returns `null`. A node that `Bases` doesn't count has no cell. */
  protected outsideTheRow(task: Task, file: FileId, index: u32): u32 {
    "use noinline";
    const buffer = task.getBuffer();
    if (file === buffer.file && hasAWholeRow(task, file)) {
      this.adopt(task, buffer, file);
      return buffer.inRow(this.number, file, index) ?? 0;
    }
    const at = this.bases.at(file, index);
    const seen = at !== null ? this.seenAt(task, file, at) : 0;
    return seen !== 0 ? seen : buffer.nodeAnywhere(this.number, file, index, at);
  }

  /**
   * Called when the task, which is visiting `file`, first reads or writes this table for that file. From now on the
   * row belongs to `file` and holds the published entries that the task sees.
   */
  private adopt(task: Task, buffer: Pinned<LocalBuffer>, file: FileId): void {
    "use cold";
    const slot = this.number;
    const nodes = this.bases.rangeOf(file);
    buffer.cover(slot, file, nodes, this.bases.countIn(file));
    if (!hasAWholeRow(task, file)) return;
    let hasSeeds: boolean = false;
    const [start, end] = nodes;
    const perCell = 1 << this.keysPerCell;
    // Most nodes have nothing published, so the empty cells are skipped before asking what the task sees.
    for (let cell = start >>> this.keysPerCell; cell * perCell < end; cell++) {
      const run = this.cells.run(cell);
      if (run === null) {
        cell |= 63;
        continue;
      }
      if (Ordered.load(run.cells, cell & 63) === 0) continue;
      for (let at = Math.max(cell * perCell, start); at < Math.min((cell + 1) * perCell, end); at++) {
        const raw = this.seenAt(task, file, at >>> 0);
        if (raw === 0) continue;
        hasSeeds = true;
        const index = (at - start) >>> 0;
        const own = buffer.seed(slot, index, raw);
        if (own !== 0 && own !== raw) buffer.shadow(slot, file, index, own);
      }
    }
    buffer.setWhole(slot, hasSeeds);
  }

  /** `insert` of a packed value, or `rewrite` if `replaces` is set. Returns what `get` returns from now on. */
  protected put(task: Task, file: FileId, index: u32, raw: u32, replaces: boolean): u32 {
    "use noinline";
    if (index === NO_NODE) return raw;
    const buffer = task.getBuffer();
    const slot = this.number;
    if (file === buffer.file && !(hasAWholeRow(task, file) ? buffer.hasWholeRow(slot, file) : buffer.covers(slot, file)))
      this.adopt(task, buffer, file);
    let current: u32 = 0;
    let cell: Aim<u32> | null = null;
    // Everything in a whole row is the task's own, unless something is published for a node of the file.
    if (buffer.hasWholeRow(slot, file) && !buffer.hasSeeds(slot)) {
      const half = buffer.halfMut(slot);
      if (index >= half.dense.length) half.growRow(index, buffer.rows);
      cell = oneOf<u32>(half.dense.room, index);
    } else {
      const at = this.bases.at(file, index);
      if (at !== null) current = this.seenAt(task, file, at);
      if (current === 0) cell = buffer.cellAnywhere(slot, file, index, at);
    }
    let isStored: boolean = true;
    if (cell !== null) {
      isStored = replaces || aimed<u32>(cell) === 0;
      if (isStored) aim<u32>(cell, raw);
      current = aimed<u32>(cell);
    } else {
      if (!replaces) return current;
      buffer.shadow(slot, file, index, raw);
    }
    if (this.keepsVisitedFileLocal && file === buffer.file) return current;
    if (isStored) buffer.logNode(slot, file, index);
    // The entry waits in the task-local part for a commit, unless `Bases` doesn't count the node. Nothing is ever
    // published under such a node, so no other task could find the entry.
    if (task.writesImmediately() && this.bases.at(file, index) !== null) task.holdBack();
    return current;
  }

  prepareLogged(task: Task, key: u64): Prepared | null {
    const buffer = task.getBuffer();
    const file = int(key >> 32n);
    const index = int(key & 0xffffffffn);
    const at = this.bases.at(file, index);
    const shadowed = buffer.shadowed(this.number, file, index);
    const raw = shadowed !== 0 ? shadowed : buffer.nodeAnywhere(this.number, file, index, at);
    if (raw === 0 || at === null || !this.canBeShared(raw)) return null;
    if (task.own.hasUnimportedFiles() && (task.own.isFileBound(file) || this.isBound(raw, task.own))) return null;
    const cell = at >>> this.keysPerCell;
    if (((this.cells.runOrNew(cell, 0).cells[cell & 63] >>> this.shiftOf(at)) & this.mask) !== 0) return null;
    this.stamps.runOrNew(at, 0);
    return new Prepared(u64(at), raw, this.number);
  }

  /** Only commits write to the table, one at a time. The commit number is stored before the entry. */
  storePrepared(prepared: Prepared, commit: u32): boolean {
    const at = int(prepared.key & 0xffffffffn);
    const cell = at >>> this.keysPerCell;
    const shift = this.shiftOf(at);
    const run = this.cells.runOrNew(cell, 0);
    const stored = run.cells[cell & 63];
    if (((stored >>> shift) & this.mask) !== 0) return false;
    this.stamps.runOrNew(at, 0).cells[at & 63] = commit;
    Relaxed.store(run.cells, cell & 63, (stored | (prepared.value << shift)) >>> 0);
    return true;
  }
}

/** A value for each node of one kind in the program. */
export class ByNode<I extends number, V, P extends Packing<V>, S extends Exact<Slot>> extends NodeTable {
  private constructor(
    private readonly slot: S,
    nodes: Bases,
    private readonly packing: P,
    keepsVisitedFileLocal: boolean,
  ) {
    super(slot, nodes, packing.BITS, keepsVisitedFileLocal);
  }

  static new<I extends number, V, P extends Packing<V>, S extends Exact<Slot>>(slot: S, nodes: Bases, packing: P): ByNode<I, V, P, S> {
    return new ByNode<I, V, P, S>(slot, nodes, packing, false);
  }

  /** See `NodeTable.keepsVisitedFileLocal`. */
  static ofExpressions<I extends number, V, P extends Packing<V>, S extends Exact<Slot>>(
    slot: S,
    exprs: Bases,
    packing: P,
  ): ByNode<I, V, P, S> {
    return new ByNode<I, V, P, S>(slot, exprs, packing, true);
  }

  protected isBound(raw: u32, own: Pinned<OwnStore>): boolean {
    return this.packing.isBound(this.packing.unpack(raw), own);
  }

  get(task: Task, key: [FileId, I]): V | null {
    const raw = task.getBuffer().inRow(this.slot, key[0], key[1]) ?? this.outsideTheRow(task, key[0], key[1]);
    return raw !== 0 ? this.packing.unpack(raw) : null;
  }

  lookUp(task: Task, key: [FileId, I]): V | undefined {
    const raw = task.getBuffer().inRow(this.slot, key[0], key[1]) ?? this.outsideTheRow(task, key[0], key[1]);
    return raw !== 0 ? this.packing.unpack(raw) : undefined;
  }

  insert(task: Task, key: [FileId, I], value: V, stored: Stored): V {
    "use inline";
    return this.packing.unpack(this.put(task, key[0], key[1], this.packing.pack(value), false));
  }

  rewrite(task: Task, key: [FileId, I], value: V, stored: Stored): V {
    "use inline";
    this.put(task, key[0], key[1], this.packing.pack(value), true);
    return value;
  }

  commitOf(key: [FileId, I]): u32 | null {
    return this.commitAt(key[0], key[1]);
  }
}

/** A value for each symbol in the program. */
export class BySymbol<V, P extends Packing<V>, S extends Exact<Slot>> extends NodeTable {
  private constructor(
    private readonly slot: S,
    symbols: Bases,
    private readonly packing: P,
  ) {
    super(slot, symbols, packing.BITS, false);
  }

  static new<V, P extends Packing<V>, S extends Exact<Slot>>(slot: S, symbols: Bases, packing: P): BySymbol<V, P, S> {
    return new BySymbol<V, P, S>(slot, symbols, packing);
  }

  protected isBound(raw: u32, own: Pinned<OwnStore>): boolean {
    return this.packing.isBound(this.packing.unpack(raw), own);
  }

  get(task: Task, key: Sym): V | null {
    const raw = task.getBuffer().inRow(this.slot, key.file, key.id) ?? this.outsideTheRow(task, key.file, key.id);
    return raw !== 0 ? this.packing.unpack(raw) : null;
  }

  insert(task: Task, key: Sym, value: V, stored: Stored): V {
    "use inline";
    return this.packing.unpack(this.put(task, key.file, key.id, this.packing.pack(value), false));
  }

  rewrite(task: Task, key: Sym, value: V, stored: Stored): V {
    "use inline";
    this.put(task, key.file, key.id, this.packing.pack(value), true);
    return value;
  }

  commitOf(key: Sym): u32 | null {
    return this.commitAt(key.file, key.id);
  }
}

/** A cell for each id of a kind that's numbered in creation order. */
export abstract class IdTable extends Publish {
  private readonly cells: Inline<Pinned<Cells<u32>>> = Cells.new<u32>();

  constructor(
    number: u32,
    private readonly keys: Kind,
  ) {
    super(number);
  }

  /** `Packing.isBound` of what `raw` stands for. */
  protected abstract isBound(raw: u32, own: Pinned<OwnStore>): boolean;

  /** False for an entry that means nothing to another task. */
  protected canBeShared(raw: u32): boolean {
    return true;
  }

  release(): void {
    this.cells.become(Cells.new<u32>());
  }

  /** Returns the published entry of `id`, or 0 if there is none. */
  private published(id: u32): u32 {
    "use inline";
    catchUp();
    const run = this.cells.run(id);
    return run !== null ? Ordered.load(run.cells, id & 63) : 0;
  }

  protected raw(task: Task, slot: u32, key: u32): u32 {
    "use inline";
    if (isLocalNumber(key)) return task.getBuffer().ownId(slot, (key & ~LOCAL) >>> 0);
    const published = this.published(key);
    return published !== 0 ? published : task.getBuffer().publishedId(slot, key);
  }

  /**
   * True if an entry under `key` that may be written immediately stays in the task anyway and is freed with it.
   *
   * Nine out of ten entries are never read by another task, and they're most of what a check holds at its end. A record
   * made from a file's syntax is looked up by the task that visits the file, and rarely by another. So that task doesn't
   * share its entries about such a record. Another task that needs one recomputes it and shares it, because it hasn't
   * visited the file.
   *
   * An entry that may be written immediately is a function of its key, and nothing it depends on is waiting for a
   * commit. So no other task is affected by not finding it, and it isn't a `Task.holdBack`.
   */
  protected staysInTask(task: Task, key: u32): boolean {
    "use inline";
    return task.own.isOfVisitedFile(this.keys, key);
  }

  /**
   * True if an entry with a published key can be written immediately, provided its table and its `Stored`
   * allow it. That requires a task that writes immediately at all and a value that isn't bound. If such an entry goes to
   * the task-local part anyway, that's a `Task.holdBack`.
   */
  private isForAllTasks(task: Task, raw: u32): boolean {
    "use inline";
    return task.writesImmediately() && !(task.own.hasUnimportedFiles() && this.isBound(raw, task.own));
  }

  /** `insert` into the task-local part. */
  protected insertInTask(task: Task, key: u32, raw: u32): u32 {
    if (isLocalNumber(key)) return task.getBuffer().putOwnIdIfEmpty(this.number, (key & ~LOCAL) >>> 0, raw);
    const published = this.published(key);
    return published !== 0 ? published : task.getBuffer().putPublishedIdIfEmpty(this.number, key, raw);
  }

  /** `insertInTask` for an entry under a published id that `staysInTask`. */
  protected insertForThisTask(task: Task, key: u32, raw: u32): u32 {
    const published = this.published(key);
    return published !== 0 ? published : task.getBuffer().putUnloggedIfEmpty(this.number, key, raw);
  }

  /**
   * Stores `raw` in the shared cell of the published id `key`, unless the key already has an entry there or in
   * the task-local part. Returns the key's entry afterwards.
   */
  private putImmediately(task: Task, key: u32, raw: u32): u32 {
    const own = task.getBuffer().publishedId(this.number, key);
    if (own !== 0 && this.published(key) === 0) return own;
    return this.cells.putIfEmpty(key, raw);
  }

  protected insertRaw(task: Task, key: u32, raw: u32, stored: Stored, mayStayInTask: boolean): u32 {
    if (!isLocalNumber(key) && this.isForAllTasks(task, raw)) {
      if (task.mayWriteImmediately(this.number, stored)) {
        if (mayStayInTask && this.staysInTask(task, key)) return this.insertForThisTask(task, key, raw);
        return this.putImmediately(task, key, raw);
      }
      task.holdBack();
    }
    return this.insertInTask(task, key, raw);
  }

  protected rewriteRaw(task: Task, key: u32, raw: u32, stored: Stored): void {
    const buffer = task.getBuffer();
    if (isLocalNumber(key)) {
      buffer.storeOwnId(this.number, (key & ~LOCAL) >>> 0, raw);
      return;
    }
    if (this.isForAllTasks(task, raw)) {
      if (task.mayWriteImmediately(this.number, stored) && buffer.publishedId(this.number, key) === 0) {
        if (this.staysInTask(task, key)) this.insertForThisTask(task, key, raw);
        else this.putImmediately(task, key, raw);
        return;
      }
      task.holdBack();
    }
    buffer.storePublishedId(this.number, key, raw);
  }

  /** `key` is a published id, which is never bound. */
  prepareLogged(task: Task, key: u64): Prepared | null {
    const id = int(key & 0xffffffffn);
    const raw = task.getBuffer().publishedId(this.number, id);
    if (raw === 0 || !this.canBeShared(raw) || (task.own.hasUnimportedFiles() && this.isBound(raw, task.own))) return null;
    return this.cells.runOrNew(id, 0).cells[id & 63] === 0 ? new Prepared(u64(id), raw, this.number) : null;
  }

  /**
   * Other tasks may write to the table immediately at the same time. An entry under a record is visible to every
   * task as soon as it's stored.
   */
  storePrepared(prepared: Prepared, commit: u32): boolean {
    const id = int(prepared.key & 0xffffffffn);
    return this.cells.runOrNew(id, 0).cells[id & 63] === 0 && this.cells.putIfEmpty(id, prepared.value) === prepared.value;
  }
}

/** A value for each id of a kind that's numbered in creation order. */
export class ById<I extends number, V, P extends Packing<V>, S extends Exact<Slot>> extends IdTable {
  private constructor(
    private readonly slot: S,
    keys: Kind,
    private readonly packing: P,
  ) {
    super(slot, keys);
  }

  static new<I extends number, V, P extends Packing<V>, S extends Exact<Slot>>(slot: S, keys: Kind, packing: P): ById<I, V, P, S> {
    return new ById<I, V, P, S>(slot, keys, packing);
  }

  protected isBound(raw: u32, own: Pinned<OwnStore>): boolean {
    return this.packing.isBound(this.packing.unpack(raw), own);
  }

  get(task: Task, key: I): V | null {
    const raw = this.raw(task, this.slot, key);
    return raw !== 0 ? this.packing.unpack(raw) : null;
  }

  lookUp(task: Task, key: I): V | undefined {
    const raw = this.raw(task, this.slot, key);
    return raw !== 0 ? this.packing.unpack(raw) : undefined;
  }

  insert(task: Task, key: I, value: V, stored: Stored): V {
    "use inline";
    return this.packing.unpack(this.insertRaw(task, key, this.packing.pack(value), stored, true));
  }

  /**
   * `insert` for an entry that isn't a function of only its key, so another task might compute a different value. It
   * never `staysInTask`.
   */
  insertForEveryTask(task: Task, key: I, value: V, stored: Stored): V {
    "use inline";
    return this.packing.unpack(this.insertRaw(task, key, this.packing.pack(value), stored, false));
  }

  /**
   * An entry that was written immediately is published, so this doesn't change it. Code that stores an entry it will
   * replace later must store it with `Stored.heldBack`.
   */
  rewrite(task: Task, key: I, value: V, stored: Stored): V {
    "use inline";
    this.rewriteRaw(task, key, this.packing.pack(value), stored);
    return value;
  }
}
