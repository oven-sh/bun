"use on demand";
"use among threads";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, filled, madeTimes, only, pinned, reversePart, roomy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Ordered, Relaxed, int, subarray, u64, wrapU64 } from "dough";
import { INDEX_INVALID, INDEX_RUNTIME, type Index, indexInit, indexIsValid } from "../../ast/base.ts";
import type { Decl } from "../../ast/g.ts";
import type { ImportRecord } from "../../ast/import-record.ts";
import { ImportKind } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { NAMESPACE_EXPORT_PART_INDEX, type Part, StmtOrExprKind, storeRefAsPtr } from "../../ast/nodes.ts";
import type { Class, ExportDefault, Local } from "../../ast/s.ts";
import { DataKind } from "../../ast/stmt.ts";
import { handleOom, handleOom2, handleOom_AutoBitSetAllocError } from "../../bun-core/global.ts";
import { PartRange, WrapKind } from "../bundle-v2.ts";
import { multiArrayListItemsImportRecords, multiArrayListItemsParts } from "../bundled-ast.ts";
import { type Chunk, ContentKind, entryPointEntryPointId } from "../chunk.ts";
import { multiArrayListItemsLoader } from "../graph.ts";
import type { LinkerContext } from "../linker-context.ts";
import { partHasNoSideEffects } from "./merge-small-chunks.ts";
import {
  Kind,
  multiArrayListFileColumnsSplitRaw,
  multiArrayListItemsEntryBits,
  multiArrayListItemsEntryPointKind,
  multiArrayListItemsFlags,
  multiArrayListItemsSourceIndex,
} from "../linker-graph.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import {
  type AutoBitSet,
  autoBitSetBytes,
  autoBitSetCount,
  autoBitSetEql,
  autoBitSetHasIntersection,
  autoBitSetInitEmpty,
  autoBitSetIsSet,
  autoBitSetIterator,
  autoBitSetSet,
} from "../../collections/bit-set.ts";
import type { GetOrPutResult } from "../../collections/index.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext21,
  OfAutoHashContext22,
  type ValuesMut,
  autoHashContextCtxEql_U32,
  autoHashContextCtxHash_U32,
} from "../../collections/zig-hash-map.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { threadPoolAllowedThreads, threadPoolEachIter, threadPoolEachPtr } from "../../model/threading/thread-pool.ts";
import { stronglyConnectedComponents } from "../../sema/components.ts";
import { GuardedBy2 } from "../../threading/guarded.ts";

export function findAllImportedPartsInJsOrder(this_: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): void {
  if (chunks.length === 0) return;
  const chunkOfFile = pinned(vecOf<u32>(filled<u32>(this_.graph.files.len, 0xffffffff)));
  // With code splitting a live JS file is in exactly one chunk. The walk
  // below orders each chunk's cross-chunk imports by where it reaches the
  // files that run something when loaded; the rest (and every file without
  // code splitting) map to `u32::MAX`.
  if (this_.graph.codeSplitting) {
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      if (chunk.content.kind !== ContentKind.Javascript) continue;
      for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) {
        if (!this_.loadingFileHasNoSideEffects(sourceIndex)) chunkOfFile.room[sourceIndex] = chunkIndex >>> 0;
      }
    }
  }
  const plan = pinned(WalkPlan.new(this_, chunks));
  const walks = pinned(plan.createWalks(this_));
  runWalks(this_, plan, chunks, walks.all());
  const safeWalks = pinned(findSafeWalks(this_, plan, chunks, walks.all()));
  walks.add(safeWalks.all());
  const order = WalkOrder.collect(this_, chunks.length, walks);
  // One chunk per task. Each task writes only its own `Chunk` and, for
  // server-component files, that file's `entryPointChunkIndex` slot (a
  // file belongs to exactly one chunk), and reads the graph columns.
  const ctx = pinned(new Ctx(/* c */ this_, chunkOfFile.all(), order, plan.edges));
  const chunksLen = chunks.length;
  threadPoolEachPtr(
    ctx,
    (ctx2, chunk, index) => {
      // CSS: `findImportedCssFilesInJsOrder`; HTML: nothing
      if (chunk.content.kind !== ContentKind.Javascript) return;
      findImportedPartsInJsOrder(ctx2.c, chunk, index, ctx2.chunkOfFile, ctx2.order, ctx2.edges, chunksLen);
      handleOom2(true);
    },
    chunks,
  );
}

class Ctx implements Value {
  constructor(
    readonly c: LinkerContext,
    public chunkOfFile: Lasting<u32[]>,
    readonly order: WalkOrder,
    readonly edges: FileEdges | null,
  ) {}
}

function runWalks(
  this_: LinkerContext,
  plan: Pinned<WalkPlan>,
  chunks: Lasting<Pinned<Chunk>[]>,
  walks: Lasting<Pinned<EntryWalk>[]>,
): void {
  const walkCtx = new WalkCtx(this_, plan, chunks);
  threadPoolEachPtr(
    walkCtx,
    (ctx, walk, given) => {
      walk.run(ctx.c, ctx.plan, ctx.chunks, null);
    },
    walks,
  );
}

class WalkCtx implements Value {
  constructor(
    readonly c: LinkerContext,
    readonly plan: Pinned<WalkPlan>,
    readonly chunks: Lasting<Pinned<Chunk>[]>,
  ) {}
}

/**
 * Each part range is printed as one task, so a range stops growing once it
 * spans this many source bytes and a large unwrapped file prints on several
 * threads. A constant, not derived from the thread count: range boundaries
 * reach the output (blank lines between ranges) and the chunk hash.
 */
const RANGE_SOURCE_BYTES_MAX: i32 = 128 * 0x400;

/** Lays out the chunk's files in the order its owner's `EntryWalk` placed them. */
function findImportedPartsInJsOrder(
  this_: LinkerContext,
  chunk: Pinned<Chunk>,
  chunkIndex: u32,
  chunkOfFile: Lasting<u32[]>,
  order: WalkOrder,
  edges: FileEdges | null,
  chunksLen: usize,
): void {
  const runs = order.runsOfChunk.room[chunkIndex].all();
  // The one column written through a shared `&LinkerContext` (see `place`).
  const layout = pinned(
    new ChunkLayout(
      /* c */ this_,
      roomy<u32>(chunk.filesWithPartsInChunk.count()),
      new Vec<PartRange>(),
      /* partsPrefix */ new Vec<PartRange>(),
      /* namespaceObjects */ new Vec<PartRange>(),
      chunkIndex,
      /* entryPointChunkIndices */ multiArrayListFileColumnsSplitRaw(this_.graph.files).entryPointChunkIndex,
    ),
  );
  // The runtime goes first: every helper a file calls is declared above it.
  const runtime = INDEX_RUNTIME;
  if (chunk.filesWithPartsInChunk.containsU32(runtime)) layout.place(new PartRun(runtime, 0, 0xffffffff));
  for (const run of runs) if (run.sourceIndex !== runtime) layout.place(run);
  const { files, partRanges, partsPrefix, namespaceObjects } = layout;
  const partsInChunkOrder = pinned(roomy<PartRange>(partsPrefix.length + namespaceObjects.length + partRanges.length));
  partsInChunkOrder.add(partsPrefix.all());
  partsInChunkOrder.add(namespaceObjects.all());
  partsInChunkOrder.add(partRanges.all());
  const reachedChunks =
    edges !== null ? pinned(reachedChunksInOrder(this_, chunk, chunkIndex, chunkOfFile, order, edges, chunksLen)) : pinned(new Vec<u32>());
  // Caller only invokes this for `.javascript` chunks (see
  // `findAllImportedPartsInJsOrder`).
  const content = chunk.content;
  if (content.kind === ContentKind.Javascript) {
    const js = content.value;
    js.filesInChunkOrder = files.all();
    js.partsInChunkInOrder = partsInChunkOrder.all();
    js.reachedChunksInOrder = reachedChunks.all();
  } else {
    unreachable();
  }
}

/** Parts `begin..end` of a file. They print together, ahead of the files that part `end` imports. */
class PartRun implements Value {
  constructor(
    readonly sourceIndex: u32,
    readonly begin: u32,
    /** `u32::MAX`: the rest of the file. The walk leaves the file here. */
    readonly end: u32,
  ) {}
}

/** What the walks recorded. */
class WalkOrder implements Value {
  constructor(
    readonly runsOfChunk: Pinned<Vec<Pinned<Vec<PartRun>>>>,
    /** With code splitting, per file: when its walk entered it (`u32::MAX`: never). */
    readonly entered: Pinned<Vec<u32>>,
  ) {}

