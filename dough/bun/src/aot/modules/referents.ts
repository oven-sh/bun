"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { addressOfElement } from "dough";
import type { BuiltinNames } from "../builtins/names.ts";
import { prototypeOperationOf } from "../builtins/prototype-operations.ts";
import { ModuleExportKind, type Resolved, ResolvedKind } from "../builtins/resolve.ts";
import { findModuleExport } from "../builtins/resolve/imports.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { IntrinsicKind } from "../builtins/table/syntax.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import { Helper } from "../known-helpers/published.ts";
import { ResolveInput, resolveCallee } from "../known-helpers/resolve.ts";
import { parsedSource } from "../load/sources.ts";
import { ExportBindingKind, ExportLookupKind, ImportBindingKind, SiteAnswerKind } from "./bindings.ts";
import { ForwardedNameKind } from "./commonjs-exports.ts";
import {
  moduleGraphFindExport,
  moduleGraphFindSiteAnswer,
  moduleGraphFormsRequireChecksFirst,
  moduleGraphImportBinding,
  moduleGraphInterop,
  moduleGraphSyntheticExport,
} from "./graph.ts";
import { type ModuleGraph, type ModuleRef, ModuleRefKind } from "./plan.ts";
import { BuiltinId, type RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import {
  MemberLookupKind,
  canonicalId,
  existsOn,
  isEsModule,
  lookupEntry,
  member as aotBuiltinTableMember,
  namespaceOf,
  ownMember,
} from "../../codegen/aot-builtin-table.ts";
import { ImportPhase, RequireResult } from "../../codegen/aot-schema.ts";
import { type SemaAtom, exports } from "../../sema/atom.ts";
import type { BoundInInArena, SymbolId } from "../../sema/bind/index.ts";
import { BindingTag, CommonJsVariable, equalsBinding } from "../../sema/bind/runtime.ts";
import {
  type LinkedBinding,
  LinkedBindingKind,
  type LoadedValue,
  LoadedValueKind,
  type MemberStores,
  indexMemberStores,
} from "../../sema/bind/static-referent.ts";
import { PrototypeOperationKind } from "../../sema/check/aot/prototype-links.ts";
import { BinOp, type ExprId, ExprKindTag, type FnId, StmtKindTag, exprIdFrom, stmtIdFrom } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag } from "../../sema/import-sites.ts";
import { isLinkedByBundler } from "../../sema/import-sites/call-sites.ts";
import type { FileInInArena } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";

export class LinkedProject implements Value {
  constructor(
    readonly files: Files,
    readonly graph: ModuleGraph,
    public builtinNames: Pinned<BuiltinNames>,
    readonly platform: Platforms,
    readonly knownHelpers: Pinned<KnownHelpers> | null,
    readonly mayReplaceEvaluators: boolean,
  ) {}

  referentContextMayReplaceEvaluators(this: Pinned<LinkedProject>): boolean {
    return this.mayReplaceEvaluators;
  }

  findPrivateGlobal(this: Pinned<LinkedProject>, file: FileId, reference: ExprId): BuiltinId | null {
    const kind = this.files.hir(file).exprs[reference].kind;
    if (kind.kind !== ExprKindTag.Ident) return null;
    const spelling = kind.value;
    const name = this.builtinNames.getPrivate(spelling);
    if (name === null) return null;
    const global = ownMember(BuiltinId.PrivateGlobals, name);
    if (global === null) return null;
    return existsOn(global, this.platform) ? global : null;
  }

  builtinOfResolved(this: Pinned<LinkedProject>, file: FileId, expr: ExprId, resolved: Resolved): BuiltinId | null {
    "use noinline";
    const isMember = (): boolean => fileInMemberKey(this.files.hir(file), expr) !== null;
    switch (resolved.kind) {
      case ResolvedKind.Builtin:
        return resolved.value.id;
      case ResolvedKind.Intrinsic: {
        const x = resolved.value;
        switch (x.kind) {
          case IntrinsicKind.Builtin:
            return x.value;
          case IntrinsicKind.Call:
            if (isMember()) return BuiltinId.FunctionPrototypeCall;
            break;
          case IntrinsicKind.Apply:
            if (isMember()) return BuiltinId.FunctionPrototypeApply;
            break;
          case IntrinsicKind.PrivateGlobal:
            return this.findPrivateGlobal(file, expr);
        }
        return null;
      }
      case ResolvedKind.DynamicGlobal:
        return null;
    }
    unreachable();
  }

