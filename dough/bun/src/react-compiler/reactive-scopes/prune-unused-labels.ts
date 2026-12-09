"use on demand";
"use among threads";
import { pinned } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import type { Environment } from "../hir/environment.ts";
import { type BlockId, OfBlockId } from "../hir/index.ts";
import {
  type ReactiveFunction,
  ReactiveTerminalKind,
  type ReactiveTerminalStatement,
  ReactiveTerminalTargetKind,
  getTargetOfReactiveTerminal,
} from "../hir/reactive.ts";
import { ReactiveFunctionTransformTraverseTerminal, type Transformed, TransformedKind, transformReactiveFunction } from "./visitors.ts";

/** Prune unused labels from a reactive function. */
export function pruneUnusedLabels(func: Pinned<ReactiveFunction>, env: Pinned<Environment>): void {
  const transform = pinned(new Transform(env));
  const labels = pinned(HashSet.default2<BlockId, typeof OfBlockId>(OfBlockId));
  transformReactiveFunction(func, transform, labels);
}

class Transform implements Value {
  constructor(public env: Pinned<Environment>) {}

  reactiveFunctionTransformEnv(this: Pinned<Transform>): Pinned<Environment> {
    return this.env;
  }

  transformTerminal(
    this: Pinned<Transform>,
    stmt: Pinned<ReactiveTerminalStatement>,
    state: Pinned<HashSet<BlockId, typeof OfBlockId>>,
  ): Transformed {
    // Traverse children first
    ReactiveFunctionTransformTraverseTerminal(this, stmt, state);
    // Collect labeled break/continue targets
    const terminal = stmt.terminal;
    if (
      (terminal.kind === ReactiveTerminalKind.Break && terminal.targetKind === ReactiveTerminalTargetKind.Labeled) ||
      (terminal.kind === ReactiveTerminalKind.Continue && terminal.targetKind === ReactiveTerminalTargetKind.Labeled)
    ) {
      const target = getTargetOfReactiveTerminal(terminal);
      state.insert(target);
    }
    // Is this terminal reachable via a break/continue to its label?
    const label = stmt.label;
    let isReachableLabel: boolean;
    if (label !== null) {
      isReachableLabel = state.has(label.id);
    } else {
      isReachableLabel = false;
    }
    const stmtTerminal = stmt.terminal;
    if (stmtTerminal.kind === ReactiveTerminalKind.Label) {
      const block = stmtTerminal.block;
      if (!isReachableLabel) {
        // Flatten labeled terminals where the label isn't necessary.
        // Note: In TS, there's a check for `last.terminal.target === null`
        // to pop a trailing break, but since target is always a BlockId (number),
        // that check is always false, so the trailing break is never removed.
        const flattened = pinned(block.taken());
        return { kind: TransformedKind.ReplaceMany, value: flattened };
      }
    }
    if (!isReachableLabel) {
      if (stmt.label !== null) stmt.label = stmt.label.withImplicit(true);
    }
    return { kind: TransformedKind.Keep };
  }
}

// From src/react_compiler/reactive_scopes/prune_unused_labels.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
