"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { Records, swapRecords } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { CompilerDiagnostic, coldInvariant } from "../diagnostics/index.ts";
import type { Environment } from "../hir/environment.ts";
import { IdBitSet, IdMap } from "../hir/id-map.ts";
import {
  type BasicBlock,
  type BlockId,
  type HirFunction,
  type IdentifierId,
  type InstructionValue,
  InstructionValueKind,
  type Place,
  type Terminal,
} from "../hir/index.ts";
import { forEachInstructionValueLvalueMut, forEachInstructionValueOperandMut, forEachTerminalOperandMut } from "../hir/visitors.ts";
import { placeholderFunction } from "./enter-ssa.ts";

function rewritePlace(place: Pinned<Place>, rewrites: Pinned<IdMap<IdentifierId, IdentifierId>>): void {
  const rewrite = rewrites.get(place.identifier);
  if (rewrite !== null) place.identifier = rewrite;
}

export function eliminateRedundantPhi(func: Pinned<HirFunction>, env: Pinned<Environment>): void {
  "use inline";
  const rewrites = pinned(IdMap.new<u32>());
  eliminateRedundantPhiImpl(func, env, rewrites);
}

function eliminateRedundantPhiImpl(
  func: Pinned<HirFunction>,
  env: Pinned<Environment>,
  rewrites: Pinned<IdMap<IdentifierId, IdentifierId>>,
): void {
  if (!env.hasStack()) return;
  const ir = func.body;
  let hasBackEdge: boolean = false;
  const visited = pinned(IdBitSet.new<BlockId>());
  let size: usize;
  for (;;) {
    size = rewrites.len();
    const mutSlices = ir.blocks.asMutSlices<BasicBlock, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
    const [keys, values] = mutSlices;
    const count = Math.min(keys.length, values.length);
    for (let i = 0; i < count; i++) {
      const blockId = keys[i];
      const block = values[i];
      if (!hasBackEdge) {
        for (const predId of block.preds.keys<true, Vec<true>, true>()) if (!visited.contains(predId)) hasBackEdge = true;
      }
      visited.insert(blockId);
      // Find any redundant phis: rewrite operands, identify redundant phis, remove them.
      // Matches TS behavior: each phi's operands are rewritten before checking redundancy,
      // so that rewrites from earlier phis in the same block are visible to later phis.
      let hasEmptyPhi: boolean = false;
      const list = block.phis;
      let kept = 0;
      for (let i2 = 0; i2 < list.length; i2++) {
        const phi = list.room[i2];
        // Remap phis in case operands are from eliminated phis
        const [keys, values] = phi.operands.asMutSlices<Place, Records<Place>, Place>();
        const count = Math.min(keys.length, values.length);
        for (let i3 = 0; i3 < count; i3++) {
          const operand = values[i3];
          rewritePlace(operand, rewrites);
        }
        // Find if the phi can be eliminated
        let same: IdentifierId | null = null;
        let isRedundant: boolean = true;
        const all = phi.operands.keys<Pinned<Place>, Records<Place>, Place>();
        const entriesValues = phi.operands.entriesValues<Pinned<Place>, Records<Place>, Place>();
        const count2 = Math.min(all.length, entriesValues.length);
        for (let i3 = 0; i3 < count2; i3++) {
          const operand = entriesValues[i3];
          if ((same !== null && operand.identifier === same) || operand.identifier === phi.place.identifier) continue;
          if (same !== null) {
            isRedundant = false;
            break;
          }
          same = operand.identifier;
        }
        if (isRedundant && same !== null) {
          rewrites.insert(phi.place.identifier, same);
        } else {
          hasEmptyPhi ||= isRedundant;
          // keep this phi
          swapRecords(list.room, kept++, i2);
        }
      }
      list.length = kept;
      if (hasEmptyPhi) {
        const invariant = pinned(coldInvariant("Expected phis to be non-empty", null, null));
        env.recordDiagnostic(CompilerDiagnostic.from(invariant));
        return;
      }
      // Rewrite instructions
      for (const instrId of block.instructions.all()) {
        const instr = func.instructions.room[instrId];
        if (!rewrites.isEmpty()) {
          // Rewrite all lvalues (matches TS eachInstructionLValue)
          rewritePlace(instr.lvalue, rewrites);
          const ref = new Ref<InstructionValue>(instr.value);
          forEachInstructionValueLvalueMut(ref, place => {
            rewritePlace(place, rewrites);
          });
          instr.value = ref.value;
          // Rewrite operands using canonical visitor
          const ref2 = new Ref<InstructionValue>(instr.value);
          forEachInstructionValueOperandMut(ref2, place => {
            rewritePlace(place, rewrites);
          });
          instr.value = ref2.value;
        }
        // Handle FunctionExpression/ObjectMethod context and recursion
        const x = instr.value;
        const funcExprId =
          x.kind === InstructionValueKind.FunctionExpression || x.kind === InstructionValueKind.ObjectMethod ? x.loweredFunc.func : null;
        if (funcExprId !== null) {
          // Rewrite context places
          const context = env.functions.room[funcExprId].context;
          for (const item of context.all()) rewritePlace(item, rewrites);
          // Take inner function out, process it, put it back
          const innerFunc = env.functions.room[funcExprId];
          env.functions.room[funcExprId] = placeholderFunction();
          eliminateRedundantPhiImpl(innerFunc, env, rewrites);
          env.functions.room[funcExprId] = innerFunc;
        }
      }
      // Rewrite terminal operands using canonical visitor
      const ref = new Ref<Terminal>(block.terminal);
      forEachTerminalOperandMut(ref, place => {
        rewritePlace(place, rewrites);
      });
      block.terminal = ref.value;
    }
    if (!(rewrites.len() > size && hasBackEdge)) return;
  }
}
