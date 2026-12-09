"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { trailingOnesU64 } from "../../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { lockWithOthers } from "../../../rust/threads.ts";
import { Vec, filled, only, partitionPoint, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Ordered, Relaxed, bitOf, copyOver, subarray, u64, wrapU64 } from "dough";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { ExtractIf } from "../../model/alloc/vec/extract-if.ts";
import { LocalKey2 } from "../../model/std/thread/local.ts";
import type { BoundInInArena } from "../bind/index.ts";
import { BuiltinTypeSymbols } from "../check/aot/builtin-types.ts";
import { fileInClearCaches, fileInFreeLongLists, fileInOwnsItsLists } from "../hir.ts";
import type { FileInInArena } from "../node.ts";
import type { FileId, Files, ModuleWithTrees, TransientSymbol } from "../program.ts";
import { GuardedBy, GuardedBy2 } from "../../threading/guarded.ts";
import { newRwLock, rwLockReadGuardDrop } from "../../threading/index.ts";

let RETIRE_READ_HERE: PerThread<Pinned<LocalKey2<Pinned<Vec<Pinned<ModuleCell> | null>>>> | null> = null;

function READ(): Pinned<LocalKey2<Pinned<Vec<Pinned<ModuleCell> | null>>>> {
  return (RETIRE_READ_HERE ??= pinned(new LocalKey2<Pinned<Vec<Pinned<ModuleCell> | null>>>(__RUST_STD_INTERNAL_INIT().moved())));
}

function dropExtractIfU64AndPtrModuleCellFn(
  extractIfs: Pinned<
    ExtractIf<[u64, Pinned<ModuleCell> | null], Lasting<[u64, Pinned<ModuleCell> | null][]>, Gc<Ref<[u64, Pinned<ModuleCell> | null]>>>
  >,
): void {
  for (;;) {
    const left = extractIfs.rest;
    if (left.length === 0) break;
    extractIfs.rest = subarray(left, 1);
    const item = left[0];
    extractIfs.kept.push(item);
  }
}

const OUTSIDER: [usize, u64] = [0, 0n];

const KEEPS_NOTHING: [usize, u64] = [1, 0n];

const HERE: u8 = 0;

const LEAVING: u8 = 1;

const GONE: u8 = 2;

const KEPT: u8 = 3;

const READ_WITHOUT_REFERENCE: u32 = (1 << 31) >>> 0;

export const NO_CELL: u32 = 0xffffffff;

export class ModuleCell implements Value {
  readonly unwatchedAt: Inline<Lasting<(ModuleTrees | null)[]>, 1>;

  get unwatched(): ModuleTrees | null {
    return this.unwatchedAt[0];
  }

  set unwatched(x: ModuleTrees | null) {
    this.unwatchedAt[0] = x;
  }

  readonly isRipeAt: Inline<Lasting<boolean[]>, 1>;

  get isRipe(): boolean {
    return this.isRipeAt[0];
  }

  set isRipe(x: boolean) {
    this.isRipeAt[0] = x;
  }

  readonly stateAt: Inline<Bytes, 1> = new Uint8Array(1);

  get state(): u8 {
    return this.stateAt[0];
  }

  set state(x: u8) {
    this.stateAt[0] = x;
  }

  readonly awaitsCommitAt: Inline<Lasting<boolean[]>, 1>;

  get awaitsCommit(): boolean {
    return this.awaitsCommitAt[0];
  }

  set awaitsCommit(x: boolean) {
    this.awaitsCommitAt[0] = x;
  }

  readonly componentAt: Inline<Lasting<u32[]>, 1>;

  get component(): u32 {
    return this.componentAt[0];
  }

  set component(x: u32) {
    this.componentAt[0] = x;
  }

  readonly nextInComponentAt: Inline<Lasting<u32[]>, 1>;

  get nextInComponent(): u32 {
    return this.nextInComponentAt[0];
  }

  set nextInComponent(x: u32) {
    this.nextInComponentAt[0] = x;
  }