  static collect(c: LinkerContext, chunksLen: usize, walks: Pinned<Vec<Pinned<EntryWalk>>>): WalkOrder {
    const each = pinned(new Vec<PartRun>());
    const order = new WalkOrder(vecOf(madeTimes(chunksLen, () => each.clone())), vecOf(filled(c.graph.files.len, 0xffffffff)));
    // A walk of `findSafeWalks` comes after the owner's, and replaces it.
    for (const walk of walks.all()) {
      for (const owned of walk.owned.all()) order.runsOfChunk.room[owned.chunkIndex] = pinned(owned.runs.moved());
      const all = walk.entered.all();
      for (let tick = 0; tick < all.length; tick++) {
        const sourceIndex = all[tick];
        order.entered.room[sourceIndex] = tick >>> 0;
      }
    }
    return order;
  }
}

/** Which walk lays out which chunk. A chunk has one owner, so the walks share nothing they write. */
class WalkPlan implements Value {
  constructor(
    /** With code splitting, per file: the JS chunk that holds it (`u32::MAX`: none). */
    readonly chunkOfFile: Inline<Pinned<Vec<u32>>>,
    /** With code splitting, per chunk: how many files it holds, without the runtime. */
    readonly filesToPlace: Inline<Pinned<Vec<u32>>>,
    /** Per chunk: the entry point id of the walk that lays it out (`u32::MAX`: not a JS chunk). */
    readonly ownerOfChunk: Inline<Pinned<Vec<u32>>>,
    /** Per chunk: its index in `EntryWalk.owned` of its owner. */
    readonly slotOfChunk: Inline<Pinned<Vec<u32>>>,
    /** With code splitting: the entry point id of each entry point's file, `u32::MAX` for the others. */
    readonly entryIdOfFile: Inline<Pinned<Vec<u32>>>,
    /** With code splitting: `loadRank`. */
    readonly rank: Inline<Pinned<Vec<u32>>>,
    readonly edges: FileEdges | null,
  ) {}

  moved(): WalkPlan {
    return new WalkPlan(
      this.chunkOfFile.moved(),
      this.filesToPlace.moved(),
      this.ownerOfChunk.moved(),
      this.slotOfChunk.moved(),
      this.entryIdOfFile.moved(),
      this.rank.moved(),
      this.edges,
    );
  }

  static new(c: LinkerContext, chunks: Lasting<Pinned<Chunk>[]>): WalkPlan {
    const filesLen = c.graph.files.len;
    const entryPoints = multiArrayListItemsSourceIndex(c.graph.entryPoints);
    const codeSplitting = c.graph.codeSplitting;
    const plan = pinned(
      new WalkPlan(
        /* chunkOfFile */ new Vec<u32>(),
        /* filesToPlace */ vecOf<u32>(filled<u32>(chunks.length, 0)),
        /* ownerOfChunk */ vecOf<u32>(filled<u32>(chunks.length, 0xffffffff)),
        /* slotOfChunk */ vecOf<u32>(filled<u32>(chunks.length, 0)),
        /* entryIdOfFile */ new Vec<u32>(),
        /* rank */ new Vec<u32>(),
        codeSplitting ? FileEdges.new(c) : null,
      ),
    );
    if (codeSplitting) {
      // A file is in the chunk that has its entry bits as key, also when it prints nothing there.
      const fileEntryBits = multiArrayListItemsEntryBits(c.graph.files);
      const css = c.bundle.graph.cssAsts;
      const chunkOfKey = pinned(StringHashMap.default2<u32, typeof OfBytes3>(OfBytes3));
      for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        const chunk = chunks[chunkIndex];
        if (chunk.content.kind === ContentKind.Javascript) {
          chunkOfKey.put<typeof OfBytes3>(autoBitSetBytes(chunk.entryBits, entryPoints.length), chunkIndex >>> 0);
          handleOom2(true);
        }
      }
      plan.chunkOfFile.become(vecOf(filled(filesLen, 0xffffffff)));
      for (const sourceIndex of c.graph.reachableFiles.all()) {
        if (c.graph.filesLive.isSet(sourceIndex) && (sourceIndex < css.length ? css.room[sourceIndex] : null) === null) {
          const chunkIndex = chunkOfKey.inner.get(autoBitSetBytes(fileEntryBits[sourceIndex], entryPoints.length));
          if (chunkIndex !== null) {
            plan.chunkOfFile.room[sourceIndex] = chunkIndex;
            if (sourceIndex !== INDEX_RUNTIME) plan.filesToPlace.room[chunkIndex] = (plan.filesToPlace.room[chunkIndex] + 1) >>> 0;
          }
        }
      }
    }
    // The entry point that loads first among the chunk's entry points owns the chunk.
    const edges = plan.edges;
    if (edges !== null) {
      plan.entryIdOfFile.become(vecOf<u32>(filled<u32>(filesLen, 0xffffffff)));
      for (let entryId = 0; entryId < entryPoints.length; entryId++) {
        const sourceIndex = entryPoints[entryId];
        if (plan.entryIdOfFile.room[sourceIndex] === 0xffffffff) plan.entryIdOfFile.room[sourceIndex] = entryId >>> 0;
      }
      plan.rank.become(loadRank(c, edges, plan.entryIdOfFile.all()));
    }
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      if (chunk.content.kind !== ContentKind.Javascript) continue;
      let x: u32;
      if (codeSplitting) {
        const bits = pinned(autoBitSetIterator(chunk.entryBits));
        let owner: u32 = 0xffffffff;
        for (let entryId: usize | null = bits.next(); entryId !== null; entryId = bits.next()) {
          if (owner === 0xffffffff || plan.rank.room[entryId] < plan.rank.room[owner]) owner = entryId >>> 0;
        }
        x = owner;
      } else {
        x = entryPointEntryPointId(chunk.entryPoint);
      }
      plan.ownerOfChunk.room[chunkIndex] = x;
    }
    return plan.moved();
  }

  /** One walk per entry point that owns a chunk. */
  createWalks(this: Pinned<WalkPlan>, c: LinkerContext): Vec<Pinned<EntryWalk>> {
    const walkOfEntry = pinned(vecOf(filled<u32>(c.graph.entryPoints.len, 0xffffffff)));
    const walks = pinned(new Vec<Pinned<EntryWalk>>());
    const end = this.ownerOfChunk.length;
    for (let chunkIndex = 0; chunkIndex < end; chunkIndex++) {
      const owner = this.ownerOfChunk.room[chunkIndex];
      if (owner === 0xffffffff) continue;
      if (walkOfEntry.room[owner] === 0xffffffff) {
        walkOfEntry.room[owner] = walks.length;
        walks.push(EntryWalk.new(owner));
      }
      const at = walkOfEntry.room[owner];
      const walk = walks.room[at];
      const slot = walk.owned.length;
      walk.own(this, chunkIndex);
      this.slotOfChunk.room[chunkIndex] = slot;
    }
    return walks.moved();
  }
}

/**
 * A chunk prints its files in the order of its owner. On an import cycle, that order can put a part that runs at load
 * ahead of a binding that it reads, where the order of another entry point of the chunk does not. Returns, for each
 * such chunk, the walk of the first such entry point by rank.
 */
