"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { BuiltinPath } from "../resolve.ts";
import { mention, resolverExpose } from "./mentions.ts";
import { noteCacheOfUnresolvedRequire } from "./module-cache.ts";
import { computeFreeNameState } from "./paths.ts";
import { type ExprState, ExprStateKind, HolderKind, exprStateOfPath, state } from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import { Mutability, mutabilityCmp } from "../table/entries.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { existsOn, lookupEntry } from "../../../codegen/aot-builtin-table.ts";
import type { SemaAtom } from "../../../sema/atom.ts";
import { ParentKind } from "../../../sema/bind/index.ts";
import { BindingTag, CodeUnitKind, CommonJsVariable, equalsBinding, hasMappedArguments } from "../../../sema/bind/runtime.ts";
import { type ExprId, ExprKindTag, StmtKindTag } from "../../../sema/hir.ts";
import { fileInMemberKey, fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { readsWhatWrapperHandsIn } from "../../../sema/import-sites/wrapper-variables.ts";
import { ModuleFormat } from "../../../sema/module-format.ts";
import { NodeDataKind } from "../../../sema/node.ts";

const RESOLVE_IMPORT_META_READS_TABLE: Lasting<CommonJsVariable[]> = [
  CommonJsVariable.Require,
  CommonJsVariable.Filename,
  CommonJsVariable.Dirname,
];

function commonjsVariableBuiltin(variable: CommonJsVariable): BuiltinId | null {
  "use inline";
  switch (variable) {
    case CommonJsVariable.Require:
      return BuiltinId.ModuleRequire;
    case CommonJsVariable.Module:
      return BuiltinId.ModuleObject;
    case CommonJsVariable.Exports:
      return BuiltinId.ModuleObjectExports;
    case CommonJsVariable.Filename:
      return BuiltinId.ImportMetaPath;
    default:
      return BuiltinId.ImportMetaDir;
  }
}

function importMetaLocation(variable: CommonJsVariable): BuiltinId | null {
  "use inline";
  switch (variable) {
    case CommonJsVariable.Require:
      return BuiltinId.ImportMetaRequire;
    case CommonJsVariable.Filename:
      return BuiltinId.ImportMetaPath;
    case CommonJsVariable.Dirname:
      return BuiltinId.ImportMetaDir;
    default:
      return null;
  }
}

export function resolveCommonjsVariables(self: Resolver): void {
  "use inline";
  if (self.input.moduleFormat === ModuleFormat.CommonJs) {
    resolveWrapperParameters(self);
    return;
  }
  resolveImportMetaReads(self);
}

function resolveWrapperParameters(self: Resolver): void {
  const input = self.input;
  let storesModule: boolean = false;
  let storesExports: boolean = false;
  let storesRequire: boolean = false;
  let storesFilename: boolean = false;
  let storesDirname: boolean = false;
  const all = input.bound.runtime.unboundNameStores();
  for (const [target] of all) {
    if (input.decisions.isDeadExpr(target)) continue;
    const binding = input.bound.binding(target);
    switch (binding.kind) {
      case BindingTag.CommonJs:
        switch (binding.value) {
          case CommonJsVariable.Module:
            storesModule = true;
            continue;
          case CommonJsVariable.Exports:
            storesExports = true;
            self.storesToExports.push(target);
            continue;
          case CommonJsVariable.Require:
            storesRequire = true;
            continue;
          case CommonJsVariable.Filename:
            storesFilename = true;
            continue;
          default:
            storesDirname = true;
            continue;
        }
        unreachable();
      case BindingTag.Symbol:
      case BindingTag.Arguments:
      case BindingTag.Free:
        break;
    }
  }
  const directEvals = input.bound.runtime.evalScopes();
  const hasDirectEval = directEvals.some(x => !input.decisions.isDeadExpr(x[0]));
  const identBindings = input.bound.identBindings();
  const usesArguments = identBindings.some(
    x => equalsBinding(x[1], { kind: BindingTag.Arguments, value: { kind: CodeUnitKind.File } }) && !input.decisions.isDeadExpr(x[0]),
  );
  const isMapped = usesArguments && hasMappedArguments(input.hir, { kind: CodeUnitKind.File });
  const commonJsVariables: Lasting<[CommonJsVariable, boolean][]> = [
    [CommonJsVariable.Module, storesModule],
    [CommonJsVariable.Exports, storesExports],
    [CommonJsVariable.Require, storesRequire],
    [CommonJsVariable.Filename, storesFilename],
    [CommonJsVariable.Dirname, storesDirname],
  ];
  for (const [variable, isStored] of commonJsVariables) {
    const mutability = isStored || hasDirectEval || isMapped ? Mutability.ConstantUnlessWritten : Mutability.AlwaysLocked;
    const id = commonjsVariableBuiltin(variable);
    const id2 = id !== null && existsOn(id, input.platform) ? id : null;
    self.commonjs.set(variable, id2 !== null ? new BuiltinPath(id2, mutability) : null);
    const isHeldInVariable = isStored && (variable === CommonJsVariable.Module || variable === CommonJsVariable.Require);
    if (hasDirectEval || usesArguments || isHeldInVariable) exposeCommonjsVariable(self, variable);
    self.exposesOwnModuleObject ||= isStored && variable !== CommonJsVariable.Exports;
  }
  const redeclaredCommonjsVariables = input.bound.runtime.redeclaredCommonjsVariables();
  for (const [symbol, variable] of redeclaredCommonjsVariables) {
    if (readsWhatWrapperHandsIn(input.hir, input.bound, symbol)) exposeCommonjsVariable(self, variable);
  }
}

function isStoredWithModuleExports(self: Resolver, target: ExprId): boolean {
  const { hir, bound } = self.input;
  const plainStore = (store: ExprId): [ExprId, ExprId] | null => {
    const kind = hir.exprs[store].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) return [kind.target, fileInSkipTypeAssertions(hir, kind.value)];
    return null;
  };
  const namesModuleExports = (name: ExprId): boolean => {
    if (fileInMemberKey(hir, name) === null) return false;
    const exprState = state(self, name);
    return (
      exprState.kind === ExprStateKind.Builtin &&
      exprState.value.kind === HolderKind.Object &&
      exprState.value.path.id === BuiltinId.ModuleObjectExports
    );
  };
  const parentOfExpr = bound.parentOfExpr(target);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const own = parentOfExpr.value;
  const store = plainStore(own);
  if (store === null) return false;
  const [stored, value] = store;
  if (stored !== target) return false;
  const exprId = plainStore(value);
  const standsOutside = exprId !== null && namesModuleExports(exprId[0]);
  const boundParentOfExpr = bound.parentOfExpr(own);
  let outermost: ExprId;
  if (standsOutside) {
    outermost = own;
  } else if (boundParentOfExpr.kind === ParentKind.Expr) {
    const outer = boundParentOfExpr.value;
    const store = plainStore(outer);
    done3: {
      if (store !== null) {
        const name = store[0];
        if (store[1] === own && namesModuleExports(name)) {
          outermost = outer;
          break done3;
        }
      }
      return false;
    }
  } else {
    return false;
  }
  const parentOfExpr2 = bound.parentOfExpr(outermost);
  if (parentOfExpr2.kind === ParentKind.Stmt) {
    const statement = parentOfExpr2.value;
    if (hir.stmts[statement].kind.kind === StmtKindTag.Expr) return true;
    return false;
  }
  if (parentOfExpr2.kind === ParentKind.VarInit) {
    const declaration = parentOfExpr2.value;
    return bound.parentOfStmt(bound.varStmt[declaration]).kind === ParentKind.File;
  }
  return false;
}

