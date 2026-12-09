"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import type { BuiltinNames } from "../names.ts";
import { BuiltinPath, type ModuleExport, ModuleExportKind, SourceDialect } from "../resolve.ts";
import { mention, mentionedId, resolverExpose } from "./mentions.ts";
import { findHolderAboveFunctionWrittenHere, findHolderThatProtoOfValueWrittenHereNames, pathOfMember } from "./paths.ts";
import {
  AliasSourceKind,
  type ExprState,
  ExprStateKind,
  HolderKind,
  ResolvedValue,
  exprStateOfPath,
  exprStateOfValue,
  isExported,
  isNamedOutside,
  state,
  valueOf,
} from "./resolver.ts";
import { computeNativeCallState } from "./runtime-dialect.ts";
import type { Resolver } from "./written-members.ts";
import {
  MODULE_FLAGS_HAS_OPEN_NAMESPACE,
  MODULE_FLAGS_HAS_SOURCE,
  MODULE_FLAGS_LISTS_ALL_EXPORTS,
  Mutability,
  type Platforms,
} from "../table/entries.ts";
import { BuiltinId, type BuiltinName, RuntimeModule } from "../../../codegen/aot-builtin-ids.ts";
import {
  type ExportLookup,
  ExportLookupKind,
  canonicalId,
  existsOn,
  findExport as aotBuiltinTableFindExport,
  lookupEntry,
  moduleData,
  namespaceOf,
  objectReplacingNamespace,
  stubsGlobal,
} from "../../../codegen/aot-builtin-table.ts";
import { KNOWN_default, type SemaAtom, bun_bundle } from "../../../sema/atom.ts";
import { type Decl, DeclKind, ParentKind, symbolIdIsNone } from "../../../sema/bind/index.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_EXPORT,
  type ImportId,
  exportSpecIdFrom,
  exprIdFrom,
  fileInIsTypeOnlyImport,
  importSpecIdFrom,
} from "../../../sema/hir.ts";
import { fileInMemberKey, fileInSkipTypeAssertions, fileInTypeAssertionOperand } from "../../../sema/hir/expr-flags.ts";
import { type ImportSiteKind, ImportSiteKindTag } from "../../../sema/import-sites.ts";

export function hasSource(module: RuntimeModule): boolean {
  "use inline";
  return (moduleData(module).flags & MODULE_FLAGS_HAS_SOURCE) !== 0;
}

function namespaceValue(namespace: BuiltinId): ResolvedValue {
  return new ResolvedValue(new BuiltinPath(canonicalId(namespace), Mutability.AlwaysLocked), HolderKind.ModuleNamespace, false);
}

function importedNamespaceValue(module: RuntimeModule): ResolvedValue {
  const object = objectReplacingNamespace(module);
  if (object !== null) return ResolvedValue.object(namespaceValue(object).path);
  return namespaceValue(namespaceOf(module));
}

export function findModuleExport(names: Pinned<BuiltinNames>, module: RuntimeModule, name: SemaAtom, platform: Platforms): ModuleExport {
  const data = moduleData(module);
  const namesName = names.get(name);
  const export_: ExportLookup =
    namesName !== null ? aotBuiltinTableFindExport(data.namespace, namesName) : { kind: ExportLookupKind.Unlisted };
  switch (export_.kind) {
    case ExportLookupKind.Found: {
      const export2 = export_.value;
      if (existsOn(export2, platform)) return { kind: ModuleExportKind.Found, value: export2 };
      break;
    }
    case ExportLookupKind.HeldByNamespace:
      return { kind: ModuleExportKind.HeldByNamespace };
    case ExportLookupKind.Unlisted:
      break;
  }
  if ((data.flags & MODULE_FLAGS_HAS_OPEN_NAMESPACE) === MODULE_FLAGS_HAS_OPEN_NAMESPACE) {
    return { kind: ModuleExportKind.PropertyOfNamespace, value: canonicalId(data.namespace) };
  }
  if ((data.flags & MODULE_FLAGS_LISTS_ALL_EXPORTS) === MODULE_FLAGS_LISTS_ALL_EXPORTS) return { kind: ModuleExportKind.Absent };
  return { kind: ModuleExportKind.Unknown };
}

