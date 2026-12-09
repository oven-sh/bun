"use on demand";
"use among threads";
import { type BuiltinPath, ResolvedKind } from "../../builtins/resolve.ts";
import { BuiltinKind, Mutability } from "../../builtins/table/entries.ts";
import { Removable } from "../removable.ts";
import { removableDeclarationStatement, removableHasInitializerRunAt } from "./dead-zone.ts";
import { ImportBindingKind } from "../../modules/bindings.ts";
import { moduleGraphImportBinding, moduleGraphMemberBinding } from "../../modules/graph.ts";
import { MemberKind } from "../../modules/plan.ts";
import type { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, lookupEntry, members } from "../../../codegen/aot-builtin-table.ts";
import { ParentKind, type SymbolId } from "../../../sema/bind/index.ts";
import { BindingInitializerKind, BindingKind, BindingTag } from "../../../sema/bind/runtime.ts";
import { ConstantKind } from "../../../sema/fold.ts";
import {
  BinOp,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnKind,
  exprIdIsNone,
  fileInBranches,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import type { Sym } from "../../../sema/program.ts";

function isLockedConstructor(path: BuiltinPath): boolean {
  const constructor_ = canonicalId(path.id);
  const isPrototype = (given: BuiltinId): boolean => lookupEntry(given).kind === BuiltinKind.Prototype;
  return (
    path.mutability === Mutability.AlwaysLocked &&
    lookupEntry(constructor_).kind === BuiltinKind.Constructor &&
    members(constructor_).some(x => isPrototype(x))
  );
}

export function removableHasValidHeritage(self: Pinned<Removable>, class_: ClassId): boolean {
  "use inline";
  const node = self.hir.classes[class_];
  return (node.flags & FLAGS_AMBIENT) !== 0 || removableIsValidHeritage(self, node.extends_);
}

function removableIsValidHeritage(self: Pinned<Removable>, heritage: ExprId): boolean {
  const hir = self.hir;
  for (;;) {
    if (exprIdIsNone(heritage) || self.analysis.decisions.isDeadExpr(heritage)) return true;
    heritage = fileInSkipTypeAssertions(hir, heritage);
    const constant = self.findConstant(heritage);
    if (constant !== null) {
      if (constant.kind === ConstantKind.Null) return true;
      return false;
    }
    const ofPureExpr = self.builtins.ofPureExpr(heritage);
    if (ofPureExpr !== null && ofPureExpr.kind === ResolvedKind.Builtin) {
      const path = ofPureExpr.value;
      return isLockedConstructor(path);
    }
    const kind = hir.exprs[heritage].kind;
    let exprId: ExprId;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
      exprId = kind.right;
    } else {
      if (
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) &&
        removableIsValidHeritage(self, kind.right)
      ) {
        exprId = kind.left;
      } else {
        return removableIsValidHeritageOperand(self, heritage);
      }
    }
    heritage = exprId;
  }
}

function removableIsValidHeritageOperand(self: Pinned<Removable>, heritage: ExprId): boolean {
  const hir = self.hir;
  const kind = hir.exprs[heritage].kind;
  switch (kind.kind) {
    case ExprKindTag.Null:
    case ExprKindTag.Class:
      return true;
    case ExprKindTag.Fn: {
      const function_ = kind.value;
      const function2 = hir.fns[function_];
      return function2.kind === FnKind.Expr && (function2.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    }
    case ExprKindTag.Ident: {
      const staticBinding = self.findStaticBinding(heritage);
      if (staticBinding !== null && staticBinding.kind === BindingTag.Symbol) {
        const symbol = staticBinding.value;
        return removableHoldsClassAt(self, heritage, symbol);
      }
      return false;
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index: {
      const modules2 = self.modules;
      if (modules2 === null) return false;
      const [modules, file] = modules2;
      const member = modules.member(file, heritage);
      let export_: Sym | null;
      if (member !== null && member.kind === MemberKind.Binding) {
        export_ = member.value;
      } else {
        const binding = moduleGraphMemberBinding(modules, file, heritage);
        if (binding !== null && binding.kind === ImportBindingKind.Variable) export_ = binding.value;
        else export_ = null;
      }
      return export_ !== null && removableImportsClass(self, export_);
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      return hir.calls[call].isPure && !self.options.ignoresPureAnnotations;
    }
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      return removableIsValidHeritage(self, branches2.yes) && removableIsValidHeritage(self, branches2.no);
    }
    default:
      return false;
  }
}

function removableIsBoundToClass(self: Pinned<Removable>, symbol: SymbolId): boolean {
  const hir = self.hir;
  const bindingInitializer = self.bound.bindingInitializer(hir, symbol);
  let class_: ClassId;
  if (bindingInitializer.kind === BindingInitializerKind.Class) {
    class_ = bindingInitializer.value;
  } else if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const value = bindingInitializer.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind.kind === ExprKindTag.Class) class_ = kind.value;
    else return false;
  } else {
    return false;
  }
  return self.bound.isStableBinding(symbol) && !self.hasDecorator(hir.classes[class_].modifiers);
}

function removableHoldsClassAt(self: Pinned<Removable>, read: ExprId, symbol: SymbolId): boolean {
  if (self.bound.bindingKind(symbol) !== BindingKind.Import)
    return removableIsBoundToClass(self, symbol) && removableHasInitializerRunAt(self, read, symbol);
  const modules2 = self.modules;
  if (modules2 === null) return false;
  const [modules, file] = modules2;
  const binding = moduleGraphImportBinding(modules, file, symbol);
  return binding.kind === ImportBindingKind.Variable && removableImportsClass(self, binding.value);
}

function removableHoldsClassOnceFileHasRun(self: Pinned<Removable>, symbol: SymbolId): boolean {
  const declaration = self.bound.initializingDeclaration(symbol);
  const statement = declaration !== null ? removableDeclarationStatement(self, declaration) : null;
  return removableIsBoundToClass(self, symbol) && statement !== null && self.bound.parentOfStmt(statement[0]).kind === ParentKind.File;
}

function removableImportsClass(self: Pinned<Removable>, export_: Sym): boolean {
  const modules2 = self.modules;
  if (modules2 === null) return false;
  const [modules, file] = modules2;
  if (!!self.mayRunBefore(modules, file, export_.file)) return false;
  const removable = Removable.new(self.files, export_.file, self.options);
  return removable !== null && removableHoldsClassOnceFileHasRun(removable, export_.id);
}