  runtimeModuleExport(this: Pinned<LinkedProject>, module: RuntimeModule, name: SemaAtom): LinkedBinding<ModuleRef> {
    if (isEsModule(module)) return { kind: LinkedBindingKind.Unknown };
    const moduleExport = findModuleExport(this.builtinNames, module, name, this.platform);
    if (moduleExport.kind === ModuleExportKind.Found) {
      const builtin = moduleExport.value;
      return { kind: LinkedBindingKind.Builtin, value: canonicalId(builtin) };
    }
    return { kind: LinkedBindingKind.Unknown };
  }

  hir(this: Pinned<LinkedProject>, file: FileId): Pinned<FileInInArena> {
    "use inline";
    return this.files.hir(file);
  }

  bound(this: Pinned<LinkedProject>, file: FileId): Pinned<BoundInInArena> {
    "use inline";
    return this.files.bound(file);
  }

  builtinOfExpression(this: Pinned<LinkedProject>, file: FileId, expr: ExprId): BuiltinId | null {
    const source = parsedSource(this.files, file);
    if (source === null) return null;
    const resolved = source.builtins.ofExpr(expr);
    if (resolved === null) return null;
    return this.builtinOfResolved(file, expr, resolved);
  }

  builtinMember(this: Pinned<LinkedProject>, holder: BuiltinId, name: SemaAtom): BuiltinId | null {
    const module = findModuleOfObject(holder);
    if (module !== null) {
      const runtimeModuleExport = this.runtimeModuleExport(module, name);
      if (runtimeModuleExport.kind === LinkedBindingKind.Builtin) return runtimeModuleExport.value;
      return null;
    }
    const name2 = this.builtinNames.get(name);
    if (name2 === null) return null;
    const memberLookup = aotBuiltinTableMember(holder, name2);
    if (memberLookup.kind === MemberLookupKind.Found) {
      const member = memberLookup.value;
      if (existsOn(member, this.platform)) return canonicalId(member);
    }
    return null;
  }

  linkedBinding(this: Pinned<LinkedProject>, file: FileId, import_: SymbolId): LinkedBinding<ModuleRef> {
    const binding = moduleGraphImportBinding(this.graph, file, import_);
    switch (binding.kind) {
      case ImportBindingKind.Variable: {
        const symbol = binding.value;
        return { kind: LinkedBindingKind.Binding, value: symbol };
      }
      case ImportBindingKind.Namespace: {
        const module = binding.module;
        return namespaceBinding(module, binding.phase);
      }
      case ImportBindingKind.Builtin: {
        const builtin = binding.value;
        return { kind: LinkedBindingKind.Builtin, value: canonicalId(builtin) };
      }
      case ImportBindingKind.CapturedBuiltin: {
        const builtin = binding.member;
        return { kind: LinkedBindingKind.Builtin, value: canonicalId(builtin) };
      }
      case ImportBindingKind.Exports:
        if (binding.module.kind === ModuleRefKind.File) {
          const file = binding.module.value;
          return { kind: LinkedBindingKind.ExportOfCommonJs, file, name: null };
        }
        break;
      case ImportBindingKind.Synthetic: {
        const export_ = binding.value;
        const export2 = moduleGraphSyntheticExport(this.graph, export_);
        const module = export2.module;
        if (module.kind === ModuleRefKind.File) {
          const file = module.value;
          return { kind: LinkedBindingKind.ExportOfCommonJs, file, name: export2.name };
        }
        return { kind: LinkedBindingKind.Unknown };
      }
    }
    return { kind: LinkedBindingKind.Unknown };
  }

