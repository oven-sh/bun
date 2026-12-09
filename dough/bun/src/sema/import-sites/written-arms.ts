"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { SemaAtom } from "../atom.ts";
import type { BoundInInArena } from "../bind/index.ts";
import { BindingInitializerKind, BindingTag } from "../bind/runtime.ts";
import { ConstantKind, type Decisions, FoldedValueKind, getValueOfConstant, getValueOfFoldedValue } from "../fold.ts";
import { BinOp, type ExprId, ExprKindTag, exprIdIsNone, fileInBranches } from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { type ImportSite, ImportSiteKindTag } from "../import-sites.ts";
import { isLinkedByBundler, isNameReadByTranspiler } from "./call-sites.ts";
import type { FileInInArena } from "../node.ts";

export function findNamesReadByTranspiler(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  site: ImportSite,
): Vec<SemaAtom> {
  "use inline";
  if (
    exprIdIsNone(site.specifierNode) ||
    !isLinkedByBundler(hir, bound, site.kind) ||
    !isNameReadByTranspiler(hir, bound, decisions, site.kind)
  )
    return new Vec<u32>(64);
  return findNamesFoldedByTranspiler(hir, decisions, site.specifierNode);
}

export function findNamesFoldedByTranspiler(hir: Pinned<FileInInArena>, decisions: Pinned<Decisions>, name: ExprId): Vec<SemaAtom> {
  const names = pinned(new Vec<u32>(64));
  const pending = pinned(new Vec<u32>(64));
  pending.push(name);
  while (pending.length > 0) {
    const expression = pending.pop();
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    if (decisions.isDeadExpr(expression2)) continue;
    if (!decisions.isConstantUnderMinifySyntax(hir, expression2)) {
      const kind = hir.exprs[expression2].kind;
      if (kind.kind === ExprKindTag.Cond) {
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        pending.pushAll(yes, no);
      }
      continue;
    }
    const constant = decisions.constant(hir, expression2);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const text = getValueOfConstant(getValueOfFoldedValue(constant));
      names.push(text);
    }
  }
  return names.moved();
}

export function findWrittenArms(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  site: ImportSite,
): Vec<SemaAtom> {
  const kind = site.kind;
  const loads =
    kind.kind === ImportSiteKindTag.Require ||
    kind.kind === ImportSiteKindTag.ImportMetaRequire ||
    kind.kind === ImportSiteKindTag.ImportCall;
  if (!loads) return new Vec<u32>(64);
  const arms = pinned(new Vec<u32>(64));
  const followed = pinned(new Vec<u32>(64));
  const pending = pinned(new Vec<u32>(64));
  pending.push(site.specifierNode);
  while (pending.length > 0) {
    const expression = pending.pop();
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    if (decisions.isDeadExpr(expression2)) continue;
    const constant = decisions.constant(hir, expression2);
    if (
      (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) ||
      (constant.kind === FoldedValueKind.ConstantOutsideDeadZone && constant.value.kind === ConstantKind.String)
    ) {
      const text = getValueOfConstant(getValueOfFoldedValue(constant));
      arms.push(text);
      continue;
    }
    const kind = hir.exprs[expression2].kind;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const branches2 = fileInBranches(hir, kind.branches);
        const { yes, no } = branches2;
        pending.pushAll(yes, no);
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          const { left, right } = kind;
          pending.pushAll(left, right);
          continue;
        }
        break;
      case ExprKindTag.Ident: {
        const binding = bound.binding(expression2);
        if (binding.kind === BindingTag.Symbol) {
          const constant = binding.value;
          if (bound.isStableBinding(constant) && !followed.all().includes(constant)) {
            const bindingInitializer = bound.bindingInitializer(hir, constant);
            if (bindingInitializer.kind === BindingInitializerKind.Expression) {
              const value = bindingInitializer.value;
              followed.push(constant);
              pending.push(value);
            }
          }
        }
        continue;
      }
    }
  }
  return arms.moved();
}
