"use on demand";
"use among threads";
import { formatted } from "../../../rust/formatting.ts";
import { Vec, filled, mappedList, pinned, reversePart, roomy, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { CompilerDiagnostic, ErrorCategory, ThrownCompilerDiagnostic, coldInvariant, invariant } from "../diagnostics/index.ts";
import { type BasicBlock, type BlockId, type HirFunction, TerminalKind, blockIdFmt } from "./index.ts";
import { eachTerminalSuccessor } from "./visitors.ts";
import { indexMapLen } from "../index.ts";

const NONE: u32 = 0xffffffff;

/** From the least to the greatest id of the blocks of one function. A nested function has few of the environment's. */
class BlockRange implements Value {
  constructor(
    readonly first: u32,
    readonly len: usize,
  ) {}

  static of(ids: Lasting<BlockId[]>): BlockRange {
    if (ids.length === 0) return new BlockRange(0, 0);
    const id = ids[0];
    let sum: [u32, u32] = [id, id];
    for (const id of ids) {
      const x = sum;
      sum = [Math.min(x[0], id), Math.max(x[1], id)];
    }
    const [first, last] = sum;
    return new BlockRange(first, ((last - first) >>> 0) + 1);
  }

  index(id: BlockId): usize | null {
    "use inline";
    const index = (id - this.first) >>> 0;
    return index < this.len ? index : null;
  }
}

/** Stores the immediate post-dominator for each block. */
class PostDominator implements Value {
  constructor(
    /** The exit node (synthetic node representing function exit). */
    readonly exit: BlockId,
    readonly range: BlockRange,
    /** By `BlockRange.index`. `NONE`: not a node. */
    readonly nodes: Pinned<Vec<u32>>,
  ) {}

  /**
   * Returns the immediate post-dominator of the given block, or None if
   * the block post-dominates itself (i.e., it is the exit node).
   */
  get(id: BlockId): BlockId | null {
    if (id === this.exit) return null;
    const index = this.range.index(id);
    if (index === null || (index !== null && this.nodes.room[index] === NONE))
      throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant("Unknown node in post-dominator tree", null, null)));
    const dominator = this.nodes.room[index];
    return dominator !== id ? dominator : null;
  }
}

/** Some of the blocks of one function. */
export class BlockSet implements Value {
  constructor(
    readonly range: BlockRange,
    /** By `BlockRange.index`. */
    readonly has: Pinned<Vec<boolean>>,
  ) {}

  contains(id: BlockId): boolean {
    "use inline";
    const index = this.range.index(id);
    return index !== null && this.has.room[index];
  }
}

/** The post-dominator frontier of each block. */
class PostDominatorFrontiers implements Value {
  constructor(
    readonly range: BlockRange,
    readonly frontiers: Groups,
  ) {}

  get(id: BlockId): Lasting<BlockId[]> | null {
    const index = this.range.index(id);
    return index !== null ? this.frontiers.get(index) : null;
  }
}

/** A list for each of some consecutive numbers. */
class Groups implements Value {
  constructor(
    /** Where each list starts in `members`, and the end of the last. */
    readonly starts: Pinned<Vec<u32>>,
    readonly members: Pinned<Vec<BlockId>>,
  ) {}

  /** Each list has its members in the order of `pairs`. */
  static new(len: usize, pairs: Lasting<[usize, BlockId][]>): Groups {
    const starts = pinned(vecOf(filled<u32>(len + 1, 0)));
    for (const [group] of pairs) {
      const at = group + 1;
      starts.room[at] = (starts.room[at] + 1) >>> 0;
    }
    let end: u32 = 0;
    const all = starts.all();
    for (let i = 0; i < all.length; i++) {
      end = (end + all[i]) >>> 0;
      all[i] = end;
    }
    const ends = pinned(starts.clone());
    const members = pinned(vecOf<u32>(filled<u32>(pairs.length, NONE)));
    for (const [group, member] of pairs) {
      members.room[ends.room[group]] = member;
      ends.room[group] = (ends.room[group] + 1) >>> 0;
    }
    return new Groups(starts, members);
  }

  get(group: usize): Lasting<BlockId[]> {
    "use inline";
    return subarray(this.members.room, this.starts.room[group], this.starts.room[group + 1]);
  }
}

/** The reverse graph, of what reaches the exit. A node is its index in RPO: the exit is 0. */
class Graph implements Value {
  constructor(
    /** The block of each node after the exit. */
    readonly ids: Pinned<Vec<BlockId>>,
    /** Where the predecessors of each node start in `preds`, and the end of the last. */
    readonly predStarts: Pinned<Vec<u32>>,
    readonly preds: Pinned<Vec<u32>>,
  ) {}
}