  readonly awaitedAt: Inline<Lasting<u32[]>, 1>;

  get awaited(): u32 {
    return this.awaitedAt[0];
  }

  set awaited(x: u32) {
    this.awaitedAt[0] = x;
  }

  constructor(
    public module: Pinned<ModuleWithTrees>,
    unwatched: ModuleTrees | null,
    isRipe: boolean,
    state: u8,
    awaitsCommit: boolean,
    component: u32,
    nextInComponent: u32,
    awaited: u32,
    readonly readers: Inline<Lasting<u64[]>, 4>,
    readonly settling: Inline<Pinned<GuardedBy2<true>>>,
  ) {
    this.unwatchedAt = [unwatched];
    this.isRipeAt = [isRipe];
    this.stateAt[0] = state;
    this.awaitsCommitAt = [awaitsCommit];
    this.componentAt = [component];
    this.nextInComponentAt = [nextInComponent];
    this.awaitedAt = [awaited];
  }

  moved(): ModuleCell {
    return new ModuleCell(
      this.module,
      this.unwatched,
      this.isRipe,
      this.state,
      this.awaitsCommit,
      this.component,
      this.nextInComponent,
      this.awaited,
      this.readers.slice(),
      this.settling.moved(),
    );
  }

  become(this: Pinned<ModuleCell>, other: ModuleCell): void {
    this.module = other.module;
    this.unwatched = other.unwatched;
    this.isRipe = other.isRipe;
    this.state = other.state;
    this.awaitsCommit = other.awaitsCommit;
    this.component = other.component;
    this.nextInComponent = other.nextInComponent;
    this.awaited = other.awaited;
    copyOver(this.readers, 0, other.readers);
    this.settling.become(other.settling);
  }

  static new(module: Pinned<ModuleWithTrees>): ModuleCell {
    "use inline";
    return new ModuleCell(
      module,
      /* unwatched */ module.trees,
      /* isRipe */ false,
      /* state */ HERE,
      /* awaitsCommit */ false,
      /* component */ NO_CELL,
      /* nextInComponent */ NO_CELL,
      /* awaited */ 0,
      /* readers */ new Array<u64>(4).fill(0n),
      /* settling */ GuardedBy2.new<true>(true).moved(),
    );
  }

  trees(this: Pinned<ModuleCell>): ModuleTrees {
    "use inline";
    const trees = this.unwatchedAt[0];
    if (trees === null) return this.readWatched();
    return trees;
  }

  treesMut(this: Pinned<ModuleCell>): ModuleTrees {
    return this.module.trees;
  }

  erased(this: Pinned<ModuleCell>): Pinned<ModuleCell> | null {
    return this;
  }

  stopAwaitingCommit(this: Pinned<ModuleCell>): boolean {
    const did = Ordered.exchange(this.awaitsCommitAt, 0, false);
    if (did) {
      let was: usize = Ordered.load(AWAITED_COMMITS, 0);
      let isDone = false;
      while (!isDone) {
        const old = Ordered.compareExchange(AWAITED_COMMITS, 0, was, was - 1);
        isDone = old === was;
        was = old;
      }
    }
    return did;
  }

  decrementAwaited(this: Pinned<ModuleCell>): boolean {
    return Ordered.sub(this.awaitedAt, 0, 1) === 1;
  }

  beginWatch(this: Pinned<ModuleCell>): void {
    using settling = this.settling.lock();
    if (this.stateAt[0] !== HERE) return;
    Ordered.store(this.unwatchedAt, 0, null);
    using tasks = TASKS.lock();
    const time = tasks.unsynchronizedValue.time;
    tasks.unsynchronizedValue.time = wrapU64(tasks.unsynchronizedValue.time + 1n);
    tasks.unsynchronizedValue.unripe.push([time, this.erased()]);
  }

  endWatch(this: Pinned<ModuleCell>): void {
    "use inline";
    const given: ModuleTrees | null = this.module.trees;
    Ordered.store(this.unwatchedAt, 0, given);
  }

