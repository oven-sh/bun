"use on demand";
"use among threads";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import { type IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import { type BasicBlock, type BlockId, type HirFunction, type Terminal, TerminalKind } from "../hir/index.ts";
import { indexMapGet, indexMapGetMut } from "../index.ts";

/**
 * Flattens reactive scopes that are inside loops by converting `Scope` terminals
 * to `PrunedScope` terminals.
 */
export function flattenReactiveLoopsHir(func: Pinned<HirFunction>): void {
  const activeLoops = pinned(new Vec<u32>());
  // Collect block ids in iteration order so we can iterate while mutating terminals
  const blockIds = pinned(vecOf(func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>().slice()));
  for (const blockId of blockIds.all()) {
    // Remove this block from active loops (matching TS retainWhere)
    activeLoops.retain(id => id !== blockId);
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    const terminal = block.terminal;
    // All other terminal kinds: no action needed
    switch (terminal.kind) {
      case TerminalKind.DoWhile:
        activeLoops.push(terminal.fallthrough);
        break;
      case TerminalKind.For:
        activeLoops.push(terminal.fallthrough);
        break;
      case TerminalKind.ForIn:
        activeLoops.push(terminal.fallthrough);
        break;
      case TerminalKind.ForOf:
        activeLoops.push(terminal.fallthrough);
        break;
      case TerminalKind.While:
        activeLoops.push(terminal.fallthrough);
        break;
      case TerminalKind.Scope: {
        const { block, fallthrough, scope, id, loc } = terminal;
        if (activeLoops.length !== 0) {
          const newTerminal: Terminal = { kind: TerminalKind.PrunedScope, fallthrough, block, scope, id, loc };
          // We need to drop the borrow and reborrow mutably
          const blockMut = indexMapGetMut(func.body.blocks, blockId)!;
          blockMut.terminal = newTerminal;
        }
        break;
      }
    }
  }
}

// From src/react_compiler/inference/flatten_reactive_loops_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
