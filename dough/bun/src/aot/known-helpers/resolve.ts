"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { KnownHelpers } from "../known-helpers.ts";
import type { BindingValues, HeldFunction } from "./find.ts";
import { type Helper, type Shape, shapeHelper } from "./published.ts";
import { ExportBindingKind, ExportLookupKind, type ImportBinding, ImportBindingKind, SiteAnswerKind } from "../modules/bindings.ts";
import {
  moduleGraphFindExport,
  moduleGraphImportBinding,
  moduleGraphMemberBinding,
  moduleGraphSiteAnswer,
  moduleGraphSyntheticExport,
} from "../modules/graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "../modules/plan.ts";
import { findNameStoredAsModuleExports } from "../modules/referents.ts";
import { KNOWN_default, type SemaAtom } from "../../sema/atom.ts";
import { BindingInitializerKind, BindingKind, BindingTag } from "../../sema/bind/runtime.ts";
import { BinOp, type ExprId, ExprKindTag, fileInIdAt } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { NodeDataKind } from "../../sema/node.ts";
import type { FileId, Files, Sym } from "../../sema/program.ts";
import { filesAnalysis } from "../../sema/program/code-graph.ts";

const MAX_INDIRECT_EXPORTS: usize = 8;

export class ResolveInput implements Value {
  constructor(
    readonly files: Files,
    readonly modules: ModuleGraph,
    readonly helpers: Pinned<KnownHelpers>,
  ) {}
}

export class KnownCallee implements Value {
  constructor(
    readonly file: FileId,
    readonly functions: Pinned<Vec<HeldFunction>>,
  ) {}

  static new(file: FileId, values: Pinned<BindingValues>): KnownCallee {
    return new KnownCallee(file, values.functions.clone());
  }

  predicted(): KnownCallee {
    return new KnownCallee(this.file, this.functions);
  }

  shapeOf(helpers: Pinned<KnownHelpers>, function_: HeldFunction): Shape | null {
    const helpersFunction = helpers.function(this.file, function_.definition);
    if (helpersFunction === null) return null;
    return helpersFunction.shape;
  }

  helper(helpers: Pinned<KnownHelpers>): Helper | null {
    let left = this.functions.all();
    let first: Helper | null | undefined = undefined;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const f = (given: HeldFunction): Helper | null => {
        const publishedShape = this.shapeOf(helpers, given);
        if (publishedShape === null) return null;
        return shapeHelper(publishedShape);
      };
      first = f(left2[0]);
      break;
    }
    if (first === undefined) return null;
    if (first === null) return null;
    let holds: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const f = (given: HeldFunction): Helper | null => {
        const publishedShape = this.shapeOf(helpers, given);
        if (publishedShape === null) return null;
        return shapeHelper(publishedShape);
      };
      const family = f(left2[0]);
      if (family !== first) {
        holds = false;
        break;
      }
    }
    return holds ? first : null;
  }
}

export function resolveCallee(input: ResolveInput, file: FileId, callee: ExprId): KnownCallee | null {
  const hir = input.files.hir(file);
  const bound = input.files.bound(file);
  let callee2: ExprId = fileInSkipTypeAssertions(hir, callee);
  for (;;) {
    const kind = hir.exprs[callee2].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    const { left, right } = kind;
    switch (hir.exprs[fileInSkipTypeAssertions(hir, left)].kind.kind) {
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
        break;
      default:
        return null;
    }
    callee2 = fileInSkipTypeAssertions(hir, right);
  }
  if (hir.exprs[callee2].kind.kind === ExprKindTag.Ident) {
    if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: callee2 }) !== null) return null;
    const binding = bound.binding(callee2);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const values = input.helpers.binding(file, symbol);
      if (values !== null) {
        KnownHelpers.holdsAtCall(input.files, file, values, callee2);
        const base = KnownCallee.new(file, values);
        return new KnownCallee(base.file, base.functions);
      }
      if (values === null && bound.bindingKind(symbol) === BindingKind.Import)
        return resolveImport(input, moduleGraphImportBinding(input.modules, file, symbol));
      const required = findRequiredFile(input, file, callee2);
      if (required === null) return null;
      return predictExports(input, { kind: ModuleRefKind.File, value: required });
    }
    return null;
  }
  const key = fileInMemberKey(hir, callee2);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const binding = moduleGraphMemberBinding(input.modules, file, callee2);
  if (binding !== null) return resolveImport(input, binding);
  if (name === KNOWN_default) {
    const required = findFileRequiredBehindWrapper(input, file, object);
    if (required === null) return null;
    return predictExports(input, { kind: ModuleRefKind.File, value: required });
  }
  if (!input.helpers.isBindingName(name)) return null;
  const required = findRequiredFile(input, file, object);
  if (required === null) return null;
  const knownCallee = resolveExport(input, required, name);
  if (knownCallee === null) return null;
  return knownCallee.predicted();
}

function resolveVariable(input: ResolveInput, variable: Sym): KnownCallee | null {
  const values = input.helpers.binding(variable.file, variable.id);
  if (values === null) return null;
  const base = KnownCallee.new(variable.file, values);
  return new KnownCallee(base.file, base.functions);
}