export function collectImportAliases(self: Resolver): void {
  const input = self.input;
  const all = input.targets.targets.all();
  for (const [site, module] of all) {
    if (module === null) continue;
    if (hasSource(module)) continue;
    const namespace = namespaceOf(module);
    switch (site.kind) {
      case ImportSiteKindTag.Import: {
        const import_ = site.value;
        addImportAliases(self, import_, importedNamespaceValue(module));
        break;
      }
      case ImportSiteKindTag.ImportEquals: {
        const import_ = site.value;
        const value = ResolvedValue.object(namespaceValue(namespace).path);
        addImportAlias(self, { kind: DeclKind.ImportEquals, value: import_ }, value);
        const list = input.hir.importEquals;
        if (((list !== null ? list.all() : [])[import_].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT) resolverExpose(self, value.path.id);
        break;
      }
      case ImportSiteKindTag.JsxRuntime:
      case ImportSiteKindTag.JsxPackage:
      case ImportSiteKindTag.ExportFrom:
      case ImportSiteKindTag.ExportStar:
      case ImportSiteKindTag.ImportCall:
      case ImportSiteKindTag.Require:
      case ImportSiteKindTag.RequireResolve:
      case ImportSiteKindTag.ImportMetaRequire:
      case ImportSiteKindTag.ImportMetaResolve:
      case ImportSiteKindTag.GetBuiltinModule:
      case ImportSiteKindTag.MockModule:
      case ImportSiteKindTag.ImportByTestRunner:
      case ImportSiteKindTag.RequireByTestRunner:
        break;
    }
  }
  if (!existsOn(BuiltinId.BunBundle, input.platform)) return;
  const end = input.hir.imports.length;
  for (let import_ = 0; import_ < end; import_++) {
    const isBundleImport = input.hir.imports[import_].spec === bun_bundle;
    if (isBundleImport && !fileInIsTypeOnlyImport(input.hir, import_)) addImportAliases(self, import_, namespaceValue(BuiltinId.BunBundle));
  }
}

function findNamedExport(self: Resolver, namespace: BuiltinId, name: SemaAtom): BuiltinPath | null {
  "use inline";
  const builtinName = self.input.names.get(name);
  if (builtinName === null) return null;
  return findExport(self, namespace, builtinName);
}

export function findExport(self: Resolver, namespace: BuiltinId, name: BuiltinName): BuiltinPath | null {
  const object = canonicalId(namespace);
  const exportLookup = aotBuiltinTableFindExport(object, name);
  if (exportLookup.kind !== ExportLookupKind.Found) return null;
  const found = exportLookup.value;
  if (found === object) {
    const isReplaced = !(searchBy(self.input.replaced, x => orderOf(x, object)) instanceof ThrownUsize);
    return new BuiltinPath(object, isReplaced ? Mutability.ConstantUnlessWritten : Mutability.AlwaysLocked);
  }
  return pathOfMember(self, object, Mutability.AlwaysLocked, found);
}

function addImportAliases(resolverResolver: Resolver, import_: ImportId, namespaceValue: ResolvedValue): void {
  const input = resolverResolver.input;
  const namespace = namespaceValue.path.id;
  addImportAlias(resolverResolver, { kind: DeclKind.ImportNamespace, value: import_ }, namespaceValue);
  const path = findNamedExport(resolverResolver, namespace, KNOWN_default);
  if (path !== null) addImportAlias(resolverResolver, { kind: DeclKind.ImportDefault, value: import_ }, ResolvedValue.object(path));
  const self = input.hir.imports[import_].named;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const spec = importSpecIdFrom(i);
    const importSpec = input.hir.importSpecs[spec];
    if (importSpec.typeOnly) continue;
    const path = findNamedExport(resolverResolver, namespace, importSpec.imported);
    if (path === null) continue;
    addImportAlias(resolverResolver, { kind: DeclKind.ImportSpec, value: spec }, ResolvedValue.object(path));
  }
}

