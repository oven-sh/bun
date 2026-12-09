"use on demand";
"use among threads";
import { orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../../rust/core.ts";
import { log64, maxU64, saturatingSubU64 } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../../rust/lists.ts";
import { Vec, filled, madeTimes, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ctz64, int, popcount64, subarray, u64, wrapU64 } from "dough";
import { INDEX_RUNTIME, indexIsValid } from "../../ast/base.ts";
import { dataTag, tagIsPrimitiveLiteral } from "../../ast/expr.ts";
import { FLAGS_CROSS_CHUNK_REQUIRE } from "../../ast/import-record.ts";
import { Loader } from "../../ast/loader.ts";
import type { Part } from "../../ast/nodes.ts";
import { DataKind } from "../../ast/stmt.ts";
import type { Target } from "../../ast/target.ts";
import { WrapKind } from "../bundle-v2.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsParts, multiArrayListItemsTarget } from "../bundled-ast.ts";
import { multiArrayListItemsLoader, multiArrayListItemsSource } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import {
  Kind,
  multiArrayListItemsEntryBits,
  multiArrayListItemsEntryBitsMut,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsFlags,
  multiArrayListItemsResolvedExports,
  multiArrayListItemsSortedAndFilteredExportAliases,
  multiArrayListItemsSourceIndex,
} from "../linker-graph.ts";
import { compileModeIsExecutable } from "../options.ts";
import { ArrayHashMap, AutoContext, MapEntryKind, autoContextEql_U8s, autoContextHash_U8s } from "../../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetBytes,
  autoBitSetClone,
  autoBitSetCount,
  autoBitSetEql,
  autoBitSetFindFirstSet,
  autoBitSetHasIntersection,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetIterator,
  autoBitSetSet,
  autoBitSetSetUnion,
  autoBitSetSubsetOf,
  autoBitSetUnset,
  autoBitSetWords,
  copyAutoBitSet,
} from "../../collections/bit-set.ts";
import { atomEq, boxU8sEqPartialEq, boxU8sHash, u32Hash } from "../../common/answers.ts";
import { OfUsizeAndUsize } from "../../common/manuals.ts";
import { BinaryHeap } from "../../model/alloc/collections/binary-heap.ts";
import { allocSliceCopy2, allocSliceFillCopy } from "../../model/alloc/mimalloc-arena.ts";

/**
 * `Part.canBeRemovedIfUnused` (`Parser.stmtsCanBeRemovedIfUnused`)
 * is the parser's tree-shaking verdict, which also says "keep" for statements
 * that do nothing at the top level but must survive for other reasons:
 * `export * from` / `export {} from` (the re-exports are tracked separately),
 * the linker's empty entry-point part, and a text loader's `export default "…"`.
 */