  moduleExport(this: Pinned<LinkedProject>, module: ModuleRef, name: SemaAtom): LinkedBinding<ModuleRef> {
    if (module.kind === ModuleRefKind.Runtime) {
      const module2 = module.value;
      return this.runtimeModuleExport(module2, name);
    }
    const exportLookup = moduleGraphFindExport(this.graph, module, name, this.files.atoms);
    switch (exportLookup.kind) {
      case ExportLookupKind.Found: {
        const exportBinding = exportLookup.value;
        switch (exportBinding.kind) {
          case ExportBindingKind.Variable: {
            const symbol = exportBinding.value;
            return { kind: LinkedBindingKind.Binding, value: symbol };
          }
          case ExportBindingKind.Namespace: {
            const module = exportBinding.module;
            return namespaceBinding(module, exportBinding.phase);
          }
          case ExportBindingKind.Synthetic:
          case ExportBindingKind.Indirect:
            return { kind: LinkedBindingKind.Unknown };
        }
        unreachable();
      }
      case ExportLookupKind.Absent:
      case ExportLookupKind.Unknown:
        return { kind: LinkedBindingKind.Unknown };
    }
  }

  innerExport(this: Pinned<LinkedProject>, file: FileId, body: FnId, name: SemaAtom | null): ExprId | null {
    return this.graph.wrapped.exportedValue(file, body, name);
  }

  loadedValue(this: Pinned<LinkedProject>, file: FileId, call: ExprId): LoadedValue<ModuleRef> | null {
    const body = this.graph.wrapped.bodyOfCall(this.files, file, call);
    if (body !== null) return { kind: LoadedValueKind.InnerExports, file, body };
    const compiledModule = filesCompiled(this.files, file);
    if (compiledModule === null) return null;
    const analysis = compiledModule.analysis;
    const importSiteOfCall = analysis.importSiteOfCall(call);
    if (importSiteOfCall === null) return null;
    const site = analysis.importSites[importSiteOfCall].kind;
    if (!(
      site.kind === ImportSiteKindTag.Require ||
      site.kind === ImportSiteKindTag.ImportMetaRequire ||
      site.kind === ImportSiteKindTag.GetBuiltinModule
    ))
      return null;
    const siteAnswer = moduleGraphFindSiteAnswer(this.graph, file, site);
    if (siteAnswer === null) return null;
    if (siteAnswer.kind !== SiteAnswerKind.Module) return null;
    const module = siteAnswer.value;
    const interop = moduleGraphInterop(this.graph, module);
    if (interop.loaderReturnsNamespace && !isLinkedByBundler(this.files.hir(file), this.files.bound(file), site)) return null;
    if (moduleGraphFormsRequireChecksFirst(this.graph, module).length !== 0) return null;
    const requireResult = interop.requireResult;
    if (requireResult === RequireResult.Namespace) return { kind: LoadedValueKind.Namespace, value: module };
    switch (module.kind) {
      case ModuleRefKind.Runtime:
        if (requireResult === RequireResult.DefaultExport) return { kind: LoadedValueKind.Namespace, value: module };
        break;
      case ModuleRefKind.File:
        if (requireResult === RequireResult.DefaultExport) {
          const loaded = module.value;
          return { kind: LoadedValueKind.DefaultExport, value: loaded };
        }
        if (requireResult === RequireResult.ModuleExports) {
          const loaded = module.value;
          return { kind: LoadedValueKind.ModuleExports, value: loaded };
        }
        break;
    }
    if (requireResult === RequireResult.NamespaceIfImported) return null;
    switch (module.kind) {
      case ModuleRefKind.Inner:
      case ModuleRefKind.Facade:
      case ModuleRefKind.Check:
      case ModuleRefKind.External:
        if (requireResult === RequireResult.DefaultExport) return null;
        if (requireResult === RequireResult.ModuleExports) return null;
        unreachable();
      case ModuleRefKind.Runtime:
        if (requireResult === RequireResult.ModuleExports) return null;
        unreachable();
    }
    unreachable();
  }

  forwardedExport(this: Pinned<LinkedProject>, file: FileId, name: SemaAtom): LinkedBinding<ModuleRef> | null {
    const forwardedName = this.graph.commonjsExports.findForwardedName({ kind: ModuleRefKind.File, value: file }, name);
    if (forwardedName === null) return null;
    switch (forwardedName.kind) {
      case ForwardedNameKind.Binding: {
        const symbol = forwardedName.value;
        return { kind: LinkedBindingKind.Binding, value: symbol };
      }
      case ForwardedNameKind.Export:
        if (forwardedName.first.kind === ModuleRefKind.File) {
          const file = forwardedName.first.value;
          const name: SemaAtom | null = forwardedName.second;
          return { kind: LinkedBindingKind.ExportOfCommonJs, file, name };
        }
        return null;
    }
  }