function addImportAlias(self: Resolver, decl: Decl, value: ResolvedValue): void {
  const bound = self.input.bound;
  const symbol = bound.declaredSymbol(decl);
  if (symbolIdIsNone(symbol)) return;
  self.aliases.insert(symbol, { kind: AliasSourceKind.Known, value });
  if (value.kind === HolderKind.ModuleNamespace) mention(self, value.path.id);
  if (isExported(self, symbol) || bound.isVisibleToEval(symbol) || isNamedOutside(self, symbol)) resolverExpose(self, value.path.id);
}

export function computeCallState(self: Resolver, expr: ExprId): ExprState {
  const input = self.input;
  const sites: ImportSiteKind = { kind: ImportSiteKindTag.Require, value: expr };
  const sites2: ImportSiteKind = { kind: ImportSiteKindTag.ImportMetaRequire, value: expr };
  const sites3: ImportSiteKind = { kind: ImportSiteKindTag.GetBuiltinModule, value: expr };
  let module: RuntimeModule | null = null;
  for (const item of [sites, sites2, sites3] as const) {
    const moduleAt = input.targets.moduleAt(item);
    if (moduleAt !== null) {
      module = moduleAt;
      break;
    }
  }
  if (module !== null && !hasSource(module))
    return exprStateOfPath(new BuiltinPath(canonicalId(namespaceOf(module)), Mutability.ConstantUnlessWritten));
  const kind = input.hir.exprs[expr].kind;
  const callee = kind.kind === ExprKindTag.Call ? fileInSkipTypeAssertions(input.hir, input.hir.calls[kind.value].callee) : null;
  const function_ = callee !== null ? mentionedId(state(self, callee)) : null;
  if (callee !== null && function_ !== null) {
    const runner = findRunnerThatStubAnswers(self, callee, function_);
    if (runner !== null) {
      const runner2 = ResolvedValue.object(new BuiltinPath(runner, Mutability.ConstantUnlessWritten));
      return { kind: ExprStateKind.Builtin, value: runner2.withSideEffects() };
    }
    const canonicalId2 = canonicalId(function_);
    if (canonicalId2 === BuiltinId.ObjectGetPrototypeOf || canonicalId2 === BuiltinId.ReflectGetPrototypeOf) {
      const kind = input.hir.exprs[expr].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const [from, to]: [usize, usize] = input.hir.calls[call].args.range();
        const range = input.hir.calls[call].args.range();
        const ids = input.hir.ids;
        const [rangeFrom, rangeTo] = range;
        if (rangeFrom < rangeTo) {
          const operand = exprIdFrom(ids[rangeFrom]);
          const holder = findHolderThatProtoOfValueWrittenHereNames(self, operand) ?? findHolderAboveFunctionWrittenHere(self, operand);
          if (holder !== null) return { kind: ExprStateKind.Held, value: holder };
        }
      }
    }
    if (canonicalId(function_) === BuiltinId.ReflectGet) {
      const kind = input.hir.exprs[expr].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const range = input.hir.calls[call].args.range();
        const ids = input.hir.ids;
        const [from, to] = range;
        const vec = pinned(new Vec<u32>(64));
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(exprIdFrom(ids[i]));
        if (vec.length === 2) {
          const object = vec.room[0];
          const key = vec.room[1];
          if (self.isKeyOfWhatStandsAbove(key)) {
            const holder = findHolderThatProtoOfValueWrittenHereNames(self, object);
            if (holder !== null) return { kind: ExprStateKind.Held, value: holder };
          }
        }
      }
    }
    if (canonicalId(function_) === canonicalId(BuiltinId.BunJest)) {
      const runner = importedNamespaceValue(RuntimeModule.BunTest);
      return { kind: ExprStateKind.Held, value: runner.withSideEffects() };
    }
  }
  if (input.dialect === SourceDialect.Runtime) return computeNativeCallState(self, expr);
  return { kind: ExprStateKind.Unresolved };
}