  readWatched(this: Pinned<ModuleCell>): ModuleTrees {
    "use cold";
    this.beginReading();
    return this.module.trees;
  }

  beginReading(this: Pinned<ModuleCell>): void {
    const mine = TASK();
    const [word, bit] = mine.value;
    if (word === KEEPS_NOTHING[0] && bit === KEEPS_NOTHING[1]) return;
    if (word === OUTSIDER[0] && bit === OUTSIDER[1]) {
      this.keepForReader();
      return;
    }
    if ((this.readers[word] & bit) !== 0n) return;
    const old = Ordered.or(this.readers, word, bit);
    const localkey = READ();
    localkey.value.push(this.erased());
    const old2 = Ordered.load(this.stateAt, 0);
    if (old2 === LEAVING || old2 === GONE) {
      const settling = this.settling.lock();
      let isGone: boolean;
      try {
        isGone = this.stateAt[0] === GONE;
      } finally {
        settling.drop();
      }
      if (isGone) this.stopReaderOfFreedTrees();
    }
  }

  stopReaderOfFreedTrees(this: Pinned<ModuleCell>): never {
    "use cold";
    unreachable();
  }

  keepForReader(this: Pinned<ModuleCell>): void {
    "use inline";
    if (Ordered.load(this.stateAt, 0) === KEPT) return;
    if (!moduleCellKeepWhatIsHere(this)) this.stopReaderOfFreedTrees();
  }

  letGo(this: Pinned<ModuleCell>): void {
    using settling = this.settling.lock();
    if (this.stateAt[0] !== HERE) return;
    Ordered.store(this.stateAt, 0, LEAVING);
    const all = this.readers;
    if (
      anyFrom(0, 4, i => {
        return Ordered.load(all, i) !== 0n;
      })
    ) {
      Ordered.store(this.stateAt, 0, HERE);
      return;
    }
    const trees = this.module.trees;
    if (trees.hir.lazy.block.isEmpty() && trees.bound.block.isEmpty()) {
      Ordered.store(this.stateAt, 0, KEPT);
      this.endWatch();
      return;
    }
    if (fileInOwnsItsLists(trees.hir)) fileInClearCaches(trees.hir);
    fileInFreeLongLists(trees.hir);
    trees.bound.freeLongLists();
    Ordered.store(this.stateAt, 0, GONE);
  }

  isReadWithoutReference(this: Pinned<ModuleCell>): boolean {
    // Not `facts.hasExportStars`, which stays set after `freeTree`.
    const holds =
      this.module.module.isReadByEveryTask ||
      !this.module.module.isClosed ||
      this.module.module.importsFromUnresolvedReexports ||
      holdsFor(this.trees().bound.exportStars, list => (list !== null ? list.all() : []).length !== 0);
    return holds || BuiltinTypeSymbols.canListDeclarationsOf(this.trees().hir);
  }
}

let TASK_HERE: PerThread<Gc<Ref<[usize, u64]>> | null> = null;

function TASK(): Gc<Ref<[usize, u64]>> {
  return (TASK_HERE ??= boxed(OUTSIDER));
}

class Pin implements Value {
  constructor(readonly began: u64) {}
}

const PIN_NONE: Pin = new Pin(0xffffffffffffffffn);

let PIN_HERE: PerThread<Gc<Ref<Pin>> | null> = null;