export function classifyStoresToExports(self: Resolver): void {
  for (const target of self.storesToExports.taken().all()) {
    if (isStoredWithModuleExports(self, target)) self.output.storesWithModuleExports.push(target);
    else self.exposesOwnModuleObject = true;
  }
}

function resolveImportMetaReads(self: Resolver): void {
  const platform = self.input.platform;
  const holderMutability = lookupEntry(BuiltinId.ImportMeta).mutability;
  for (const variable of RESOLVE_IMPORT_META_READS_TABLE) {
    const location = importMetaLocation(variable);
    const location2 = location !== null && existsOn(location, platform) ? location : null;
    const id = commonjsVariableBuiltin(variable);
    const id2 = id !== null && existsOn(id, platform) ? id : null;
    let path: BuiltinPath | null;
    if (location2 !== null && id2 !== null) {
      const mutability = lookupEntry(location2).mutability;
      path = new BuiltinPath(id2, mutabilityCmp(mutability, holderMutability) < 0 ? mutability : holderMutability);
    } else {
      path = null;
    }
    self.commonjs.set(variable, path);
  }
}

function isStoredRequireOfEsModule(self: Resolver, variable: CommonJsVariable): boolean {
  const input = self.input;
  const all = input.bound.runtime.unboundNameStores();
  return (
    input.moduleFormat === ModuleFormat.Esm &&
    variable === CommonJsVariable.Require &&
    all.some(([target]) => {
      return (
        equalsBinding(input.bound.binding(target), { kind: BindingTag.CommonJs, value: variable }) && !input.decisions.isDeadExpr(target)
      );
    })
  );
}

function hasDirectEvalInEsModule(self: Resolver): boolean {
  const input = self.input;
  const all = input.bound.runtime.evalScopes();
  return input.moduleFormat === ModuleFormat.Esm && all.some(x => !input.decisions.isDeadExpr(x[0]));
}

export function exposeCommonjsVariable(self: Resolver, variable: CommonJsVariable): void {
  const path = self.commonjs.get(variable);
  if (path !== null) {
    self.exposesOwnModuleObject ||= path.id === BuiltinId.ModuleObject;
    self.exposesOwnRequire ||= path.id === BuiltinId.ModuleRequire;
    mention(self, path.id);
    resolverExpose(self, path.id);
  }
}

export function computeCommonjsState(self: Resolver, expr: ExprId, variable: CommonJsVariable, name: SemaAtom): ExprState {
  const input = self.input;
  const moduleFormat = input.moduleFormat;
  switch (variable) {
    case CommonJsVariable.Module:
    case CommonJsVariable.Exports:
      if (moduleFormat === ModuleFormat.Esm) return computeFreeNameState(self, expr, name);
      if (moduleFormat === ModuleFormat.CommonJs) break;
      unreachable();
    default:
      if (moduleFormat === ModuleFormat.Esm) break;
      if (moduleFormat === ModuleFormat.CommonJs) break;
      unreachable();
  }
  if (
    input.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expr }) !== null ||
    isStoredRequireOfEsModule(self, variable) ||
    hasDirectEvalInEsModule(self)
  ) {
    exposeCommonjsVariable(self, variable);
    if (variable === CommonJsVariable.Require) noteCacheOfUnresolvedRequire(self, expr);
    return { kind: ExprStateKind.Unresolved };
  }
  return exprStateOfPath(self.commonjs.get(variable));
}

export function computeImportMetaState(self: Resolver): ExprState {
  return exprStateOfPath(new BuiltinPath(BuiltinId.ImportMeta, lookupEntry(BuiltinId.ImportMeta).mutability));
}