function findSafeWalks(
  c: LinkerContext,
  plan: Pinned<WalkPlan>,
  chunks: Lasting<Pinned<Chunk>[]>,
  walks: Lasting<Pinned<EntryWalk>[]>,
): Vec<Pinned<EntryWalk>> {
  const edges = plan.edges;
  if (edges === null) return new Vec<Pinned<EntryWalk>>();
  let reads: [Pinned<LoadTimeReads>, Pinned<ReadsScratch>] | null = null;
  const unsafeChunks = pinned(new Vec<Pinned<UnsafeChunk>>());
  // The rank and id of an entry point, and an index in `unsafeChunks`.
  const trials = pinned(new Vec<[u32, u32, u32]>());
  for (const part of walks) {
    for (const owned of part.owned.all()) {
      const entryBits = chunks[owned.chunkIndex].entryBits;
      if (!owned.hasCycle || autoBitSetCount(entryBits) < 2) continue;
      if (reads === null) {
        const reads2 = pinned(LoadTimeReads.new(c));
        const scratch = pinned(ReadsScratch.new(reads2));
        reads = [reads2, scratch];
      }
      const [reads2, scratch] = reads;
      if (!reads2.isBrokenBy(c, owned.runs.all(), scratch)) continue;
      const readOrder = ReadOrder.new(c, plan, edges, reads2, owned);
      if (readOrder === null) continue;
      const bits = pinned(autoBitSetIterator(entryBits));
      for (let entryId: usize | null = bits.next(); entryId !== null; entryId = bits.next()) {
        if (entryId >>> 0 !== plan.ownerOfChunk.room[owned.chunkIndex]) {
          const at = unsafeChunks.length;
          trials.push([plan.rank.room[entryId], entryId >>> 0, at]);
        }
      }
      unsafeChunks.push(new UnsafeChunk(readOrder, GuardedBy2.new<[usize, Pinned<EntryWalk>] | null>(null).moved()));
    }
  }
  const x = reads;
  if (x === null) return new Vec<Pinned<EntryWalk>>();
  const reads2 = x[0];
  sortPart(trials.room, 0, trials.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    const x6 = x[2];
    const x7 = y[2];
    return orderOf(x2, x3) || orderOf(x4, x5) || orderOf(x6, x7);
  });
  const nextTrial = only<usize>(0);
  const threads = Math.min(threadPoolAllowedThreads(), trials.length);
  threadPoolEachIter(
    true,
    (given, given2) => {
      let scratch: Pinned<ReadsScratch> | null = null;
      for (;;) {
        let was: usize = Ordered.load(nextTrial, 0);
        let isDone = false;
        while (!isDone) {
          const old = Ordered.compareExchange(nextTrial, 0, was, was + 1);
          isDone = old === was;
          was = old;
        }
        if (was >= trials.length) return;
        const entryId = trials.room[was][1];
        const at = trials.room[was][2];
        const unsafeChunk = unsafeChunks.room[at];
        const { readOrder, safe } = unsafeChunk;
        const made = safe.lock();
        let holds: boolean;
        try {
          const safe = made.unsynchronizedValue;
          holds = !(safe === null || was < safe[0]);
        } finally {
          made.drop();
        }
        if (holds) continue;
        const walk = pinned(EntryWalk.new(entryId));
        walk.own(plan, readOrder.chunkIndex);
        const trial = pinned(Trial.new(readOrder));
        walk.run(c, plan, chunks, trial);
        if (trial.isBroken) continue;
        if (scratch === null) scratch = ReadsScratch.new(reads2);
        if (reads2.isBrokenBy(c, walk.owned.room[0].runs.all(), scratch)) continue;
        using safe2 = safe.lock();
        const safe3 = safe2.unsynchronizedValue;
        if (safe3 === null || was < safe3[0]) safe2.unsynchronizedValue = [was, walk];
      }
    },
    threads,
    [0, threads],
  );
  const all = unsafeChunks.all();
  const vec = pinned(new Vec<Pinned<EntryWalk>>());
  for (const item of all) {
    const f = (chunk: Pinned<UnsafeChunk>): Pinned<EntryWalk> | null => {
      using made = chunk.safe.lock();
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = null;
      if (old === null) return null;
      return old[1];
    };
    const entryWalk = f(item);
    if (entryWalk === null) continue;
    vec.push(entryWalk);
  }
  return vec.moved();
}

class UnsafeChunk implements Value {
  constructor(
    readonly readOrder: ReadOrder,
    /** The first of `trials` that is known to be safe. */
    readonly safe: Inline<Pinned<GuardedBy2<[usize, Pinned<EntryWalk>] | null>>>,
  ) {}
}

/**
 * Which files of a chunk read which at load. It leaves out a file whose parts a walk can print apart, so an order that
 * breaks it is one that `isBrokenBy` refuses, but not the other way round.
 */
class ReadOrder implements Value {
  constructor(
    readonly chunkIndex: u32,
    /** The node of a file, and the index of its first part that is not hoisted. */
    readonly nodeOfFile: Pinned<HashMap<u32, [u32, u32], AutoHashContext, typeof OfAutoHashContext21>>,
    /** A node is a file, or parts that evaluate nothing and hand a read on to what they name. */
    readonly isFile: Pinned<Vec<boolean>>,
    /** Per node: the nodes that read it. */
    readonly readers: Pinned<Vec<Pinned<Vec<u32>>>>,
    /** Per node: how many times it is in `readers`. */
    readonly waitsFor: Pinned<Vec<u32>>,
  ) {}