export function computeStateOfAwaitedImport(self: Resolver, promise: ExprId): ExprState {
  const call = fileInSkipTypeAssertions(self.input.hir, promise);
  const module = self.input.targets.moduleAt({ kind: ImportSiteKindTag.ImportCall, value: call });
  if (module !== null && !hasSource(module)) return exprStateOfValue(importedNamespaceValue(module).withSideEffects());
  return { kind: ExprStateKind.Unresolved };
}

export function isImportAwaitedAtOnce(self: Resolver, call: ExprId): boolean {
  const { hir, bound } = self.input;
  let promise: ExprId = call;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(promise);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (fileInTypeAssertionOperand(hir, parent) !== promise) {
      if (hir.exprs[parent].kind.kind === ExprKindTag.Await) return true;
      return false;
    }
    promise = parent;
  }
  return false;
}

function mayTakeOriginal(self: Resolver, mock: ExprId): boolean {
  const hir = self.input.hir;
  const kind = hir.exprs[mock].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 1;
  const factory = from2 < to ? exprIdFrom(ids[from2]) : null;
  if (factory === null) return true;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, factory)].kind;
  if (kind2.kind === ExprKindTag.Fn) {
    const function_ = kind2.value;
    const self2 = hir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    return fromStart < end;
  }
  return true;
}

function findRunnerThatStubAnswers(self: Resolver, callee: ExprId, stub: BuiltinId): BuiltinId | null {
  if (!stubsGlobal(stub)) return null;
  const key = fileInMemberKey(self.input.hir, callee);
  if (key === null) return null;
  const receiver = key[0];
  const resolvedValue = valueOf(self, receiver);
  if (resolvedValue === null) return null;
  const receiver2 = canonicalId(resolvedValue.path.id);
  return lookupEntry(canonicalId(stub)).holder === receiver2 ? receiver2 : null;
}

export function visitImportSites(resolverResolver: Resolver): void {
  const input = resolverResolver.input;
  const all = input.targets.targets.all();
  for (const [site, module] of all) {
    if (module === null) continue;
    const namespace = namespaceOf(module);
    mention(resolverResolver, namespace);
    resolverResolver.output.loaded.push(namespace);
    if (hasSource(module)) continue;
    switch (site.kind) {
      case ImportSiteKindTag.ImportCall: {
        const call = site.value;
        if (isImportAwaitedAtOnce(resolverResolver, call)) continue;
        break;
      }
      case ImportSiteKindTag.MockModule: {
        const mock = site.value;
        if (mayTakeOriginal(resolverResolver, mock)) {
          resolverExpose(resolverResolver, canonicalId(namespace));
          continue;
        }
        continue;
      }
      case ImportSiteKindTag.ExportStar:
      case ImportSiteKindTag.ImportByTestRunner:
      case ImportSiteKindTag.RequireByTestRunner:
        break;
      case ImportSiteKindTag.ExportFrom: {
        const export_ = site.value;
        const self = input.hir.exports[export_].items;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const item = exportSpecIdFrom(i);
          const exportSpec = input.hir.exportSpecs[item];
          if (exportSpec.typeOnly) continue;
          const path = findNamedExport(resolverResolver, namespace, exportSpec.local);
          if (path !== null) {
            mention(resolverResolver, path.id);
            resolverExpose(resolverResolver, path.id);
          }
        }
        continue;
      }
      case ImportSiteKindTag.JsxRuntime:
      case ImportSiteKindTag.JsxPackage:
      case ImportSiteKindTag.Import:
      case ImportSiteKindTag.ImportEquals:
      case ImportSiteKindTag.Require:
      case ImportSiteKindTag.RequireResolve:
      case ImportSiteKindTag.ImportMetaRequire:
      case ImportSiteKindTag.ImportMetaResolve:
      case ImportSiteKindTag.GetBuiltinModule:
        continue;
    }
    resolverExpose(resolverResolver, canonicalId(namespace));
  }
}