/**
 * Compute the post-dominator tree for a function.
 *
 * If `includeThrowsAsExitNode` is true, throw terminals are treated as
 * exit nodes (like return). Otherwise, only return terminals feed into exit.
 */
export function computePostDominatorTree(
  func: Pinned<HirFunction>,
  nextBlockIdCounter: u32,
  includeThrowsAsExitNode: boolean,
): PostDominator {
  const ids = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const range = BlockRange.of(ids);
  const graph = buildReverseGraph(func, range, includeThrowsAsExitNode);
  const doms = pinned(computeImmediateDominators(graph));
  const nodes = pinned(vecOf<u32>(filled<u32>(range.len, NONE)));
  // When include_throws_as_exit_node is false, nodes that flow into a throw
  // terminal and don't reach the exit won't be in the node map. Add them
  // with themselves as dominator.
  if (!includeThrowsAsExitNode) {
    for (const id of ids) nodes.room[(id - range.first) >>> 0] = id;
  }
  const all = graph.ids.all();
  const count = Math.min(all.length, doms.length - 1);
  for (let i = 0; i < count; i++) {
    const id = all[i];
    const dom = doms.room[1 + i];
    nodes.room[(id - range.first) >>> 0] = dom === 0 ? nextBlockIdCounter : graph.ids.room[dom - 1];
  }
  return new PostDominator(nextBlockIdCounter, range, nodes);
}

/**
 * Build the reverse graph from the HIR function.
 *
 * Reverses all edges and adds a synthetic exit node that receives edges from
 * return (and optionally throw) terminals. The result is put into RPO order.
 */
function buildReverseGraph(func: Pinned<HirFunction>, range: BlockRange, includeThrowsAsExitNode: boolean): Graph {
  const ids = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const blocks = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const places = pinned(vecOf<u32>(filled<u32>(range.len, NONE)));
  // By `BlockRange.index`.
  for (let place = 0; place < ids.length; place++) {
    const id = ids[place];
    places.room[(id - range.first) >>> 0] = place >>> 0;
  }
  const visited = pinned(vecOf(filled(blocks.length, false)));
  // DFS from exit to compute RPO
  const postorder = pinned(roomy<usize>(blocks.length));
  const stack = pinned(roomy<[usize, Lasting<u32[]>]>(16));
  for (let place = 0; place < blocks.length; place++) {
    const block = blocks[place];
    const terminal = block.terminal;
    if (!(terminal.kind === TerminalKind.Return || (terminal.kind === TerminalKind.Throw && includeThrowsAsExitNode))) continue;
    const old = visited.room[place];
    visited.room[place] = true;
    if (old) continue;
    const keys = block.preds.keys<true, Vec<true>, true>();
    stack.push([place, keys]);
    for (;;) {
      const last = stack.length - 1;
      if (stack.length === 0) break;
      const left = stack.room[last][1];
      if (left.length > 0) stack.room[last] = [stack.room[last][0], subarray(left, 1)];
      if (left.length > 0) {
        const successor = left[0];
        const placesSuccessor = places.room[(successor - range.first) >>> 0];
        const old = visited.room[placesSuccessor];
        visited.room[placesSuccessor] = true;
        if (!old) stack.push([placesSuccessor, blocks[placesSuccessor].preds.keys<true, Vec<true>, true>()]);
      } else {
        postorder.push(stack.room[last][0]);
        if (stack.length > 0) stack.pop();
      }
    }
  }
  // Reverse postorder
  reversePart(postorder.room, 0, postorder.length);
  // By `BlockRange.index`. `NONE`: it does not reach the exit, so that it is never processed.
  places.room.fill(NONE, 0, places.length);
  const all = postorder.all();
  for (let index = 0; index < all.length; index++) {
    const place = all[index];
    places.room[(ids[place] - range.first) >>> 0] = ((index >>> 0) + 1) >>> 0;
  }
  const predStarts = pinned(roomy<u32>(postorder.length + 2));
  predStarts.pushAll(0, 0);
  const preds = pinned(roomy<u32>(postorder.length * 2));
  for (const place of postorder.all()) {
    const block = blocks[place];
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Return || (terminal.kind === TerminalKind.Throw && includeThrowsAsExitNode)) preds.push(0);
    for (const successor of eachTerminalSuccessor(block.terminal).all()) {
      const index = range.index(successor);
      if (!(index === null || (index !== null && places.room[index] === NONE))) {
        const node = places.room[index];
        preds.push(node);
      }
    }
    predStarts.push(preds.length);
  }
  return new Graph(
    mappedList<usize, u32>(postorder.all(), item => ids[item]),
    predStarts,
    preds,
  );
}