  /** `null`: some files read each other, so every order breaks a read. */
  static new(
    c: LinkerContext,
    plan: Pinned<WalkPlan>,
    fileEdges: FileEdges,
    reads: Pinned<LoadTimeReads>,
    owned: Pinned<OwnedChunk>,
  ): ReadOrder | null {
    const nodeOfFile = pinned(HashMap.default2<u32, [u32, u32], AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
    // A node, and a part whose dependents read the node.
    const pending = pinned(new Vec<[u32, u32]>());
    for (const run of owned.runs.all()) {
      if (run.end !== 0xffffffff) continue;
      const file = run.sourceIndex;
      const firstId = reads.firstPartId.room[file];
      const partsLen = multiArrayListItemsParts(c.graph.ast)[file].length;
      let found: u32 | null = null;
      for (let item = 0; item < partsLen; item++) {
        if (reads.effects.room[(firstId + item) >>> 0] === LoadEffect.Hoisted) continue;
        found = item;
        break;
      }
      const first = found;
      let found2: u32 | null = null;
      for (let item = partsLen - 1; item >= 0; item--) {
        if (reads.effects.room[(firstId + item) >>> 0] === LoadEffect.Hoisted) continue;
        found2 = item;
        break;
      }
      const last = found2;
      if (!(first !== null && last !== null)) continue;
      const fileEdgesFound = fileEdges.edgesOf(file).some(item => {
        const edge = item.edge;
        return (
          (edge.kind === EdgeTag.Import || edge.kind === EdgeTag.LoadNow) &&
          edge.value !== INDEX_RUNTIME &&
          first < item.partIndex &&
          item.partIndex <= last
        );
      });
      if (fileEdgesFound) continue;
      const node = nodeOfFile.size >>> 0;
      nodeOfFile.putU32(file, [node, first]);
      handleOom2(true);
      for (let item = 0; item < partsLen; item++) {
        if (reads.effects.room[(firstId + item) >>> 0] === LoadEffect.Hoisted) continue;
        pending.push([node, (firstId + item) >>> 0]);
      }
    }
    const filesLen = nodeOfFile.size;
    const each = pinned(new Vec<u32>());
    const edges = pinned(vecOf<Pinned<Vec<u32>>>(madeTimes(filesLen, () => each.clone())));
    const nodeOfPart = pinned(HashMap.default2<u32, u32, AutoHashContext, typeof OfAutoHashContext21>(OfAutoHashContext21));
    while (pending.length > 0) {
      const x = pending.pop();
      const [node, id] = x;
      for (const dependent of reads.dependentsOf(id)) {
        const file = reads.fileOfPart.room[dependent];
        if (plan.chunkOfFile.room[file] !== owned.chunkIndex) continue;
        if (reads.effects.room[dependent] === LoadEffect.Evaluates) {
          const x = nodeOfFile.get(file, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
          if (x !== null) {
            const reader = x[0];
            edges.room[node].push(reader);
          }
          continue;
        }
        const entry = handleOom<GetOrPutResult<u32, Aim<u32>>>(nodeOfPart.getOrPutU32(dependent));
        if (!entry.foundExisting) {
          aim<u32>(entry.valuePtr, edges.length);
          pending.push([aimed<u32>(entry.valuePtr), dependent]);
          edges.push(new Vec<u32>());
        }
        const reader = aimed<u32>(entry.valuePtr);
        edges.room[node].push(reader);
      }
    }
    // Functions that call each other and a file that reads itself are cycles too, and ask for no order.
    const [componentOf, components]: [Pinned<Vec<u32>>, Pinned<Vec<Pinned<Vec<usize>>>>] = stronglyConnectedComponents(edges.all());
    if (
      components.all().some(x => {
        const node: usize | null = 1 < x.length ? x.room[1] : null;
        return node !== null && node < filesLen;
      })
    ) {
      return null;
    }
    const each2 = pinned(new Vec<u32>());
    const readers = pinned(vecOf<Pinned<Vec<u32>>>(madeTimes(components.length, () => each2.clone())));
    const waitsFor = pinned(vecOf<u32>(filled<u32>(components.length, 0)));
    const all = edges.all();
    for (let node = 0; node < all.length; node++) {
      const edges = all[node];
      for (const reader of edges.all()) {
        const componentOfNode = componentOf.room[node];
        const componentOfReader = componentOf.room[reader];
        if (componentOfNode !== componentOfReader) {
          readers.room[componentOfNode].push(componentOfReader);
          waitsFor.room[componentOfReader] = (waitsFor.room[componentOfReader] + 1) >>> 0;
        }
      }
    }
    const iterator: Pinned<ValuesMut<u32, [u32, u32]>> = nodeOfFile.valuesMut();
    for (let item: [u32, Aim<[u32, u32]>] | null = iterator.inner.next_2(); item !== null; item = iterator.inner.next_2()) {
      const to = item[1];
      aim<[u32, u32]>(to, [componentOf.room[aimed<[u32, u32]>(to)[0]], aimed<[u32, u32]>(to)[1]]);
    }
    const chunkIndex = owned.chunkIndex;
    const componentsAll = components.all();
    const isFile = pinned(new Vec<boolean>());
    isFile.reserve(componentsAll.length);
    for (const item of componentsAll) {
      const node = item.length > 0 ? item.room[0] : null;
      isFile.push(node !== null && node < filesLen);
    }
    return new ReadOrder(chunkIndex, nodeOfFile, isFile, readers, waitsFor);
  }
}

/** A walk that lays out one chunk in place of its owner. It stops at the first file that comes ahead of what it reads. */
class Trial implements Value {
  constructor(
    readonly readOrder: ReadOrder,
    readonly waitsFor: Inline<Pinned<Vec<u32>>>,
    readonly released: Inline<Pinned<Vec<u32>>>,
    public isBroken: boolean,
  ) {}

  static new(readOrder: ReadOrder): Trial {
    "use inline";
    return new Trial(readOrder, readOrder.waitsFor.clone(), /* released */ new Vec<u32>(), /* isBroken */ false);
  }

  place(this: Pinned<Trial>, run: PartRun): void {
    const x = this.readOrder.nodeOfFile.get(run.sourceIndex, autoHashContextCtxHash_U32, autoHashContextCtxEql_U32);
    if (x === null) return;
    const [node, first] = x;
    if (!(first >= run.begin && first < run.end)) return;
    if (this.waitsFor.room[node] !== 0) {
      this.isBroken = true;
      return;
    }
    this.released.push(node);
    while (this.released.length > 0) {
      const node = this.released.pop();
      for (const reader of this.readOrder.readers.room[node].all()) {
        this.waitsFor.room[reader] = (this.waitsFor.room[reader] - 1) >>> 0;
        if (this.waitsFor.room[reader] === 0 && !this.readOrder.isFile.room[reader]) this.released.push(reader);
      }
    }
  }
}

/** What the live parts do at load, and which parts name a binding of which. */
class LoadTimeReads implements Value {
  constructor(
    /** Per file: the id of its part 0. The id of a part is that plus its index. */
    readonly firstPartId: Inline<Pinned<Vec<u32>>>,
    readonly fileOfPart: Inline<Pinned<Vec<u32>>>,
    /** `Hoisted` also for a part that does not run where it prints. */
    readonly effects: Inline<Pinned<Vec<LoadEffect>>>,
    /** `dependents[dependents_start[id]..dependents_start[id + 1]]`: the parts that name a binding of part `id`. */
    readonly dependentsStart: Inline<Pinned<Vec<u32>>>,
    readonly dependents: Inline<Pinned<Vec<u32>>>,
  ) {}

  static new(c: LinkerContext): LoadTimeReads {
    const allParts = multiArrayListItemsParts(c.graph.ast);
    const flags = multiArrayListItemsFlags(c.graph.meta);
    const css = c.bundle.graph.cssAsts;
    const firstPartId = pinned(roomy<u32>(allParts.length));
    const fileOfPart = pinned(new Vec<u32>());
    for (let file = 0; file < allParts.length; file++) {
      const parts = allParts[file];
      firstPartId.push(fileOfPart.length);
      fileOfPart.resize(fileOfPart.length + parts.length, file >>> 0);
    }
    const partsLen = fileOfPart.length;
    const forEachLivePart = (each: (a: usize, b: u32, c: Pinned<Part>) => void): void => {
      for (const sourceIndex of c.graph.reachableFiles.all()) {
        if (!c.graph.filesLive.isSet(sourceIndex) || (sourceIndex < css.length ? css.room[sourceIndex] : null) !== null) continue;
        const parts = allParts[sourceIndex].all();
        for (let partIndex = 0; partIndex < parts.length; partIndex++) {
          const part = parts[partIndex];
          if (autoBitSetIsSet(c.graph.partsLive.room[sourceIndex], partIndex))
            each(sourceIndex, (firstPartId.room[sourceIndex] + (partIndex >>> 0)) >>> 0, part);
        }
      }
    };
    const effects = pinned(vecOf<LoadEffect>(filled<LoadEffect>(partsLen, LoadEffect.Hoisted)));
    const dependentsStart = pinned(vecOf<u32>(filled<u32>(partsLen + 2, 0)));
    forEachLivePart((file, id, part) => {
      // A wrapped file runs when it is called, and a namespace object prints ahead of every file.
      if (
        flags[file].wrap === WrapKind.None &&
        file >>> 0 !== INDEX_RUNTIME &&
        (id - firstPartId.room[file]) >>> 0 !== NAMESPACE_EXPORT_PART_INDEX
      ) {
        const next = loadEffectOf(part);
        effects.room[id] = next;
      }
      for (const dependency of part.dependencies.all()) {
        const to = (firstPartId.room[dependency.sourceIndex] + dependency.partIndex) >>> 0;
        const at = to + 2;
        dependentsStart.room[at] = (dependentsStart.room[at] + 1) >>> 0;
      }
    });
    const end = dependentsStart.length;
    for (let i = 2; i < end; i++) dependentsStart.room[i] = (dependentsStart.room[i] + dependentsStart.room[i - 1]) >>> 0;
    const dependents = pinned(vecOf<u32>(filled<u32>(dependentsStart.room[partsLen + 1], 0)));
    forEachLivePart((given, id, part) => {
      for (const dependency of part.dependencies.all()) {
        const to = (firstPartId.room[dependency.sourceIndex] + dependency.partIndex) >>> 0;
        dependents.room[dependentsStart.room[to + 1]] = id;
        const at = to + 1;
        dependentsStart.room[at] = (dependentsStart.room[at] + 1) >>> 0;
      }
    });
    return new LoadTimeReads(firstPartId.moved(), fileOfPart.moved(), effects.moved(), dependentsStart.moved(), dependents.moved());
  }

  /** Calls `each` with the index of the run and the id of each part of `runs` that is not hoisted, last run first. */
  forEachPartBackward(this: Pinned<LoadTimeReads>, c: LinkerContext, runs: Lasting<PartRun[]>, each: (a: u32, b: u32) => boolean): boolean {
    for (let i = runs.length - 1; i >= 0; i--) {
      const run = runs[i];
      const partsLen = multiArrayListItemsParts(c.graph.ast)[run.sourceIndex].length;
      const from = run.begin;
      const end = Math.min(run.end, partsLen);
      for (let partIndex = from; partIndex < end; partIndex++) {
        const id = (this.firstPartId.room[run.sourceIndex] + partIndex) >>> 0;
        if (this.effects.room[id] !== LoadEffect.Hoisted && each(i >>> 0, id)) return true;
      }
    }
    return false;
  }

  dependentsOf(this: Pinned<LoadTimeReads>, id: u32): Lasting<u32[]> {
    "use inline";
    const start = this.dependentsStart.room[id];
    const end = this.dependentsStart.room[id + 1];
    return subarray(this.dependents.room, start, end);
  }

  /**
   * Some part of `runs` that evaluates code names, itself or through the functions that it names, a binding that a
   * later part of another file of `runs` gives its value.
   */
  isBrokenBy(this: Pinned<LoadTimeReads>, c: LinkerContext, runs: Lasting<PartRun[]>, given: Pinned<ReadsScratch>): boolean {
    const { position, visited } = given;
    this.forEachPartBackward(c, runs, (runIndex, id) => {
      position.room[id] = runIndex;
      return false;
    });
    // Last run first: the first search that comes to a function is the one from the latest binding that it leads to.
    // `import` statements are hoisted, so a file that a part can name does not print between two parts of its file.
    const queue = pinned(new Vec<u32>());
    const isBroken = this.forEachPartBackward(c, runs, (runIndex, written) => {
      queue.push(written);
      while (queue.length > 0) {
        const id = queue.pop();
        for (const dependent of this.dependentsOf(id)) {
          if (this.effects.room[dependent] === LoadEffect.Evaluates) {
            if (position.room[dependent] < runIndex && this.fileOfPart.room[dependent] !== this.fileOfPart.room[written]) return true;
          } else if (!visited.room[dependent]) {
            visited.room[dependent] = true;
            queue.push(dependent);
          }
        }
      }
      return false;
    });
    this.forEachPartBackward(c, runs, (given, id) => {
      position.room[id] = 0xffffffff;
      return false;
    });
    visited.room.fill(false, 0, visited.length);
    return isBroken;
  }
}

class ReadsScratch implements Value {
  constructor(
    /** Per part of the chunk that is not hoisted: the index of its run. */
    readonly position: Inline<Pinned<Vec<u32>>>,
    readonly visited: Inline<Pinned<Vec<boolean>>>,
  ) {}

  static new(reads: Pinned<LoadTimeReads>): ReadsScratch {
    "use inline";
    return new ReadsScratch(vecOf(filled(reads.effects.length, 0xffffffff)), vecOf(filled(reads.effects.length, false)));
  }
}

function loadEffectCmp(self: LoadEffect, other: LoadEffect): int {
  return orderOf(self, other);
}

/** What happens where a part prints. */
const enum LoadEffect {
  /** Nothing: function declarations, imports, re-exports. */
  Hoisted,
  /** A binding gets a value that evaluates nothing (`Expr.canBeMoved`): a function, a literal. */
  Assigns,
  Evaluates,
}

function loadEffectOf(part: Pinned<Part>): LoadEffect {
  const all = part.stmts;
  let best: LoadEffect | null = null;
  let top: LoadEffect | null = null;
  for (const item of all) {
    const data = item.data;
    let loadEffect: LoadEffect;
    switch (data.kind) {
      case DataKind.SImport:
      case DataKind.SExportStar:
      case DataKind.SExportFrom:
      case DataKind.SExportClause:
      case DataKind.SFunction:
      case DataKind.SComment:
      case DataKind.SDirective:
      case DataKind.STypeScript:
      case DataKind.SEmpty:
        loadEffect = LoadEffect.Hoisted;
        break;
      case DataKind.SExportDefault: {
        const default_ = data.value;
        const x = storeRefAsPtr<Pinned<ExportDefault>>(default_)!.value;
        if (x.kind === StmtOrExprKind.Stmt && x.value.data.kind === DataKind.SFunction) {
          loadEffect = LoadEffect.Hoisted;
        } else {
          const canBeMoved = storeRefAsPtr<Pinned<ExportDefault>>(default_)!.canBeMoved();
          loadEffect = canBeMoved ? LoadEffect.Assigns : LoadEffect.Evaluates;
        }
        break;
      }
      case DataKind.SClass: {
        const class_ = data.value;
        const canBeMoved = storeRefAsPtr<Pinned<Class>>(class_)!.class_.canBeMoved();
        loadEffect = canBeMoved ? LoadEffect.Assigns : LoadEffect.Evaluates;
        break;
      }
      case DataKind.SLocal: {
        const local = data.value;
        const canBeMoved = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls).every(x => {
          const expr = x.value;
          return expr === null || expr.canBeMoved();
        });
        loadEffect = canBeMoved ? LoadEffect.Assigns : LoadEffect.Evaluates;
        break;
      }
      default:
        loadEffect = LoadEffect.Evaluates;
    }
    if (top === null || loadEffectCmp(loadEffect, top) >= 0) {
      best = loadEffect;
      top = loadEffect;
    }
  }
  return best ?? LoadEffect.Hoisted;
}

const enum EdgeTag {
  /** `file` runs here, under the same load. */
  Import,
  /** A split `require()` in a part that runs at load: the chunk of `file` runs here. */
  LoadNow,
  /** An `import()`, or a split `require()` in a part that only declares. */
  LoadLater,
}
type Edge =
  | { readonly kind: EdgeTag.Import; readonly value: u32 }
  | { readonly kind: EdgeTag.LoadNow; readonly value: u32 }
  | { readonly kind: EdgeTag.LoadLater; readonly value: u32 };

class FileEdge implements Value {
  constructor(
    readonly partIndex: u32,
    readonly requiresRun: boolean,
    readonly edge: Edge,
  ) {}
}

class FileEdges implements Value {
  constructor(
    readonly edgesStart: Pinned<Vec<u32>>,
    readonly edges: Pinned<Vec<FileEdge>>,
    readonly importsStart: Pinned<Vec<u32>>,
    readonly imports: Pinned<Vec<[u32, boolean]>>,
  ) {}

