"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { Vec, filled, pinned, vecOf } from "../../../rust/vec.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import { type BasicBlock, type BlockId, type HirFunction, terminalLoc } from "./index.ts";
import { forEachTerminalAllSuccessor } from "./visitors.ts";

export function assertTerminalSuccessorsExist(func: Pinned<HirFunction>): void {
  const blocks = func.body.blocks;
  const all = blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of all) {
    const item2 = item + 1;
    if (top === null || orderOf(item2, top) >= 0) {
      best = item2;
      top = item2;
    }
  }
  const exists = pinned(vecOf(filled(best ?? 0, false)));
  for (const id of blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) exists.room[id] = true;
  for (const block of blocks.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()) {
    let unknown_: BlockId | null = null as u32 | null;
    forEachTerminalAllSuccessor(block.terminal, successor => {
      "use noinline";
      if (!(successor < exists.length && exists.room[successor])) {
        unknown_ = successor;
        return;
      }
    });
    const successor = unknown_;
    if (successor !== null) {
      const sourceLocation = terminalLoc(block.terminal);
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.from(
          coldInvariant(
            "Terminal successor references unknown block",
            `Block bb${successor} does not exist for the terminal of bb${block.id}`,
            sourceLocation,
          ),
        ),
      );
    }
  }
}

// From src/react_compiler/hir/assert_terminal_blocks_exist.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