function PIN(): Gc<Ref<Pin>> {
  return (PIN_HERE ??= boxed(PIN_NONE));
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Vec<Pinned<ModuleCell> | null>> {
  return new Vec<Pinned<ModuleCell> | null>();
}

class Tasks implements Value {
  constructor(
    public time: u64,
    readonly running: Inline<Pinned<Vec<u64>>>,
    readonly taken: Inline<Lasting<u64[]>, 4>,
    readonly unripe: Inline<Pinned<Vec<[u64, Pinned<ModuleCell> | null]>>>,
    /** In the order of their times. */
    readonly unread: Inline<Pinned<VecDeque<UnreadBlock>>>,
  ) {}

  moved(): Tasks {
    return new Tasks(this.time, this.running.moved(), this.taken.slice(), this.unripe.moved(), this.unread.moved());
  }

  pin(this: Pinned<Tasks>): Pin {
    return new Pin(this.time);
  }
}

/** A block that only the tasks that had begun by `time` may still be reading. */
export class UnreadBlock implements Value {
  constructor(
    readonly time: u64,
    readonly session: u64,
    readonly block: Bytes,
  ) {}
}

export const TASKS: Pinned<GuardedBy<Pinned<Tasks>, never>> = GuardedBy.new<Pinned<Tasks>, never>(
  pinned(
    new Tasks(
      /* time */ 0n,
      /* running */ new Vec<u64>(),
      /* taken */ [0n, 0n, 0n, 0n],
      /* unripe */ new Vec<[u64, Pinned<ModuleCell> | null]>(),
      VecDeque.default<UnreadBlock>(),
    ),
  ),
);

const TASKS_ENDED: Lasting<u64[]> = only<u64>(0n);

const AWAITED_COMMITS: Lasting<usize[]> = only<usize>(0);

export const RELEASING_RIPE_CELLS: Lasting<u32[]> = only<u32>(newRwLock(true));

export function moduleCellKeepWhatIsHere(self: Pinned<ModuleCell>): boolean {
  "use alone";
  "use among threads";
  using settling = self.settling.lock();
  const isHere = self.stateAt[0] !== GONE;
  if (isHere) {
    Ordered.store(self.stateAt, 0, KEPT);
    self.endWatch();
  }
  return isHere;
}

/** The HIR and the binder's tables, which `Files.freeTree` and `ModuleCell.letGo` overwrite while other tasks run. */
export class ModuleTrees {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    /**
     * Lives as long as `bound`. Whether an alias resolves to the symbol synthesized for it can
     * only be decided from types.
     */
    readonly transientSymbols: Inline<Pinned<Vec<TransientSymbol>>>,
  ) {}
}

function numberComponents(starts: Lasting<u32[]>, targets: Lasting<u32[]>): [Pinned<Vec<u32>>, usize] {
  const count = starts.length - 1;
  const foundAt = pinned(vecOf<u32>(filled<u32>(count, NONE)));
  const leadsBackTo = pinned(vecOf<u32>(filled<u32>(count, 0)));
  const componentOf = pinned(vecOf(filled<u32>(count, NONE)));
  const open = pinned(new Vec<u32>());
  const path = pinned(new Vec<[u32, u32]>());
  let found: u32 = 0;
  let components: u32 = 0;
  for (let root = 0; root < count; root++) {
    if (foundAt.room[root] !== NONE) continue;
    path.push([root, starts[root]]);
    for (;;) {
      const last = path.length - 1;
      if (path.length === 0) break;
      const file = path.room[last][0];
      const next = path.room[last][1];
      if (foundAt.room[file] === NONE) {
        foundAt.room[file] = found;
        leadsBackTo.room[file] = found;
        found = (found + 1) >>> 0;
        open.push(file >>> 0);
      }
      if (next < starts[file + 1]) {
        path.room[last] = [path.room[last][0], (path.room[last][1] + 1) >>> 0];
        const target = targets[next];
        if (foundAt.room[target] === NONE) path.push([target, starts[target]]);
        else if (componentOf.room[target] === NONE) leadsBackTo.room[file] = Math.min(leadsBackTo.room[file], foundAt.room[target]);
        continue;
      }
      if (path.length > 0) path.pop();
      if (path.length > 0) {
        const parent = path.room[path.length - 1][0];
        leadsBackTo.room[parent] = Math.min(leadsBackTo.room[parent], leadsBackTo.room[file]);
      }
      if (leadsBackTo.room[file] === foundAt.room[file]) {
        while (open.length > 0) {
          const member = open.pop();
          componentOf.room[member] = components;
          if (member === file) break;
        }
        components = (components + 1) >>> 0;
      }
    }
  }
  return [componentOf, components];
}

const NONE: u32 = 0xffffffff;