  static new(c: LinkerContext): FileEdges {
    const allParts = multiArrayListItemsParts(c.graph.ast);
    const all = new FileEdges(
      /* edgesStart */ roomy<u32>(allParts.length + 1),
      /* edges */ new Vec<FileEdge>(),
      /* importsStart */ roomy<u32>(allParts.length + 1),
      /* imports */ new Vec<[u32, boolean]>(),
    );
    for (let file = 0; file < allParts.length; file++) {
      const parts = allParts[file];
      all.edgesStart.push(all.edges.length);
      const edges = all.edges;
      forEachEdge(c, file >>> 0, true, (partIndex, requiresRun, edge) => {
        edges.push(new FileEdge(partIndex, requiresRun, edge));
      });
      all.importsStart.push(all.imports.length);
      const records = multiArrayListItemsImportRecords(c.graph.ast)[file].all();
      const isFileLive = c.graph.filesLive.isSet(file);
      const parts2 = parts.all();
      for (let partIndex = 0; partIndex < parts2.length; partIndex++) {
        for (const recordId of vecSlice<Vec<u32>, u32>(parts2[partIndex].importRecordIndices)) {
          const record = records[recordId];
          const requiresRun = record.kind !== ImportKind.Stmt;
          // Don't follow import() dependencies
          if (
            indexIsValid(record.sourceIndex) &&
            (!requiresRun || (isFileLive && autoBitSetIsSet(c.graph.partsLive.room[file], partIndex))) &&
            !c.isExternalDynamicImport(record, file >>> 0)
          )
            all.imports.push([record.sourceIndex, requiresRun]);
        }
      }
    }
    all.edgesStart.push(all.edges.length);
    all.importsStart.push(all.imports.length);
    return all;
  }

  forEach(sourceIndex: u32, runs: boolean, each: (a: u32, b: Edge) => void): void {
    "use inline";
    for (const fileEdge of this.edgesOf(sourceIndex)) if (runs || !fileEdge.requiresRun) each(fileEdge.partIndex, fileEdge.edge);
  }

  edgesOf(sourceIndex: u32): Lasting<FileEdge[]> {
    "use inline";
    const start = this.edgesStart.room[sourceIndex];
    const end = this.edgesStart.room[sourceIndex + 1];
    return subarray(this.edges.room, start, end);
  }

  forEachImport(sourceIndex: u32, runs: boolean, each: (a: u32) => void): void {
    "use inline";
    const start = this.importsStart.room[sourceIndex];
    const end = this.importsStart.room[sourceIndex + 1];
    for (let i = start; i < end; i++) {
      const [other, requiresRun] = this.imports.room[i];
      if (runs || !requiresRun) each(other);
    }
  }
}

/** A file runs where it is imported, not where its bindings are used: `part.dependencies` does not order what runs. */
function forEachEdge(c: LinkerContext, sourceIndex: u32, runs: boolean, each: (a: u32, b: boolean, c: Edge) => void): void {
  const records = multiArrayListItemsImportRecords(c.graph.ast)[sourceIndex].all();
  const css = c.bundle.graph.cssAsts;
  if (
    (sourceIndex < css.length ? css.room[sourceIndex] : null) !== null ||
    multiArrayListItemsLoader(c.bundle.graph.inputFiles)[sourceIndex] === Loader.Html
  ) {
    // A CSS or HTML file has no parts; every record counts.
    for (const record of records) if (indexIsValid(record.sourceIndex)) each(0, false, { kind: EdgeTag.Import, value: record.sourceIndex });
    return;
  }
  const walk = PartsToWalk.new(c, sourceIndex, runs);
  // The namespace export part (index 0) counts last: what it names goes after what the `import` statements import.
  const order = walk.order();
  const from = order[0];
  const end = order[1] + 1;
  for (let partIndex = from; partIndex < end; partIndex++) {
    const [part, isLive]: [Pinned<Part>, boolean] = walk.partAt(partIndex);
    const partIndex2 = partIndex >>> 0;
    for (const recordId of vecSlice<Vec<Index>, u32>(part.importRecordIndices)) {
      const record = records[recordId];
      const isStatement = record.kind === ImportKind.Stmt;
      if (!indexIsValid(record.sourceIndex) || !(isStatement || isLive)) continue;
      each(partIndex2, !isStatement, edgeOfRecord(c, sourceIndex, part, record));
    }
    // A chunk prints its own copy of the CSS class names that it uses, also when the `import` is in another chunk.
    if (isLive) {
      for (const dependency of part.dependencies.all()) {
        const other = dependency.sourceIndex;
        if ((other < css.length ? css.room[other] : null) !== null) each(partIndex2, true, { kind: EdgeTag.Import, value: other });
      }
    }
  }
}

class PartsToWalk implements Value {
  constructor(
    readonly parts: Lasting<Pinned<Part>[]>,
    readonly partsLive: AutoBitSet,
    readonly runs: boolean,
  ) {}