export function partHasNoSideEffects(part: Pinned<Part>): boolean {
  if (part.canBeRemovedIfUnused) return true;
  const all = part.stmts;
  let found: boolean = true;
  for (const item of all) {
    const data = item.data;
    let holds: boolean;
    switch (data.kind) {
      case DataKind.SImport:
      case DataKind.SExportStar:
      case DataKind.SExportFrom:
      case DataKind.SExportClause:
      case DataKind.SFunction:
      case DataKind.SEmpty:
        holds = true;
        break;
      case DataKind.SLazyExport: {
        const expr = data.value;
        holds = tagIsPrimitiveLiteral(dataTag(expr.value));
        break;
      }
      default:
        holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** The files sharing one chunk key (`File.entryBits`). */
class Group implements Value {
  constructor(
    /** Summed source bytes (plus those folded in). */
    public size: u64,
    /**
     * `null` once two files disagree. An entry chunk keeps its entry's side
     * (`IS_BROWSER_CHUNK_FROM_SERVER_BUILD`), so a browser-target group must
     * not fold into a server one.
     */
    public target: Target | null,
    public bits: AutoBitSet,
    /**
     * Entries whose loading implies this group is loaded. Starts as `bits`
     * and only grows: folding adds the target's entries to everything the
     * target newly imports. Every static dependency's `loaded` is a superset
     * of its importer's.
     */
    public loaded: AutoBitSet,
    public loadedCount: usize,
    /**
     * Rule 2 last considered folding this group in the pass that started at
     * this tick; nothing that could give it a target has happened since
     * unless `recheck` is set, an entry of `loaded` has a newer `entryTick`,
     * or (`wantsInits`) something was folded at all.
     */
    public checkedAt: u32,
    public recheck: boolean,
    public wantsInits: boolean,
    /** Neither merged nor merged into. */
    readonly pinned: boolean,
    /** See `entriesLoadedMidEvaluation`. */
    public loadsMidEvaluation: AutoBitSet | null,
    /** Every live part of every file is side-effect free. */
    public pure: boolean,
    /**
     * Groups holding files that this group's live parts statically import
     * or depend on, and (rule 2 only) the groups importing this one.
     */
    readonly deps: Inline<Pinned<Vec<usize>>>,
    readonly importers: Inline<Pinned<Vec<usize>>>,
    /**
     * Wrapped modules (source indices) the group's side-effect-free files
     * `init_x()` / `require_x()` at the top level, and the ones any of its
     * unwrapped files do. Sorted.
     */
    readonly needsInit: Inline<Pinned<Vec<u32>>>,
    readonly providesInit: Inline<Pinned<Vec<u32>>>,
    /**
     * Position in a topological order of the live groups' static imports
     * (importer before imported).
     */
    public topo: u32,
    /** `Some(target)` once folded into another group. */
    public mergedInto: usize | null,
    /** ... by rule 2, which checked `needsInit` against the target. */
    public hoisted: boolean,
  ) {}

  loadsEntryOf(this: Pinned<Group>, entries: AutoBitSet): boolean {
    "use inline";
    const autoBitSet = this.loadsMidEvaluation;
    return autoBitSet !== null && autoBitSetHasIntersection(autoBitSet, entries);
  }

  static new(target: Target, bits: AutoBitSet, pinned: boolean, firstSource: u32): Group {
    "use inline";
    return new Group(
      /* size */ 0n,
      target,
      autoBitSetClone(bits),
      /* loaded */ autoBitSetClone(bits),
      /* loadedCount */ 0,
      /* checkedAt */ 0,
      /* recheck */ false,
      /* wantsInits */ false,
      pinned,
      /* loadsMidEvaluation */ null,
      /* pure */ true,
      /* deps */ new Vec<usize>(),
      /* importers */ new Vec<usize>(),
      /* needsInit */ new Vec<u32>(),
      /* providesInit */ new Vec<u32>(),
      /* topo */ 0,
      /* mergedInto */ null,
      /* hoisted */ false,
    );
  }
}

function mergeSorted<T>(into: Pinned<Vec<T>>, from: Lasting<T[]>): void {
  "use inline";
  if (from.length === 0) return;
  into.add(from);
  sortPart(into.room, 0, into.length, (x, y) => orderOf(x, y));
  into.dedup((x, y) => x === y);
}

/**
 * Fold `from` into `into`: `into` inherits the size, dependencies, load
 * conditions and impurity; the files are re-keyed through `resolve` at the
 * end.
 */
function fold(groups: Lasting<Pinned<Group>[]>, from: usize, into: usize): void {
  groups[from].mergedInto = into;
  let source: Pinned<Group>;
  let target: Pinned<Group>;
  if (from < into) {
    const a = subarray(groups, 0, into);
    const b = subarray(groups, into);
    source = a[from];
    target = b[0];
  } else {
    const a = subarray(groups, 0, from);
    const b = subarray(groups, from);
    source = b[0];
    target = a[into];
  }
  target.size = wrapU64(target.size + source.size);
  target.pure &&= source.pure;
  target.loaded = autoBitSetSetUnion(target.loaded, source.loaded);
  const all: Lasting<[Pinned<Vec<usize>>, Pinned<Vec<usize>>][]> = [
    [target.deps, source.deps],
    [target.importers, source.importers],
  ];
  for (const [t, s] of all) {
    mergeSorted<usize>(t, s.all());
    t.retain(given => given !== into && given !== from);
    s.length = 0;
  }
  mergeSorted<u32>(target.needsInit, source.needsInit.all());
  mergeSorted<u32>(target.providesInit, source.providesInit.all());
  const loads = source.loadsMidEvaluation === null ? null : copyAutoBitSet(source.loadsMidEvaluation);
  source.loadsMidEvaluation = null;
  if (loads !== null) target.loadsMidEvaluation = unionInto(target.loadsMidEvaluation, loads);
}

function unionInto(slot: AutoBitSet | null, bits: AutoBitSet): AutoBitSet | null {
  "use inline";
  if (slot !== null) {
    const ref = new Ref<AutoBitSet>(slot);
    ref.value = autoBitSetSetUnion(ref.value, bits);
    slot = ref.value;
    return slot;
  }
  slot = copyAutoBitSet(bits);
  return slot;
}

/** Follow `mergedInto` links to the group that now owns the files. */
function resolve(groups: Lasting<Pinned<Group>[]>, index: usize): usize {
  "use inline";
  for (;;) {
    const into = groups[index].mergedInto;
    if (into === null) break;
    index = into;
  }
  return index;
}

/**
 * Per-attempt scratch for `collectNewlyLoaded`; `visited` is epoch-stamped
 * so each attempt resets it in O(1).
 */
class Scratch implements Value {
  constructor(
    readonly visited: Inline<Pinned<Vec<u64>>>,
    public epoch: u64,
    readonly stack: Inline<Pinned<Vec<usize>>>,
    /**
     * `candidate` plus the side-effect-free groups the target's extra entries
     * would start loading.
     */
    readonly newlyLoaded: Inline<Pinned<Vec<usize>>>,
  ) {}

  nextEpoch(this: Pinned<Scratch>): u64 {
    "use inline";
    this.epoch = wrapU64(this.epoch + 1n);
    return this.epoch;
  }
}

/**
 * `from` statically imports `to`, directly or through other groups. Every
 * edge goes up in `topo`, so nothing past `to` there needs visiting.
 */
function reaches(groups: Lasting<Pinned<Group>[]>, from: usize, to: usize, scratch: Pinned<Scratch>): boolean {
  const bound = groups[to].topo;
  if (groups[from].topo >= bound) return from === to;
  const epoch = scratch.nextEpoch();
  scratch.stack.length = 0;
  scratch.stack.push(from);
  scratch.visited.room[from] = epoch;
  while (scratch.stack.length > 0) {
    const g = scratch.stack.pop();
    for (const d of groups[g].deps.all()) {
      const d2 = resolve(groups, d);
      if (d2 === to) return true;
      if (groups[d2].topo < bound) {
        const old = scratch.visited.room[d2];
        scratch.visited.room[d2] = epoch;
        if (old !== epoch) scratch.stack.push(d2);
      }
    }
  }
  return false;
}

/**
 * Every `x` in `needs` (top-level `init_x()` / `require_x()` calls) lives in
 * a chunk other than `merged` whose own top level makes the same call. Code
 * making the call imports `init_x` / `require_x` from that chunk, so the
 * chunk has run to completion first and the call finds `x` initialized.
 */
function initsProvided(
  groups: Lasting<Pinned<Group>[]>,
  groupOfFile: Lasting<usize[]>,
  needs: Lasting<u32[]>,
  merged: [usize, usize],
): boolean {
  const found = needs.every(item => {
    const home = resolve(groups, groupOfFile[item]);
    return (
      !(home === merged[0] || home === merged[1]) &&
      !(searchBy(groups[home].providesInit.all(), x => orderOf(x, item)) instanceof ThrownUsize)
    );
  });
  return found;
}

/**
 * `topo` for every live group: Kahn's algorithm, releasing ties in order of
 * how many entries load the group so a fold target (loaded by a superset)
 * tends to sort after the groups that would start importing it. False if the
 * groups' imports already form a cycle, which `entryBits` cannot produce (an
 * importer's key is a subset of the imported file's); `reaches` would then
 * prune wrongly, so rule 2 stops.
 */
function numberTopologically(groups: Lasting<Pinned<Group>[]>, indegree: Pinned<Vec<u32>>): boolean {
  indegree.length = 0;
  indegree.resize(groups.length, 0);
  const end = groups.length;
  for (let g = 0; g < end; g++) {
    if (groups[g].mergedInto !== null) continue;
    const groupsEnd = groups[g].deps.length;
    for (let i = 0; i < groupsEnd; i++) {
      const d = resolve(groups, groups[g].deps.room[i]);
      if (d !== g) indegree.room[d] = (indegree.room[d] + 1) >>> 0;
    }
  }
  const ready = pinned(new BinaryHeap<[usize, usize], typeof OfUsizeAndUsize>(new Vec<[usize, usize]>(), OfUsizeAndUsize));
  const groupsEnd = groups.length;
  for (let g = 0; g < groupsEnd; g++) if (groups[g].mergedInto === null && indegree.room[g] === 0) ready.push([groups[g].loadedCount, g]);
  let next: u32 = 0;
  for (let item = ready.pop(); item !== null; item = ready.pop()) {
    const g = item[1];
    groups[g].topo = next;
    next = (next + 1) >>> 0;
    const end = groups[g].deps.length;
    for (let i = 0; i < end; i++) {
      const d = resolve(groups, groups[g].deps.room[i]);
      if (d === g) continue;
      indegree.room[d] = (indegree.room[d] - 1) >>> 0;
      if (indegree.room[d] === 0) ready.push([groups[d].loadedCount, d]);
    }
  }
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, groups.length]);
  const from = ref.value[0];
  const refEnd = ref.value[1];
  const acyclic = allFrom(from, refEnd, i => groups[i].mergedInto !== null || indegree.room[i] === 0);
  return acyclic;
}

/**
 * Walks `candidate`'s dependencies: each must already be loaded wherever
 * `target` is, or be side-effect free itself (the target's extra entries then
 * load it too, which only costs bytes) with dependencies that pass the same
 * test. Fills `scratch.newlyLoaded`; false when a dependency with side
 * effects would be loaded earlier.
 */
function collectNewlyLoaded(groups: Lasting<Pinned<Group>[]>, candidate: usize, target: usize, scratch: Pinned<Scratch>): boolean {
  const epoch = scratch.nextEpoch();
  scratch.visited.room[candidate] = epoch;
  scratch.visited.room[target] = epoch;
  scratch.stack.length = 0;
  for (const dep of groups[candidate].deps.all()) scratch.stack.push(resolve(groups, dep));
  scratch.newlyLoaded.length = 0;
  scratch.newlyLoaded.push(candidate);
  const targetLoaded = groups[target].loaded;
  while (scratch.stack.length > 0) {
    const d = scratch.stack.pop();
    const old = scratch.visited.room[d];
    scratch.visited.room[d] = epoch;
    if (old === epoch) continue;
    const dep = groups[d];
    if (autoBitSetSubsetOf(targetLoaded, dep.loaded)) continue;
    if (!dep.pure) return false;
    scratch.newlyLoaded.push(d);
    for (const dep2 of dep.deps.all()) scratch.stack.push(resolve(groups, dep2));
  }
  return true;
}

/** Calls `each` with the index of every set bit. */
function forEachBit(words: Lasting<u64[]>, each: (a: usize) => void): void {
  "use inline";
  for (let w = 0; w < words.length; w++) {
    const word = words[w];
    let word2 = word;
    while (word2 !== 0n) {
      each(w * 64 + ctz64(word2));
      word2 &= wrapU64(word2 - 1n);
    }
  }
}

/** What `entryId` starts loading out of `newlyLoaded` (rule 2). */
function bytesStarted(groups: Lasting<Pinned<Group>[]>, newlyLoaded: Lasting<usize[]>, entryId: usize): u64 {
  "use inline";
  let sum: u64 = 0n;
  for (const item of newlyLoaded) {
    const group = groups[item];
    if (autoBitSetIsSet(group.loaded, entryId)) continue;
    sum += group.size;
  }
  return sum;
}

/**
 * Rule 2's byte budgets. `headroom[e]` is what entry `e` may still gain;
 * `levels[k]` holds the entries with at least `2^k` of it left, so "can
 * every entry in this mask afford `n` bytes" is a mask test per word except
 * for the entries whose headroom is within a factor of two of `n`.
 */
class Budget implements Value {
  constructor(
    readonly headroom: Inline<Pinned<Vec<u64>>>,
    readonly levels: Inline<Pinned<Vec<AutoBitSet>>>,
  ) {}

  moved(): Budget {
    return new Budget(this.headroom.moved(), this.levels.moved());
  }

  static new(entries: usize, initial: (a: usize) => u64): Budget {
    const levels = pinned(roomy<AutoBitSet>(BUDGET_LEVELS));
    for (let i = 0; i < BUDGET_LEVELS; i++) levels.push(autoBitSetInitEmpty(entries));
    const budget = pinned(new Budget(vecOf(filled(entries, 0n)), levels.moved()));
    for (let entryId = 0; entryId < entries; entryId++) budget.set(entryId, initial(entryId));
    return budget.moved();
  }

  set(this: Pinned<Budget>, entryId: usize, headroom: u64): void {
    this.headroom.room[entryId] = headroom;
    const all = this.levels.all();
    for (let k = 0; k < all.length; k++) {
      if (headroom >> u64(k) !== 0n) {
        const ref = new Ref<AutoBitSet>(all[k]);
        ref.value = autoBitSetSet(ref.value, entryId);
        all[k] = ref.value;
      } else {
        const ref = new Ref<AutoBitSet>(all[k]);
        ref.value = autoBitSetUnset(ref.value, entryId);
        all[k] = ref.value;
      }
    }
  }

  charge(this: Pinned<Budget>, entryId: usize, bytes: u64): void {
    this.set(entryId, saturatingSubU64(this.headroom.room[entryId], bytes));
  }

  /**
   * A superset of the entries with at least `bytes` left (exactly those
   * with at least `2^floor(log2(bytes))`).
   */
  canAfford(this: Pinned<Budget>, bytes: u64): AutoBitSet {
    "use inline";
    return this.levels.room[Math.min(log64(maxU64(bytes, 1n)), BUDGET_LEVELS - 1)];
  }

  /** Every entry in `mask` has at least `bytes` left. */
  allAfford(this: Pinned<Budget>, mask: Lasting<u64[]>, bytes: u64): boolean {
    if (bytes === 0n) return true;
    // 2^k <= bytes < 2^(k+1): outside level k nobody can pay, inside
    // level k + 1 everybody can; ask the ones in between.
    const k = log64(bytes);
    const at = k + 1;
    if (!(k < this.levels.length && at < this.levels.length)) return this.allAffordEach(mask, bytes, given => bytes);
    const maybe = this.levels.room[k];
    const surely = this.levels.room[at];
    let between: boolean = false;
    const all = autoBitSetWords(maybe);
    const count = Math.min(mask.length, all.length);
    const surelyWords = autoBitSetWords(surely);
    const count2 = Math.min(count, surelyWords.length);
    for (let i = 0; i < count2; i++) {
      const m = mask[i];
      const lo = all[i];
      const hi = surelyWords[i];
      if ((m & wrapU64(~lo)) !== 0n) return false;
      between ||= (m & wrapU64(~hi)) !== 0n;
    }
    return !between || this.allAffordEach(mask, bytes, given => bytes);
  }

  /** Every entry `e` in `mask` has at least `price(e) <= most` left. */
  allAffordEach(this: Pinned<Budget>, mask: Lasting<u64[]>, most: u64, price: (a: usize) => u64): boolean {
    // Everybody inside level floor(log2(most)) + 1 can pay; ask the rest.
    const at = log64(maxU64(most, 1n)) + 1;
    const surely = at < this.levels.length ? autoBitSetWords(this.levels.room[at]) : null;
    let found: boolean = true;
    for (let item = 0; item < mask.length; item++) {
      const m = mask[item];
      let holds: boolean;
      block: {
        let word: u64 = m & wrapU64(~(surely !== null ? surely[item] : 0n));
        while (word !== 0n) {
          const entryId = item * 64 + ctz64(word);
          if (this.headroom.room[entryId] < price(entryId)) {
            holds = false;
            break block;
          }
          word &= wrapU64(word - 1n);
        }
        holds = true;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }
}

const BUDGET_LEVELS: usize = 48;
const UNREACHED: u32 = 0xffffffff;

/**
 * Immediate dominator of each node reachable from `root` (Cooper, Harvey &
 * Kennedy, "A Simple, Fast Dominance Algorithm"); `UNREACHED` elsewhere.
 */
function immediateDominators(
  len: usize,
  successors: (a: usize) => Lasting<u32[]>,
  root: usize,
  predecessors: (a: usize, b: (a: usize) => void) => void,
): Vec<u32> {
  const postorder = pinned(vecOf<u32>(filled<u32>(len, UNREACHED)));
  const order = pinned(roomy<u32>(len));
  const stack = pinned(vecOf<[usize, usize]>([[root, 0]]));
  postorder.room[root] = 0;
  for (;;) {
    const last = stack.length - 1;
    if (stack.length === 0) break;
    const all = successors(stack.room[last][0]);
    const at = stack.room[last][1];
    if (at < all.length) {
      const succ = all[at];
      stack.room[last] = [stack.room[last][0], stack.room[last][1] + 1];
      if (postorder.room[succ] === UNREACHED) {
        postorder.room[succ] = 0;
        stack.push([succ, 0]);
      }
    } else {
      postorder.room[stack.room[last][0]] = order.length;
      order.push(stack.room[last][0] >>> 0);
      if (stack.length > 0) stack.pop();
    }
  }
  const idom = pinned(vecOf<u32>(filled<u32>(len, UNREACHED)));
  idom.room[root] = root >>> 0;
  let changed: boolean = true;
  while (changed) {
    changed = false;
    const all = order.all();
    let count = 0;
    for (let i = all.length - 1; i >= 0; i--) {
      if (!(count++ >= 1)) continue;
      const node = all[i];
      let newIdom: u32 = UNREACHED;
      predecessors(node, pred => {
        if (idom.room[pred] === UNREACHED) return;
        if (newIdom === UNREACHED) {
          newIdom = pred >>> 0;
          return;
        }
        const a = pred >>> 0;
        let a2: u32 = a;
        let b: u32 = newIdom;
        while (a2 !== b) {
          while (postorder.room[a2] < postorder.room[b]) a2 = idom.room[a2];
          while (postorder.room[b] < postorder.room[a2]) b = idom.room[b];
        }
        newIdom = a2;
      });
      if (idom.room[node] !== newIdom) {
        idom.room[node] = newIdom;
        changed = true;
      }
    }
  }
  return idom.moved();
}

/** Per group, the `require()`d entries that can start loading while the group is being evaluated (`null`: none). */
function entriesLoadedMidEvaluation(
  this_: LinkerContext,
  syncCalls: Pinned<ArrayHashMap<u32, AutoBitSet>>,
  requiredSync: AutoBitSet,
  fileEntryBits: Lasting<AutoBitSet[]>,
  groupOfFile: Lasting<usize[]>,
  groupsLen: usize,
  entries: usize,
): Vec<AutoBitSet | null> {
  const loads = pinned(new Vec<AutoBitSet | null>());
  loads.resizeWith(groupsLen, (): AutoBitSet | null => null);
  if (syncCalls.count() === 0) return loads.moved();
  // `leads_to[x]`: what loading `x` can go on to `require()`.
  const leadsTo = pinned(new Vec<AutoBitSet | null>());
  leadsTo.resizeWith(entries, (): AutoBitSet | null => null);
  const all = syncCalls.getKeys();
  const values = syncCalls.getValues<AutoBitSet, Vec<AutoBitSet>, AutoBitSet>();
  const count = Math.min(all.length, values.length);
  for (let i = 0; i < count; i++) {
    const file = all[i];
    const calls = values[i];
    const reachedBy = pinned(autoBitSetIterator(fileEntryBits[file]));
    for (let item: usize | null = reachedBy.next(); item !== null; item = reachedBy.next()) {
      if (autoBitSetIsSet(requiredSync, item)) {
        const ref = new Ref<AutoBitSet | null>(leadsTo.room[item]);
        ref.value = unionInto(ref.value, autoBitSetClone(calls));
        leadsTo.room[item] = ref.value;
      }
    }
  }
  let changed: boolean = true;
  while (changed) {
    changed = false;
    for (let index = 0; index < entries; index++) {
      const item = leadsTo.room[index];
      const theirs = item === null ? null : copyAutoBitSet(item);
      leadsTo.room[index] = null;
      if (theirs === null) continue;
      let further = theirs;
      const before = autoBitSetCount(further);
      let via = autoBitSetClone(further);
      const ref = new Ref<AutoBitSet>(via);
      ref.value = autoBitSetUnset(ref.value, index);
      via = ref.value;
      const via2 = pinned(autoBitSetIterator(via));
      for (let y: usize | null = via2.next(); y !== null; y = via2.next()) {
        const next = leadsTo.room[y];
        if (next !== null) further = autoBitSetSetUnion(further, next);
      }
      changed ||= autoBitSetCount(further) !== before;
      leadsTo.room[index] = copyAutoBitSet(further);
    }
  }
  // A file is being evaluated while what it imports is, so what a file can
  // start loading, every file that statically imports its way to it can.
  const fileLoads = pinned(new Vec<AutoBitSet | null>());
  const x = (): AutoBitSet | null => null;
  fileLoads.resizeWith(groupOfFile.length, x);
  const keys = syncCalls.getKeys();
  const syncCallsValues = syncCalls.getValues<AutoBitSet, Vec<AutoBitSet>, AutoBitSet>();
  const count2 = Math.min(keys.length, syncCallsValues.length);
  for (let i = 0; i < count2; i++) {
    const file = keys[i];
    const calls = syncCallsValues[i];
    let autoBitSet = autoBitSetClone(calls);
    const direct = pinned(autoBitSetIterator(calls));
    for (let item: usize | null = direct.next(); item !== null; item = direct.next()) {
      const further = leadsTo.room[item];
      if (further !== null) {
        const ref = new Ref<AutoBitSet>(autoBitSet);
        ref.value = autoBitSetSetUnion(ref.value, further);
        autoBitSet = ref.value;
      }
    }
    fileLoads.room[file] = copyAutoBitSet(autoBitSet);
  }
  const each = pinned(new Vec<u32>());
  const importers = pinned(vecOf(madeTimes(groupOfFile.length, (): Pinned<Vec<u32>> => each.clone())));
  for (const sourceIndex of this_.graph.reachableFiles.all()) {
    if (groupOfFile[sourceIndex] !== USIZE_MAX) {
      this_.forEachFileLoadedBy(sourceIndex, (other: u32): void => {
        importers.room[other].push(sourceIndex);
      });
    }
  }
  const changed2 = pinned(vecOf(syncCalls.getKeys().slice()));
  while (changed2.length > 0) {
    const file = changed2.pop();
    const fileLoad = fileLoads.room[file];
    const theirs = fileLoad === null ? null : copyAutoBitSet(fileLoad);
    fileLoads.room[file] = null;
    if (theirs === null) continue;
    for (const importer of importers.room[file].all()) {
      const mine = fileLoads.room[importer];
      if (!(mine !== null && autoBitSetSubsetOf(theirs, fileLoads.room[importer]!))) {
        if (mine !== null) {
          const ref = new Ref<AutoBitSet>(fileLoads.room[importer]!);
          ref.value = autoBitSetSetUnion(ref.value, theirs);
          fileLoads.room[importer] = ref.value;
          changed2.push(importer);
        } else {
          const next = autoBitSetClone(theirs);
          fileLoads.room[importer] = next as AutoBitSet | null;
          changed2.push(importer);
        }
      }
    }
    fileLoads.room[file] = copyAutoBitSet(theirs);
  }
  const autoBitSets = fileLoads.all();
  for (let file = 0; file < autoBitSets.length; file++) {
    const autoBitSet = autoBitSets[file];
    const fileLoads = autoBitSet === null ? null : copyAutoBitSet(autoBitSet);
    if (fileLoads === null) continue;
    const fileLoads2 = copyAutoBitSet(fileLoads);
    // Only `syncCalls` keys and the importers filtered above have a set.
    const at = groupOfFile[file];
    const ref = new Ref<AutoBitSet | null>(loads.room[at]);
    ref.value = unionInto(ref.value, fileLoads2);
    loads.room[at] = ref.value;
  }
  return loads.moved();
}

/**
 * Folds code-splitting chunks into other chunks where that is unobservable,
 * so fewer modules are loaded at runtime.
 *
 * A chunk is keyed by the set of entry points that statically reach its files
 * (`File.entryBits`). Two rules; the first always runs (it never makes an
 * entry load more code), the second only for chunks smaller than
 * `minChunkSize` (summed source bytes):
 *
 * 1. An `import()` entry point `D` is redundant in a key when, whichever way
 *    `D` gets loaded, some other entry in that key has already been loaded
 *    (`load_class` below: no importer of `D` can be reached from a process
 *    root without passing through the key). Keys that are equal
 *    after dropping their redundant entries describe chunks that are always
 *    loaded together: with one user entry `main` and a lazy `import("./x")`
 *    only reachable from `main`, the `{main, x}` chunk is loaded iff `main`
 *    runs, the same as `main`'s own chunk, so its files can live there and
 *    `x`'s chunk imports what it needs from the `main` chunk. Different
 *    entries may cover different importers: with `import("./cmd")` in both
 *    `main` and a lazy `repl`, the `{main, repl, cmd}` chunk loads iff `main`
 *    or `repl` does. A chunk that can be in the middle of being evaluated
 *    when an entry of its class is loaded stays out of this: with
 *    `--target=bun` a `require()` of a split ES module loads that entry's
 *    chunk from inside the file making the call, and the other members must
 *    then be chunks that have finished or not started, not files further down
 *    the caller's own chunk.
 * 2. A chunk whose live parts have no top-level side effects may join a chunk
 *    loaded by a superset of its entries, as long as everything it imports is
 *    already loaded wherever that target is (or is side-effect free too); the
 *    extra entries then carry some unused definitions, but no side effect
 *    runs earlier than before. What an entry gains this way is capped
 *    relative to what it already loaded. A top-level `require_x()` /
 *    `init_x()` (a static import of a wrapped module, e.g. `react`) does not
 *    count as a side effect when a chunk the target statically imports makes
 *    the same call first, and no fold may close a static import cycle
 *    between chunks or join a chunk to one that can be evaluating when an
 *    entry the other is needed by loads.
 *
 * Runs before `computeChunks` groups files by `entryBits`; it rewrites
 * `File.entryBits` in place so everything downstream (chunk membership,
 * cross-chunk imports) sees the merged layout.
 */
export function mergeSmallChunks(this_: LinkerContext, minChunkSize: u64): void {
  const entryPointsLen = this_.graph.entryPoints.len;
  const sources = multiArrayListItemsSource(this_.bundle.graph.inputFiles);
  const entrySourceIndices = multiArrayListItemsSourceIndex(this_.graph.entryPoints);
  const kinds = multiArrayListItemsEntryPointKind(this_.graph.files);
  const foldPure = minChunkSize > 0n;
  if (!foldPure && !entrySourceIndices.some(x => kinds[x] === Kind.DynamicImport)) return;
  const cssAsts = this_.bundle.graph.cssAsts;
  const astTargets = multiArrayListItemsTarget(this_.graph.ast);
  const importRecords = multiArrayListItemsImportRecords(this_.graph.ast);
  const parts = multiArrayListItemsParts(this_.graph.ast);
  const flags = multiArrayListItemsFlags(this_.graph.meta);
  const fileEntryBits = multiArrayListItemsEntryBits(this_.graph.files);
  const filesLen = this_.graph.files.len;
  const entryIdBySource = allocSliceFillCopy<u32>(filesLen, 0xffffffff);
  for (let entryId = 0; entryId < entrySourceIndices.length; entryId++) {
    const sourceIndex = entrySourceIndices[entryId];
    if (entryIdBySource[sourceIndex] === 0xffffffff) entryIdBySource[sourceIndex] = entryId >>> 0;
  }
  // Which entries statically contain a live `import()` of each dynamic entry.
  const importerBits = pinned(roomy<AutoBitSet>(entryPointsLen));
  for (let i = 0; i < entryPointsLen; i++) importerBits.push(autoBitSetInitEmpty(entryPointsLen));
  // Dynamic entries some live split `require()` loads. The call
  // runs while its importer is still evaluating, so no importer is
  // guaranteed to precede the target; folding shared code into the
  // importer's chunk could place it after the call site.
  let requiredSync = autoBitSetInitEmpty(entryPointsLen);
  // ... and, per file making such calls, the entries it loads that way.
  const syncCalls = pinned(ArrayHashMap.new<u32, AutoBitSet, AutoContext, typeof AutoContext>(AutoContext));
  for (const sourceIndex of this_.graph.reachableFiles.all()) {
    if (!(this_.graph.filesLive.isSet(sourceIndex) && (sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null)) continue;
    const records = importRecords[sourceIndex];
    const partsLive = this_.graph.partsLive.room[sourceIndex];
    const parts2 = parts[sourceIndex].all();
    for (let partIndex = 0; partIndex < parts2.length; partIndex++) {
      const part = parts2[partIndex];
      if (!autoBitSetIsSet(partsLive, partIndex)) continue;
      for (const recordIndex of part.importRecordIndices.all()) {
        const record = records.room[recordIndex];
        if (!indexIsValid(record.sourceIndex) || !this_.isExternalDynamicImport(record, sourceIndex)) continue;
        const targetEntry = entryIdBySource[record.sourceIndex];
        if (targetEntry === 0xffffffff) continue;
        if ((record.flags & FLAGS_CROSS_CHUNK_REQUIRE) !== 0) {
          const ref = new Ref<AutoBitSet>(requiredSync);
          ref.value = autoBitSetSet(ref.value, targetEntry);
          requiredSync = ref.value;
          const entryAutoContext = syncCalls.entryAutoContext(sourceIndex, u32Hash, atomEq);
          if (entryAutoContext.kind === MapEntryKind.Occupied) {
            const calls = entryAutoContext.value;
            const at = calls.idx;
            const ref = new Ref<AutoBitSet>(calls.map.values.room[at]);
            ref.value = autoBitSetSet(ref.value, targetEntry);
            calls.map.values.room[at] = ref.value;
          } else {
            const calls = entryAutoContext.value;
            let called = autoBitSetInitEmpty(entryPointsLen);
            const ref = new Ref<AutoBitSet>(called);
            ref.value = autoBitSetSet(ref.value, targetEntry);
            called = ref.value;
            const i = calls.map.pushEntryU32(calls.key, called, calls.hash);
          }
        } else {
          const ref = new Ref<AutoBitSet>(importerBits.room[targetEntry]);
          ref.value = autoBitSetSetUnion(ref.value, fileEntryBits[sourceIndex]);
          importerBits.room[targetEntry] = ref.value;
        }
      }
    }
  }
  // A self-`import()` cannot be the load that comes first.
  const autoBitSets = importerBits.all();
  for (let entryId = 0; entryId < autoBitSets.length; entryId++) {
    const ref = new Ref<AutoBitSet>(autoBitSets[entryId]);
    ref.value = autoBitSetUnset(ref.value, entryId);
    autoBitSets[entryId] = ref.value;
  }
  // An entry whose chunk (or a chunk it imports) uses top-level await can
  // still be mid-evaluation when an `import()` it started links, so it
  // guarantees nothing: a chunk that `import()` target then imported from
  // it would wait on it forever.
  let awaits = autoBitSetInitEmpty(entryPointsLen);
  for (const sourceIndex of this_.graph.reachableFiles.all()) {
    if (
      this_.graph.filesLive.isSet(sourceIndex) &&
      (sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null &&
      flags[sourceIndex].isAsyncOrHasAsyncDependency
    ) {
      const ref = new Ref<AutoBitSet>(awaits);
      ref.value = autoBitSetSetUnion(ref.value, fileEntryBits[sourceIndex]);
      awaits = ref.value;
    }
  }
  // A dynamic entry can stand in for its importers when some live code
  // `import()`s it, nothing `require()`s it, and no importer is mid-evaluation
  // at a top-level await while it loads. Every other entry is a root: it may
  // be the first thing loaded (a user entry), or nothing says what precedes it.
  let guaranteed = autoBitSetInitEmpty(entryPointsLen);
  for (let entryId = 0; entryId < entryPointsLen; entryId++) {
    if (
      kinds[entrySourceIndices[entryId]] === Kind.DynamicImport &&
      !autoBitSetIsSet(requiredSync, entryId) &&
      autoBitSetFindFirstSet(importerBits.room[entryId]) !== null &&
      !autoBitSetHasIntersection(importerBits.room[entryId], awaits)
    ) {
      const ref = new Ref<AutoBitSet>(guaranteed);
      ref.value = autoBitSetSet(ref.value, entryId);
      guaranteed = ref.value;
    }
  }
  // The `import()` graph over entries as CSR (`successors_of(n)` =
  // `edges[offsets[n]..offsets[n + 1]]`): a virtual root precedes every
  // root, and each importer precedes the guaranteed entries it `import()`s.
  const offsets = allocSliceFillCopy<u32>(entryPointsLen + 3, 0);
  for (let entryId = 0; entryId < entryPointsLen; entryId++) {
    if (!autoBitSetIsSet(guaranteed, entryId)) {
      const at = entryPointsLen + 2;
      offsets[at] = (offsets[at] + 1) >>> 0;
      continue;
    }
    const iter = pinned(autoBitSetIterator(importerBits.room[entryId]));
    for (let importer: usize | null = iter.next(); importer !== null; importer = iter.next()) {
      const at = importer + 2;
      offsets[at] = (offsets[at] + 1) >>> 0;
    }
  }
  const end = offsets.length;
  for (let i = 2; i < end; i++) offsets[i] = (offsets[i] + offsets[i - 1]) >>> 0;
  const edges = allocSliceFillCopy<u32>(offsets[offsets.length - 1], 0);
  for (let entryId = 0; entryId < entryPointsLen; entryId++) {
    if (!autoBitSetIsSet(guaranteed, entryId)) {
      edges[offsets[entryPointsLen + 1]] = entryId >>> 0;
      const at = entryPointsLen + 1;
      offsets[at] = (offsets[at] + 1) >>> 0;
      continue;
    }
    const iter = pinned(autoBitSetIterator(importerBits.room[entryId]));
    for (let importer: usize | null = iter.next(); importer !== null; importer = iter.next()) {
      edges[offsets[importer + 1]] = entryId >>> 0;
      const at = importer + 1;
      offsets[at] = (offsets[at] + 1) >>> 0;
    }
  }
  const successors = (node: usize): Lasting<u32[]> => subarray(edges, offsets[node], offsets[node + 1]);
  const idom = pinned(
    immediateDominators(entryPointsLen + 1, successors, entryPointsLen, (entryId, each) => {
      if (autoBitSetIsSet(guaranteed, entryId)) {
        const iter = pinned(autoBitSetIterator(importerBits.room[entryId]));
        for (let importer: usize | null = iter.next(); importer !== null; importer = iter.next()) each(importer);
        return;
      }
      each(entryPointsLen);
    }),
  );
  const seen = pinned(vecOf<u32>(filled<u32>(entryPointsLen, 0)));
  // `load_class(key)`: `key` minus each guaranteed entry none of whose
  // importers a root reaches through `import()`s without passing through the
  // key; such an importer ran after some entry of the key, so that entry's
  // chunk was loaded first. (An importer cycle no root reaches never loads,
  // so it does not count either.) A key whose every entry is redundant is
  // never loaded and left alone.
  let epoch: u32 = 0;
  const worklist = pinned(new Vec<usize>());
  // Group the live JS files by their chunk key, and the groups by their
  // load-condition class (the key with redundant dynamic entries removed).
  //
  // An entry point's own chunk neither folds nor absorbs a fold when the
  // entry point has exports: absorbing one adds the bindings other chunks
  // need to its module namespace (Rollup's `preserveEntrySignatures:
  // "exports-only"`). Chunks loaded together with it still fold into each
  // other. `--compile` leaves the chunks of user entry points alone too.
  const exportAliases = multiArrayListItemsSortedAndFilteredExportAliases(this_.graph.meta);
  const loaders = multiArrayListItemsLoader(this_.bundle.graph.inputFiles);
  const groupOfFile = allocSliceFillCopy<usize>(filesLen, USIZE_MAX);
  const inits = pinned(new Vec<u32>());
  let filesWithInits = autoBitSetInitEmpty(filesLen);
  const groups = pinned(ArrayHashMap.new<Bytes, Pinned<Group>, AutoContext, typeof AutoContext>(AutoContext));
  const classes = pinned(ArrayHashMap.new<Bytes, [AutoBitSet, Pinned<Vec<usize>>], AutoContext, typeof AutoContext>(AutoContext));
  for (const sourceIndex of this_.graph.reachableFiles.all()) {
    if (!(this_.graph.filesLive.isSet(sourceIndex) && (sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null)) continue;
    const bits = fileEntryBits[sourceIndex];
    const target = astTargets[sourceIndex];
    // Only the runtime helpers a chunk uses are emitted, so its source
    // size says nothing about the chunk's; count it as free.
    const size = sourceIndex === INDEX_RUNTIME ? 0n : u64(sources[sourceIndex].getContents().length);
    // Loading a file earlier than before is only unobservable when none
    // of its live parts run anything at the top level.
    const wrapped = flags[sourceIndex].wrap !== WrapKind.None;
    inits.length = 0;
    const pure = foldPure && this_.loadingFileSideEffects(sourceIndex, inits);
    if (foldPure && !pure) {
      inits.length = 0;
      this_.topLevelInits(sourceIndex, inits);
    }
    sortPart(inits.room, 0, inits.length, (x, y) => orderOf(x, y));
    inits.dedup((x, y) => x === y);
    const entry = groups.entry(allocSliceCopy2(autoBitSetBytes(bits, entryPointsLen)), autoContextHash_U8s, autoContextEql_U8s);
    const groupIndex = entry.kind === MapEntryKind.Occupied ? entry.value.idx : entry.value.index();
    groupOfFile[sourceIndex] = groupIndex;
    let group: Pinned<Group>;
    if (entry.kind === MapEntryKind.Occupied) {
      group = entry.value.intoMut();
    } else {
      const entry2 = entry.value;
      const f = (key: AutoBitSet): AutoBitSet => {
        let class_ = autoBitSetClone(key);
        let dropped: boolean = false;
        const candidates = pinned(autoBitSetIterator(key));
        for (let entryId: usize | null = candidates.next(); entryId !== null; entryId = candidates.next()) {
          if (!autoBitSetIsSet(guaranteed, entryId)) continue;
          // Fast path: a key entry dominates `entryId`, or nothing loads it.
          let up: u32 = idom.room[entryId];
          let preceded = up === UNREACHED;
          while (!preceded && up !== entryPointsLen) {
            if (autoBitSetIsSet(key, up)) preceded = true;
            else up = idom.room[up];
          }
          if (!preceded) {
            // Walk importers backward, stopping at the key; a root reached
            // this way loads `entryId` before anything in the key.
            preceded = true;
            epoch = (epoch + 1) >>> 0;
            worklist.length = 0;
            worklist.push(entryId);
            outer3: while (worklist.length > 0) {
              const below = worklist.pop();
              const iter = pinned(autoBitSetIterator(importerBits.room[below]));
              for (let importer: usize | null = iter.next(); importer !== null; importer = iter.next()) {
                if (autoBitSetIsSet(key, importer) || seen.room[importer] === epoch || idom.room[importer] === UNREACHED) continue;
                if (!autoBitSetIsSet(guaranteed, importer)) {
                  preceded = false;
                  break outer3;
                }
                seen.room[importer] = epoch;
                worklist.push(importer);
              }
            }
          }
          if (preceded) {
            const ref = new Ref<AutoBitSet>(class_);
            ref.value = autoBitSetUnset(ref.value, entryId);
            class_ = ref.value;
            dropped = true;
          }
        }
        if (dropped && autoBitSetFindFirstSet(class_) === null) return autoBitSetClone(key);
        return copyAutoBitSet(class_);
      };
      const class_ = f(bits);
      const classesEntry = classes.entry(allocSliceCopy2(autoBitSetBytes(class_, entryPointsLen)), autoContextHash_U8s, autoContextEql_U8s);
      if (classesEntry.kind === MapEntryKind.Occupied) {
        const e = classesEntry.value;
        const at = e.idx;
        e.map.values.room[at][1].push(groupIndex);
      } else {
        const e = classesEntry.value;
        const i = e.map.pushEntryBytes(e.key, [copyAutoBitSet(class_), vecOf<usize>([groupIndex])], e.hash);
      }
      let pinned2 = autoBitSetCount(bits) === 1;
      if (pinned2) {
        const entryId = autoBitSetFindFirstSet(bits)!;
        // The host can load such a file as `entry.js?v=1`; an `import "./entry.js"` in a chunk would then run it a second time.
        const sourceIndex = entrySourceIndices[entryId];
        pinned2 =
          (kinds[entrySourceIndices[entryId]] !== Kind.DynamicImport &&
            (compileModeIsExecutable(this_.options.compileMode) ||
              (!this_.options.entryNamingHasHash && loaders[sourceIndex] !== Loader.Html))) ||
          flags[sourceIndex].wrap === WrapKind.Cjs ||
          flags[sourceIndex].needsSyntheticDefaultExport ||
          exportAliases[sourceIndex].length !== 0;
      }
      group = entry2.insert(Group.new(target, bits, pinned2, sourceIndex));
    }
    group.size = wrapU64(group.size + size);
    group.pure &&= pure;
    if (group.target !== target) group.target = null as Target | null;
    if (pure && inits.length !== 0) {
      mergeSorted<u32>(group.needsInit, inits.all());
      const ref = new Ref<AutoBitSet>(filesWithInits);
      ref.value = autoBitSetSet(ref.value, sourceIndex);
      filesWithInits = ref.value;
    }
    if (!wrapped) mergeSorted<u32>(group.providesInit, inits.all());
  }
  // An entry point's JS chunk exists even when no file is keyed by exactly
  // its bit (its own file is also reached from an `import()` target that
  // imports back from it); give its class that chunk to fold into.
  const classesEnd = classes.count();
  for (let classIndex = 0; classIndex < classesEnd; classIndex++) {
    const key = classes.getKeys()[classIndex];
    const class_ = classes.getValues<
      [AutoBitSet, Pinned<Vec<usize>>],
      Vec<[AutoBitSet, Pinned<Vec<usize>>]>,
      [AutoBitSet, Pinned<Vec<usize>>]
    >()[classIndex][0];
    if (autoBitSetCount(class_) !== 1 || groups.contains(key, boxU8sHash, boxU8sEqPartialEq)) continue;
    const entryId = autoBitSetFindFirstSet(class_)!;
    const sourceIndex = entrySourceIndices[entryId];
    if (!(this_.graph.filesLive.isSet(sourceIndex) && (sourceIndex < cssAsts.length ? cssAsts.room[sourceIndex] : null) === null)) continue;
    const sourceIndex2 = entrySourceIndices[entryId];
    const group = pinned(
      Group.new(
        astTargets[sourceIndex],
        class_,
        (kinds[entrySourceIndices[entryId]] !== Kind.DynamicImport &&
          (compileModeIsExecutable(this_.options.compileMode) ||
            (!this_.options.entryNamingHasHash && loaders[sourceIndex2] !== Loader.Html))) ||
          flags[sourceIndex2].wrap === WrapKind.Cjs ||
          flags[sourceIndex2].needsSyntheticDefaultExport ||
          exportAliases[sourceIndex2].length !== 0,
        sourceIndex,
      ),
    );
    group.pure = false;
    classes.valuesMut()[classIndex][1].push(groups.count());
    groups.put(key, group, autoContextHash_U8s, autoContextEql_U8s);
  }
  const loadedMidEvaluation = entriesLoadedMidEvaluation(
    this_,
    syncCalls,
    requiredSync,
    fileEntryBits,
    groupOfFile,
    groups.count(),
    entryPointsLen,
  ).all();
  for (let group = 0; group < loadedMidEvaluation.length; group++) {
    const item = loadedMidEvaluation[group];
    const loads = item === null ? null : copyAutoBitSet(item);
    const next = loads === null ? null : copyAutoBitSet(loads);
    groups.valuesMut()[group].loadsMidEvaluation = next;
  }
  // Static dependencies between groups, along the edges that assigned
  // `File.entryBits` (so a dependency's key is a superset of its
  // importer's) and symbol dependencies. Only rule 2 consults them.
  for (let sourceIndex = 0; sourceIndex < groupOfFile.length; sourceIndex++) {
    const groupIndex = groupOfFile[sourceIndex];
    if (!foldPure) break;
    if (groupIndex === USIZE_MAX) continue;
    const deps = groups.valuesMut()[groupIndex].deps;
    this_.forEachFileLoadedBy(sourceIndex >>> 0, other => {
      deps.push(groupOfFile[other]);
    });
  }
  // An entry point's chunk also imports every binding the entry re-exports
  // (`computeCrossChunkDependencies`).
  if (foldPure) {
    const resolvedExports = multiArrayListItemsResolvedExports(this_.graph.meta);
    for (const sourceIndex of entrySourceIndices) {
      const groupIndex = groupOfFile[sourceIndex];
      if (groupIndex === USIZE_MAX || flags[sourceIndex].wrap === WrapKind.Cjs) continue;
      const deps = groups.valuesMut()[groupIndex].deps;
      for (const alias of exportAliases[sourceIndex].all()) {
        const export_ = resolvedExports[sourceIndex].get(alias);
        if (export_ !== null && indexIsValid(export_.data.sourceIndex)) deps.push(groupOfFile[export_.data.sourceIndex]);
      }
    }
  }
  const valuesMut = groups.valuesMut();
  for (let groupIndex = 0; groupIndex < valuesMut.length; groupIndex++) {
    const group = valuesMut[groupIndex];
    sortPart(group.deps.room, 0, group.deps.length, (x, y) => orderOf(x, y));
    group.deps.dedup((x, y) => x === y);
    group.deps.retain(given => given !== USIZE_MAX && given !== groupIndex);
  }
  // Rule 1: groups loaded under identical conditions fold into the class's
  // parent — the group keyed by exactly the reduced key (e.g. an entry
  // point's own chunk) if there is one, else the largest member. Ties break
  // on the key for determinism. A member folded into the largest-member
  // parent loses bits its files had; it still runs before they do because
  // an entry that remains in the key precedes them and imports every chunk
  // with side effects carrying its bit (`computeCrossChunkDependencies`).
  // A member that can be evaluating when an entry of the class loads stays
  // out (rule 1 in the doc comment above).
  let foldedSame: usize = 0;
  const keys = classes.getKeys();
  const values = classes.getValues<
    [AutoBitSet, Pinned<Vec<usize>>],
    Vec<[AutoBitSet, Pinned<Vec<usize>>]>,
    [AutoBitSet, Pinned<Vec<usize>>]
  >();
  const count = Math.min(keys.length, values.length);
  for (let i = 0; i < count; i++) {
    const value = values[i];
    const classKey = keys[i];
    const [class_, members] = value;
    const all = members.all();
    let best: usize | null = null;
    for (const item of all) {
      const group = groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[item];
      if (!(!group.pinned && !group.loadsEntryOf(class_))) continue;
      let x: usize;
      if (best === null) {
        x = item;
      } else {
        const same = isSame(groups.getKeys()[best], classKey);
        const isSame2 = isSame(groups.getKeys()[item], classKey);
        const order = bitOf(same) - bitOf(isSame2);
        let x2: int;
        if (order !== 0) {
          x2 = order;
        } else {
          const size = groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[best].size;
          x2 = orderOf(size, groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[item].size);
        }
        x = (x2 !== 0 ? x2 : orderOfBytes(groups.getKeys()[item], groups.getKeys()[best])) <= 0 ? item : best;
      }
      best = x;
    }
    if (best === null) continue;
    const targetPlatform = groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[best].target;
    if (targetPlatform === null) continue;
    for (const member of members.all()) {
      const group = groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[member];
      if (member === best || group.pinned || group.target !== targetPlatform) continue;
      if (group.loadsEntryOf(class_)) continue;
      fold(groups.valuesMut(), member, best);
      foldedSame++;
    }
  }
  if (!foldPure) {
    rekeyFiles(this_, groupOfFile, groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>());
    return;
  }
  // An `import()` entry every load path of which passes through entry `e`
  // (its dominators) is loaded only once `e`'s chunks are.
  const groupCount = groups.count();
  const dominated = pinned(roomy<AutoBitSet>(entryPointsLen));
  for (let i = 0; i < entryPointsLen; i++) dominated.push(autoBitSetInitEmpty(entryPointsLen));
  for (let entryId = 0; entryId < entryPointsLen; entryId++) {
    let up: u32 = idom.room[entryId];
    while (up !== UNREACHED && up !== entryPointsLen) {
      const ref = new Ref<AutoBitSet>(dominated.room[up]);
      ref.value = autoBitSetSet(ref.value, entryId);
      dominated.room[up] = ref.value;
      up = idom.room[up];
    }
  }
  for (const group of groups.valuesMut()) {
    if (group.mergedInto !== null) continue;
    const iter = pinned(autoBitSetIterator(group.bits));
    for (let entryId: usize | null = iter.next(); entryId !== null; entryId = iter.next()) {
      const ref = new Ref<AutoBitSet>(group.loaded);
      ref.value = autoBitSetSetUnion(ref.value, dominated.room[entryId]);
      group.loaded = ref.value;
    }
  }
  // A parent's extra entries now reach everything the folded members
  // imported; propagate so every dependency's `loaded` covers its
  // importer's.
  for (;;) {
    let changed: boolean = false;
    for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
      if (groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[groupIndex].mergedInto !== null) continue;
      const end = groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[groupIndex].deps.length;
      for (let depIndex = 0; depIndex < end; depIndex++) {
        const dep = resolve(
          groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>(),
          groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[groupIndex].deps.room[depIndex],
        );
        if (
          dep === groupIndex ||
          autoBitSetSubsetOf(
            groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[groupIndex].loaded,
            groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[dep].loaded,
          )
        )
          continue;
        const loaded = autoBitSetClone(groups.getValues<Pinned<Group>, Vec<Pinned<Group>>, Pinned<Group>>()[groupIndex].loaded);
        const valuesMut = groups.valuesMut();
        const ref = new Ref<AutoBitSet>(valuesMut[dep].loaded);
        ref.value = autoBitSetSetUnion(ref.value, loaded);
        valuesMut[dep].loaded = ref.value;
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Rule 2 (see the doc comment). Targets with the fewest extra entries are
  // preferred, then the largest. The bytes an entry gains are capped at a
  // small fraction of what it loaded to begin with, so a lean entry point
  // (a CLI's `--version` fast path) cannot end up carrying a lazily loaded
  // subsystem, and a big one does not trade the module records it saves
  // for noticeably more code to parse.
  let foldedPure: usize = 0;
  const groups2 = groups.valuesMut();
  for (let g = 0; g < groupCount; g++) {
    if (groups2[g].mergedInto !== null) continue;
    const end = groups2[g].deps.length;
    for (let i = 0; i < end; i++) {
      const d = resolve(groups2, groups2[g].deps.room[i]);
      if (d !== g) groups2[d].importers.push(g);
    }
  }
  for (const group of groups2) {
    sortPart(group.importers.room, 0, group.importers.length, (x, y) => orderOf(x, y));
    group.importers.dedup((x, y) => x === y);
  }
  const loadSize = pinned(vecOf<u64>(filled<u64>(entryPointsLen, 0n)));
  for (const group of groups2) {
    if (group.mergedInto !== null) continue;
    const iter = pinned(autoBitSetIterator(group.loaded));
    for (let entryId: usize | null = iter.next(); entryId !== null; entryId = iter.next()) {
      loadSize.room[entryId] = wrapU64(loadSize.room[entryId] + group.size);
    }
  }
  // What each entry may still gain, and, per power of two, the entries with
  // at least that much left: a fold charges every entry in
  // `target.loaded & !candidate.loaded`, so most verdicts are word-wide
  // mask tests, with exact arithmetic only for entries within a factor of
  // two of the price.
  const budget = pinned(Budget.new(entryPointsLen, entryId => loadSize.room[entryId] / EXTRA_LOAD_DIVISOR));
  const words = autoBitSetWords(budget.levels.room[0]).length;
  const payers = pinned(vecOf<u64>(filled<u64>(words, 0n)));
  const each = pinned(new Vec<usize>());
  const groupsByEntry = pinned(vecOf<Pinned<Vec<usize>>>(madeTimes(entryPointsLen, () => each.clone())));
  // Groups loaded by each entry: a target must be loaded by every entry of
  // the candidate, so scanning the candidate's rarest entry's list suffices.
  const scratch = pinned(
    new Scratch(
      /* visited */ vecOf<u64>(filled<u64>(groupCount, 0n)),
      /* epoch */ 0n,
      /* stack */ new Vec<usize>(),
      /* newlyLoaded */ new Vec<usize>(),
    ),
  );
  const indegree = pinned(new Vec<u32>());
  const byPreference = pinned(roomy<[u32, u64, usize]>(groupCount));
  // See `Group.checkedAt`.
  let tick: u32 = 1;
  const entryTick = pinned(vecOf<u32>(filled<u32>(entryPointsLen, 0)));
  let foldTick: u32 = 0;
  let passes: usize = 0;
  for (;;) {
    passes++;
    const passTick = tick;
    // Sizes and load conditions change as groups absorb others; rebuild
    // the lists in preference order once per pass so the first target
    // that passes every check wins.
    for (const list of groupsByEntry.all()) list.length = 0;
    byPreference.length = 0;
    for (let groupIndex = 0; groupIndex < groups2.length; groupIndex++) {
      const group = groups2[groupIndex];
      if (group.mergedInto === null) {
        group.loadedCount = autoBitSetCount(group.loaded);
        byPreference.push([group.loadedCount >>> 0, group.size, groupIndex]);
      }
    }
    sortPart(byPreference.room, 0, byPreference.length, (x, y) => {
      const x2 = x[0];
      const [x3, x4] = y;
      const [, x5, x6] = x;
      const x7 = y[2];
      return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
    });
    const all = byPreference.all();
    for (const [, , groupIndex] of all) {
      forEachBit(autoBitSetWords(groups2[groupIndex].loaded), entryId => {
        groupsByEntry.room[entryId].push(groupIndex);
      });
    }
    if (!numberTopologically(groups2, indegree)) break;
    const budgetAll = budget.headroom.all();
    let best: u64 | null = null;
    let top: u64 | null = null;
    for (const item of budgetAll) {
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    const maxHeadroom = best ?? 0n;
    let progressed: boolean = false;
    for (let candidate = 0; candidate < groupCount; candidate++) {
      const c = groups2[candidate];
      if (c.mergedInto !== null || c.pinned || !c.pure || c.size >= minChunkSize || c.size > maxHeadroom || c.target === null) continue;
      // A target appears only when a superset of `loaded` starts being
      // loaded by an entry of it, an importer's dependency moved, or new
      // initializers landed somewhere; budgets and cycles only get worse.
      if (c.checkedAt !== 0 && !c.recheck && !(c.wantsInits && foldTick >= c.checkedAt)) {
        let newest: u32 = 0;
        forEachBit(autoBitSetWords(c.loaded), entryId => {
          newest = Math.max(newest, entryTick.room[entryId]);
        });
        if (newest < c.checkedAt) continue;
      }
      const c2 = groups2[candidate];
      c2.checkedAt = passTick;
      c2.recheck = false;
      c2.wantsInits = false;
      const c3 = groups2[candidate];
      let rarest: usize | null = null;
      const iter = pinned(autoBitSetIterator(c3.loaded));
      for (let entryId: usize | null = iter.next(); entryId !== null; entryId = iter.next()) {
        if (rarest === null || groupsByEntry.room[entryId].length < groupsByEntry.room[rarest].length) rarest = entryId as usize | null;
      }
      if (rarest === null) continue;
      // A target's `loaded` holds all of the candidate's entries and
      // otherwise only ones that can afford the candidate, which bounds
      // its size on both sides; the list is sorted by that size.
      const list = groupsByEntry.room[rarest];
      const first = partitionPoint(list.room, 0, list.length, given => groups2[given].loadedCount < c3.loadedCount);
      let most: usize = c3.size === 0n ? entryPointsLen : 0;
      const words2 = autoBitSetWords(budget.canAfford(c3.size));
      const words3 = autoBitSetWords(c3.loaded);
      const count2 = Math.min(words2.length, words3.length);
      for (let i = 0; i < count2; i++) {
        const can = words2[i];
        const l = words3[i];
        most += popcount64(can | l);
      }
      const last = first + partitionPoint(list.room, first, list.length, given => groups2[given].loadedCount <= most);
      let chosen: usize | null = null;
      for (let ti = first; ti < last; ti++) {
        const target = groupsByEntry.room[rarest].room[ti];
        const c = groups2[candidate];
        const t = groups2[target];
        if (
          target === candidate ||
          t.mergedInto !== null ||
          t.pinned ||
          t.target !== c.target ||
          !autoBitSetSubsetOf(c.loaded, t.loaded) ||
          t.loadsEntryOf(c.loaded) ||
          c.loadsEntryOf(t.loaded)
        )
          continue;
        const all = payers.all();
        const words2 = autoBitSetWords(t.loaded);
        const count2 = Math.min(all.length, words2.length);
        const words3 = autoBitSetWords(c.loaded);
        const count3 = Math.min(count2, words3.length);
        for (let i = 0; i < count3; i++) {
          const t = words2[i];
          const c = words3[i];
          all[i] = t & wrapU64(~c);
        }
        if (!budget.allAfford(payers.all(), c.size)) continue;
        // The candidate's importers will import the target and the
        // target will import what the candidate did; neither may close
        // a static import cycle (cross-chunk bindings are plain `var`s,
        // read before assignment in a cycle).
        let holds = reaches(groups2, target, candidate, scratch);
        if (!holds) {
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, groups2[candidate].deps.length]);
          const from = ref.value[0];
          const end = ref.value[1];
          holds = anyFrom(from, end, i => {
            const d = resolve(groups2, groups2[candidate].deps.room[i]);
            return d !== target && d !== candidate && reaches(groups2, d, target, scratch);
          });
        }
        if (holds) continue;
        if (!collectNewlyLoaded(groups2, candidate, target, scratch)) continue;
        if (scratch.newlyLoaded.length > 1) {
          const all = scratch.newlyLoaded.all();
          let sum: u64 = 0n;
          for (const item of all) sum += groups2[item].size;
          if (!budget.allAffordEach(payers.all(), sum, entryId => bytesStarted(groups2, scratch.newlyLoaded.all(), entryId))) continue;
        }
        // A wrapped module the moved code initializes at the top level
        // must already be initialized by then (`initsProvided`); the
        // order of files inside one chunk guarantees nothing, so that
        // module may not end up in the merged chunk, whichever side
        // brings it. The same goes for a side-effect-free dependency more
        // entries start loading.
        const initsCovered =
          initsProvided(groups2, groupOfFile, groups2[candidate].needsInit.all(), [target, candidate]) &&
          initsProvided(groups2, groupOfFile, groups2[target].needsInit.all(), [candidate, candidate]) &&
          allFrom(1, scratch.newlyLoaded.length, i => {
            const g = scratch.newlyLoaded.room[i];
            return initsProvided(groups2, groupOfFile, groups2[g].needsInit.all(), [g, g]);
          });
        if (!initsCovered) {
          groups2[candidate].wantsInits = true;
          continue;
        }
        forEachBit(payers.all(), entryId => {
          budget.charge(entryId, bytesStarted(groups2, scratch.newlyLoaded.all(), entryId));
        });
        chosen = target;
        break;
      }
      const target = chosen;
      if (target === null) continue;
      tick = (tick + 1) >>> 0;
      foldTick = tick;
      const targetLoaded = autoBitSetClone(groups2[target].loaded);
      // Whatever imports a group that changed here, directly or not, may
      // price differently now.
      const epoch = scratch.nextEpoch();
      scratch.stack.length = 0;
      scratch.stack.push(candidate);
      scratch.visited.room[candidate] = epoch;
      for (let i = 1; i < scratch.newlyLoaded.length; i++) {
        const g = scratch.newlyLoaded.room[i];
        const targetLoadedWords = autoBitSetWords(targetLoaded);
        const words2 = autoBitSetWords(groups2[g].loaded);
        const count2 = Math.min(targetLoadedWords.length, words2.length);
        const count3 = Math.trunc((entryTick.length + 64 - 1) / 64);
        const count4 = Math.min(count2, count3);
        for (let i2 = 0; i2 < count4; i2++) {
          const from = i2 * 64;
          const to = Math.min(i2 * 64 + 64, entryTick.length);
          const t = targetLoadedWords[i2];
          const had = words2[i2];
          const ticks = subarray(entryTick.room, from, to);
          let gained: u64 = t & wrapU64(~had);
          while (gained !== 0n) {
            ticks[ctz64(gained)] = tick;
            gained &= wrapU64(gained - 1n);
          }
        }
        const ref = new Ref<AutoBitSet>(groups2[g].loaded);
        ref.value = autoBitSetSetUnion(ref.value, targetLoaded);
        groups2[g].loaded = ref.value;
        scratch.stack.push(g);
        scratch.visited.room[g] = epoch;
      }
      while (scratch.stack.length > 0) {
        const g = scratch.stack.pop();
        const end = groups2[g].importers.length;
        for (let i = 0; i < end; i++) {
          const importer = resolve(groups2, groups2[g].importers.room[i]);
          const old = scratch.visited.room[importer];
          scratch.visited.room[importer] = epoch;
          if (old !== epoch) {
            groups2[importer].recheck = true;
            scratch.stack.push(importer);
          }
        }
      }
      // Keep a shared chunk's `bits` covering every entry that
      // statically reaches its files (route manifests read
      // `File.entryBits` directly). A single bit is an entry
      // point's own chunk, which must stay keyed by that bit; only
      // `import()` entries it precedes can be missing there.
      if (autoBitSetCount(groups2[target].bits) > 1) {
        const candidateBits = autoBitSetClone(groups2[candidate].bits);
        const ref = new Ref<AutoBitSet>(groups2[target].bits);
        ref.value = autoBitSetSetUnion(ref.value, candidateBits);
        groups2[target].bits = ref.value;
      }
      // Keep `topo` an order of the import graph: the target takes over
      // the candidate's edges, which is only certainly fine where it
      // sat between the candidate's importers and dependencies already.
      const topo = groups2[target].topo;
      let renumber = groups2[candidate].importers.all().some(x => {
        const g = resolve(groups2, x);
        return g !== target && g !== candidate && groups2[g].topo < topo !== true;
      });
      if (!renumber) {
        renumber = groups2[candidate].deps.all().some(x => {
          const g = resolve(groups2, x);
          return g !== target && g !== candidate && groups2[g].topo < topo !== false;
        });
      }
      fold(groups2, candidate, target);
      groups2[candidate].hoisted = true;
      foldedPure++;
      progressed = true;
      if (renumber && !numberTopologically(groups2, indegree)) {
        progressed = false;
        break;
      }
    }
    if (!progressed) break;
  }
  // The `init_x()` / `require_x()` calls of a file rule 2 moved were shown
  // to repeat ones the destination chunk's imports make first, so they no
  // longer say anything about where that chunk must be imported
  // (`findImportedPartsInJsOrder`, `inertChunks`).
  if (foldedPure > 0) {
    let done = autoBitSetInitEmpty(filesLen);
    const iter = pinned(autoBitSetIterator(filesWithInits));
    for (let sourceIndex: usize | null = iter.next(); sourceIndex !== null; sourceIndex = iter.next()) {
      let group: usize = groupOfFile[sourceIndex];
      for (;;) {
        const into = groups2[group].mergedInto;
        if (into === null) break;
        if (groups2[group].hoisted) {
          const ref = new Ref<AutoBitSet>(done);
          ref.value = autoBitSetSet(ref.value, sourceIndex);
          done = ref.value;
          break;
        }
        group = into as usize;
      }
    }
    this_.initsAlreadyDone = copyAutoBitSet(done);
  }
  rekeyFiles(this_, groupOfFile, groups2);
}

const EXTRA_LOAD_DIVISOR: u64 = 64n;

function rekeyFiles(this_: LinkerContext, groupOfFile: Lasting<usize[]>, groups: Lasting<Pinned<Group>[]>): void {
  const fileEntryBits = multiArrayListItemsEntryBitsMut(this_.graph.files);
  for (let sourceIndex = 0; sourceIndex < groupOfFile.length; sourceIndex++) {
    const groupIndex = groupOfFile[sourceIndex];
    if (groupIndex === USIZE_MAX) continue;
    const bits = groups[resolve(groups, groupIndex)].bits;
    if (!autoBitSetEql(fileEntryBits[sourceIndex], bits)) {
      const next = autoBitSetClone(bits);
      fileEntryBits[sourceIndex] = next;
    }
  }
}