function filesForEachFileReferredTo(self: Files, file: usize, each: (a: u32) => void): void {
  const module = self.modules.room[file].module.module;
  const all = module.edges;
  const iterator = pinned(module.imports.getValues());
  const codeEdges = module.codeEdges;
  for (const target of all) each(target);
  for (let target: FileId | null = iterator.next(); target !== null; target = iterator.next()) each(target);
  for (const target of codeEdges) each(target);
}

function filesBeginWatchOf(self: Files, file: u32): void {
  "use inline";
  if (file !== 0) self.modules.room[file].beginWatch();
}

export function filesLetTreesGoBehind(self: Files, files: Lasting<FileId[]>): void {
  const count = self.modules.length;
  const starts = pinned(roomy<u32>(count + 1));
  const targets = pinned(new Vec<u32>());
  for (let file = 0; file < count; file++) {
    starts.push(targets.length);
    filesForEachFileReferredTo(self, file, target => {
      targets.push(target);
    });
  }
  starts.push(targets.length);
  const [componentOf, componentCount]: [Pinned<Vec<u32>>, usize] = numberComponents(starts.all(), targets.all());
  const firstOf2 = pinned(vecOf<u32>(filled<u32>(componentCount, NO_CELL)));
  const all = self.modules.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const cell = all[i];
    const at = componentOf.room[i];
    const given = firstOf2.room[at];
    cell.nextInComponentAt[0] = given;
    firstOf2.room[at] = i >>> 0;
  }
  const awaited = pinned(vecOf<u32>(filled<u32>(componentCount, 0)));
  const moduleCells = self.modules.all();
  for (let file = 0; file < moduleCells.length; file++) {
    const cell = moduleCells[file];
    const component = componentOf.room[file];
    const given = firstOf2.room[component];
    cell.componentAt[0] = given;
    if (cell.stateAt[0] !== GONE && cell.isReadWithoutReference())
      awaited.room[component] = (awaited.room[component] | READ_WITHOUT_REFERENCE) >>> 0;
    const from = starts.room[file];
    const to = starts.room[file + 1];
    for (let i = from; i < to; i++) {
      const target = targets.room[i];
      const other = componentOf.room[target];
      awaited.room[other] = (awaited.room[other] + bitOf(other !== component)) >>> 0;
    }
  }
  for (const module of self.modulesWithNestedExportCollisions) {
    const at = componentOf.room[module.file];
    awaited.room[at] = (awaited.room[at] | READ_WITHOUT_REFERENCE) >>> 0;
  }
  let listed: usize = 0;
  for (const file of files) {
    if (!Relaxed.exchange(self.modules.room[file].awaitsCommitAt, 0, true)) {
      const at = componentOf.room[file];
      awaited.room[at] = (awaited.room[at] + 1) >>> 0;
      listed++;
    }
  }
  const given = listed;
  let was: usize = Ordered.load(AWAITED_COMMITS, 0);
  let isDone = false;
  while (!isDone) {
    const old = Ordered.compareExchange(AWAITED_COMMITS, 0, was, was + given);
    isDone = old === was;
    was = old;
  }
  for (let component = componentCount - 1; component >= 0; component--) {
    const first = firstOf2.room[component];
    const given = awaited.room[component];
    self.modules.room[first].awaitedAt[0] = given;
    if (awaited.room[component] !== 0) continue;
    let member: u32 = first;
    while (member !== NO_CELL) {
      const from = starts.room[member];
      const to = starts.room[member + 1];
      for (let i = from; i < to; i++) {
        const target = targets.room[i];
        const other = componentOf.room[target];
        awaited.room[other] = (awaited.room[other] - bitOf(other !== component)) >>> 0;
      }
      filesBeginWatchOf(self, member);
      member = self.modules.room[member].nextInComponentAt[0];
    }
  }
}