  static new(c: LinkerContext, sourceIndex: u32, runs: boolean): PartsToWalk {
    return new PartsToWalk(
      multiArrayListItemsParts(c.graph.ast)[sourceIndex].all(),
      c.graph.partsLive.room[sourceIndex],
      runs && c.graph.filesLive.isSet(sourceIndex),
    );
  }

  order(): [usize, usize] {
    return [1, this.parts.length];
  }

  partAt(place: usize): [Pinned<Part>, boolean] {
    "use inline";
    const index = place % this.parts.length;
    return [this.parts[index], this.runs && autoBitSetIsSet(this.partsLive, index)];
  }
}

function edgeOfRecord(c: LinkerContext, sourceIndex: u32, part: Pinned<Part>, record: Pinned<ImportRecord>): Edge {
  const other = record.sourceIndex;
  if (!c.isExternalDynamicImport(record, sourceIndex)) return { kind: EdgeTag.Import, value: other };
  if (record.kind === ImportKind.Require && !partHasNoSideEffects(part)) return { kind: EdgeTag.LoadNow, value: other };
  return { kind: EdgeTag.LoadLater, value: other };
}

const enum LoadFrameKind {
  /** `loader`: the entry point whose load reaches the file. */
  Enter,
  /** A split `require()` that runs at load: the entry point loads here. */
  Load,
  Later,
}
type LoadFrame =
  | { readonly kind: LoadFrameKind.Enter; readonly sourceIndex: u32; readonly loader: u32 }
  | { readonly kind: LoadFrameKind.Load; readonly value: u32 }
  | { readonly kind: LoadFrameKind.Later; readonly value: u32 };

/** Per entry point id: when it loads. The user's first, then the on-demand ones as evaluation meets them, then the rest. */
function loadRank(c: LinkerContext, edges: FileEdges, entryIdOfFile: Lasting<u32[]>): Vec<u32> {
  const filesLen = c.graph.files.len;
  const entryPoints = multiArrayListItemsSourceIndex(c.graph.entryPoints);
  const entryPointKinds = multiArrayListItemsEntryPointKind(c.graph.files);
  const entryBits = multiArrayListItemsEntryBits(c.graph.files);
  // The load of an entry point that loads the file evaluated it.
  let visited = handleOom_AutoBitSetAllocError(autoBitSetInitEmpty(filesLen));
  const passed = pinned(vecOf<u32>(filled<u32>(filesLen, 0)));
  const rank = pinned(vecOf<u32>(filled<u32>(entryPoints.length, 0xffffffff)));
  // Per file: 1 + the entry point of the last load that went through it and does not load it.
  let nextRank: u32 = 0;
  const stack = pinned(new Vec<LoadFrame>());
  const end = entryPoints.length;
  const pending = pinned(new Vec<u32>());
  for (let item = 0; item < end; item++) {
    if (entryPointKinds[entryPoints[item]] === Kind.DynamicImport) continue;
    pending.push(item);
  }
  let next: usize = 0;
  let unmet: usize = 0;
  for (;;) {
    let entryId: u32;
    if (next < pending.length) {
      const pendingEntryId = pending.room[next];
      next++;
      entryId = pendingEntryId;
    } else {
      while (unmet < entryPoints.length && rank.room[unmet] < QUEUED) unmet++;
      if (unmet === entryPoints.length) break;
      entryId = unmet >>> 0;
    }
    if (rank.room[entryId] < QUEUED) continue;
    stack.push({ kind: LoadFrameKind.Load, value: entryId });
    while (stack.length > 0) {
      const frame = stack.pop();
      let sourceIndex: u32;
      let loader: u32;
      switch (frame.kind) {
        case LoadFrameKind.Load: {
          const entryId = frame.value;
          if (rank.room[entryId] >= QUEUED) {
            rank.room[entryId] = nextRank;
            nextRank = (nextRank + 1) >>> 0;
          }
          sourceIndex = entryPoints[entryId];
          loader = entryId;
          break;
        }
        case LoadFrameKind.Later: {
          const entryId = frame.value;
          if (rank.room[entryId] === 0xffffffff) {
            rank.room[entryId] = QUEUED;
            pending.push(entryId);
          }
          continue;
        }
        case LoadFrameKind.Enter: {
          const { sourceIndex: sourceIndex2, loader: loader2 } = frame;
          sourceIndex = sourceIndex2;
          loader = loader2;
          break;
        }
      }
      const sourceIndex2 = sourceIndex;
      const loader2 = loader;
      if (sourceIndex2 === INDEX_RUNTIME || autoBitSetIsSet(visited, sourceIndex2)) continue;
      // A load evaluates the files that its entry point loads. It goes through the others.
      const evaluates = c.graph.filesLive.isSet(sourceIndex2) && autoBitSetIsSet(entryBits[sourceIndex2], loader2);
      if (evaluates) {
        visited = autoBitSetSet(visited, sourceIndex2);
      } else {
        const old = passed.room[sourceIndex2];
        passed.room[sourceIndex2] = (loader2 + 1) >>> 0;
        if (old === (loader2 + 1) >>> 0) continue;
      }
      const mark = stack.length;
      edges.forEach(sourceIndex2, evaluates, (given, edge) => {
        let loadFrame: LoadFrame;
        switch (edge.kind) {
          case EdgeTag.Import: {
            const sourceIndex = edge.value;
            loadFrame = { kind: LoadFrameKind.Enter, sourceIndex, loader: loader2 };
            break;
          }
          case EdgeTag.LoadNow:
            loadFrame = { kind: LoadFrameKind.Load, value: entryIdOfFile[edge.value] };
            break;
          case EdgeTag.LoadLater:
            loadFrame = { kind: LoadFrameKind.Later, value: entryIdOfFile[edge.value] };
            break;
        }
        stack.push(loadFrame);
      });
      reversePart(stack.room, mark, stack.length);
    }
  }
  return rank.moved();
}

const QUEUED: u32 = 0xffffffff - 1;

const enum WalkFrameKind {
  /** `loader`: the entry point whose load runs the file. A split `require()` that runs at load changes it. */
  Enter,
  /** The walk is past what `run` waits for: `run` goes at the end of `owned[slot].runs`. */
  Place,
  /** The class-name object of a CSS file goes at the end of `owned[slot].runs`, unless the list has it. */
  PlaceCss,
}
type WalkFrame =
  | { readonly kind: WalkFrameKind.Enter; readonly sourceIndex: u32; readonly loader: u32 }
  | { readonly kind: WalkFrameKind.Place; readonly run: PartRun; readonly slot: u32 }
  | { readonly kind: WalkFrameKind.PlaceCss; readonly sourceIndex: u32; readonly slot: u32 };

class OwnedChunk implements Value {
  constructor(
    readonly chunkIndex: u32,
    /** The runs placed so far. */
    readonly runs: Inline<Pinned<Vec<PartRun>>>,
    /** The walk came back to a file of the chunk that it had not left. */
    public hasCycle: boolean,
  ) {}
}

/** One walk from an entry point. It lays out the chunks that the entry point owns. */
class EntryWalk implements Value {
  constructor(
    readonly entryId: u32,
    readonly owned: Inline<Pinned<Vec<Pinned<OwnedChunk>>>>,
    /** With code splitting: the files placed, in the order the walk entered them. */
    readonly entered: Inline<Pinned<Vec<u32>>>,
    /** With code splitting: how many files of `owned` the walk has not left, without the runtime. It stops at 0. */
    public unplaced: u32,
  ) {}

