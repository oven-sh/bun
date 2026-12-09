"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { divCeil, nextPowerOfTwo, saturatingMulU64, saturatingSubU64 } from "../../../rust/integers.ts";
import { ThrownUsize, at2, with2 } from "../../../rust/lists.ts";
import { Records, partitionOfRecords } from "../../../rust/records.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { Vec, filled, isSameList, pinned, roomy, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { Ordered, Relaxed, bitOf, copyOver, int, subarray, u64, wrapU64 } from "dough";
import { reportsSemanticErrors, returnTypeOfFn, typeOfExpr, typeOfLiteralProp, typeOfPat, typeOfSymbol } from "../../ahead.ts";
import { atomicU32Default, vecCycleCommitDefault } from "../../common/answers.ts";
import { OfTypesTypeIdAndMapperId, OfU32 } from "../../common/manuals.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import type { Duration } from "../../model/core/time.ts";
import { fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { takeRanOutOfStack } from "../../model/sema/check.ts";
import { HashMap, hashMapHashMapSymCommitClaimFxBuildHasherDefault_Default } from "../../model/std/collections/hash/map.ts";
import { type Drain, HashSet } from "../../model/std/collections/hash/set.ts";
import { resolvedSignature } from "./call.ts";
import { declaredType, enumMemberValue, typeFromNode } from "./decl.ts";
import type { Checker } from "./flow.ts";
import { IN_PROGRESS_AT_FIRST, type Query, QueryKind, Spare, queryFileThatNamesIt } from "./index.ts";
import { instantiate } from "./instantiate.ts";
import { variancesOf } from "./relate.ts";
import { baseConstructorTypeOfClass, baseTypes } from "./shape.ts";
import { signatureLinksClear } from "./signature-links.ts";
import { discardTaskUnlessFirst, takeDiagnosticsForCommit } from "./sink.ts";
import { type Task, tablesOf, tablesWrittenImmediately } from "./task.ts";
import { type Log, nodeWord } from "../local.ts";
import { type FileId, type Files, OfSym, type Sym } from "../program.ts";
import { filesReachedFrom } from "../program/code-graph.ts";
import type { Prepared, Publish } from "../table.ts";
import type { MapperId, TypeId } from "../types.ts";
import { sharedSortUnstable3, sharedSortUnstable6, sharedSortUnstable9 } from "../util.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import type { ComponentsComponent } from "../components.ts";
import { type ExprId, OfExprId } from "../hir.ts";

/** A field of `Program`. */
export class Commits implements Value {
  readonly countsEntriesFoundAt: Inline<Lasting<boolean[]>, 1>;

  get countsEntriesFound(): boolean {
    return this.countsEntriesFoundAt[0];
  }

  set countsEntriesFound(x: boolean) {
    this.countsEntriesFoundAt[0] = x;
  }

  constructor(
    /** `Checker.commit`'s mutex, around the last commit's number. */
    readonly committing: Inline<Pinned<GuardedBy2<u32>>>,
    public numbers: Pinned<Numbers>,
    readonly claims: Inline<Pinned<Claims>>,
    /** The commits of tasks that `Task.closeCycle` trusted, ordered by number. */
    readonly cycleCommits: Inline<Pinned<GuardedBy<Pinned<Records<CycleCommit>>, Records<CycleCommit>>>>,
    /** `Files.rankOfFile`, indexed by file. */
    public ranksOfFiles: Lasting<u32[]>,
    /**
     * One bit per file. Set once a task has found an error while evaluating something about this file, and has committed.
     * See `View.hides`.
     */
    public withErrors: Lasting<u32[]>,
    /** One bit per file. Set until the file's type errors have been collected. See `Checker.needsArgumentCheck`. */
    public pendingChecks: Lasting<u32[]>,
    /** One bit per file. Set once the file is checked for good. See `Checker.isReportedForGood`. */
    public checked: Lasting<u32[]>,
    /** `tablesWrittenImmediately` */
    public immediateTables: Wide,
    /** `Program.commitTotals` */
    readonly totals: Inline<Lasting<u64[]>, 10>,
    /** `Program.countEntriesFound` */
    countsEntriesFound: boolean,
  ) {
    this.countsEntriesFoundAt = [countsEntriesFound];
  }

  moved(): Commits {
    return new Commits(
      this.committing.moved(),
      this.numbers,
      this.claims.moved(),
      this.cycleCommits.moved(),
      this.ranksOfFiles,
      this.withErrors,
      this.pendingChecks,
      this.checked,
      this.immediateTables,
      this.totals.slice(),
      this.countsEntriesFound,
    );
  }

  become(this: Pinned<Commits>, other: Commits): void {
    this.committing.become(other.committing);
    this.numbers = other.numbers;
    this.claims.become(other.claims);
    this.cycleCommits.become(other.cycleCommits);
    this.ranksOfFiles = other.ranksOfFiles;
    this.withErrors = other.withErrors;
    this.pendingChecks = other.pendingChecks;
    this.checked = other.checked;
    this.immediateTables = other.immediateTables;
    copyOver(this.totals, 0, other.totals);
    this.countsEntriesFound = other.countsEntriesFound;
  }

  drop(this: Pinned<Commits>): void {
    const next = pinned(new Vec<u32>());
    {
      using made = this.numbers.ranks.lock();
      made.unsynchronizedValue.become(next);
    }
    const nextVec = pinned(new Vec<u32>());
    {
      using made = this.numbers.began.lock();
      made.unsynchronizedValue.become(nextVec);
    }
    const next2 = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
    using made = this.numbers.hiddenSince.lock();
    made.unsynchronizedValue.become(next2);
  }

  [Symbol.dispose](this: Pinned<Commits>): void {
    "use inline";
    this.drop();
  }

  static newIn(): Commits {
    "use inline";
    return new Commits(
      /* committing */ GuardedBy2.default<u32, 0>(atomicU32Default).moved(),
      alloc<Pinned<Numbers>>(
        new Numbers(
          /* begun */ 0,
          /* stored */ 0,
          /* withACycle */ 0,
          /* ranks */ GuardedBy.new<Pinned<Vec<u32>>, Vec<u32>>(vecOf<u32>([0])).moved(),
          /* began */ GuardedBy.new<Pinned<Vec<u32>>, Vec<u32>>(vecOf<u32>([0])).moved(),
          /* hiddenSince */ GuardedBy.new<Pinned<HashMap<u32, u32, typeof OfU32>>, HashMap<u32, u32, typeof OfU32>>(
            HashMap.default2<u32, u32, typeof OfU32>(OfU32),
          ).moved(),
        ),
      ),
      new Claims(
        GuardedBy.default<
          Pinned<HashMap<Sym, Pinned<CommitClaim>, typeof OfSym, Records<CommitClaim>>>,
          HashMap<Sym, Pinned<CommitClaim>, typeof OfSym, Records<CommitClaim>>
        >(hashMapHashMapSymCommitClaimFxBuildHasherDefault_Default).moved(),
        Condition.new(),
      ),
      GuardedBy.default_2<Pinned<Records<CycleCommit>>, Records<CycleCommit>>(vecCycleCommitDefault).moved(),
      /* ranksOfFiles */ [],
      /* withErrors */ [],
      /* pendingChecks */ [],
      /* checked */ [],
      /* immediateTables */ tablesWrittenImmediately(),
      /* totals */ [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n],
      /* countsEntriesFound */ false,
    );
  }

  /** Call once the commit has let go of the mutex. `stored` is what `store` returned. */
  noteCommit(this: Pinned<Commits>, stored: [u64, u64], waited: Duration, held: Duration): void {
    if (waited > LONGEST_WAIT_AWAKE) {
      const old = Relaxed.add(this.totals, 6, 1n);
    }
    if (held > LONGEST_SHORT_HOLD) {
      const more: Lasting<u64[]> = [1n, new Wide(held, 0n).low, wrapU64(stored[0] + stored[1])];
      const all = this.totals;
      for (let i = 0; i < 3; i++) {
        const more2 = more[i];
        const old = Relaxed.add(all, 7 + i, more2);
      }
    }
    const waited2: u64 = new Wide(waited, 0n).low;
    const held2: u64 = new Wide(held, 0n).low;
    const more = wrapU64(stored[0] + stored[1]);
    const storedMore = stored[1];
    const all = this.totals;
    const all2: Lasting<u64[]> = [1n, more, held2, waited2, storedMore];
    const count = Math.min(10, 5);
    for (let i = 0; i < count; i++) {
      const more = all2[i];
      const old = Relaxed.add(all, i, more);
    }
  }

  /** `Program.commitTotals` */
  getTotals(this: Pinned<Commits>): Lasting<u64[]> {
    return [
      this.totals[0],
      this.totals[1],
      this.totals[2],
      this.totals[3],
      this.totals[4],
      this.totals[5],
      this.totals[6],
      this.totals[7],
      this.totals[8],
      this.totals[9],
    ];
  }

  /** `Program.countEntriesFound` */
  countEntriesFound(this: Pinned<Commits>, counts: boolean): void {
    this.countsEntriesFoundAt[0] = counts;
  }

  /** Adds what `view`'s task has counted since the last call. See `Program.countEntriesFound`. */
  noteEntriesFound(this: Pinned<Commits>, view: Pinned<CommitView>): void {
    "use inline";
    const found = view.found;
    view.found = 0n;
    if (found !== 0n) {
      const old = Relaxed.add(this.totals, 5, found);
    }
  }

  /** See `Program.release`. */
  release(this: Pinned<Commits>): void {
    const next = pinned(HashMap.default2_2<Sym, Pinned<CommitClaim>, typeof OfSym>(OfSym));
    this.claims.table.getMut().become(next);
    this.cycleCommits.getMut().become(new Records<CycleCommit>());
    const nextVec = pinned(new Vec<u32>());
    {
      using made = this.numbers.ranks.lock();
      made.unsynchronizedValue.become(nextVec);
    }
    const next2 = pinned(new Vec<u32>());
    {
      using made = this.numbers.began.lock();
      made.unsynchronizedValue.become(next2);
    }
    const next3 = pinned(HashMap.default2<u32, u32, typeof OfU32>(OfU32));
    using made = this.numbers.hiddenSince.lock();
    made.unsynchronizedValue.become(next3);
  }

  /** `ranks` is `Files.rankOfFile`, indexed by file. Without this call, no task hides anything. See `View.hides`. */
  forFiles(this: Pinned<Commits>, ranks: Lasting<u32[]>): Commits {
    let commitsLives = true;
    try {
      this.ranksOfFiles = ranks;
      const end = divCeil(ranks.length, 32);
      const all = pinned(new Vec<u32>());
      all.reserve(end);
      for (let i = 0; i < end; i++) all.push(0);
      this.withErrors = all.all();
      const end2 = divCeil(ranks.length, 32);
      const vec = pinned(new Vec<u32>());
      vec.reserve(end2);
      for (let i = 0; i < end2; i++) vec.push(0);
      this.pendingChecks = vec.all();
      const end3 = divCeil(ranks.length, 32);
      const vec2 = pinned(new Vec<u32>());
      vec2.reserve(end3);
      for (let i = 0; i < end3; i++) {
        vec2.push(0);
      }
      this.checked = vec2.all();
      commitsLives = false;
      return this.moved();
    } finally {
      if (commitsLives) this.drop();
    }
  }

  /** Returns the highest `Files.rankOfFile` of the files that the task of `commit` was checking. */
  rankOf(this: Pinned<Commits>, commit: u32): u32 | null {
    using made = this.numbers.ranks.lock();
    return commit < made.unsynchronizedValue.length ? made.unsynchronizedValue.room[commit] : null;
  }

  /** Creates the view for a new task. `files` is the number of files in the program. */
  view(this: Pinned<Commits>, files: usize): CommitView {
    const list = pinned(vecOf(filled<u32>(files, 0)));
    const old = Ordered.load(this.numbers.storedAt, 0);
    return new CommitView(
      this.numbers,
      this.ranksOfFiles,
      this.withErrors,
      /* rank */ 0,
      /* began */ 0,
      /* fileSnapshots */ list.all(),
      /* touched */ new Vec<u32>(),
      /* pinned */ NO_FILE,
      /* hasHiddenSincePinned */ false,
      /* lastIdleCommit */ old,
      /* comparedWithPinned */ 0,
      /* own */ new Vec<u32>(),
      /* timesUnsettled */ 0,
      /* countsFound */ this.countsEntriesFoundAt[0],
      /* found */ 0n,
    );
  }

  /**
   * Does what a commit of `task` can do before it takes the mutex, so that it holds the mutex only for the stores. See
   * `Publish.prepareLogged`. `tables` is indexed by slot, and `log` is the task's.
   */
  static prepare(tables: Lasting<Publish[]>, task: Task, log: Pinned<Log>): PreparedLog {
    let entries: Pinned<Vec<Prepared>> = task.getBuffer().takeSparePrepared();
    if (entries.capacity() < log.len()) entries = roomy<Prepared>(log.len());
    const all = log.recordKeys.all();
    for (const [slot, key] of all) {
      const f = (slot: u32, key: u64): Prepared | null => {
        if (slot >= tables.length) return null;
        const table = tables[slot];
        return table.prepareLogged(task, key);
      };
      const entry = f(slot, u64(key));
      if (entry !== null) entries.push(entry);
    }
    const records = entries.length;
    const logAll = log.nodeKeys.all();
    for (const [slot, file, index] of logAll) {
      const f = (slot: u32, key: u64): Prepared | null => {
        if (slot >= tables.length) return null;
        const table = tables[slot];
        return table.prepareLogged(task, key);
      };
      const entry = f(slot, nodeWord(file, index));
      if (entry !== null) entries.push(entry);
    }
    return new PreparedLog(entries, records);
  }

  /** This comes before the first variances and the first entry, so a task that finds one of them also sees this. */
  announceCycles(this: Pinned<Commits>, ring: Pinned<CycleCommit> | null, number: u32, registerVariances: () => void): void {
    if (ring !== null) {
      {
        using made = this.cycleCommits.lock();
        made.unsynchronizedValue.push(new CycleCommit(number, ring.recordKeys, ring.nodeKeys, ring.files.moved(), ring.members.moved()));
      }
      Relaxed.store(this.numbers.withACycleAt, 0, number);
    }
    registerVariances();
  }

  /**
   * Stores the entries of commit `number`, in the order described at the top of this file. The caller holds the mutex.
   * `tables` is indexed by slot. Returns how many entries it stored under records, and how many under nodes and
   * symbols.
   */
  store(this: Pinned<Commits>, tables: Lasting<Publish[]>, prepared: PreparedLog, number: u32): [u64, u64] {
    let stored: [u64, u64] = [0n, 0n];
    Relaxed.store(this.numbers.begunAt, 0, number);
    const at = prepared.records;
    const underRecords = subarray(prepared.entries.room, 0, at);
    const underNodes = subarray(prepared.entries.room, at, prepared.entries.length);
    const all: Lasting<Lasting<Prepared[]>[]> = [underRecords, underNodes];
    for (let i = 0; i < 2; i++) {
      const entries = all[i];
      for (const entry of entries) {
        const at = entry.slot;
        if (at < tables.length) {
          const table = tables[at];
          const more = u64(bitOf(table.storePrepared(entry, number)));
          stored = with2(stored, i, wrapU64(at2(stored, i) + more));
        }
      }
    }
    Relaxed.store(this.numbers.storedAt, 0, number);
    return stored;
  }
}

/** A commit that has waited for the mutex for longer than this has slept. `Mutex.lock` spins for a few microseconds. */
const LONGEST_WAIT_AWAKE: Duration = saturatingMulU64(50n, 1000n);

/** A commit that has held the mutex for longer than this counts as a long hold in `Program.commitTotals`. */
const LONGEST_SHORT_HOLD: Duration = saturatingMulU64(1n, 0xf4240n);

/** What `Commits.prepare` has made of a task's `Log`. */
class PreparedLog implements Value {
  constructor(
    /** The entries keyed by a record, in log order, and then those keyed by a node or a symbol. */
    readonly entries: Pinned<Vec<Prepared>>,
    /** How many of `entries` are keyed by a record. */
    readonly records: usize,
  ) {}
}

/** Allocated in an arena so that tasks can refer to it. */
class Numbers implements Value {
  readonly begunAt: Inline<Lasting<u32[]>, 1>;

  get begun(): u32 {
    return this.begunAt[0];
  }

  set begun(x: u32) {
    this.begunAt[0] = x;
  }

  readonly storedAt: Inline<Lasting<u32[]>, 1>;

  get stored(): u32 {
    return this.storedAt[0];
  }

  set stored(x: u32) {
    this.storedAt[0] = x;
  }

  readonly withACycleAt: Inline<Lasting<u32[]>, 1>;

  get withACycle(): u32 {
    return this.withACycleAt[0];
  }

  set withACycle(x: u32) {
    this.withACycleAt[0] = x;
  }

  constructor(
    /** The number of the newest commit that has started storing. */
    begun: u32,
    /** This commit and all earlier ones have stored everything. */
    stored: u32,
    /** The number of the newest commit by a task that `Task.closeCycle` trusted. */
    withACycle: u32,
    /**
     * Indexed by commit number: the highest `Files.rankOfFile` among the files the commit's task was checking. [0]
     * is unused. `Commits` frees it, because arena contents are never dropped.
     */
    readonly ranks: Inline<Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>>>,
    /** Indexed by commit number: the last commit that the visit of the commit's task sees in the file it visits. */
    readonly began: Inline<Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>>>,
    /**
     * The files under which a visit that a cycle got discarded has hidden the commits of later files: the last commit at that
     * time. See `View.hideCommitsOfLaterFilesUnderPinned`.
     */
    readonly hiddenSince: Inline<Pinned<GuardedBy<Pinned<HashMap<u32, u32, typeof OfU32>>, HashMap<u32, u32, typeof OfU32>>>>,
  ) {
    this.begunAt = [begun];
    this.storedAt = [stored];
    this.withACycleAt = [withACycle];
  }
}

/** A commit by a task that `Task.closeCycle` trusted. */
export class CycleCommit implements Value {
  constructor(
    public number: u32,
    /**
     * The keys from `Task.takeLoggedAtCycles`, sorted. They cover the queries in the cycles and whatever else was
     * stored while those queries were on the stack. A record key is its table's slot and `Publish.identityOfLogged`.
     */
    public recordKeys: SortedKeys<[u32, u64]>,
    public nodeKeys: SortedKeys<[u32, u32, u32]>,
    /** The files of `nodeKeys`, sorted. */
    readonly files: Inline<Pinned<Vec<u32>>>,
    /** Hashes of the queries in the cycles this commit resolves, sorted. See `Task.takeCycleMembers`. */
    readonly members: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): CycleCommit {
    return new CycleCommit(this.number, this.recordKeys, this.nodeKeys, this.files.moved(), this.members.moved());
  }

  become(this: Pinned<CycleCommit>, other: CycleCommit): void {
    this.number = other.number;
    this.recordKeys = other.recordKeys;
    this.nodeKeys = other.nodeKeys;
    this.files.become(other.files);
    this.members.become(other.members);
  }
}

/** Nearly every lookup misses, because every task looks up what it has logged in every `CycleCommit`. */
class SortedKeys<K> implements Value {
  constructor(
    readonly sorted: Pinned<Vec<K>>,
    readonly filter: KeyFilter,
  ) {}

  static new(keys: Pinned<Vec<[u32, u64]>>): SortedKeys<[u32, u64]> {
    sharedSortUnstable3<u32, u64>(keys.all());
    const x = keys.length;
    const all = keys.all();
    const words = nextPowerOfTwo(divCeil(x, KEY_FILTER_KEYS_PER_WORD));
    const filter = new KeyFilter(vecOf(filled(words, 0n)).all());
    for (const item of all) {
      const hash = KeyFilter.hash(item);
      filter.words[filter.wordOf(hash)] |= KeyFilter.bits(hash);
    }
    return new SortedKeys<[u32, u64]>(keys, filter);
  }

  static newU32AndU32AndU32(keys: Pinned<Vec<[u32, u32, u32]>>): SortedKeys<[u32, u32, u32]> {
    sharedSortUnstable9(keys.all());
    const x = keys.length;
    const all = keys.all();
    const words = nextPowerOfTwo(divCeil(x, KEY_FILTER_KEYS_PER_WORD));
    const filter = new KeyFilter(vecOf(filled(words, 0n)).all());
    for (const item of all) {
      const hash = KeyFilter.hashU32AndU32AndU32(item);
      filter.words[filter.wordOf(hash)] |= KeyFilter.bits(hash);
    }
    return new SortedKeys<[u32, u32, u32]>(keys, filter);
  }

  /** True if one of `keys` is in the list. Each comes with its `KeyFilter.hash`. */
  containAny(this: SortedKeys<[u32, u64]>, keys: Lasting<[u64, [u32, u64]][]>): boolean {
    return keys.some(x => {
      const [hash, key] = x;
      return (
        this.filter.mayHold(hash) &&
        !(
          searchBy(this.sorted.all(), x => {
            const x2 = x[0];
            const keyX = key[0];
            const x3 = x[1];
            const x4 = key[1];
            return orderOf(x2, keyX) || orderOf(x3, x4);
          }) instanceof ThrownUsize
        )
      );
    });
  }

  /** True if one of `keys` is in the list. Each comes with its `KeyFilter.hash`. */
  containAnyU32AndU32AndU32(this: SortedKeys<[u32, u32, u32]>, keys: Lasting<[u64, [u32, u32, u32]][]>): boolean {
    return keys.some(x => {
      const [hash, key] = x;
      return (
        this.filter.mayHold(hash) &&
        !(
          searchBy(this.sorted.all(), x => {
            const x2 = x[0];
            const keyX = key[0];
            const x3 = x[1];
            const x4 = key[1];
            const x5 = x[2];
            const x6 = key[2];
            return orderOf(x2, keyX) || orderOf(x3, x4) || orderOf(x5, x6);
          }) instanceof ThrownUsize
        )
      );
    });
  }
}

function withHashes(keys: Pinned<Vec<[u32, u64]>>): Vec<[u64, [u32, u64]]> {
  const all = keys.all();
  const vec = pinned(new Vec<[u64, [u32, u64]]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([KeyFilter.hash(item), item]);
  return vec.moved();
}

function withHashes_U32s3(keys: Pinned<Vec<[u32, u32, u32]>>): Vec<[u64, [u32, u32, u32]]> {
  const all = keys.all();
  const vec = pinned(new Vec<[u64, [u32, u32, u32]]>());
  vec.reserve(all.length);
  for (const item of all) vec.push([KeyFilter.hashU32AndU32AndU32(item), item]);
  return vec.moved();
}

/** A Bloom filter with two bits for each key, both in one word. */
class KeyFilter implements Value {
  constructor(
    /** A power of two of them. */
    readonly words: Lasting<u64[]>,
  ) {}

  static hash(key: [u32, u64]): u64 {
    const state = fxBuildHasherBuildHasher();
    state.writeU32(key[0]);
    state.writeU64(key[1]);
    return state.finish();
  }

  static hashU32AndU32AndU32(key: [u32, u32, u32]): u64 {
    const state = fxBuildHasherBuildHasher();
    state.writeUsize(3);
    for (const item of [key[0], key[1], key[2]] as const) state.writeU32(item);
    return state.finish();
  }

  wordOf(hash: u64): usize {
    "use inline";
    return int((hash >> 12n) & u64(this.words.length - 1) & 0x7fffffffffffn);
  }

  static bits(hash: u64): u64 {
    "use inline";
    return wrapU64(1n << (hash & 63n)) | wrapU64(1n << ((hash >> 6n) & 63n));
  }

  mayHold(hash: u64): boolean {
    "use inline";
    const bits = KeyFilter.bits(hash);
    return (this.words[this.wordOf(hash)] & bits) === bits;
  }
}

const KEY_FILTER_KEYS_PER_WORD: usize = 4;

/**
 * Returns the table's slot and `Publish.identityOfLogged` for each record key that `task` has logged. `tables` is
 * indexed by slot.
 */
function identitiesOf(tables: Lasting<Publish[]>, task: Task, logged: Lasting<[u32, u32][]>): Vec<[u32, u64]> {
  const all = pinned(new Vec<[u32, u64]>());
  all.reserve(logged.length);
  for (const [slot, key] of logged) {
    const table = slot < tables.length ? tables[slot] : null;
    const key2 = u64(key);
    all.push([slot, table !== null ? table.identityOfLogged(task, key2) : key2]);
  }
  return all.moved();
}

/**
 * Within a file, a task commits at its first idle moment after it has logged this many keys since its last commit. The
 * number changes how long a check takes, never its result.
 */
const KEYS_PER_COMMIT: usize = 0x400;

const NO_FILE: u32 = 0xffffffff;

/** A task's view of `Commits`. It decides which entries under nodes and symbols are visible to the task. */
export class CommitView implements Value {
  constructor(
    readonly numbers: Pinned<Numbers>,
    /** See `Commits`. */
    readonly ranksOfFiles: Lasting<u32[]>,
    readonly withErrors: Lasting<u32[]>,
    /** `ranks_of_files[pinned]` */
    public rank: u32,
    /** The last commit the task sees in `pinned`. */
    public began: u32,
    /**
     * Indexed by file: one more than the number of the last commit the task sees there, or 0 if the task hasn't looked
     * at the file since `forget`.
     */
    readonly fileSnapshots: Lasting<u32[]>,
    /** The files with a nonzero entry in `fileSnapshots`. */
    readonly touched: Inline<Pinned<Vec<u32>>>,
    /** The file that the task is visiting, or `NO_FILE`. */
    public pinned: u32,
    /** True if the task has hidden the commits of later files in `pinned` since its visit began. */
    public hasHiddenSincePinned: boolean,
    /** The number of the last commit that had stored everything when `forget` was last called. */
    public lastIdleCommit: u32,
    /** Commits up to this number haven't stored anything under `pinned` that the task doesn't see. */
    public comparedWithPinned: u32,
    /** The task's own commit numbers, ascending. */
    readonly own: Inline<Pinned<Vec<u32>>>,
    /** How many times `state` has caught a commit in the middle of storing. */
    public timesUnsettled: u32,
    /** `Program.countEntriesFound` */
    readonly countsFound: boolean,
    /** How many entries the task has been the first to find since `Commits.noteEntriesFound`. */
    public found: u64,
  ) {}

  /**
   * Returns the number of the last commit the task sees in `file`. The caller is about to look up one of the file's
   * nodes in a table.
   */
  snapshotOf(this: Pinned<CommitView>, file: FileId): u32 {
    "use inline";
    const known = file < this.fileSnapshots.length ? this.fileSnapshots[file] : 0;
    if (known === 0) return this.touch(file);
    return (known - 1) >>> 0;
  }

  /** `snapshotOf`, or `null` if the task may ignore some of the commits that it sees in `file` (`hides`). */
  snapshotWithoutHiddenCommits(this: Pinned<CommitView>, file: FileId): u32 | null {
    "use inline";
    if (this.mayHideCommits(file)) return null;
    return this.snapshotOf(file);
  }

  touch(this: Pinned<CommitView>, file: FileId): u32 {
    "use cold";
    const stored = Ordered.load(this.numbers.storedAt, 0);
    if (file < this.fileSnapshots.length) {
      this.fileSnapshots[file] = (stored + 1) >>> 0;
      this.touched.push(file);
    }
    return stored;
  }

  /**
   * Drops the snapshots of all files except the pinned one. Call when nothing in progress in the task has looked at
   * a table.
   */
  forget(this: Pinned<CommitView>): void {
    this.lastIdleCommit = Ordered.load(this.numbers.storedAt, 0);
    const { pinned, touched } = this;
    if (isSameList(touched.all(), [pinned], (x, y) => x === y)) return;
    let isPinnedTouched: boolean = false;
    for (const file of touched.all()) {
      if (file === pinned) isPinnedTouched = true;
      else if (file < this.fileSnapshots.length) this.fileSnapshots[file] = 0;
    }
    touched.length = 0;
    if (isPinnedTouched) touched.push(pinned);
  }

  /** True if the task is visiting `file`, so what it sees there stays the same until it visits another file. */
  isPinned(this: Pinned<CommitView>, file: FileId): boolean {
    return this.pinned === file;
  }

  /** Call when the task starts visiting `file`. */
  pin(this: Pinned<CommitView>, file: FileId): void {
    this.pinned = NO_FILE;
    this.forget();
    this.hasHiddenSincePinned = this.mayHideCommits(file);
    const snapshot = this.snapshotOf(file);
    this.pinned = file;
    this.rank = file < this.ranksOfFiles.length ? this.ranksOfFiles[file] : 0;
    this.comparedWithPinned = snapshot;
    this.began = snapshot;
  }

  /**
   * True if the task ignores what `commit` stored under `file`.
   *
   * tsc checks the files in program order, and whether it reports an error can depend on the context in which it
   * first gets there. The first task in program order that gets to an error decides. So once a task has found an
   * error while it evaluated something about another file, the tasks that would still report in that file ignore
   * what tasks of later files stored under it. That way they run into the same cache misses as on one thread. Files
   * without errors lose nothing.
   */
  hides(this: Pinned<CommitView>, file: FileId, commit: u32): boolean {
    "use inline";
    return this.mayHideCommits(file) && this.hidesALaterCommit(file, commit);
  }

  mayHideCommits(this: Pinned<CommitView>, file: FileId): boolean {
    "use inline";
    const at = Math.trunc(file / 32);
    const hasWord = at < this.withErrors.length;
    return hasWord && ((this.withErrors[at] >>> (file % 32)) & 1) !== 0;
  }

  hidesALaterCommit(this: Pinned<CommitView>, file: FileId, commit: u32): boolean {
    "use cold";
    const rank = this.rank;
    // This task doesn't report in an earlier file.
    const reportsThere = file < this.ranksOfFiles.length && this.ranksOfFiles[file] >= rank;
    if (!reportsThere) return false;
    using made = this.numbers.ranks.lock();
    return commit < made.unsynchronizedValue.length && made.unsynchronizedValue.room[commit] > rank;
  }

  /** See `Task.overlapsACycleCommit`. */
  overlapsACycleCommit(this: Pinned<CommitView>): boolean {
    return Ordered.load(this.numbers.withACycleAt, 0) > this.lastIdleCommit;
  }

  isOwn(this: Pinned<CommitView>, commit: u32): boolean {
    "use inline";
    return !(searchBy(this.own.all(), x => orderOf(x, commit)) instanceof ThrownUsize);
  }

  /** The task has found an entry that another task's commit stored and that no task had found before. */
  noteFound(this: Pinned<CommitView>): void {
    this.found = wrapU64(this.found + 1n);
  }

  /** Call after the task's commit `number`. */
  hasCommitted(this: Pinned<CommitView>, number: u32): void {
    "use inline";
    this.own.push(number);
    this.forget();
  }

  /** Returns a greater number than last time if a commit may have added to the tables in between. */
  state(this: Pinned<CommitView>): u64 {
    const stored = Ordered.load(this.numbers.storedAt, 0);
    if (Ordered.load(this.numbers.begunAt, 0) !== stored) {
      // A commit is storing right now and will continue after this read. Once it's done, `stored` is greater.
      const times = (this.timesUnsettled + 1) >>> 0;
      this.timesUnsettled = times;
    }
    return wrapU64(u64(stored) << 32n) | u64(this.timesUnsettled);
  }

  /**
   * Call where what the visit reports depends on what the checks of earlier files have stored under `file`, the file it
   * visits. From now on, tasks hide there what the tasks of later files stored, see `hides`. Returns true if this visit
   * may have found some of that.
   */
  hideCommitsOfLaterFiles(this: Pinned<CommitView>, file: FileId): boolean {
    const at = 0 + Math.trunc(file / 32);
    if (at < this.withErrors.length) {
      const given = (1 << (file % 32)) >>> 0;
      const old = Relaxed.or(this.withErrors, at, given);
    }
    using ranks = this.numbers.ranks.lock();
    const all = ranks.unsynchronizedValue.all();
    const count = Math.min(all.length, this.snapshotOf(file) + 1);
    if (this.hasHiddenSincePinned) return false;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (let i = 0; i < count; i++) {
      const item = all[i];
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    return orderOfOptions(best, this.rank, (x, y) => orderOf(x, y)) > 0;
  }

  /**
   * Call where a cycle has got the visit discarded. Where the recheck enters the cycle depends on what the checks of
   * earlier files have evaluated. From now on, tasks hide what the tasks of later files stored there, see `hides`.
   */
  hideCommitsOfLaterFilesUnderPinned(this: Pinned<CommitView>): void {
    const pinned = this.pinned;
    const at = 0 + Math.trunc(pinned / 32);
    if (at < this.withErrors.length) {
      const given = (1 << (pinned % 32)) >>> 0;
      const old = Relaxed.or(this.withErrors, at, given);
    }
    const newest = Ordered.load(this.numbers.storedAt, 0);
    using hidden = this.numbers.hiddenSince.lock();
    hidden.unsynchronizedValue.findOrInsert(pinned, newest);
  }
}

/**
 * The variances that are being measured right now.
 *
 * Tasks that start at about the same time need the same variances, and none of them has committed by the time the
 * others look them up. A measurement can take seconds, and its result is just a few flags per type parameter of a
 * symbol, with no ids in it. So one thread measures, the others wait, and the result is shared when the measurement
 * ends, not when its task commits.
 *
 * - A thread that's about to start an outermost measurement claims the symbol (`Program.claimVariances`).
 * - A thread that finds the symbol claimed waits, and then takes the result.
 * - When an outermost measurement ends, its results are shared immediately if `Checker.shareMeasuredVariances`
 *   allows it. They go to `Program.serialVariances`, which `variancesWorker` checks before it measures and which
 *   every commit is compared with. So every later commit agrees with them.
 * - A claim that ends without a result wakes the waiters too. One of them claims the symbol, or they all measure.
 *
 * **No deadlock.** A thread only waits here if it isn't measuring (`Checker.inVarianceComputation`), and a thread
 * only has a claim while it's measuring. So a thread with a claim never waits for one, and every wait is for a running
 * thread. That thread never blocks on a lock held by a waiter, because a waiter holds none. It's in the middle of a
 * task, and the wait releases `table`'s lock. A measurement is finite, and `variancesWorker` has a single exit, which
 * releases the claim.
 */
class Claims implements Value {
  constructor(
    /** Lock order: take this lock before `Program.serialVariances`'s. */
    readonly table: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<Sym, Pinned<CommitClaim>, typeof OfSym, Records<CommitClaim>>>,
          HashMap<Sym, Pinned<CommitClaim>, typeof OfSym, Records<CommitClaim>>
        >
      >
    >,
    /** Signaled when a claim ends or variances are shared. */
    public hasChanged: Condition,
  ) {}

  moved(): Claims {
    return new Claims(this.table.moved(), this.hasChanged);
  }

  become(this: Pinned<Claims>, other: Claims): void {
    this.table.become(other.table);
    this.hasChanged = other.hasChanged;
  }
}

/** A symbol without an entry isn't claimed, and no claim on it has ended without a result. */
export class CommitClaim implements Value {
  constructor(
    public isTaken: boolean,
    /** How many claims have ended without a result. */
    public failures: u8,
    /** No thread claims it again or waits for it. Every thread measures for itself. */
    public isGivenUp: boolean,
  ) {}

  moved(): CommitClaim {
    return new CommitClaim(this.isTaken, this.failures, this.isGivenUp);
  }

  become(this: Pinned<CommitClaim>, other: CommitClaim): void {
    this.isTaken = other.isTaken;
    this.failures = other.failures;
    this.isGivenUp = other.isGivenUp;
  }

  static default(): CommitClaim {
    return new CommitClaim(false, 0, false);
  }
}

/** The result of `Program.claimVariances`. */
export const enum VarianceClaimKind {
  /** The variances are already shared, possibly after a wait. */
  Known,
  /** The caller has the claim. It measures, and then calls `Program.shareVariances`. */
  Mine,
  /** The caller measures, without a claim. */
  Unclaimed,
}
export type VarianceClaim =
  | { readonly kind: VarianceClaimKind.Known; readonly value: Bytes }
  | { readonly kind: VarianceClaimKind.Mine }
  | { readonly kind: VarianceClaimKind.Unclaimed };

/** Why a claim ends without a result. */
export const enum NotShared {
  /**
   * The measurement reported a diagnostic, which a thread that takes the shared result wouldn't report. Every other
   * thread's measurement would end the same way.
   */
  Diagnostic,
  /** The measurement may have used something that can make this task's commit invalid. */
  Notes,
  /** The result depends on a query that was in progress in this task, or was cut short. */
  Open,
}

/**
 * Call right after `beginTask`. Makes the task commit while it runs and see other tasks' commits. `isAlone`
 * means no other task runs, as in the last round.
 */
export function seeCommits(self: Checker, isAlone: boolean): void {
  const files = self.p.files.modules.length;
  const view = pinned(self.p.commits.view(files));
  // When it's alone there's no reader, so nothing is published immediately. And at a limit it has to store, and
  // later replace, the same entries as tsgo.
  const immediateTables = isAlone ? new Wide(0n, 0n) : self.p.commits.immediateTables;
  self.task.seeCommits(view, isAlone, immediateTables);
}

/**
 * For a task that sees commits, returns a greater number than last time if a commit may have added to the tables
 * in between. A memo that caches something because an entry was absent is only valid while this number stays the
 * same. An entry that another task computed in a cycle can give a different answer than its absence did.
 */
export function stateOfCommits(self: Checker): u64 {
  "use inline";
  const view = self.task.getView();
  return view !== null ? view.state() : 0n;
}

/** Returns the number of the newest commit that resolves a cycle, as far as this task sees commits. */
export function newestCommitWithACycle(self: Checker): u64 {
  const view = self.task.getView();
  const x = view !== null ? u64(Ordered.load(view.numbers.withACycleAt, 0)) : 0n;
  return x;
}

/** Call between two statements or two deferred nodes of the task's own walk. */
export function idleBetweenStatements(self: Checker): void {
  "use inline";
  if (
    self.task.commits() &&
    self.stack.length === 0 &&
    self.contextual.isEmpty() &&
    self.inferenceContexts.length === 0 &&
    !self.inVarianceComputation
  ) {
    onIdle(self);
  }
}

/**
 * True if the task has logged enough keys to commit. The last round's task never has, because no other task runs
 * that could read its entries, and a published entry can't be replaced. A comparison that overflows caches
 * failures, and typescript-go replaces them when a later statement repeats one of those comparisons to report an
 * error.
 */
function isCommitDue(self: Checker): boolean {
  return self.task.commits() && self.task.getBuffer().logged() >= KEYS_PER_COMMIT && !self.task.isTrusted;
}

/** Call when nothing in progress has looked at a table or is about to store in one. */
function onIdle(self: Checker): void {
  discardIfMissedCycleMember(self);
  // A commit here would store the members of a cycle that are in other files, and withhold those in this one.
  if (isCommitDue(self) && !self.task.getWasDiscarded() && !self.task.hasResolvedACycle() && !self.task.getCommitsOnlyBetweenFiles()) {
    checkerCommit(self, false);
  } else {
    const view = self.task.getView();
    if (view !== null) view.forget();
  }
  self.task.noteIdle();
}

/**
 * Call when the task is idle. Discards the task if it missed a member of a cycle that some commit has. Such a task
 * hits the other members, which doesn't close a cycle and isn't what any entry point produces. There are two signs
 * of a miss:
 * - The task has stored, since it was last idle, under a key that the commit has. A task that misses a member
 *   evaluates it and stores it. See `Task.overlapsACycleCommit`.
 * - The commit has a key in the file the task is visiting, which doesn't change during the visit.
 */
function discardIfMissedCycleMember(self: Checker): void {
  "use inline";
  const view = self.task.getView();
  if (view === null) return;
  const newest = Ordered.load(view.numbers.withACycleAt, 0);
  const { lastIdleCommit, comparedWithPinned: compared } = view;
  if (newest <= Math.min(lastIdleCommit, compared)) return;
  discardIfMissedMemberOfCyclesUpTo(self, view, newest);
}

function discardIfMissedMemberOfCyclesUpTo(self: Checker, view: Pinned<CommitView>, newest: u32): void {
  "use cold";
  const { lastIdleCommit, comparedWithPinned: compared } = view;
  // Copied because `identitiesOf` borrows the task's buffer again.
  const [recordKeys, nodeKeys] = self.task.loggedSinceIdle();
  const recordKeys2 = pinned(vecCopied(recordKeys));
  const nodeKeys2 = pinned(vecCopied(nodeKeys));
  const recordKeys3 =
    recordKeys2.length === 0 ? pinned(new Vec<[u32, u64]>()) : pinned(identitiesOf(tablesOf(self.p), self.task, recordKeys2.all()));
  const recordKeys4 = pinned(withHashes(recordKeys3));
  const nodeKeys3 = pinned(withHashes_U32s3(nodeKeys2));
  using cycleCommits = self.p.commits.cycleCommits.lock();
  const from = partitionOfRecords(
    cycleCommits.unsynchronizedValue.room,
    0,
    cycleCommits.unsynchronizedValue.length,
    ring => ring.number <= Math.min(lastIdleCommit, compared),
  );
  let found: boolean = false;
  for (let i = from; i < cycleCommits.unsynchronizedValue.length; i++) {
    const ring = cycleCommits.unsynchronizedValue.room[i];
    let holds: boolean = ring.number > compared && !(searchBy(ring.files.all(), x => orderOf(x, view.pinned)) instanceof ThrownUsize);
    if (holds) {
      const commit = ring.number;
      const rank = self.p.commits.rankOf(commit);
      const file = self.task.file;
      holds = !(file !== null && orderOfOptions(rank, self.p.files.rankOfFile(file), (x, y) => orderOf(x, y)) > 0);
    }
    if (
      holds ||
      (ring.number > lastIdleCommit &&
        (ring.recordKeys.containAny(recordKeys4.all()) || ring.nodeKeys.containAnyU32AndU32AndU32(nodeKeys3.all())))
    ) {
      found = true;
      break;
    }
  }
  view.comparedWithPinned = Math.max(compared, newest);
  if (found && !self.task.getWasDiscarded()) {
    // That cycle is already committed, so the file can be rechecked right away.
    pinned(self.task.takeCycleMembers());
    self.task.discardUntilRecheck();
  }
}

/**
 * Call right after `beginTask`, for a task that commits nothing and only lives inside another one, until
 * `endProbe`. It sees other tasks' commits.
 */
export function beginProbe(self: Checker): void {
  const files = self.p.files.modules.length;
  self.task.seeCommits(self.p.commits.view(files), false, new Wide(0n, 0n));
}

/**
 * Call where what `checkFile` reports in `file` depends on which of its nodes the checks of earlier files have
 * evaluated. The task is discarded unless it finds all of that and nothing that a later file's check has evaluated.
 */
export function discardTaskUnlessItSeesEarlierVisits(self: Checker, file: FileId): void {
  if (self.task.getView()?.hideCommitsOfLaterFiles(file) === true) self.task.discardUntilRecheck();
  discardTaskUnlessFirst(self);
}

/**
 * Call where the check of a file only reports something if it's evaluated at that point. A task that finds a result that
 * follows from it has no reason to evaluate it, and the checks of earlier files may have left such a result.
 */
export function keepUntilChecked(self: Checker): void {
  "use inline";
  self.task.commitOnlyBetweenFiles();
  discardTaskUnlessFirst(self);
}

/** True if `file`'s check has ended and isn't discarded. */
export function isCheckedForGood(self: Checker, file: FileId): boolean {
  "use inline";
  const at = 0 + Math.trunc(file / 32);
  const hasWord = at < self.p.commits.checked.length;
  return hasWord && ((Ordered.load(self.p.commits.checked, at) >>> (file % 32)) & 1) !== 0;
}

/** Discards the task the way an invalid commit does. Call it after `checkFile`. */
export function discardUntilRecheck(self: Checker): void {
  self.task.discardUntilRecheck();
}

/**
 * The nodes of `file` that only the checks of later files have deferred, and that the check of an earlier file would have,
 * if it hadn't found what those stored. That check is of a file in the import cycle of `file`, ended after the later one
 * had committed, and began before such entries were hidden.
 */
export function nodesOfLaterVisitsFoundEarlier(self: Checker, file: FileId): Vec<ExprId> {
  "use noinline";
  const noted = self.p.nodesDeferredByLaterFiles.lock();
  try {
    const finish = noted.unsynchronizedValue.lookUp(file);
    const noted2 = finish !== undefined ? finish : null;
    const view = self.task.getView();
    if (!(noted2 !== null && view !== null)) return new Vec<u32>();
    const files = self.files;
    const component = file < files.components.ofFile.length ? files.components.ofFile[file] : null;
    const component2: ComponentsComponent | null =
      component !== null ? (component < files.components.all.length ? files.components.all[component] : null) : null;
    const rank = files.rankOfFile(file);
    const isClosed = files.module(file).isClosed;
    const near: Lasting<FileId[]> = component2 !== null ? component2.files : [];
    const numbers = view.numbers;
    const made = numbers.hiddenSince.lock();
    let hiddenSince: u32 | null;
    try {
      hiddenSince = made.unsynchronizedValue.get(file);
    } finally {
      made.drop();
    }
    const ranks = numbers.ranks.lock();
    const began = numbers.began.lock();
    const ranks2: Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>> = ranks;
    let ranksLives = true;
    try {
      const began2: Pinned<GuardedBy<Pinned<Vec<u32>>, Vec<u32>>> = began;
      let beganLives = true;
      try {
        const seen = Math.min(ranks.unsynchronizedValue.length, view.snapshotOf(file) + 1);
        const isReached = (at: usize): boolean => {
          const other = ranks.unsynchronizedValue.room[at];
          return (
            other < rank &&
            (!isClosed || near.some(x => files.rankOfFile(x) === other)) &&
            (hiddenSince === null || began.unsynchronizedValue.room[at] <= hiddenSince)
          );
        };
        const commits = noted2.rows.values.all();
        let first = seen;
        for (const commit of commits) first = Math.min(first, commit + 1);
        let end = seen;
        while (end > first && !isReached(end - 1)) end--;
        const vec = pinned(new Vec<u32>());
        if (end === first) return vec.moved();
        const nodes = noted2.rows.keys.all();
        for (let i = 0; i < nodes.length; i++) if (commits[i] + 1 < end) vec.push(nodes[i]);
        return vec.moved();
      } finally {
        if (beganLives) began2.drop();
      }
    } finally {
      if (ranksLives) ranks2.drop();
    }
  } finally {
    noted.drop();
  }
  unreachable();
}

/** True if the task is discarded. Its files will be rechecked, and nothing it computes from now on is kept. */
export function wasDiscarded(self: Checker): boolean {
  return self.task.getWasDiscarded();
}

/** A commit with a cycle discards the task if it lists one of the keys that the task has logged since it was idle. */
export function mostLoggedBetweenIdleMoments(self: Checker): usize {
  return self.task.getMostLoggedBetweenIdleMoments();
}

/**
 * True if the task was discarded because of a cycle or an invalid commit, not a limit. Its files can be rechecked
 * before the last round.
 */
export function canRecheckEarly(self: Checker): boolean {
  return self.task.getCanRecheckEarly();
}

/**
 * True if no task can report another error in a type of `file`, which only `file` and the files that import it can
 * reach: the importers come after it in program order, unless they import each other.
 */
export function isReportedForGood(self: Checker, file: FileId): boolean {
  const files = self.files;
  const component = file < files.components.ofFile.length ? files.components.ofFile[file] : null;
  const component2: ComponentsComponent | null =
    component !== null ? (component < files.components.all.length ? files.components.all[component] : null) : null;
  const rank = files.rankOfFile(file);
  let isClosed: boolean = files.module(file).isClosed;
  if (isClosed) {
    if (component2 !== null) {
      const all: Lasting<u32[]> = component2.files;
      let found: boolean = true;
      for (const item of all) {
        if (!(files.rankOfFile(item) <= rank)) break;
        const at = 0 + Math.trunc(item / 32);
        const hasWord = at < self.p.commits.checked.length;
        if (!((hasWord && ((Ordered.load(self.p.commits.checked, at) >>> (item % 32)) & 1) !== 0) || !reportsSemanticErrors(self, item))) {
          found = false;
          break;
        }
      }
      isClosed = found;
    } else {
      isClosed = false;
    }
  }
  return isClosed;
}

/** Returns hashes of the queries in the cycle that got this task discarded. Empty if that cycle is already committed. */
export function takeUnresolvedCycle(self: Checker): Vec<u64> {
  return self.task.takeCycleMembers();
}

/** See `Task.discardUntilImportsAreChecked`. */
export function waitsForImports(self: Checker): boolean {
  return self.task.getWaitsForImports();
}

/**
 * Computes, each from nothing, an instantiation halfway up each chain that was refused for its depth since the last call, so
 * that the chain ends there when it is asked for again. A chain is let go after the 1,000 steps that tsgo allows a recursion
 * that costs no depth (`tooManyTailCalls`), a file after the 5,000,000 instantiations that it allows a statement.
 */
export function computeRefusedInstantiations(self: Checker): RefusedInstantiations {
  const refused = pinned(self.refusedInstantiations.taken());
  if (refused.length === 0) return RefusedInstantiations.None;
  const isListed = pinned(HashSet.default2<[TypeId, MapperId], typeof OfTypesTypeIdAndMapperId>(OfTypesTypeIdAndMapperId));
  const all = refused.all();
  const chains = pinned(new Vec<Pinned<Vec<[u32, u32]>>>());
  for (const item of all) {
    if (!(!self.refusedInstantiationsTried.has(item) && isListed.insert(item))) {
      continue;
    }
    chains.push(vecOf<[u32, u32]>([item]));
  }
  // An entry stands 50 instantiations below the one before it, and a step costs two: the alias and its branch.
  let hasComputed: boolean = false;
  while (chains.length !== 0 && self.instantiationsSpentOnRefused < 0x4c4b40n) {
    for (const pending of chains.all()) {
      if (pending.length === 0) continue;
      const ty = pending.room[pending.length - 1][0];
      const mapper = pending.room[pending.length - 1][1];
      self.instantiationsUpToALimit.clear();
      self.mappedConstraintsUpToALimit.clear();
      self.membersUpToALimit.clear();
      const hits = self.instantiationLimitHits;
      instantiate(self, ty, mapper);
      self.instantiationsSpentOnRefused = wrapU64(self.instantiationsSpentOnRefused + u64(self.instantiationCount));
      const deeper = pinned(self.refusedInstantiations.taken());
      const isComputed = self.instantiationLimitHits === hits;
      const listed = pending.length;
      if (!isComputed) {
        for (const item of deeper.all()) {
          if (!(!self.refusedInstantiationsTried.has(item) && isListed.insert(item))) {
            continue;
          }
          pending.push(item);
        }
      }
      if (pending.length === listed) {
        if (pending.length > 0) pending.pop();
        self.refusedInstantiationsTried.insert([ty, mapper]);
        hasComputed ||= isComputed;
      } else if (pending.length > MOST_ENTRIES_OF_A_CHAIN) {
        for (const value of pending.drainFrom(0)) self.refusedInstantiationsTried.insert(value);
      }
    }
    chains.retain(pending => pending.length !== 0);
  }
  for (const part of chains.all()) {
    for (const value of part.all()) self.refusedInstantiationsTried.insert(value);
  }
  self.instantiationsUpToALimit.clear();
  self.mappedConstraintsUpToALimit.clear();
  self.membersUpToALimit.clear();
  if (hasComputed) return RefusedInstantiations.Computed;
  return RefusedInstantiations.StillRefused;
}

const MOST_ENTRIES_OF_A_CHAIN: usize = 40;

/** While it is set, a chain that is refused for its depth reports nothing and nothing in progress is stored. */
export function leaveDepthLimitUnreported(self: Checker, leaves: boolean): void {
  "use inline";
  self.leavesDepthLimitUnreported = leaves;
  self.refusedInstantiations.length = 0;
}

/** Call before the first visit of a file. */
export function allowRefusedInstantiationsOfNextFile(self: Checker): void {
  self.instantiationsSpentOnRefused = 0n;
}

export function recordCyclesEntered(self: Checker, records: boolean): void {
  "use inline";
  self.recordsCyclesEntered = records;
  self.cyclesEntered.length = 0;
}

export function takeCyclesEntered(self: Checker): Vec<Query> {
  "use inline";
  return self.cyclesEntered.taken().moved();
}

export function enterCyclesAgain(self: Checker, cycles: Pinned<Vec<Query>>): void {
  for (const entry of cycles.all()) {
    const file = queryFileThatNamesIt(entry);
    if (file === null) continue;
    const files = self.files;
    if (!(!files.module(file).isLeaf || files.bound(file).symbols.len() > 0 || files.hir(file).stmts.length !== 0)) continue;
    switch (entry.kind) {
      case QueryKind.Expr: {
        const file = entry.first;
        typeOfExpr(self, file, entry.second);
        break;
      }
      case QueryKind.ExprInFlowLoop: {
        const file = entry.first;
        typeOfExpr(self, file, entry.second);
        break;
      }
      case QueryKind.Call: {
        const { first: file, second: call } = entry;
        resolvedSignature(self, file, call);
        break;
      }
      case QueryKind.Symbol: {
        const sym = entry.value;
        typeOfSymbol(self, sym);
        break;
      }
      case QueryKind.Declared: {
        const sym = entry.value;
        declaredType(self, sym);
        break;
      }
      case QueryKind.Return: {
        const { first: file, second: func } = entry;
        returnTypeOfFn(self, file, func);
        break;
      }
      case QueryKind.ReturnAtFirstLook: {
        const { first: file, second: func } = entry;
        returnTypeOfFn(self, file, func);
        break;
      }
      case QueryKind.Pat: {
        const { first: file, second: pat } = entry;
        typeOfPat(self, file, pat);
        break;
      }
      case QueryKind.ParameterSymbol: {
        const { first: file, second: pat } = entry;
        typeOfPat(self, file, pat);
        break;
      }
      case QueryKind.LiteralProp: {
        const { first: file, second: prop } = entry;
        typeOfLiteralProp(self, file, prop);
        break;
      }
      case QueryKind.TypeNode: {
        const { first: file, second: node } = entry;
        typeFromNode(self, file, node);
        break;
      }
      case QueryKind.WriteType: {
        const { first: file, second: node } = entry;
        typeFromNode(self, file, node);
        break;
      }
      case QueryKind.Enum: {
        const { first: file, second: member } = entry;
        enumMemberValue(self, file, member);
        break;
      }
      case QueryKind.Bases: {
        const sym = entry.value;
        baseTypes(self, sym);
        break;
      }
      case QueryKind.BaseConstructor: {
        const class_ = entry.value;
        baseConstructorTypeOfClass(self, class_);
        break;
      }
      case QueryKind.Variances: {
        const sym = entry.value;
        variancesOf(self, sym);
        break;
      }
      case QueryKind.AliasTarget:
      case QueryKind.InitializerIsUndefined:
      case QueryKind.ReturnOfSignature:
      case QueryKind.Shape:
      case QueryKind.Properties:
      case QueryKind.Constraint:
      case QueryKind.InferredConstraint:
      case QueryKind.MappedProp:
      case QueryKind.Cond:
      case QueryKind.TypeArguments:
      case QueryKind.Comparison:
        break;
    }
    takeRanOutOfStack(self);
  }
}

/** Call before `checkFile`. See `Task.setFirstInOrder`. */
export function setFirstInOrder(self: Checker, isFirst: boolean, isFirstInComponent: boolean): void {
  self.task.setFirstInOrder(isFirst, isFirstInComponent);
}

/**
 * True if the visit of the last file measured variances that it didn't share because another file decides them. See
 * `Task.decidesVariances`.
 */
export function hasUnsharedVariances(self: Checker): boolean {
  return self.task.getHasUnsharedVariances();
}

/**
 * Returns the symbols whose variances got this task discarded, because it measured them in a cycle before the first
 * file in program order did. A recheck measures them again as long as `Program.areVariancesDecided` is false.
 */
export function takeUndecidedVariances(self: Checker): Vec<Sym> {
  "use inline";
  return pinned(self.undecidedVariances.taken()).moved();
}

/**
 * Call after `checkFile` and any later queries about the file. `isLast` means the task ends with this file.
 *
 * Returns true if the file is checked for good. Otherwise the task is discarded and the file has to be rechecked. A
 * commit follows every file, so a discarded task never takes an earlier file with it. The exception is the last
 * round's task.
 */
export function commitAfterFile(self: Checker, isLast: boolean): boolean {
  discardIfMissedCycleMember(self);
  // The last round's task commits once, when it ends. See `isCommitDue`. It's never discarded.
  const commitsLater = self.task.isTrusted && !isLast && !self.task.getWasDiscarded();
  const isKept = commitsLater || checkerCommit(self, true);
  if (isKept) {
    const file = self.task.file;
    if (file !== null) {
      self.p.clearCheckPending(file);
      const at = 0 + Math.trunc(file / 32);
      if (at < self.p.commits.checked.length) {
        const given = (1 << (file % 32)) >>> 0;
        const old = Relaxed.or(self.p.commits.checked, at, given);
      }
    }
  }
  return isKept;
}

/**
 * See the top of this file. Nothing may be in progress in the task.
 * `isBetweenFiles` means no file is being checked.
 * Returns true if the task continues, that is, if it isn't discarded.
 */
function checkerCommit(self: Checker, isBetweenFiles: boolean): boolean {
  const p = self.p;
  const view = self.task.getView();
  if (view !== null) p.commits.noteEntriesFound(view);
  const diagnosticsForCommit = takeDiagnosticsForCommit(self, isBetweenFiles);
  if (diagnosticsForCommit === null) {
    const view = self.task.getView();
    if (view !== null) view.forget();
    return !self.task.getWasDiscarded();
  }
  const immediateDiagnostics = diagnosticsForCommit[0];
  const reported = diagnosticsForCommit[1];
  if (immediateDiagnostics.length !== 0) p.publishReported(self.task.number(), immediateDiagnostics);
  if (self.task.getWasDiscarded()) return false;
  const all = self.task.uncommittedFiles.all();
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    const rankOfFile = p.files.rankOfFile(item);
    if (top === null || orderOf(rankOfFile, top) >= 0) {
      best = rankOfFile;
      top = rankOfFile;
    }
  }
  const rank = best ?? 0;
  const atCycles = pinned(self.task.takeLoggedAtCycles());
  const log = pinned(self.task.getBuffer().takeLog());
  const tables = tablesOf(p);
  let ring: Pinned<CycleCommit> | null;
  if (atCycles.length !== 0) {
    const recordKeys = pinned(new Vec<[u32, u64]>());
    const nodeKeys = pinned(new Vec<[u32, u32, u32]>());
    const all = atCycles.all();
    for (const [from, to] of all) {
      const from2 = from[0];
      const to2 = to[0];
      const logged: Lasting<[u32, u32][]> = from2 <= to2 && to2 <= log.recordKeys.length ? subarray(log.recordKeys.room, from2, to2) : [];
      recordKeys.add(pinned(identitiesOf(tables, self.task, logged)).all());
      const from3 = from[1];
      const to3 = to[1];
      nodeKeys.add(from3 <= to3 && to3 <= log.nodeKeys.length ? subarray(log.nodeKeys.room, from3, to3) : []);
    }
    const nodeKeysAll = nodeKeys.all();
    const files = pinned(new Vec<u32>());
    files.reserve(nodeKeysAll.length);
    for (const item of nodeKeysAll) {
      files.push(item[1]);
    }
    sharedSortUnstable6<u32>(files.all());
    files.dedup((x, y) => x === y);
    ring = new CycleCommit(
      /* number */ 0,
      SortedKeys.new(recordKeys),
      SortedKeys.newU32AndU32AndU32(nodeKeys),
      files.moved(),
      self.task.takeCycleMembers(),
    );
  } else {
    ring = null;
  }
  withholdUntilTheFileEnds(self, log, isBetweenFiles);
  const prepared = Commits.prepare(tables, self.task, log);
  const asked = nanoseconds(true);
  const committing = p.commits.committing.lock();
  let committingLives = true;
  try {
    const entered = nanoseconds(true);
    const waited = saturatingSubU64(entered, asked);
    const isInvalid = !self.task.isTrusted && self.task.getView() !== null && p.isInvalid(self.task);
    if (isInvalid) {
      self.undecidedVariances.become(p.undecidedVariances(self.task));
      const held = saturatingSubU64(nanoseconds(true), entered);
      committingLives = false;
      committing.drop();
      p.commits.noteCommit([0n, 0n], waited, held);
      self.task.discardUntilRecheck();
      return false;
    }
    const number = (committing.unsynchronizedValue + 1) >>> 0;
    committing.unsynchronizedValue = number;
    // Set before the commit stores, so a task that finds one of its entries also sees these.
    self.workAtLastError = 0n;
    const iterator: Pinned<Drain<FileId>> = self.filesWithErrors.drain();
    for (;;) {
      const file: FileId | null = iterator.inner.reversed.length > 0 ? iterator.inner.reversed.pop() : null;
      if (file === null) break;
      const at = 0 + Math.trunc(file / 32);
      if (at < p.commits.withErrors.length) {
        const given = (1 << (file % 32)) >>> 0;
        const old = Relaxed.or(p.commits.withErrors, at, given);
      }
    }
    if (self.errorsMetInLaterFiles.rows.keys.length !== 0) p.noteErrorsMetInLaterFiles(self.errorsMetInLaterFiles);
    if (self.unionsAwaited.rows.keys.length !== 0) p.noteUnionsAwaited(self.unionsAwaited);
    if (self.importsReferencedInLaterFiles.all.length !== 0) {
      using referenced = p.importsReferencedBefore.lock();
      referenced.unsynchronizedValue.extend2Drain(pinned(self.importsReferencedInLaterFiles.drain()));
    }
    if (self.nodesDeferredInEarlierFiles.all.length !== 0) {
      using noted = p.nodesDeferredByLaterFiles.lock();
      for (const [file, e] of self.nodesDeferredInEarlierFiles.all.all()) {
        const ofFile = noted.unsynchronizedValue.getOrInsertWith(file, () => HashMap.default2<ExprId, u32, typeof OfExprId>(OfExprId));
        ofFile.insert(e, Math.min(number, ofFile.getOr(e, number)));
      }
      self.nodesDeferredInEarlierFiles.places.clear();
      self.nodesDeferredInEarlierFiles.all.length = 0;
    }
    {
      using made = p.commits.numbers.ranks.lock();
      made.unsynchronizedValue.push(rank);
    }
    const view = self.task.getView();
    const began = view !== null ? view.began : 0;
    {
      using made = p.commits.numbers.began.lock();
      made.unsynchronizedValue.push(began);
    }
    p.commits.announceCycles(ring, number, () => {
      p.registerNotes(self.task);
    });
    const task = self.task;
    // Which of two tasks reports under a query is decided by the order of their commits.
    if (reported.length !== 0) {
      p.dropDiagnosticsOfLosers(reported, commit => {
        return task.getView()?.isOwn(commit) === true;
      });
      p.publishReported(task.number(), reported);
    }
    const stored = p.commits.store(tables, prepared, number);
    const held = saturatingSubU64(nanoseconds(true), entered);
    committingLives = false;
    committing.drop();
    p.commits.noteCommit(stored, waited, held);
    const taskView = task.getView();
    if (taskView !== null) taskView.hasCommitted(number);
    task.resumeWritingImmediately();
    task.getBuffer().recycleLog(log);
    task.getBuffer().recyclePrepared(prepared.entries);
    self.hasUncommittedMeasurementCycle = false;
    self.variancesAwaitingCommit.length = 0;
    return true;
  } finally {
    if (committingLives) committing.drop();
  }
}

/**
 * Entries the task stored under the nodes and symbols of a file it visited wait for the commit that follows the
 * file. If the task is discarded before that, another task rechecks the file and has to evaluate the same things
 * again. Evaluating an expression also leaves notes for the later passes over the file, like
 * `unresolvedIdentifiers`, and a task that hits a cached entry doesn't leave them.
 */
function withholdUntilTheFileEnds(self: Checker, log: Pinned<Log>, isBetweenFiles: boolean): void {
  const withheld = self.withheldUntilTheFileEnds;
  if (isBetweenFiles) {
    log.nodeKeys.add(withheld.all());
    withheld.length = 0;
    self.task.uncommittedFiles.length = 0;
    return;
  }
  const uncommitted = self.task.uncommittedFiles;
  let lastFile: u32 = NO_FILE;
  let isUncommitted: boolean = false;
  log.nodeKeys.retain(given => {
    if (given[1] !== lastFile) {
      lastFile = given[1];
      const x = lastFile;
      isUncommitted = uncommitted.all().includes(x);
    }
    if (isUncommitted) withheld.push(given);
    return !isUncommitted;
  });
}

/** Ends a task that `seeCommits` was called for, after its last `commitAfterFile`, on its own thread. */
export function endTaskAfterCommits(self: Checker): void {
  self.aotAnswers.outlivesTask = !self.task.getWasDiscarded() && self.task.own.isEmpty();
  self.task.end(self.p);
}

/** Drops the checker after `endTaskAfterCommits`. Returns what `Program.checkerReusing` can reuse. */
export function intoSpare(self: Checker): Pinned<Spare> {
  const spare = pinned(
    new Spare(
      self.task,
      self.taskFacts.moved(),
      self.simplified.slice(),
      self.reducedUnions.moved(),
      self.links.moved(),
      self.signatureLinks.moved(),
      self.widenedTypes.moved(),
      self.apparentTypesOfIntersections.moved(),
      self.aotAnswers.moved(),
      self.spareOfProbes,
      /* last */ self,
      subarray(self.inProgress.room, 0, IN_PROGRESS_AT_FIRST),
      self.namesOfOtherNumbers,
      self.recentMembers,
      self.recentSigParams,
      self.recentSigTypeParams,
      self.recentTypeParams,
      self.recentSteps,
    ),
  );
  spare.taskFacts.clear3();
  for (const item of spare.simplified) item.clear2();
  spare.reducedUnions.clear2();
  spare.links.clear();
  signatureLinksClear(spare.signatureLinks);
  spare.widenedTypes.clear2();
  spare.apparentTypesOfIntersections.clear2();
  spare.aotAnswers.endTask();
  spare.clearRecent();
  return spare;
}

/** Ends a task that `beginProbe` was called for and drops the checker, like `intoSpare`. */
export function endProbe(self: Checker): Pinned<Spare> {
  "use inline";
  self.task.end(self.p);
  return intoSpare(self);
}

export function cyclesEnteredIsEmpty(self: Pinned<Vec<Query>>): boolean {
  return self.length === 0;
}

/** Call after `setFirstInOrder`. See `Task.decidesVariances`. */
export function setFirstInRound(self: Checker, isFirst: boolean): void {
  self.task.setFirstInRound(isFirst);
}

export function cyclesEnteredLen(self: Pinned<Vec<Query>>): usize {
  return self.length;
}

export function cyclesEnteredAppend(self: Pinned<Vec<Query>>, later: Pinned<Vec<Query>>): void {
  "use inline";
  self.add(later.all());
  later.length = 0;
}

export function cyclesEnteredRetainWithinReachOf(self: Pinned<Vec<Query>>, files: Files, visited: Lasting<FileId[]>): void {
  const isReached = pinned(filesReachedFrom(files, vecCopied(visited)));
  self.retain(entry => {
    const file = queryFileThatNamesIt(entry);
    return file !== null && (isReached.room[file] || !files.module(file).isClosed);
  });
}

/** `Checker.computeRefusedInstantiations` */
export const enum RefusedInstantiations {
  None,
  Computed,
  StillRefused,
}

// From src/sema/check/commit.rs:
// - **One commit at a time.** Commits store under one mutex and are numbered from 1 in that order. The first entry for
//   a key wins. A thread that sleeps under the mutex, in front of another lock or in a page fault, keeps every other
//   commit waiting. So a commit first does all that needs no order (`Commits::prepare`), and takes no lock under the
//   mutex that it has no use for.
// - **A task that finds an entry also finds everything stored before it.** It doesn't evaluate the entry, so it misses
//   whatever that evaluation stored along the way unless it can find that too. A commit first stores the entries keyed
//   by a record, in log order, each with a release store, so an entry becomes visible after everything that was stored
//   while it was evaluated. Then it stores the entries keyed by a node or a symbol, each stamped with the commit's
//   number (`ByNode::stamps`). Then it announces that it has stored everything (`Numbers::stored`). Only then do the
//   entries with its number become visible, so they appear all at once, after the record-keyed entries.
// - **A file doesn't change under a statement.** The first time a task looks up a node of some file in a table, hit or
//   miss, it records the number of the last commit that has stored everything (`View::snapshot_of`). Until its own
//   walk reaches the next statement or deferred node with nothing in progress, entries under that file's nodes with a
//   higher number don't exist for it.
// - **The file a task visits doesn't change during the visit.** Its snapshot is taken when the visit begins and kept
//   to the end (`View::pin`). The task finds its own entries in its task-local part.
// - **A commit is valid or none of it is stored.** Some results depend on which of two evaluations came first in their
//   checker, and `Program::is_invalid` detects them. The serial order that a commit is compared with is the order of
//   the commits. An invalid commit discards what the task has done since its last commit. The task ends, and the
//   driver rechecks the file it was visiting right away, on any thread. The new task starts after the commit that the
//   old one conflicted with, so it finds those variances.
// - **A task that gives up at a limit isn't trusted** (`Checker::note_gave_up`). How far from a limit a computation
//   starts depends on what was computed before, which for a task includes the entries it found. It's discarded like an
//   invalid one, but its file waits for the last round. At a limit that every evaluation reaches, a task is trusted if
//   every earlier file is checked for good (`Checker::note_limit_for_every_caller`).
// - **A cycle is entered from the first file that leads to it.** What a query gets when it comes back around to
//   itself, or to a partial result it already has in place, depends on where the checker entered the cycle
//   (`Checker::close_ring_from`). `tsc --singleThreaded` enters from the first file in program order that leads there.
//   So a task is only trusted about a cycle if every file before the one it's visiting is checked for good. None of
//   those files leads to the cycle, or the task would have found the members' results (`Task::close_cycle`). Any other
//   task is discarded, and the driver rechecks its file once all earlier files are done.
//   - Earlier files that can't reach the cycle don't matter. If only importers of the current file can reach it, the task
//     is trusted once the earlier files of its own import cycle are done (`Checker::is_reachable_only_by_importers`).
//   - A discarded task stops at its next statement. The driver rechecks its file as soon as a commit resolves that cycle
//     (`Program::is_cycle_resolved`), on any thread. The recheck can be discarded at the file's next unresolved cycle.
//   - Once a file is discarded, one worker switches from the heavy files to the first unchecked files of the program, so
//     cycles that everything uses are resolved early.
// - **A cycle is seen whole or not at all.** A task has a snapshot per file but none for the record-keyed entries. So
//   it could miss one member of a cycle and hit the next, which doesn't close a cycle and isn't what any entry point
//   produces. The commit of a task that was trusted about a cycle follows a file, so none of it is withheld, and it
//   announces itself before it stores its first entry (`Numbers::with_a_cycle`). A task that hasn't been idle since
//   then publishes nothing immediately (`Task::overlaps_a_cycle_commit`). It's discarded if it has stored under a key
//   that the commit lists for its cycles (`Task::take_logged_at_cycles`), because that means it missed that entry
//   (`Checker::discard_if_missed_cycle_member`).
// - **The last round** is one task that checks the files that are still discarded, in program order, while nothing
//   else runs. It finds everything that was committed. Whatever it computes at a limit is final, as with a single
//   checker. It commits once, when it ends (`Checker::is_commit_due`).
// - **A diagnostic travels with the entry of the query that reported it**, in the same commit. It stays even if the
//   task is discarded later, because the recheck hits the cached entry and never reports the error. If the entry loses
//   the race, its diagnostic is dropped too (`Program::drop_diagnostics_of_losers`). Diagnostics from a file's own
//   walk belong to the file and are published by the commit that follows the end of the file. So are the entries the
//   task stored under the file's nodes (`Checker::withhold_until_the_file_ends`), with the diagnostics reported for
//   them.
// - **The first task in program order that gets to an error decides whether it's reported.** tsc ignores an error that a
//   later file causes in an earlier one, so a task only reports in its own file and in later files
//   (`Checker::is_left_to_an_earlier_file`). And whether tsc reports an error can depend on the context in which it first
//   gets there. So a task ignores what a task of a later file has stored under a file, if the later task found an error
//   there and this task would still report it (`View::hides`). A task only moves forward in program order, so it
//   never finds such entries of its own. This covers the entries under nodes, not those under records.
// - **A task that finds an error while it prints a message is only trusted if it's first**
//   (`Checker::discard_task_unless_first`). tsc drops what it finds two messages deep, and prints no types there, so it
//   doesn't go around a cycle that printing one would close. The check of an earlier file may get there in more messages
//   or in fewer, but not if it finds what the later task has stored.
// - **What's only checked if a query gets there is checked by a task that's first** (`Checker::keep_until_checked`).
//   `checkSourceFile` skips some nodes, for example the body of a `with` statement. Only the query that evaluates such a
//   node reports its errors, and a task that finds a result that follows from the node doesn't evaluate it. So a task
//   that does is only trusted if it's first, and publishes nothing until the end of the file. Whether the errors of such
//   a node are kept depends on what earlier files' checks have evaluated, so a file that has any is checked without what
//   later files' checks have stored under it (`Checker::discard_task_unless_it_sees_earlier_visits`).
//   - An error in a JSDoc type that `checkSourceFile` doesn't reach is only reported by the check of the type's file or
//     of an earlier one. So a task of a later file that finds one is only trusted if those files are checked for good, and
//     the others publish nothing until the end of the file (`Checker::keep_unreached_jsdoc_until_checked`).
// - **What a task stores about an expression of the file it visits never leaves the task**
//   (`crate::table::Location::KEEPS_VISITED_FILE_LOCAL`). That's most of what a check stores, and other tasks rarely
//   look it up. It's neither logged nor counted as a `Task::hold_back`.
// - **A record-keyed entry doesn't wait for a commit if nothing it depends on does** (`Task::may_write_immediately`).
//   That requires that neither its key nor its value is bound, and that since its evaluation began nothing was stored
//   that waits for a commit and nothing was read that's only valid for the checker's current stack
//   (`Task::hold_back`). Then everything its evaluation stored was also published immediately, before it. An entry
//   that's published immediately can't be rolled back. So a task stops publishing immediately from the moment
//   something happens that may get it discarded, or it stores the result of a resolution cycle, until its next commit
//   (`Task::stop_writing_immediately`).
// - **Results that depend on how deep the checker was never leave the task**: a base constraint that was cut short, a
//   comparison that succeeded because two types inside it counted as deeply nested, and the constraints and
//   comparisons that follow from either (`Checker::constraints_of_this_task`, `relations_of_this_task`). In a shared
//   table the first such result would stick for every task. They stay for the rest of the task, because its other
//   tables keep what was derived from them for that long.
// - Variances don't wait for a commit either, unless a query closed a cycle through their measurement, or the task only
//   commits between files. See `Claims`.