export function filesNoteCommit(self: Files, file: FileId): void {
  const cell = self.modules.room[file];
  if (!cell.stopAwaitingCommit()) return;
  // The task can `repin` before it calls `freeTree`, so it holds the trees as a reader until it ends.
  cell.beginReading();
  const first = cell.componentAt[0];
  if (!self.modules.room[first].decrementAwaited()) return;
  const done = pinned(vecOf<u32>([first]));
  while (done.length > 0) {
    const first = done.pop();
    let member: u32 = first;
    while (member !== NO_CELL) {
      filesBeginWatchOf(self, member);
      filesForEachFileReferredTo(self, member, target => {
        const other = self.modules.room[target].componentAt[0];
        if (other !== first && self.modules.room[other].decrementAwaited()) {
          done.push(other);
          return;
        }
      });
      member = self.modules.room[member].nextInComponentAt[0];
    }
  }
}

export function filesIsTreeGone(self: Files, file: FileId): boolean {
  "use inline";
  return Ordered.load(self.modules.room[file].stateAt, 0) === GONE;
}

export function filesIsTreeKept(self: Files, file: FileId): boolean {
  "use inline";
  return Ordered.load(self.modules.room[file].stateAt, 0) === KEPT;
}

export function filesKeepTree(self: Files, file: FileId): void {
  "use inline";
  self.modules.room[file].keepForReader();
}

export function filesLetNoMoreTreesGo(self: Files): void {
  "use inline";
  for (const module of self.modules.all()) moduleCellKeepWhatIsHere(module);
}

export function filesForgetWhatWent(self: Files, index: usize): void {
  "use inline";
  const cell = self.modules.room[index];
  Ordered.store(cell.stateAt, 0, KEPT);
  cell.endWatch();
}

/** Reads what is left of trees, whether or not they are gone, and is no reader that `letGo` waits for. */
export class ReadingWithoutKeeping implements Value {
  unused: u8 = 0;

  constructor(readonly value: [usize, u64]) {}

  /** Call only while no task runs. */
  static begin(): ReadingWithoutKeeping {
    "use inline";
    const mine = TASK();
    const old = mine.value;
    mine.value = KEEPS_NOTHING;
    return new ReadingWithoutKeeping(old);
  }

  drop(this: Pinned<ReadingWithoutKeeping>): void {
    "use inline";
    const mine = TASK();
    mine.value = this.value;
  }

  [Symbol.dispose](this: Pinned<ReadingWithoutKeeping>): void {
    "use inline";
    this.drop();
  }
}

const HAS_UNREAD_BLOCKS: Lasting<boolean[]> = only<boolean>(false);

export class ReadingTask implements Value {
  constructor(
    readonly bit: [usize, u64],
    readonly outer: [usize, u64],
    readonly outerPin: Pin,
    readonly readByOuter: Inline<Pinned<Vec<Pinned<ModuleCell> | null>>>,
  ) {}

  static begin(): ReadingTask {
    const tasks = TASKS.lock();
    let tasksLives = true;
    try {
      const all = tasks.unsynchronizedValue.taken;
      const word = positionFrom(0, 4, i => all[i] !== 0xffffffffffffffffn);
      let bit: [usize, u64];
      if (word !== null) {
        const bit2 = wrapU64(1n << u64(trailingOnesU64(tasks.unsynchronizedValue.taken[word])));
        tasks.unsynchronizedValue.taken[word] |= bit2;
        bit = [word, bit2];
      } else {
        bit = OUTSIDER;
      }
      const began = tasks.unsynchronizedValue.time;
      tasks.unsynchronizedValue.running.push(began);
      const mine = TASK();
      const old = mine.value;
      mine.value = bit;
      const mine2 = PIN();
      const old2 = mine2.value;
      mine2.value = tasks.unsynchronizedValue.pin();
      const localkey = READ();
      const x = pinned(localkey.value.taken());
      return new ReadingTask(bit, /* outer */ old, /* outerPin */ old2, /* readByOuter */ x.moved());
    } finally {
      if (tasksLives) tasks.drop();
    }
  }

