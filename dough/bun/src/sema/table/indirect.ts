"use on demand";
"use among threads";
import type { Slot, Stored, Task } from "../check/task.ts";
import { LOCAL, isLocalNumber } from "../local.ts";
import type { FileId, Sym } from "../program.ts";
import { type Bases, type Handle, IdTable, NodeTable } from "../table.ts";
import type { Kind, OwnStore } from "../types.ts";
import { AppendVec } from "../util/memory.ts";

/** See `Follow.isBound`. Only asked if `own.hasUnimportedFiles()`. */
type IsBound<T> = (value: T, own: Pinned<OwnStore>) => boolean;

/** The values of a table whose cells hold handles. */
class Values<T> implements Value {
  private readonly shared: Inline<Pinned<AppendVec<T>>> = AppendVec.new<T, 10>(10);

  constructor(private readonly isBoundToUnimportedFile: IsBound<T>) {}

  release(this: Pinned<Values<T>>): void {
    this.shared.become(AppendVec.new<T, 10>(10));
  }

  /** A task-local handle is valid only until the task ends. */
  at(this: Pinned<Values<T>>, task: Task, slot: u32, handle: Handle): T {
    "use inline";
    if (!isLocalNumber(handle)) return this.shared.get(handle);
    return task.getBuffer().list<T>(slot).room[(handle & ~LOCAL) >>> 0];
  }

  /** True if only the key can keep a new entry from going to the shared values. */
  isForAll(this: Pinned<Values<T>>, task: Task, value: T): boolean {
    "use inline";
    return task.sharesWhatItStores() && !(task.own.hasUnimportedFiles() && this.isBoundToUnimportedFile(value, task.own));
  }

  /** A value whose handle is never committed, or loses a race, stays until the program is freed. */
  share(this: Pinned<Values<T>>, value: T): Handle {
    return this.shared.push(value);
  }

  storeInTask(this: Pinned<Values<T>>, task: Task, slot: u32, value: T): Handle {
    const list = task.getBuffer().listOrNew<T>(slot);
    list.push(value);
    return ((list.length - 1) | LOCAL) >>> 0;
  }
}

/** A value too large for a cell, for some of the nodes of one kind. It's stored out of line. */
abstract class IndirectNodeTable<T> extends NodeTable {
  protected readonly values: Inline<Pinned<Values<T>>>;

  constructor(number: u32, nodes: Bases, isBound: IsBound<T>) {
    super(number, nodes, 0, false);
    this.values = new Values<T>(isBound);
  }

  protected isBound(raw: u32, own: Pinned<OwnStore>): boolean {
    return false;
  }

  /** A value whose handle has `LOCAL` is bound. */
  protected canBeShared(raw: u32): boolean {
    return !isLocalNumber((raw - 1) >>> 0);
  }

  release(): void {
    super.release();
    this.values.release();
  }

  protected insertAt(task: Task, file: FileId, index: u32, value: T): T {
    const slot = this.number;
    let raw = task.getBuffer().inRow(slot, file, index) ?? this.outsideTheRow(task, file, index);
    if (raw === 0) {
      const isShared = this.bases.at(file, index) !== null && this.values.isForAll(task, value);
      const handle = isShared ? this.values.share(value) : this.values.storeInTask(task, slot, value);
      raw = this.put(task, file, index, (handle + 1) >>> 0, false);
    }
    return this.values.at(task, slot, (raw - 1) >>> 0);
  }
}

export class ByNodeIndirect<I extends number, T, S extends Exact<Slot>> extends IndirectNodeTable<T> {
  private constructor(
    private readonly slot: S,
    nodes: Bases,
    isBound: IsBound<T>,
  ) {
    super(slot, nodes, isBound);
  }

  static new<I extends number, T, S extends Exact<Slot>>(slot: S, nodes: Bases, isBound: IsBound<T>): ByNodeIndirect<I, T, S> {
    return new ByNodeIndirect<I, T, S>(slot, nodes, isBound);
  }

  get(task: Task, key: [FileId, I]): T | null {
    const raw = task.getBuffer().inRow(this.slot, key[0], key[1]) ?? this.outsideTheRow(task, key[0], key[1]);
    return raw !== 0 ? this.values.at(task, this.slot, (raw - 1) >>> 0) : null;
  }

  lookUp(task: Task, key: [FileId, I]): T | undefined {
    const raw = task.getBuffer().inRow(this.slot, key[0], key[1]) ?? this.outsideTheRow(task, key[0], key[1]);
    return raw !== 0 ? this.values.at(task, this.slot, (raw - 1) >>> 0) : undefined;
  }

