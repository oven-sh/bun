"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import { invariant } from "../diagnostics/index.ts";
import { IdMap, idMapEntriesInsert_BlockIdUnit, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import { type BasicBlock, type BlockId, BlockKind, GotoVariant, type HirFunction, TerminalKind, cloneTerminal } from "../hir/index.ts";
import { indexMapGet, indexMapGetMut, indexSetContains, indexSetInsert, indexSetLen, indexSetShiftRemove } from "../index.ts";

export function pruneUnusedLabelsHir(func: Pinned<HirFunction>): void {
  // Phase 1: Identify label terminals whose body block immediately breaks
  // to the fallthrough, and both body and fallthrough are normal blocks.
  // (label, next, fallthrough)
  const merged = pinned(new Vec<[u32, u32, u32]>());
  const all = func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const entriesValues = func.body.blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  const count = Math.min(all.length, entriesValues.length);
  for (let i = 0; i < count; i++) {
    const blockId = all[i];
    const block = entriesValues[i];
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Label) {
      const { block: nextId, fallthrough: fallthroughId } = terminal;
      const next = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        nextId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!;
      const fallthrough = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        fallthroughId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!;
      const nextTerminal = next.terminal;
      if (nextTerminal.kind === TerminalKind.Goto && nextTerminal.variant === GotoVariant.Break) {
        const gotoTarget = nextTerminal.block;
        if (gotoTarget === fallthroughId && next.kind === BlockKind.Block && fallthrough.kind === BlockKind.Block)
          merged.push([blockId, nextId, fallthroughId]);
      }
    }
  }
  // Phase 2: Apply merges
  const rewrites = pinned(IdMap.new<u32>());
  const mergedAll = merged.all();
  for (const [originalLabelId, nextId, fallthroughId] of mergedAll) {
    const labelId = rewrites.get(originalLabelId) ?? originalLabelId;
    // Validate: no phis in next or fallthrough
    const nextPhisEmpty =
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        nextId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.phis.length === 0;
    const fallthroughPhisEmpty =
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        fallthroughId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.phis.length === 0;
    invariant(nextPhisEmpty && fallthroughPhisEmpty, "Unexpected phis when merging label blocks");
    // Validate: single predecessors
    const nextPredsOk =
      indexSetLen(
        indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          nextId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.preds,
      ) === 1 &&
      indexSetContains<BlockId, IdMap<BlockId, true>>(
        indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          nextId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.preds,
        originalLabelId,
        ownPosition,
      );
    const fallthroughPredsOk =
      indexSetLen(
        indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          fallthroughId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.preds,
      ) === 1 &&
      indexSetContains<BlockId, IdMap<BlockId, true>>(
        indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
          func.body.blocks,
          fallthroughId,
          ownPosition,
          idMapEntriesValues_BlockIdBasicBlock,
        )!.preds,
        nextId,
        ownPosition,
      );
    invariant(nextPredsOk && fallthroughPredsOk, "Unexpected block predecessors when merging label blocks");
    // Collect instructions from next and fallthrough
    const nextInstructions = pinned(
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        nextId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.instructions.clone(),
    );
    const fallthroughInstructions = pinned(
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        fallthroughId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.instructions.clone(),
    );
    const fallthroughTerminal = cloneTerminal(
      indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
        func.body.blocks,
        fallthroughId,
        ownPosition,
        idMapEntriesValues_BlockIdBasicBlock,
      )!.terminal,
    );
    // Merge into the label block
    const labelBlock = indexMapGetMut(func.body.blocks, labelId)!;
    labelBlock.instructions.add(nextInstructions.all());
    labelBlock.instructions.add(fallthroughInstructions.all());
    labelBlock.terminal = fallthroughTerminal;
    // Remove merged blocks
    func.body.blocks.shiftRemove(nextId);
    func.body.blocks.shiftRemove(fallthroughId);
    rewrites.insert(fallthroughId, labelId);
  }
  // Phase 3: Rewrite predecessor sets
  for (const block of func.body.blocks.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    const keys = block.preds.keys<true, Vec<true>, true>();
    const predsToRewrite = pinned(new Vec<[u32, u32]>());
    for (const key of keys) {
      const blockId = rewrites.get(key);
      if (blockId === null) continue;
      predsToRewrite.push([key, blockId]);
    }
    const all = predsToRewrite.all();
    for (const [old, new_] of all) {
      indexSetShiftRemove(block.preds, old);
      indexSetInsert<BlockId, IdMap<BlockId, true>>(block.preds, new_, idMapEntriesInsert_BlockIdUnit);
    }
  }
}

// From src/react_compiler/optimization/prune_unused_labels_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