  drop(this: Pinned<ReadingTask>): void {
    const read = READ();
    const x = pinned(this.readByOuter.taken());
    const read2 = pinned(read.value.moved());
    read.value.become(x);
    const mine = TASK();
    mine.value = this.outer;
    const [word, bit] = this.bit;
    const isMoreToLower = Ordered.load(AWAITED_COMMITS, 0) !== 0;
    for (const module of read2.all()) {
      const module2 = module!;
      const given = wrapU64(~bit);
      const old = Ordered.and(module2.readers, word, given);
      if (isMoreToLower && Ordered.load(module2.isRipeAt, 0)) module2.letGo();
    }
    lockWithOthers(RELEASING_RIPE_CELLS);
    const releasing = RELEASING_RIPE_CELLS;
    try {
      const tasks = TASKS.lock();
      let moduleCells: [Pinned<Vec<[u64, Pinned<ModuleCell> | null]>>, Pinned<Vec<UnreadBlock>>];
      try {
        tasks.unsynchronizedValue.taken[word] &= wrapU64(~bit);
        const mine = PIN();
        const old = mine.value;
        mine.value = this.outerPin;
        const began = old.began;
        const all = tasks.unsynchronizedValue.running.all();
        const at = positionFrom(0, all.length, i => all[i] === began);
        tasks.unsynchronizedValue.running.swapRemoveNumber(at!);
        const oldAdd = Relaxed.add(TASKS_ENDED, 0, 1n);
        const tasksAll = tasks.unsynchronizedValue.running.all();
        let best: u64 | null = null;
        let top: u64 | null = null;
        for (const item of tasksAll) {
          if (top === null || orderOf(item, top) < 0) {
            best = item;
            top = item;
          }
        }
        const first = best ?? 0xffffffffffffffffn;
        const tasksModuleCells = tasks.unsynchronizedValue.unripe.taken().all();
        const list = pinned(vecOf(tasksModuleCells));
        const iterator: Pinned<
          ExtractIf<
            [u64, Pinned<ModuleCell> | null],
            Lasting<[u64, Pinned<ModuleCell> | null][]>,
            Gc<Ref<[u64, Pinned<ModuleCell> | null]>>
          >
        > = new ExtractIf<
          [u64, Pinned<ModuleCell> | null],
          Lasting<[u64, Pinned<ModuleCell> | null][]>,
          Gc<Ref<[u64, Pinned<ModuleCell> | null]>>
        >(tasks.unsynchronizedValue.unripe, list.all(), entry => entry.value[0] < first);
        const ripe = pinned(new Vec<[u64, Pinned<ModuleCell> | null]>());
        try {
          for (let next = iterator.nextU64AndMaybeModuleCell(); next !== null; next = iterator.nextU64AndMaybeModuleCell()) ripe.push(next);
        } finally {
          dropExtractIfU64AndPtrModuleCellFn(iterator);
        }
        const from = tasks.unsynchronizedValue.unread.head;
        const count = partitionPoint(
          tasks.unsynchronizedValue.unread.all.room,
          from,
          tasks.unsynchronizedValue.unread.all.length,
          entry => entry.time < first,
        );
        let drainUnreadBlock = tasks.unsynchronizedValue.unread.drainUnreadBlock([count, count]);
        const unread = pinned(new Vec<UnreadBlock>());
        for (;;) {
          const left = drainUnreadBlock.first;
          if (left.length > 0) drainUnreadBlock = drainUnreadBlock.withFirst(subarray(left, 1));
          if (left.length === 0) break;
          unread.push(left[0]);
        }
        moduleCells = [ripe, unread];
      } finally {
        tasks.drop();
      }
      const [ripe, unread] = moduleCells;
      for (const item of unread.all()) {
      }
      const ripeModuleCells = ripe.all();
      for (const [, module] of ripeModuleCells) {
        const module2 = module!;
        Ordered.store(module2.isRipeAt, 0, true);
        if (isMoreToLower) module2.letGo();
      }
      return;
    } finally {
      rwLockReadGuardDrop(releasing);
    }
  }

  [Symbol.dispose](this: Pinned<ReadingTask>): void {
    "use inline";
    this.drop();
  }
}