  insert(task: Task, key: [FileId, I], value: T, stored: Stored): T {
    "use inline";
    return this.insertAt(task, key[0], key[1], value);
  }
}

export class BySymbolIndirect<T, S extends Exact<Slot>> extends IndirectNodeTable<T> {
  private constructor(
    private readonly slot: S,
    symbols: Bases,
    isBound: IsBound<T>,
  ) {
    super(slot, symbols, isBound);
  }

  static new<T, S extends Exact<Slot>>(slot: S, symbols: Bases, isBound: IsBound<T>): BySymbolIndirect<T, S> {
    return new BySymbolIndirect<T, S>(slot, symbols, isBound);
  }

  get(task: Task, key: Sym): T | null {
    const raw = task.getBuffer().inRow(this.slot, key.file, key.id) ?? this.outsideTheRow(task, key.file, key.id);
    return raw !== 0 ? this.values.at(task, this.slot, (raw - 1) >>> 0) : null;
  }

  insert(task: Task, key: Sym, value: T, stored: Stored): T {
    "use inline";
    return this.insertAt(task, key.file, key.id, value);
  }

  commitOf(key: Sym): u32 | null {
    return this.commitAt(key.file, key.id);
  }
}

/** A value too large for a cell, for some of the ids of a kind that's numbered in creation order. */
export class ByIdIndirect<I extends number, T, S extends Exact<Slot>> extends IdTable {
  private readonly values: Inline<Pinned<Values<T>>>;

  private constructor(
    private readonly slot: S,
    keys: Kind,
    isBound: IsBound<T>,
    /**
     * The handle of another table that a value holds. A value whose handle is task-local stays in the task. The other
     * table must have a lower slot.
     */
    private readonly heldHandle: ((value: T) => Handle) | null,
  ) {
    super(slot, keys);
    this.values = new Values<T>(isBound);
  }

  static new<I extends number, T, S extends Exact<Slot>>(
    slot: S,
    keys: Kind,
    isBound: IsBound<T>,
    heldHandle: ((value: T) => Handle) | null = null,
  ): ByIdIndirect<I, T, S> {
    return new ByIdIndirect<I, T, S>(slot, keys, isBound, heldHandle);
  }

  protected isBound(raw: u32, own: Pinned<OwnStore>): boolean {
    return false;
  }

  /** A value whose handle has `LOCAL` is bound. */
  protected canBeShared(raw: u32): boolean {
    return !isLocalNumber((raw - 1) >>> 0);
  }

  release(): void {
    super.release();
    this.values.release();
  }

  get(task: Task, key: I): T | null {
    const raw = this.raw(task, this.slot, key);
    return raw !== 0 ? this.values.at(task, this.slot, (raw - 1) >>> 0) : null;
  }

  lookUp(task: Task, key: I): T | undefined {
    const raw = this.raw(task, this.slot, key);
    return raw !== 0 ? this.values.at(task, this.slot, (raw - 1) >>> 0) : undefined;
  }

  handle(task: Task, key: I): Handle | null {
    const raw = this.raw(task, this.slot, key);
    return raw !== 0 ? (raw - 1) >>> 0 : null;
  }

  at(task: Task, handle: Handle): T {
    return this.values.at(task, this.slot, handle);
  }

  insertRef(task: Task, key: I, value: T, stored: Stored): [Handle, T] {
    const known = this.raw(task, this.slot, key);
    const handle = ((known !== 0 ? known : this.insertAbsent(task, key, value, stored)) - 1) >>> 0;
    return [handle, this.values.at(task, this.slot, handle)];
  }

  insert(task: Task, key: I, value: T, stored: Stored): T {
    return this.insertRef(task, key, value, stored)[1];
  }

  /** For a key that the task has just looked up and not found. Returns what the cell holds afterwards. */
  private insertAbsent(task: Task, key: u32, value: T, stored: Stored): u32 {
    const slot = this.number;
    const isForAll = !isLocalNumber(key) && this.values.isForAll(task, value);
    if (isForAll && task.mayWriteImmediately(slot, stored) && this.staysInTask(task, key))
      return this.insertForThisTask(task, key, (this.values.storeInTask(task, slot, value) + 1) >>> 0);
    // A handle with `LOCAL` is meaningless to another task.
    const holdsOwn = this.heldHandle !== null && isLocalNumber(this.heldHandle(value));
    if (!isForAll || holdsOwn) {
      if (isForAll) task.holdBack();
      return this.insertInTask(task, key, (this.values.storeInTask(task, slot, value) + 1) >>> 0);
    }
    return this.insertRaw(task, key, (this.values.share(value) + 1) >>> 0, stored, false);
  }
}