  starSources(this: Pinned<LinkedProject>, file: FileId): Vec<FileId> {
    const sources = this.graph.commonjsExports.withNameSources({ kind: ModuleRefKind.File, value: file });
    const all = pinned(new Vec<u32>(64));
    for (const source of sources) {
      const fileId = source.kind === ModuleRefKind.File && source.value !== file ? source.value : null;
      if (fileId === null) continue;
      all.push(fileId);
    }
    return all.moved();
  }

  interopArgument(this: Pinned<LinkedProject>, file: FileId, call: ExprId): ExprId | null {
    const helpers = this.knownHelpers;
    if (helpers === null) return null;
    const hir = this.files.hir(file);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const range = hir.calls[site].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const module = fileInSkipTypeAssertions(hir, exprIdFrom(ids[rangeFrom]));
    if (hir.exprs[module].kind.kind !== ExprKindTag.Call) return null;
    const input = new ResolveInput(this.files, this.graph, helpers);
    const callee = resolveCallee(input, file, hir.calls[site].callee);
    if (callee === null) return null;
    const helper = callee.helper(helpers);
    if (helper === null) return null;
    const isInterop = helper === Helper.ImportDefault || helper === Helper.ImportStar || helper === Helper.ToEsModule;
    return isInterop ? module : null;
  }

  isDeadStore(this: Pinned<LinkedProject>, file: FileId, target: ExprId): boolean {
    return filesAnalysis(this.files, file).decisions.isDeadExpr(target);
  }

  findTargetOfCopiedProperties(this: Pinned<LinkedProject>, builtin: BuiltinId): u32 | null {
    "use inline";
    const prototypeOperation = prototypeOperationOf(builtin);
    if (prototypeOperation === null) return null;
    if (prototypeOperation.kind === PrototypeOperationKind.CopyProperties) return prototypeOperation.target;
    return null;
  }

  memberStores(this: Pinned<LinkedProject>, file: FileId): Pinned<MemberStores> | null {
    if (file >= this.graph.memberStores.length) return null;
    if (this.graph.memberStores.room[file] === null) {
      const turn = beginOnce(addressOfElement(this.graph.memberStores.room, file));
      try {
        if (this.graph.memberStores.room[file] === null) {
          this.graph.memberStores.room[file] = null;
          this.graph.memberStores.room[file] = indexMemberStores(this, file);
        }
      } finally {
        endOnce(turn);
      }
    }
    return this.graph.memberStores.room[file]!;
  }
}

function namespaceBinding(module: ModuleRef, phase: ImportPhase): LinkedBinding<ModuleRef> {
  "use inline";
  if (phase === ImportPhase.Evaluation) return { kind: LinkedBindingKind.Namespace, value: module };
  return { kind: LinkedBindingKind.Unknown };
}

function findModuleOfObject(object: BuiltinId): RuntimeModule | null {
  const module = lookupEntry(object).module;
  if (module === null) return null;
  const moduleObject = canonicalId(namespaceOf(module));
  return moduleObject === canonicalId(object) ? module : null;
}

export function findNameStoredAsModuleExports(files: Files, file: FileId): SymbolId | null {
  const hir = files.hir(file);
  const bound = files.bound(file);
  let stored: SymbolId | null = null;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Expr) continue;
    let rest: ExprId = kind.value;
    for (;;) {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, rest)].kind;
      let earlier: u32 | null;
      let last: u32;
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
        const { left, right } = kind;
        earlier = left;
        last = right;
      } else {
        earlier = null;
        last = rest;
      }
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, last)].kind;
      if (kind2.kind === ExprKindTag.Assign && kind2.op === 255) {
        const { target, value } = kind2;
        const key = fileInMemberKey(hir, target);
        if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === exports) {
          const object = key[0];
          if (equalsBinding(bound.binding(object), { kind: BindingTag.CommonJs, value: CommonJsVariable.Module })) {
            const binding = bound.binding(fileInSkipTypeAssertions(hir, value));
            if (binding.kind !== BindingTag.Symbol) return null;
            const symbol = binding.value;
            const old = stored;
            stored = symbol;
            if (old !== null) return null;
          }
        }
      }
      if (earlier !== null) rest = earlier;
      else break;
    }
  }
  return stored;
}