function computeImmediateDominators(graph: Graph): Vec<u32> {
  const doms = pinned(vecOf(filled<u32>(graph.ids.length + 1, NONE)));
  doms.room[0] = 0;
  let changed: boolean = true;
  while (changed) {
    changed = false;
    const all = graph.ids.all();
    for (let index = 0; index < all.length; index++) {
      const id = all[index];
      const node = index + 1;
      const from = graph.predStarts.room[node];
      const to = graph.predStarts.room[node + 1];
      // Intersect the processed predecessors
      let newIdom: u32 = NONE;
      for (let i = from; i < to; i++) {
        const pred = graph.preds.room[i];
        if (doms.room[pred] === NONE) continue;
        const x: u32 = newIdom === NONE ? pred : intersect(pred, newIdom, doms.all());
        newIdom = x;
      }
      if (newIdom === NONE) throw new ThrownCompilerDiagnostic(noProcessedPred(id));
      if (doms.room[node] !== newIdom) {
        doms.room[node] = newIdom;
        changed = true;
      }
    }
  }
  return doms.moved();
}

function intersect(a: u32, b: u32, doms: Lasting<u32[]>): u32 {
  "use inline";
  while (a !== b) {
    while (a > b) a = doms[a];
    while (b > a) b = doms[b];
  }
  return a;
}

function noProcessedPred(id: BlockId): CompilerDiagnostic {
  "use cold";
  return CompilerDiagnostic.new(
    ErrorCategory.Invariant,
    `At least one predecessor must have been visited for block ${formatted(f => blockIdFmt(id, f))}`,
    null,
  );
}

/**
 * Computes the post-dominator frontier of each `targetId`. These are immediate
 * predecessors of nodes that post-dominate `targetId` from which execution may
 * not reach `targetId`. Intuitively, these are the earliest blocks from which
 * execution branches such that it may or may not reach the target block.
 */
export function postDominatorFrontiers(func: Pinned<HirFunction>, postDominators: PostDominator): PostDominatorFrontiers {
  const range = postDominators.range;
  const edges = pinned(
    roomy<[usize, u32]>(indexMapLen<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>(func.body.blocks) * 2),
  );
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    for (const pred of block.preds.keys<true, Vec<true>, true>()) {
      postDominators.get(pred);
      edges.push([(pred - range.first) >>> 0, blockId]);
    }
  }
  const successors = Groups.new(range.len, edges.all());
  edges.length = 0;
  const newest = pinned(vecOf(filled<u32>(range.len, NONE)));
  // By `BlockRange.index`: the last block that was put into the frontier of this one.
  for (const pred of func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    // `pred` is in the frontier of each successor and its post-dominators that are not `pred`'s.
    const end = postDominators.get(pred) ?? pred;
    for (const blockId of successors.get((pred - range.first) >>> 0)) {
      let targetId: BlockId = blockId;
      while (targetId !== end && newest.room[(targetId - range.first) >>> 0] !== pred) {
        newest.room[(targetId - range.first) >>> 0] = pred;
        edges.push([(targetId - range.first) >>> 0, pred]);
        const next = postDominators.get(targetId);
        if (next !== null && next !== postDominators.exit) targetId = next;
        else break;
      }
    }
  }
  return new PostDominatorFrontiers(range, Groups.new(range.len, edges.all()));
}

/**
 * Compute the set of blocks that are unconditionally executed from the entry.
 *
 * Port of ComputeUnconditionalBlocks.ts. Walks the immediate post-dominator
 * chain starting from the function entry. A block is unconditional if it lies
 * on this chain (meaning every path through the function must pass through it).
 */
export function computeUnconditionalBlocks(func: Pinned<HirFunction>, nextBlockIdCounter: u32): BlockSet {
  const dominators = computePostDominatorTree(func, nextBlockIdCounter, false);
  const range = dominators.range;
  const has = pinned(vecOf(filled(range.len, false)));
  const exit = dominators.exit;
  let current: BlockId | null = func.body.entry;
  for (;;) {
    const blockId = current;
    if (blockId === null) break;
    if (blockId === exit) break;
    current = dominators.get(blockId);
    const at = (blockId - range.first) >>> 0;
    const old = has.room[at];
    has.room[at] = true;
    invariant(!old, "Internal error: non-terminating loop in ComputeUnconditionalBlocks");
  }
  return new BlockSet(range, has);
}

// From src/react_compiler/hir/dominator.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