  static new(entryId: u32): EntryWalk {
    "use inline";
    return new EntryWalk(entryId, new Vec<Pinned<OwnedChunk>>(), /* entered */ new Vec<u32>(), /* unplaced */ 0);
  }

  own(this: Pinned<EntryWalk>, plan: Pinned<WalkPlan>, chunkIndex: u32): void {
    "use inline";
    this.unplaced = (this.unplaced + plan.filesToPlace.room[chunkIndex]) >>> 0;
    this.owned.push(new OwnedChunk(chunkIndex, new Vec<PartRun>(), false));
  }

  run(
    this: Pinned<EntryWalk>,
    c: LinkerContext,
    plan: Pinned<WalkPlan>,
    chunks: Lasting<Pinned<Chunk>[]>,
    trial: Pinned<Trial> | null,
  ): void {
    let seen = handleOom_AutoBitSetAllocError(autoBitSetInitEmpty(c.graph.files.len));
    let left = handleOom_AutoBitSetAllocError(autoBitSetInitEmpty(c.graph.files.len));
    const stack = pinned(new Vec<WalkFrame>());
    const cssPlaced = pinned(HashMap.default2<u64, true, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
    const root = multiArrayListItemsSourceIndex(c.graph.entryPoints)[this.entryId];
    const ref = new Ref<AutoBitSet>(seen);
    const ref2 = new Ref<AutoBitSet>(left);
    this.walk(c, plan, ref, ref2, stack, cssPlaced, trial, root);
    seen = ref.value;
    left = ref2.value;
    // Chunk folding can move a file into a chunk whose entry points do not import it. It goes last there.
    const runtime = INDEX_RUNTIME;
    const end = this.owned.length;
    for (let slot = 0; slot < end; slot++) {
      if (c.graph.codeSplitting && this.unplaced === 0) break;
      const chunk = chunks[this.owned.room[slot].chunkIndex];
      for (const sourceIndex of chunk.filesWithPartsInChunk.getKeys()) {
        if (trial !== null && trial.isBroken) return;
        if (sourceIndex !== runtime && !autoBitSetIsSet(seen, sourceIndex)) {
          const ref = new Ref<AutoBitSet>(seen);
          const ref2 = new Ref<AutoBitSet>(left);
          this.walk(c, plan, ref, ref2, stack, cssPlaced, trial, sourceIndex);
          seen = ref.value;
          left = ref2.value;
        }
      }
    }
  }

  /** Depth first along every `import` statement, also through dropped files; places the files of the owned chunks. */
  walk(
    this: Pinned<EntryWalk>,
    c: LinkerContext,
    plan: Pinned<WalkPlan>,
    seen: Ref<AutoBitSet>,
    left: Ref<AutoBitSet>,
    stack: Pinned<Vec<WalkFrame>>,
    cssPlaced: Pinned<HashMap<u64, true, AutoHashContext, typeof OfAutoHashContext22>>,
    trial: Pinned<Trial> | null,
    root: u32,
  ): void {
    const entryId = this.entryId;
    const chunkOnTrial = trial !== null ? trial.readOrder.chunkIndex : null;
    const filesLive = c.graph.filesLive;
    const entryBits = multiArrayListItemsEntryBits(c.graph.files);
    const flags = multiArrayListItemsFlags(c.graph.meta);
    const css = c.bundle.graph.cssAsts;
    stack.push({ kind: WalkFrameKind.Enter, sourceIndex: root, loader: entryId });
    while (stack.length > 0) {
      const frame = stack.pop();
      let sourceIndex: u32;
      let loader: u32;
      switch (frame.kind) {
        case WalkFrameKind.Place: {
          const { run, slot } = frame;
          if (trial !== null) {
            trial.place(run);
            if (trial.isBroken) {
              stack.length = 0;
              return;
            }
          }
          this.owned.room[slot].runs.push(run);
          if (run.end === 0xffffffff) {
            left.value = autoBitSetSet(left.value, run.sourceIndex);
            // `import("bun:wrap")` makes the runtime the root of a walk.
            if (c.graph.codeSplitting && run.sourceIndex !== INDEX_RUNTIME) {
              this.unplaced = (this.unplaced - 1) >>> 0;
              if (this.unplaced === 0) stack.length = 0;
            }
          }
          continue;
        }
        case WalkFrameKind.PlaceCss: {
          const { sourceIndex, slot } = frame;
          const key: u64 = wrapU64(u64(slot) << 32n) | u64(sourceIndex);
          if (!handleOom(cssPlaced.getOrPutTrue(key)).foundExisting)
            this.owned.room[slot].runs.push(new PartRun(sourceIndex, 0, 0xffffffff));
          continue;
        }
        case WalkFrameKind.Enter: {
          const { sourceIndex: sourceIndex2, loader: loader2 } = frame;
          sourceIndex = sourceIndex2;
          loader = loader2;
          break;
        }
      }
      const sourceIndex2 = sourceIndex;
      const loader2 = loader;
      if (autoBitSetIsSet(seen.value, sourceIndex2)) continue;
      seen.value = autoBitSetSet(seen.value, sourceIndex2);
      // The walk places a file of a chunk it owns. It goes through the others.
      const f = (sourceIndex: u32): u32 | null => {
        // The slot of the owned chunk that holds the file.
        if (!c.graph.codeSplitting) return filesLive.isSet(sourceIndex) && autoBitSetIsSet(entryBits[sourceIndex], entryId) ? 0 : null;
        if (!filesLive.isSet(sourceIndex)) return null;
        const chunkIndex = plan.chunkOfFile.room[sourceIndex];
        if (chunkOnTrial !== null) return chunkIndex === chunkOnTrial ? 0 : null;
        return chunkIndex !== 0xffffffff && plan.ownerOfChunk.room[chunkIndex] === entryId ? plan.slotOfChunk.room[chunkIndex] : null;
      };
      const slot = f(sourceIndex2);
      if (slot !== null && c.graph.codeSplitting) this.entered.push(sourceIndex2);
      // The parts of a file run when the walk places it, or when its loader loads it into another chunk.
      const runs = slot !== null || (filesLive.isSet(sourceIndex2) && autoBitSetIsSet(entryBits[sourceIndex2], loader2));
      // Wrapped files can't be split because they are all inside the wrapper
      const splits = slot !== null && flags[sourceIndex2].wrap === WrapKind.None;
      let begin2: u32 = 0;
      const mark = stack.length;
      const owned = this.owned;
      const import_ = (partIndex: u32, other: u32, loader: u32): void => {
        // The parts ahead of the one that imports `other` print before `other` does.
        if (other === INDEX_RUNTIME) return;
        if (autoBitSetIsSet(seen.value, other)) {
          if (!autoBitSetIsSet(left.value, other)) {
            const f2 = (sourceIndex: u32): u32 | null => {
              if (!c.graph.codeSplitting)
                return filesLive.isSet(sourceIndex) && autoBitSetIsSet(entryBits[sourceIndex], entryId) ? 0 : null;
              if (!filesLive.isSet(sourceIndex)) return null;
              const chunkIndex = plan.chunkOfFile.room[sourceIndex];
              if (chunkOnTrial !== null) return chunkIndex === chunkOnTrial ? 0 : null;
              return chunkIndex !== 0xffffffff && plan.ownerOfChunk.room[chunkIndex] === entryId ? plan.slotOfChunk.room[chunkIndex] : null;
            };
            const slot = f2(other);
            if (slot !== null) owned.room[slot].hasCycle = true;
          }
          return;
        }
        const isCss = (other < css.length ? css.room[other] : null) !== null;
        if (isCss) {
          if (slot === null) return;
          // The chunk of the importer loads the CSS file, whatever load reached the importer.
          const chunkLoadsCss = c.graph.codeSplitting
            ? filesLive.isSet(other) && autoBitSetHasIntersection(entryBits[other], entryBits[sourceIndex2])
            : filesLive.isSet(other) && autoBitSetIsSet(entryBits[other], entryId);
          if (!chunkLoadsCss) return;
          const key: u64 = wrapU64(u64(slot) << 32n) | u64(other);
          if (cssPlaced.contains(key)) return;
        }
        if (slot !== null && splits && partIndex > begin2) {
          stack.push({ kind: WalkFrameKind.Place, run: new PartRun(sourceIndex2, begin2, partIndex), slot });
          begin2 = partIndex;
        }
        stack.push(
          slot !== null && isCss
            ? { kind: WalkFrameKind.PlaceCss, sourceIndex: other, slot }
            : { kind: WalkFrameKind.Enter, sourceIndex: other, loader },
        );
      };
      const lead = (partIndex: u32, edge: Edge): void => {
        switch (edge.kind) {
          case EdgeTag.Import:
            import_(partIndex, edge.value, loader2);
            return;
          case EdgeTag.LoadNow: {
            const other = edge.value;
            import_(partIndex, other, plan.entryIdOfFile.room[other]);
            return;
          }
          case EdgeTag.LoadLater:
            return;
        }
        unreachable();
      };
      const edges = plan.edges;
      if (edges !== null) {
        edges.forEach(sourceIndex2, runs, lead);
      } else {
        forEachEdge(c, sourceIndex2, runs, (partIndex, given, edge) => {
          lead(partIndex, edge);
        });
      }
      if (slot !== null) stack.push({ kind: WalkFrameKind.Place, run: new PartRun(sourceIndex2, begin2, 0xffffffff), slot });
      reversePart(stack.room, mark, stack.length);
    }
  }
}

class ChunkLayout implements Value {
  constructor(
    readonly c: LinkerContext,
    readonly files: Inline<Pinned<Vec<u32>>>,
    readonly partRanges: Inline<Pinned<Vec<PartRange>>>,
    readonly partsPrefix: Inline<Pinned<Vec<PartRange>>>,
    /** A namespace object exists before any file runs: these print ahead of `partRanges`. */
    readonly namespaceObjects: Inline<Pinned<Vec<PartRange>>>,
    readonly chunkIndex: u32,
    /** Raw `entryPointChunkIndex` column, for the one write in `place`. */
    readonly entryPointChunkIndices: Lasting<u32[]> | null,
  ) {}

