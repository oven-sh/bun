"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { ownPosition } from "../../common/traits.ts";
import { CompilerDiagnostic, ThrownCompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { type IdMap, idMapEntriesValues_BlockIdBasicBlock } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  Effect,
  type HirFunction,
  InstructionValueKind,
  type Place,
  type Terminal,
  TerminalKind,
  type Type,
  isUseOperatorType,
} from "../hir/index.ts";
import { ValueKind } from "../hir/type-config.ts";
import { indexMapGet, indexMapGetMut } from "../index.ts";

/** oxc's `is_known_pure_tagged_template`, for a template without substitutions: the tag gets the template alone. */
function isKnownToBePure(env: Pinned<Environment>, tag: Pinned<Place>): boolean {
  const tagType = env.types.room[env.identifiers.room[tag.identifier].type_];
  const signature = caught(() => env.getFunctionSignature(tagType), ThrownCompilerDiagnostic);
  if (!(!(signature instanceof ThrownCompilerDiagnostic) && signature !== null)) return false;
  const returnValueKind = signature.returnValueKind;
  const returnsAValueOfItsOwn =
    returnValueKind === ValueKind.Primitive || returnValueKind === ValueKind.Frozen || returnValueKind === ValueKind.Mutable;
  const template = signature.positionalParams.length > 0 ? signature.positionalParams.room[0] : signature.restParam;
  return (
    signature.hookKind === null &&
    !signature.impure &&
    signature.knownIncompatible === null &&
    signature.aliasing === null &&
    signature.calleeEffect === Effect.Read &&
    returnsAValueOfItsOwn &&
    template === Effect.Read
  );
}

/**
 * Flattens reactive scopes that contain hook calls or `use()` calls.
 *
 * Hooks and `use` must be called unconditionally, so any reactive scope containing
 * such a call must be flattened to avoid making the call conditional.
 */
export function flattenScopesWithHooksOrUseHir(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  const activeScopes = pinned(new Vec<ActiveScope>());
  const prune = pinned(new Vec<u32>());
  // Collect block ids to allow mutation during iteration
  const blockIds = pinned(vecOf(func.body.blocks.keys<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>().slice()));
  for (const blockId of blockIds.all()) {
    // Remove scopes whose fallthrough matches this block
    activeScopes.retain(scope => scope.fallthrough !== blockId);
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      blockId,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    // Check instructions for hook or use calls
    for (const instrId of block.instructions.all()) {
      const instr = func.instructions.room[instrId];
      const x = instr.value;
      switch (x.kind) {
        case InstructionValueKind.CallExpression: {
          const callee = x.callee;
          const calleeTy = env.types.room[env.identifiers.room[callee.identifier].type_];
          if (isHookOrUse(env, calleeTy)) {
            // All active scopes must be pruned
            for (const activeScope of activeScopes.all()) prune.push(activeScope.block);
            activeScopes.length = 0;
          }
          continue;
        }
        case InstructionValueKind.TaggedTemplateExpression: {
          const tag = x.tag;
          if (env.config.taggedTemplatesAreAlwaysCalled && !isKnownToBePure(env, tag)) {
            for (const activeScope of activeScopes.all()) prune.push(activeScope.block);
            activeScopes.length = 0;
            continue;
          }
          break;
        }
        case InstructionValueKind.MethodCall: {
          const property = x.property;
          const propertyTy = env.types.room[env.identifiers.room[property.identifier].type_];
          if (isHookOrUse(env, propertyTy)) {
            for (const activeScope of activeScopes.all()) prune.push(activeScope.block);
            activeScopes.length = 0;
          }
          continue;
        }
      }
    }
    // Track scope terminals
    const terminal = block.terminal;
    if (terminal.kind === TerminalKind.Scope) activeScopes.push(new ActiveScope(blockId, terminal.fallthrough));
  }
  // Apply pruning: convert Scope terminals to Label or PrunedScope
  for (const id of prune.all()) {
    const block = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      id,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    const terminal = block.terminal;
    if (terminal.kind !== TerminalKind.Scope) {
      throw new ThrownCompilerDiagnostic(
        CompilerDiagnostic.from(coldInvariant("Expected block to end in a scope terminal", `bb${id}`, null)),
      );
    }
    const { block: block2, fallthrough: fallthrough2, id: id2, loc: loc2, scope: scope2 } = terminal;
    // Check if the scope body is a single-instruction block that goes directly
    // to fallthrough — if so, use Label instead of PrunedScope
    const body = indexMapGet<BlockId, Pinned<BasicBlock>, IdMap<BlockId, Pinned<BasicBlock>>>(
      func.body.blocks,
      block2,
      ownPosition,
      idMapEntriesValues_BlockIdBasicBlock,
    )!;
    // This was a scope just for a hook call, which doesn't need memoization.
    // Flatten it away. We rely on PruneUnusedLabels to do the actual flattening.
    const holds = body.instructions.length === 1 && body.terminal.kind === TerminalKind.Goto && body.terminal.block === fallthrough2;
    const newTerminal: Terminal = holds
      ? { kind: TerminalKind.Label, block: block2, fallthrough: fallthrough2, id: id2, loc: loc2 }
      : { kind: TerminalKind.PrunedScope, fallthrough: fallthrough2, block: block2, scope: scope2, id: id2, loc: loc2 };
    const blockMut = indexMapGetMut(func.body.blocks, id)!;
    blockMut.terminal = newTerminal as Terminal;
  }
}

class ActiveScope implements Value {
  constructor(
    readonly block: BlockId,
    readonly fallthrough: BlockId,
  ) {}
}

function isHookOrUse(env: Pinned<Environment>, ty: Type): boolean {
  return env.getHookKindForType(ty) !== null || isUseOperatorType(ty);
}

// From src/react_compiler/inference/flatten_scopes_with_hooks_or_use_hir.rs:
// Copyright (c) Meta Platforms, Inc. and affiliates.
//
// This source code is licensed under the MIT license found in the
// LICENSE file in the root directory of this source tree.