function resolveImport(input: ResolveInput, binding: ImportBinding): KnownCallee | null {
  switch (binding.kind) {
    case ImportBindingKind.Variable: {
      const variable = binding.value;
      return resolveVariable(input, variable);
    }
    case ImportBindingKind.Synthetic: {
      const export_ = binding.value;
      const export2 = moduleGraphSyntheticExport(input.modules, export_);
      return predictMember(input, export2.module, export2.name);
    }
    case ImportBindingKind.NamespaceRead:
      return predictMember(input, binding.module, binding.name);
    case ImportBindingKind.Exports:
      return predictExports(input, binding.module);
    default:
      return null;
  }
}

function resolveExport(input: ResolveInput, file: FileId, name: SemaAtom): KnownCallee | null {
  const module: ModuleRef = { kind: ModuleRefKind.File, value: file } as ModuleRef;
  let module2 = module;
  let name2: SemaAtom = name;
  for (let i = 0; i < MAX_INDIRECT_EXPORTS; i++) {
    const exportLookup = moduleGraphFindExport(input.modules, module2, name2, input.files.atoms);
    switch (exportLookup.kind) {
      case ExportLookupKind.Found: {
        const exportBinding = exportLookup.value;
        switch (exportBinding.kind) {
          case ExportBindingKind.Variable: {
            const variable = exportBinding.value;
            return resolveVariable(input, variable);
          }
          case ExportBindingKind.Indirect: {
            const source = exportBinding.module;
            const sourceName = exportBinding.name;
            module2 = source;
            name2 = sourceName;
            continue;
          }
          case ExportBindingKind.Synthetic: {
            const export_ = exportBinding.value;
            const export2 = moduleGraphSyntheticExport(input.modules, export_);
            return predictMember(input, export2.module, export2.name);
          }
          case ExportBindingKind.Namespace:
            return null;
        }
        unreachable();
      }
      case ExportLookupKind.Unknown:
        return predictMember(input, module2, name2);
      case ExportLookupKind.Absent:
        return null;
    }
  }
  return null;
}

function predictMember(input: ResolveInput, module: ModuleRef, name: SemaAtom): KnownCallee | null {
  if (name === KNOWN_default) return predictExports(input, module);
  if (module.kind !== ModuleRefKind.File) return null;
  const file = module.value;
  if (!input.helpers.isBindingName(name)) return null;
  const bound = input.files.bound(file);
  const inputFile = input.helpers.file(file);
  if (inputFile === null) return null;
  const all = inputFile.bindings;
  let found: [u32, Pinned<BindingValues>] | null = null;
  for (const [item, item2] of all) {
    if (bound.symbol(item).name === name) {
      found = [item, item2];
      break;
    }
  }
  if (found === null) return null;
  const values = found[1];
  return KnownCallee.new(file, values).predicted();
}

function predictExports(input: ResolveInput, module: ModuleRef): KnownCallee | null {
  if (module.kind !== ModuleRefKind.File) return null;
  const file = module.value;
  if (input.helpers.file(file) === null) return null;
  const stored = findNameStoredAsModuleExports(input.files, file);
  if (stored === null) return null;
  const binding = input.helpers.binding(file, stored);
  if (binding === null) return null;
  return KnownCallee.new(file, binding).predicted();
}

function findFileRequiredBehindWrapper(input: ResolveInput, file: FileId, holder: ExprId): FileId | null {
  const required = findRequiredFile(input, file, holder);
  if (required !== null) return required;
  const hir = input.files.hir(file);
  const bound = input.files.bound(file);
  const binding = bound.binding(fileInSkipTypeAssertions(hir, holder));
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  const value = bindingInitializer.value;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const site = kind.value;
  const site2 = hir.calls[site];
  if (site2.args.len !== 1) return null;
  const only = fileInIdAt(hir, site2.args, 0);
  if (hir.exprs[fileInSkipTypeAssertions(hir, only)].kind.kind === ExprKindTag.Call) return findRequiredFile(input, file, only);
  return null;
}

function findRequiredFile(input: ResolveInput, file: FileId, object: ExprId): FileId | null {
  const hir = input.files.hir(file);
  const bound = input.files.bound(file);
  const object2 = fileInSkipTypeAssertions(hir, object);
  const kind = hir.exprs[object2].kind;
  let loaded: ExprId;
  if (kind.kind === ExprKindTag.Ident) {
    const binding = bound.binding(object2);
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
    loaded = fileInSkipTypeAssertions(hir, bindingInitializer.value);
  } else if (kind.kind === ExprKindTag.Call) {
    loaded = object2;
  } else {
    return null;
  }
  const analysis = filesAnalysis(input.files, file);
  const importSiteOfCall = analysis.importSiteOfCall(loaded);
  if (importSiteOfCall === null) return null;
  const site = analysis.importSites[importSiteOfCall];
  if (site.kind.kind !== ImportSiteKindTag.Require) return null;
  const answer = moduleGraphSiteAnswer(input.modules, file, site.kind);
  if (answer.kind === SiteAnswerKind.Module && answer.value.kind === ModuleRefKind.File) return answer.value.value;
  return null;
}