  appendOrExtendRange(this: Pinned<ChunkLayout>, inPrefix: boolean, sourceIndex: u32, partIndex: u32): void {
    const parts = multiArrayListItemsParts(this.c.graph.ast)[sourceIndex].all();
    const max = RANGE_SOURCE_BYTES_MAX;
    const ranges = inPrefix ? this.partsPrefix : this.partRanges;
    const last = ranges.length - 1;
    if (ranges.length > 0 && ranges.room[last].sourceIndex === sourceIndex && ranges.room[last].partIndexEnd === partIndex) {
      const all = parts[partIndex].stmts;
      let x: i32;
      if (all.length > 0) {
        const stmt = all[0];
        x = stmt.loc;
      } else {
        x = 0;
      }
      const rangesPartIndex = ranges.room[last].partIndexBegin;
      const stmts = parts[rangesPartIndex].stmts;
      let x2: i32;
      if (stmts.length > 0) {
        const stmt = stmts[0];
        x2 = stmt.loc;
      } else {
        x2 = 0;
      }
      if (((x - x2) | 0) < max) {
        ranges.room[last] = ranges.room[last].withPartIndexEnd((ranges.room[last].partIndexEnd + 1) >>> 0);
        return;
      }
    }
    ranges.push(new PartRange(indexInit<u32>(sourceIndex), partIndex, (partIndex + 1) >>> 0));
  }

  place(this: Pinned<ChunkLayout>, run: PartRun): void {
    const sourceIndex = run.sourceIndex;
    const parts = multiArrayListItemsParts(this.c.graph.ast)[sourceIndex].all();
    const leaves = run.end === 0xffffffff;
    // Wrapped files can't be split because they are all inside the wrapper
    const canBeSplit = multiArrayListItemsFlags(this.c.graph.meta)[sourceIndex].wrap === WrapKind.None;
    if (canBeSplit) {
      const partsLive = this.c.graph.partsLive.room[sourceIndex];
      const end = leaves ? parts.length : run.end;
      const from = run.begin;
      for (let partIndex = from; partIndex < end; partIndex++) {
        const isNamespaceExport = partIndex === NAMESPACE_EXPORT_PART_INDEX;
        if (autoBitSetIsSet(partsLive, partIndex) && (isNamespaceExport || this.c.shouldIncludePart(sourceIndex, parts[partIndex]))) {
          const isRuntime = sourceIndex === INDEX_RUNTIME;
          // The part is empty in the dev server format, which takes one range per file.
          if (isNamespaceExport && !isRuntime && parts[partIndex].stmts.length !== 0) {
            this.namespaceObjects.push(new PartRange(indexInit<u32>(sourceIndex), partIndex, (partIndex + 1) >>> 0));
          } else {
            this.appendOrExtendRange(isRuntime && !isNamespaceExport, sourceIndex, partIndex);
          }
        }
      }
    }
    if (!leaves) return;
    if (this.c.graph.isScbBitset.bitLength > 0 && this.c.graph.isScbBitset.isSet(sourceIndex)) {
      const all = this.entryPointChunkIndices!;
      let was: u32 = all[sourceIndex];
      let isDone = false;
      while (!isDone) {
        if (was >= this.chunkIndex) break;
        const old = Relaxed.compareExchange(all, sourceIndex, was, this.chunkIndex);
        isDone = old === was;
        was = old;
      }
    }
    this.files.push(sourceIndex);
    // CommonJS files are all-or-nothing so all parts must be contiguous
    if (!canBeSplit) this.partsPrefix.push(new PartRange(indexInit<u32>(sourceIndex), 0, parts.length));
  }
}

/** Ranks the other chunks for this chunk's `import` statements; it does not order files. */
function reachedChunksInOrder(
  c: LinkerContext,
  chunk: Pinned<Chunk>,
  chunkIndex: u32,
  chunkOfFile: Lasting<u32[]>,
  order: WalkOrder,
  edges: FileEdges,
  chunksLen: usize,
): Vec<u32> {
  const entryBits = chunk.entryBits;
  const fileEntryBits = multiArrayListItemsEntryBits(c.graph.files);
  const css = c.bundle.graph.cssAsts;
  // Start where the load enters this chunk.
  const roots = pinned(vecOf(chunk.filesWithPartsInChunk.getKeys().slice()));
  sortPart(roots.room, 0, roots.length, (x, y) => {
    return orderOf(order.entered.room[x], order.entered.room[y]);
  });
  const reached = pinned(new Vec<u32>());
  let reachedSet = autoBitSetInitEmpty(chunksLen);
  let visited = autoBitSetInitEmpty(c.graph.files.len);
  const stack = pinned(new Vec<Frame>());
  const all: Lasting<u32[]> = [INDEX_RUNTIME];
  const rootsAll = roots.all();
  const count = 1 + rootsAll.length;
  for (let i = 0; i < count; i++) {
    const root = i < 1 ? all[i] : rootsAll[i - 1];
    stack.push({ kind: FrameKind.Enter, value: root });
    while (stack.length > 0) {
      const frame = stack.pop();
      if (frame.kind === FrameKind.Leave) {
        const sourceIndex = frame.value;
        // Post-order: when the unbundled program would have run this file.
        const other = chunkOfFile[sourceIndex];
        if (other !== 0xffffffff && other !== chunkIndex && !autoBitSetIsSet(reachedSet, other)) {
          const ref = new Ref<AutoBitSet>(reachedSet);
          ref.value = autoBitSetSet(ref.value, other);
          reachedSet = ref.value;
          reached.push(other);
        }
        continue;
      }
      const sourceIndex = frame.value;
      if (sourceIndex === INDEX_INVALID) continue;
      if (autoBitSetIsSet(visited, sourceIndex)) continue;
      const ref = new Ref<AutoBitSet>(visited);
      ref.value = autoBitSetSet(ref.value, sourceIndex);
      visited = ref.value;
      const isFileInChunk =
        (sourceIndex < css.length ? css.room[sourceIndex] : null) === null
          ? autoBitSetEql(entryBits, fileEntryBits[sourceIndex])
          : autoBitSetHasIntersection(entryBits, fileEntryBits[sourceIndex]);
      const mark = stack.length;
      edges.forEachImport(sourceIndex, isFileInChunk, other => {
        stack.push({ kind: FrameKind.Enter, value: other });
      });
      if (!isFileInChunk) stack.push({ kind: FrameKind.Leave, value: sourceIndex });
      reversePart(stack.room, mark, stack.length);
    }
  }
  return reached.moved();
}

const enum FrameKind {
  Enter,
  Leave,
}
type Frame = { readonly kind: FrameKind.Enter; readonly value: u32 } | { readonly kind: FrameKind.Leave; readonly value: u32 };
