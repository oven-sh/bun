"use on demand";
"use among threads";
import { int } from "dough";
import { ThrownU64 } from "../../common/records.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import type { Slot, Stored, Task } from "../check/task.ts";
import type { Vacancy } from "../local.ts";
import { Prepared, Publish } from "../table.ts";
import type { OwnStore } from "../types.ts";
import { type UtilWindow, WindowedMap, spreadHash, spreadInWindow } from "../util.ts";

type KeyOfTable<K> = {
  eq(key: K, other: K): boolean;
  clone(key: K): K;
  hash(key: K, state: Pinned<FxHasher>): void;
  window(key: K): UtilWindow;
  /** True if it has a task-local id in it. */
  isLocal(key: K): boolean;
  /** See `Follow.isBound`. */
  isBound(key: K, own: Pinned<OwnStore>): boolean;
  /** See `Follow.isOfVisitedFile`. */
  isOfVisitedFile(key: K, own: Pinned<OwnStore>): boolean;
};

/** See `Packing.isBound`. */
type ValueOfTable<V> = { isBound(value: V, own: Pinned<OwnStore>): boolean };

/** A memo table for keys that are more than a single id. Every `spread` is `spreadInWindow(key)`. */
export class ByKey<K, V, OfK extends KeyOfTable<K>, OfV extends ValueOfTable<V>, S extends Exact<Slot>> extends Publish {
  private published: WindowedMap<K, V, OfK>;

  private constructor(
    private readonly slot: S,
    private readonly ofK: OfK,
    private readonly ofV: OfV,
  ) {
    super(slot);
    this.published = new WindowedMap<K, V, OfK>(ofK);
  }

  static new<K, V, OfK extends KeyOfTable<K>, OfV extends ValueOfTable<V>, S extends Exact<Slot>>(
    slot: S,
    ofK: OfK,
    ofV: OfV,
  ): ByKey<K, V, OfK, OfV, S> {
    return new ByKey<K, V, OfK, OfV, S>(slot, ofK, ofV);
  }

  release(): void {
    this.published = new WindowedMap<K, V, OfK>(this.ofK);
  }

  private spreadOf(key: K): u64 {
    "use inline";
    return spreadInWindow<K>(key, this.ofK.window, this.ofK.hash);
  }

  private isBound(key: K, value: V, own: Pinned<OwnStore>): boolean {
    "use inline";
    return this.ofK.isBound(key, own) || (own.hasUnimportedFiles() && this.ofV.isBound(value, own));
  }

  private shared(spread: u64, key: K): V | undefined {
    "use inline";
    return this.ofK.isLocal(key) ? undefined : this.published.lookUp(spread, key);
  }

  private find(task: Task, spread: u64, key: K): V | undefined {
    "use inline";
    const shared = this.shared(spread, key);
    if (shared !== undefined) return shared;
    const own = task.getBuffer().hashed<K, V, OfK>(this.slot);
    return own !== null ? own.lookUp(spread, key) : undefined;
  }

  /**
   * Stores immediately if possible, otherwise in the task-local part. An existing task-local entry is replaced if
   * `replaces` is set, and stays otherwise. Returns the key's entry afterwards.
   */
  private put(task: Task, spread: u64, key: K, value: V, stored: Stored, replaces: boolean): V {
    const buffer = task.getBuffer();
    let isCommitted: boolean = true;
    let vacancy: Vacancy | null = null;
    if (task.writesImmediately() && !this.isBound(key, value, task.own)) {
      const own = buffer.hashed<K, V, OfK>(this.slot);
      const mayWrite = task.mayWriteImmediately(this.slot, stored);
      if (mayWrite && own !== null) vacancy = own.vacancyFor(spread, key);
      // If the task already has a deferred entry under the key, it keeps using that one.
      if (!mayWrite || (own !== null && vacancy === null)) {
        task.holdBack();
      } else if (this.ofK.isOfVisitedFile(key, task.own)) {
        // See `IdTable.staysInTask`.
        isCommitted = false;
      } else {
        if (this.published.addIfAbsent(spread, key, value)) return value;
        const first = this.published.lookUp(spread, key);
        if (first !== undefined) return first;
      }
    }
    const own = buffer.hashedOrNew<K, V, OfK>(this.slot, this.ofK);
    const newIndex = own.len();
    let current: V = value;
    if (vacancy !== null) own.add(vacancy, spread, key, value);
    else if (replaces) own.replace(spread, key, value);
    else current = own.insert(spread, key, value);
    // An existing entry is already logged, and a commit stores whatever value it has at that point.
    if (isCommitted && !this.ofK.isLocal(key) && own.len() !== newIndex) buffer.logRecord(this.slot, newIndex);
    return current;
  }

  lookUp(task: Task, key: K): V | undefined {
    return this.find(task, this.spreadOf(key), key);
  }

  get(task: Task, key: K): V | null {
    return this.find(task, this.spreadOf(key), key) ?? null;
  }

  insert(task: Task, key: K, value: V, stored: Stored): V {
    const spread = this.spreadOf(key);
    const shared = this.shared(spread, key);
    return shared !== undefined ? shared : this.put(task, spread, key, value, stored, false);
  }

  /**
   * An entry that was written immediately is published, so this doesn't change it. Code that stores an entry it will
   * replace later must store it with `Stored.heldBack`.
   */
  rewrite(task: Task, key: K, value: V, stored: Stored): void {
    const spread = this.spreadOf(key);
    if (this.shared(spread, key) === undefined) this.put(task, spread, key, value, stored, true);
  }

  /** `get`, but a miss returns `key`'s hash, for `insertAbsent` and `rewriteAbsent`. */
  getOrHash(task: Task, key: K): V | ThrownU64 {
    const spread = this.spreadOf(key);
    const found = this.find(task, spread, key);
    return found !== undefined ? found : new ThrownU64(spread);
  }

  /**
   * `insert` for a key for which `getOrHash` returned `spread` in this task. If a commit has
   * stored an entry in the meantime, `get` returns that one from now on.
   */
  insertAbsent(task: Task, spread: u64, key: K, value: V, stored: Stored): V {
    return this.put(task, spread, key, value, stored, false);
  }

  /** `rewrite` for a key for which `getOrHash` returned `spread` in this task. */
  rewriteAbsent(task: Task, spread: u64, key: K, value: V, stored: Stored): void {
    this.put(task, spread, key, value, stored, true);
  }

  private logged(task: Task, index: u64): [K, V] | null {
    const own = task.getBuffer().hashed<K, V, OfK>(this.slot);
    return own !== null ? own.entry(int(index & 0xffffffffn)) : null;
  }

  /** `index` is the entry's index in the task's `Hashed`. */
  prepareLogged(task: Task, index: u64): Prepared | null {
    const entry = this.logged(task, index);
    if (entry === null) return null;
    const [key, value] = entry;
    if (this.isBound(key, value, task.own)) return null;
    const spread = this.spreadOf(key);
    if (this.published.lookUp(spread, key) !== undefined) return null;
    return new Prepared(spread, this.published.push(spread, key, value), this.slot);
  }

  storePrepared(prepared: Prepared, commit: u32): boolean {
    return this.published.addPushedIfAbsent(prepared.key, prepared.value);
  }

  /**
   * `index` is meaningless to another task. Only keys without task-local ids are logged, so the hash is the same in
   * every task.
   */
  identityOfLogged(task: Task, index: u64): u64 {
    const entry = this.logged(task, index);
    return entry !== null ? spreadHash<K>(entry[0], this.ofK.hash) : index;
  }
}
