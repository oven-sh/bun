"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { Vec, only, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { addressOfElement, letters, subarray } from "dough";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { MODULE_FLAGS_HAS_SOURCE } from "../builtins/table/entries.ts";
import { parsedSource } from "../load/sources.ts";
import { ImportBindingKind, type RequiredName } from "./bindings.ts";
import { ThrownModuleFailureKind } from "./failures.ts";
import {
  type PendingBinding,
  PendingBindingKind,
  fileBinderResolveName,
  fileBinderResolveRequiredName,
  findModulesOfAlternatives,
  findModulesThatProgramMayAnswerFor,
} from "./imports.ts";
import {
  type FileBinder,
  type StandsFor,
  StandsForKind,
  findOutermostTypeAssertion,
  importedModule,
  standsForModule,
} from "./namespace-members.ts";
import { type ModuleRef, ModuleRefKind, ViewKind, equalsModuleRef } from "./plan.ts";
import { ScannedSiteKind } from "./requests.ts";
import { findItemsHandedToCallback } from "../test-runs/names-from-outside.ts";
import { BuiltinId, RuntimeModule } from "../../codegen/aot-builtin-ids.ts";
import {
  canonicalId,
  findName,
  lookupEntry,
  members,
  moduleData,
  namespaceOf,
  ownMember,
  resetsModules,
} from "../../codegen/aot-builtin-table.ts";
import { ImportPhase } from "../../codegen/aot-schema.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type Interner, type SemaAtom, atomIsSome } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  ParentKind,
  type SymbolId,
  symbolIdCmp,
  symbolIdIsSome,
  symbolIdSome,
} from "../../sema/bind/index.ts";
import { type Binding, BindingTag } from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import {
  BinOp,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_EXPORT,
  FnKind,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInIdAt,
  patPropIdFrom,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { ImportSiteKindTag, type ImportSpecifier } from "../../sema/import-sites.ts";
import { isModuleCallOfPlugin, maySpellWordThatMockLooksFor, namesWordThatMockLooksFor } from "../../sema/import-sites/call-sites.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, fileIdCmp } from "../../sema/program.ts";
import { sharedSortByKey, sharedSortUnstableByKey } from "../../sema/util.ts";

export class SpiesOnUnknownObjects implements Value {
  constructor(
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
    public isAnyName: boolean,
  ) {}

  moved(): SpiesOnUnknownObjects {
    return new SpiesOnUnknownObjects(this.names.moved(), this.isAnyName);
  }

  become(this: Pinned<SpiesOnUnknownObjects>, other: SpiesOnUnknownObjects): void {
    this.names.become(other.names);
    this.isAnyName = other.isAnyName;
  }

  static default(): Pinned<SpiesOnUnknownObjects> {
    return new SpiesOnUnknownObjects(new Vec<u32>(), false);
  }
}

const enum LoadedObjectUseKind {
  OnlyRead,
  Held,
  Escapes,
}
type LoadedObjectUse =
  | { readonly kind: LoadedObjectUseKind.OnlyRead }
  | { readonly kind: LoadedObjectUseKind.Held; readonly value: SymbolId }
  | { readonly kind: LoadedObjectUseKind.Escapes };

export function fileBinderNoteWhatASpyMayReach(self: Pinned<FileBinder>): void {
  if (!self.context.runsTests) return;
  const source = parsedSource(self.context.files, self.file);
  if (source === null) {
    self.imports.spiesOnUnknownObjects.isAnyName = true;
    return;
  }
  self.imports.spiesOnUnknownObjects.isAnyName = source.builtins.handsSpyOn;
  const spies = source.builtins.spyCalls;
  if (spies.length === 0) return;
  const names = pinned(fileBinderCollectModuleObjectNames(self));
  for (const spy of spies) {
    if (self.analysis.decisions.isDeadExpr(spy.call)) continue;
    const objects = pinned(fileBinderFindModuleObjects(self, names.all(), spy.object));
    const name = spy.name;
    if (objects.length === 0 && name !== null) {
      self.imports.spiesOnUnknownObjects.names.push(name);
    } else {
      done2: {
        if (objects.length === 0 && name === null) {
          const call = spy.call;
          if (source.ofRun.spiesRead.all().includes(call)) break done2;
        }
        if (objects.length === 0 && name === null) {
          self.imports.spiesOnUnknownObjects.isAnyName = true;
        } else if (name !== null) {
          const objects2 = objects.all();
          for (const object of objects2) fileBinderReplaceExport(self, object, name);
        } else {
          if (name !== null) unreachable();
          const objects2 = objects.all();
          for (const item of objects2) self.imports.namespacesSpiedOnWhole.push(standsForModule(item));
        }
      }
    }
  }
}

function fileBinderFindModuleObjects(self: Pinned<FileBinder>, names: Lasting<[SymbolId, StandsFor][]>, object: ExprId): Vec<StandsFor> {
  const found = fileBinderFindModuleObject(self, names, object);
  if (found !== null) return vecOf<StandsFor>([found]);
  const hir = self.hir;
  const atoms = self.context.files.atoms;
  const object2 = fileInSkipTypeAssertions(hir, object);
  const items = findItemsHandedToCallback(hir, self.bound, atoms, object2);
  if (items === null) return new Vec<StandsFor>();
  const vec = pinned(new Vec<StandsFor>());
  const range = items.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const item = exprIdFrom(all[i]);
    const ofItem = pinned(fileBinderFindModuleObjects(self, names, item));
    if (ofItem.length === 0) return new Vec<StandsFor>();
    vec.add(ofItem.all());
  }
  return vec.moved();
}

function fileBinderCollectModuleObjectNames(self: Pinned<FileBinder>): Vec<[SymbolId, StandsFor]> {
  const all = self.imports.bindings.all();
  const holders = self.imports.holders.all();
  const names = pinned(new Vec<[u32, StandsFor]>());
  for (const item of all) {
    const f = ([name, binding]: [SymbolId, PendingBinding]): [SymbolId, StandsFor] | null => {
      let object: StandsFor;
      if (binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Namespace) {
        object = { kind: StandsForKind.ImportedNamespace, value: binding.value.module };
      } else {
        const module = importedModule(binding);
        if (module === null) return null;
        object = module;
      }
      return [name, object];
    };
    const symbolId = f(item);
    if (symbolId === null) continue;
    names.push(symbolId);
  }
  for (const holder of holders) {
    const view = holder.view;
    const object: StandsFor =
      view.kind === ViewKind.Namespace
        ? { kind: StandsForKind.RequiredNamespace, value: view.value }
        : { kind: StandsForKind.Exports, value: view.value };
    const object2: StandsFor = object;
    names.push([holder.symbol, object2]);
  }
  sharedSortByKey<[SymbolId, StandsFor], SymbolId>(names.all(), name => name[0], u32Cmp);
  names.dedup((x, y) => x[0] === y[0]);
  return names.moved();
}

function fileBinderFindModuleObject(self: Pinned<FileBinder>, names: Lasting<[SymbolId, StandsFor][]>, object: ExprId): StandsFor | null {
  const bound = self.bound;
  const object2 = fileInSkipTypeAssertions(self.hir, object);
  if (!bound.isEvaluatedIdent(object2) || bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: object2 }) !== null) return null;
  const binding = bound.binding(object2);
  if (binding.kind !== BindingTag.Symbol) return null;
  const symbol = binding.value;
  const position = searchBy(names, x => symbolIdCmp(x[0], symbol));
  const result = position instanceof ThrownUsize ? null : position;
  return result !== null ? names[result][1] : null;
}

function fileBinderReplaceExport(self: Pinned<FileBinder>, spiedOn: StandsFor, name: SemaAtom): void {
  if (spiedOn.kind === StandsForKind.ImportedNamespace || spiedOn.kind === StandsForKind.RequiredNamespace) {
    const module = spiedOn.value;
    const moduleBehind = self.context.modules.moduleBehind(module);
    if (moduleBehind.kind === ModuleRefKind.Runtime) {
      const library = moduleBehind.value;
      if ((moduleData(library).flags & MODULE_FLAGS_HAS_SOURCE) !== MODULE_FLAGS_HAS_SOURCE) {
        const module: ModuleRef = { kind: ModuleRefKind.Runtime, value: library };
        self.imports.namespacesSpiedOnWhole.push(module);
        return;
      }
    }
  }
  if (spiedOn.kind === StandsForKind.ImportedNamespace) {
    const module = spiedOn.value;
    const found = self.context.modules.moduleBehind(module);
    if (!equalsModuleRef(found, module) && self.context.modules.findCommonjsFile(found) !== null)
      self.imports.namespacesSpiedOnWhole.push(found);
  }
  let resolved: [PendingBinding, Pinned<RequiredName> | null] | ThrownModuleFailureKind;
  if (spiedOn.kind === StandsForKind.ImportedNamespace) {
    const module = spiedOn.value;
    resolved = caught(
      (): [PendingBinding, Pinned<RequiredName> | null] => fileBinderResolveName(self, self.context.modules.moduleBehind(module), name),
      ThrownModuleFailureKind,
    );
  } else {
    const module =
      spiedOn.kind === StandsForKind.RequiredNamespace
        ? spiedOn.value
        : spiedOn.kind === StandsForKind.Exports
          ? spiedOn.value
          : spiedOn.kind === StandsForKind.Copy
            ? spiedOn.module
            : unreachable();
    resolved = caught(
      (): [PendingBinding, Pinned<RequiredName> | null] => fileBinderResolveRequiredName(self, module, name),
      ThrownModuleFailureKind,
    );
  }
  if (!!(resolved instanceof ThrownModuleFailureKind)) return;
  const binding = resolved[0];
  {
    let module: ModuleRef;
    let name: SemaAtom;
    switch (binding.kind) {
      case PendingBindingKind.Bound: {
        const x = binding.value;
        switch (x.kind) {
          case ImportBindingKind.Variable: {
            const variable = x.value;
            self.imports.replacedVariables.push(variable);
            return;
          }
          case ImportBindingKind.NamespaceRead: {
            const module = x.module;
            self.imports.namespacesSpiedOnWhole.push(module);
            return;
          }
          case ImportBindingKind.Local:
          case ImportBindingKind.Unused:
          case ImportBindingKind.Unbound:
          case ImportBindingKind.Namespace:
          case ImportBindingKind.Builtin:
          case ImportBindingKind.CapturedBuiltin:
          case ImportBindingKind.BuiltinMember:
          case ImportBindingKind.Synthetic:
          case ImportBindingKind.Exports:
            return;
        }
        unreachable();
      }
      case PendingBindingKind.Synthetic: {
        const { module: module2, name: name2 } = binding;
        module = module2;
        name = name2;
        break;
      }
      case PendingBindingKind.CapturedBuiltin: {
        const { module: module2, name: name2 } = binding;
        module = module2;
        name = name2;
        break;
      }
    }
    self.imports.replacedNames.push([module, name]);
  }
}

export function fileBinderNoteLoadsHandedOut(self: Pinned<FileBinder>): void {
  if (!self.context.runsTests) return;
  const { hir, bound, analysis, scan } = self;
  const all = self.imports.bindings.all();
  for (const [name, binding] of all) {
    if (binding.kind === PendingBindingKind.Bound && binding.value.kind === ImportBindingKind.Namespace) {
      const module = binding.value.module;
      if (binding.value.phase === ImportPhase.Defer || bound.isVisibleToEval(name)) self.imports.namespacesHandedOut.push(module);
    }
  }
  const held = pinned(new Vec<[u32, ModuleRef]>());
  let handsOutCandidates: boolean = false;
  let handsOutEveryModule: boolean = false;
  const importSites = analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(importSites.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = importSites[i];
    const answer = scannedSites[i];
    const kind = site.kind;
    let call: u32;
    let returnsPromise: boolean;
    switch (kind.kind) {
      case ImportSiteKindTag.ImportCall:
        call = kind.value;
        returnsPromise = true;
        break;
      case ImportSiteKindTag.ImportByTestRunner:
        call = kind.value;
        returnsPromise = true;
        break;
      case ImportSiteKindTag.Require:
        call = kind.value;
        returnsPromise = false;
        break;
      case ImportSiteKindTag.ImportMetaRequire:
        call = kind.value;
        returnsPromise = false;
        break;
      case ImportSiteKindTag.GetBuiltinModule:
        call = kind.value;
        returnsPromise = false;
        break;
      case ImportSiteKindTag.RequireByTestRunner:
        call = kind.value;
        returnsPromise = false;
        break;
      case ImportSiteKindTag.ImportEquals: {
        const declaration = kind.value;
        const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: declaration });
        const list = hir.importEquals;
        const isEvaluated =
          !analysis.decisions.isDeadStmt((list !== null ? list.all() : [])[declaration].stmt) &&
          searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
        if (isEvaluated && answer.kind === ScannedSiteKind.Module) {
          const module = answer.value;
          if (!(searchBy(self.imports.holders.all(), x => symbolIdCmp(x.symbol, name)) instanceof ThrownUsize)) held.push([name, module]);
          else self.imports.namespacesHandedOut.push(module);
        }
        continue;
      }
      case ImportSiteKindTag.JsxRuntime:
      case ImportSiteKindTag.JsxPackage:
      case ImportSiteKindTag.Import:
      case ImportSiteKindTag.ExportFrom:
      case ImportSiteKindTag.ExportStar:
      case ImportSiteKindTag.RequireResolve:
      case ImportSiteKindTag.ImportMetaResolve:
      case ImportSiteKindTag.MockModule:
        continue;
    }
    if (analysis.decisions.isDeadExpr(call)) continue;
    const loadedObjectUse = fileBinderFindLoadedObjectUse(self, call, returnsPromise);
    if (loadedObjectUse.kind !== LoadedObjectUseKind.OnlyRead) {
      switch (answer.kind) {
        case ScannedSiteKind.Unresolved:
        case ScannedSiteKind.Erased:
          break;
        case ScannedSiteKind.Module:
          if (loadedObjectUse.kind === LoadedObjectUseKind.Held) {
            const module = answer.value;
            const holder = loadedObjectUse.value;
            held.push([holder, module]);
            break;
          }
          if (loadedObjectUse.kind === LoadedObjectUseKind.Escapes) {
            const module = answer.value;
            self.imports.namespacesHandedOut.push(module);
            break;
          }
          unreachable();
        case ScannedSiteKind.Candidates:
          if (loadedObjectUse.kind === LoadedObjectUseKind.Held || loadedObjectUse.kind === LoadedObjectUseKind.Escapes) {
            handsOutCandidates = true;
            break;
          }
          unreachable();
        case ScannedSiteKind.AllModules:
          if (loadedObjectUse.kind === LoadedObjectUseKind.Held || loadedObjectUse.kind === LoadedObjectUseKind.Escapes) {
            handsOutEveryModule = true;
            break;
          }
          unreachable();
      }
    }
  }
  const modules = self.context.modules;
  const handedOut = self.imports.namespacesHandedOut;
  if (handsOutEveryModule) {
    if (!self.context.input.handsOnAnyModule) {
      for (const compiledFile of modules.compiledFiles.all()) handedOut.push({ kind: ModuleRefKind.File, value: compiledFile });
      const testRunner: ModuleRef = { kind: ModuleRefKind.Runtime, value: RuntimeModule.BunTest };
      for (const otherModule of modules.otherModules.all()) {
        if (equalsModuleRef(otherModule, testRunner)) continue;
        handedOut.push(otherModule);
      }
    }
  } else if (handsOutCandidates) {
    handedOut.add(scan.candidates.all());
  }
  if (held.length === 0) return;
  sharedSortUnstableByKey<[SymbolId, ModuleRef], SymbolId>(held.all(), it => it[0], u32Cmp);
  const findHeld = (binding: Binding): ModuleRef | null => {
    if (binding.kind === BindingTag.Symbol) {
      const name = binding.value;
      const position = searchBy(held.all(), x => symbolIdCmp(x[0], name));
      const result = position instanceof ThrownUsize ? null : position;
      return result !== null ? held.room[result][1] : null;
    }
    return null;
  };
  const list = hir.importEquals;
  const end = (list !== null ? list.all() : []).length;
  const implicitReferences = bound.runtime.implicitReferences();
  for (let item = 0; item < end; item++) {
    const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
    const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
    const binding = isEvaluated ? bound.entityRootBinding(item) : null;
    if (binding === null) continue;
    const held = findHeld(binding);
    if (held === null) continue;
    handedOut.push(held);
  }
  for (const implicitReference of implicitReferences) {
    const node = implicitReference.node;
    if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
    const held = findHeld(implicitReference.binding);
    if (held === null) continue;
    handedOut.push(held);
  }
  const end2 = hir.exprs.length;
  for (let reference = 0; reference < end2; reference++) {
    if (!bound.isEvaluatedIdent(reference)) continue;
    const module = findHeld(bound.binding(reference));
    if (module === null) continue;
    if (analysis.decisions.isDeadExpr(reference) || bound.isInTypeQuery(reference)) continue;
    const object = findOutermostTypeAssertion(hir, bound, reference);
    if (!isObjectOfMember(hir, bound, object) && !isOnlyTested(hir, bound, object)) handedOut.push(module);
  }
}

function fileBinderFindLoadedObjectUse(self: Pinned<FileBinder>, call: ExprId, returnsPromise: boolean): LoadedObjectUse {
  const { hir, bound } = self;
  const holder2 = self.imports.holders.all().find(item => item.call === call) ?? null;
  if (holder2 !== null) return { kind: LoadedObjectUseKind.Held, value: holder2.symbol };
  let value: ExprId = findOutermostTypeAssertion(hir, bound, call);
  if (returnsPromise) {
    const user = findUser(bound, value);
    if (user !== null && hir.exprs[user].kind.kind === ExprKindTag.Await) {
      value = findOutermostTypeAssertion(hir, bound, user);
    } else {
      if (isOnlyTested(hir, bound, value)) return { kind: LoadedObjectUseKind.OnlyRead };
      return { kind: LoadedObjectUseKind.Escapes };
    }
  }
  if (isOnlyTested(hir, bound, value) || isObjectOfMember(hir, bound, value)) return { kind: LoadedObjectUseKind.OnlyRead };
  const parentOfExpr = bound.parentOfExpr(value);
  if (parentOfExpr.kind !== ParentKind.VarInit) return { kind: LoadedObjectUseKind.Escapes };
  const declaration = parentOfExpr.value;
  const pattern = hir.varDecls[declaration].pat;
  if (readsOnlyNamedProperties(hir, pattern)) return { kind: LoadedObjectUseKind.OnlyRead };
  const holder = self.findHolder(pattern);
  if (holder !== null) return { kind: LoadedObjectUseKind.Held, value: holder };
  return { kind: LoadedObjectUseKind.Escapes };
}

export function fileBinderCollectMockedModules(self: Pinned<FileBinder>): void {
  const context = self.context;
  if (context.modules.compiledFiles.length > 0 && context.modules.compiledFiles.room[0] === self.file) {
    if (context.input.mocksAnyModule) fileBinderMockEveryModule(self);
    for (const module of context.mocked.outOfSight.all()) fileBinderMock(self, module);
  }
  if (context.input.run.loaderFunctionsAnswerRequires) {
    for (const module of findModulesThatProgramMayAnswerFor(context.files, context.scans, context.modules, self.file).all()) {
      if (module.kind === ModuleRefKind.Runtime) {
        const module2 = module.value;
        self.imports.libraryModulesAnsweredFor.push(module2);
      } else {
        fileBinderMockWithForms(self, module);
      }
    }
  }
  const { analysis, scan } = self;
  const all = analysis.importSites;
  const scannedSites = scan.sites.all();
  const count = Math.min(all.length, scannedSites.length);
  for (let i = 0; i < count; i++) {
    const site = all[i];
    const answer = scannedSites[i];
    const kind = site.kind;
    if (kind.kind !== ImportSiteKindTag.MockModule) continue;
    const call = kind.value;
    if (analysis.decisions.isDeadExpr(call)) continue;
    switch (answer.kind) {
      case ScannedSiteKind.Module: {
        const module = answer.value;
        fileBinderMockWithForms(self, module);
        break;
      }
      case ScannedSiteKind.Candidates: {
        const spelled = answer.value;
        const modules = fileBinderFindModulesOfAlternatives(self, site.specifier, spelled);
        if (modules !== null) {
          for (const module of modules.all()) fileBinderMockWithForms(self, module);
        } else {
          fileBinderMockEveryModule(self);
        }
        break;
      }
      case ScannedSiteKind.AllModules:
        fileBinderMockEveryModule(self);
        break;
      case ScannedSiteKind.Unresolved:
      case ScannedSiteKind.Erased:
        break;
    }
  }
}

function fileBinderFindModulesOfAlternatives(
  self: Pinned<FileBinder>,
  specifier: ImportSpecifier,
  spelled: [u32, u32],
): Pinned<Vec<ModuleRef>> | null {
  return findModulesOfAlternatives(self.analysis, self.scan, specifier, spelled);
}

function fileBinderMockEveryModule(self: Pinned<FileBinder>): void {
  const old = self.imports.mocksAnyModule;
  self.imports.mocksAnyModule = true;
  if (old) return;
  for (const file of self.context.modules.compiledFiles.all()) fileBinderMock(self, { kind: ModuleRefKind.File, value: file });
}

function fileBinderMockWithForms(self: Pinned<FileBinder>, module: ModuleRef): void {
  fileBinderMock(self, module);
  const modules = self.context.modules;
  let forms: Lasting<[FileId, FileId][]>;
  if (module.kind === ModuleRefKind.File) {
    const file = module.value;
    const start = partitionPoint(modules.forms.room, 0, modules.forms.length, entry => fileIdCmp(entry[0], file) < 0);
    const count = partitionPoint(modules.forms.room, start, modules.forms.length, entry => entry[0] === file);
    forms = subarray(modules.forms.room, start, start + count);
  } else {
    forms = [];
  }
  for (const form of forms) {
    const form2: ModuleRef = { kind: ModuleRefKind.File, value: form[1] };
    fileBinderMock(self, form2);
  }
}

function fileBinderMock(self: Pinned<FileBinder>, module: ModuleRef): void {
  "use inline";
  self.imports.mockedModules.push(module);
  self.lookAt({ kind: StandsForKind.ImportedNamespace, value: module });
}

function findUser(bound: Pinned<BoundInInArena>, value: ExprId): ExprId | null {
  const parentOfExpr = bound.parentOfExpr(value);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    return exprIdSome(user);
  }
  return null;
}

function isObjectOfMember(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  "use inline";
  const user = findUser(bound, value);
  const member = user !== null ? fileInMemberKey(hir, user) : null;
  return member !== null && member[0] === value;
}

function findCallOf(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, callee: ExprId): ExprId | null {
  const user = findUser(bound, callee);
  if (user === null) return null;
  const kind = hir.exprs[user].kind;
  return kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === callee ? user : null;
}

function readsOnlyNamedProperties(hir: Pinned<FileInInArena>, pattern: PatId): boolean {
  const kind = hir.pats[pattern].kind;
  if (kind.kind === PatKindTag.Object) {
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let found: boolean = true;
    for (let i = from; i < end; i++) {
      const it = patPropIdFrom(i);
      if (!(!hir.patProps[it].isRest && hir.patProps[it].key.kind === PropKeyKind.Name)) {
        found = false;
        break;
      }
    }
    if (found) return true;
  }
  return false;
}

function isOnlyTested(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    let user: ExprId;
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      user = parentOfExpr.value;
    } else if (parentOfExpr.kind === ParentKind.Stmt) {
      const statement = parentOfExpr.value;
      const kind = hir.stmts[statement].kind;
      switch (kind.kind) {
        case StmtKindTag.Expr:
          return true;
        case StmtKindTag.If:
          return kind.test === value;
        case StmtKindTag.While:
          return kind.test === value;
        case StmtKindTag.DoWhile:
          return kind.test === value;
        case StmtKindTag.For:
          return kind.test === value;
        default:
          return false;
      }
    } else {
      return false;
    }
    const kind = hir.exprs[user].kind;
    switch (kind.kind) {
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Typeof || kind.op === UnOp.Not || kind.op === UnOp.Void) return true;
        break;
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq:
            return true;
          case BinOp.And:
            if (kind.left === value) return true;
            value = user;
            continue;
          case BinOp.Or:
          case BinOp.Nullish:
            value = user;
            continue;
        }
        break;
      case ExprKindTag.Cond:
        if (kind.test === value) return true;
        value = user;
        continue;
    }
    if (fileInTypeAssertionOperand(hir, user) === value) {
      value = user;
      continue;
    }
    return false;
  }
}

function testRunnerObject(): BuiltinId {
  return canonicalId(namespaceOf(RuntimeModule.BunTest));
}

function returnsTestRunnerObject(builtin: BuiltinId): boolean {
  return builtin === canonicalId(BuiltinId.BunJest);
}

function mocksModules(builtin: BuiltinId): boolean {
  const all = members(builtin);
  return builtin === canonicalId(BuiltinId.BunTestMock) || all.some(x => resetsModules(x));
}

function leadsToMocks(builtin: BuiltinId): boolean {
  return builtin === testRunnerObject() || returnsTestRunnerObject(builtin) || mocksModules(builtin);
}

const MEMBERS_THAT_LEAVE_MODULES_ALONE: Lasting<Bytes[]> = [
  letters("advanceTimersByTime"),
  letters("advanceTimersToNextTimer"),
  letters("clearAllMocks"),
  letters("clearAllTimers"),
  letters("fn"),
  letters("getMockedSystemTime"),
  letters("getRealSystemTime"),
  letters("getTimerCount"),
  letters("hoisted"),
  letters("isFakeTimers"),
  letters("isMockFunction"),
  letters("mocked"),
  letters("now"),
  letters("resetAllMocks"),
  letters("restore"),
  letters("restoreAllMocks"),
  letters("runAllTicks"),
  letters("runAllTimers"),
  letters("runOnlyPendingTimers"),
  letters("setSystemTime"),
  letters("setTimeout"),
  letters("spyOn"),
  letters("stubEnv"),
  letters("stubGlobal"),
  letters("unstubAllEnvs"),
  letters("unstubAllGlobals"),
  letters("useFakeTimers"),
  letters("useRealTimers"),
  letters("waitFor"),
  letters("waitUntil"),
];

function leavesModulesAlone(member: BuiltinId): boolean {
  if (NAMES[0] === null) {
    const turn = beginOnce(addressOfElement(NAMES, 0));
    try {
      if (NAMES[0] === null) {
        NAMES[0] = null;
        const all = pinned(new Vec<u32>());
        for (const item of MEMBERS_THAT_LEAVE_MODULES_ALONE) {
          const name = findName(item);
          if (name === null) continue;
          all.push(name);
        }
        NAMES[0] = all;
      }
    } finally {
      endOnce(turn);
    }
  }
  const names = NAMES[0]!;
  const name = lookupEntry(member).name;
  return names.all().includes(name);
}

const NAMES: Lasting<(Pinned<Vec<u32>> | null)[]> = only<Pinned<Vec<u32>> | null>(null);

function allowsMember(holder: BuiltinId, member: BuiltinId): boolean {
  "use inline";
  return holder === testRunnerObject() || leadsToMocks(member) || leavesModulesAlone(member);
}

class TestRunnerUses implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly atoms: Pinned<Interner>,
    readonly isTestRunner: (a: usize) => boolean,
  ) {}

  findLoads(): [boolean, Pinned<Vec<SymbolId>>] | null {
    const namespaceNames = pinned(new Vec<u32>());
    let isLoaded: boolean = false;
    const all = this.analysis.importSites;
    for (let index = 0; index < all.length; index++) {
      const site = all[index];
      if (!this.isTestRunner(index)) continue;
      isLoaded = true;
      const kind = site.kind;
      switch (kind.kind) {
        case ImportSiteKindTag.Import: {
          const import_ = kind.value;
          const name = this.bound.declaredSymbol({ kind: DeclKind.ImportNamespace, value: import_ });
          if (atomIsSome(this.hir.imports[import_].namespace) && symbolIdIsSome(name)) namespaceNames.push(name);
          break;
        }
        case ImportSiteKindTag.ImportEquals: {
          const import_ = kind.value;
          const list = this.hir.importEquals;
          if (((list !== null ? list.all() : [])[import_].flags & FLAGS_EXPORT) >>> 0 === FLAGS_EXPORT) return null;
          break;
        }
        case ImportSiteKindTag.JsxRuntime:
        case ImportSiteKindTag.JsxPackage:
        case ImportSiteKindTag.Require:
        case ImportSiteKindTag.RequireResolve:
        case ImportSiteKindTag.ImportMetaRequire:
        case ImportSiteKindTag.ImportMetaResolve:
        case ImportSiteKindTag.GetBuiltinModule:
        case ImportSiteKindTag.MockModule:
          break;
        case ImportSiteKindTag.ExportFrom:
        case ImportSiteKindTag.ExportStar:
        case ImportSiteKindTag.ImportCall:
        case ImportSiteKindTag.ImportByTestRunner:
        case ImportSiteKindTag.RequireByTestRunner:
          return null;
      }
    }
    return [isLoaded, namespaceNames];
  }

  showsEveryUse(): boolean {
    const { hir, bound, analysis, builtins } = this;
    const loads = this.findLoads();
    if (loads === null) return false;
    const [isLoaded, namespaceNames] = loads;
    let left = builtins.mentioned;
    if (!isLoaded) {
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        if (returnsTestRunnerObject(canonicalId(left2[0]))) {
          found = true;
          break;
        }
      }
      if (!found) return true;
    }
    if (bound.runtime.evalScopes().some(x => !analysis.decisions.isDeadExpr(x[0]))) return false;
    const canReachMocks = (binding: Binding): boolean => {
      if (binding.kind === BindingTag.Symbol) {
        const name = binding.value;
        const held = builtins.ofSymbol(name);
        return namespaceNames.all().includes(name) || (held !== null && leadsToMocks(canonicalId(held.id)));
      }
      return false;
    };
    const isNamespaceImport = (binding: Binding): boolean => {
      if (binding.kind === BindingTag.Symbol) {
        const name = binding.value;
        return namespaceNames.all().includes(name);
      }
      return false;
    };
    const end = hir.exportSpecs.length;
    const list = hir.importEquals;
    const end2 = (list !== null ? list.all() : []).length;
    const implicitReferences = bound.runtime.implicitReferences();
    let found: boolean = false;
    outer: {
      for (let item = 0; item < end; item++) {
        const export_ = hir.exports[hir.exportSpecs[item].export_];
        if (!(!export_.hasModuleSpecifier && !export_.typeOnly && !hir.exportSpecs[item].typeOnly)) continue;
        if (canReachMocks(bound.exportedBinding(item))) {
          found = true;
          break outer;
        }
      }
      for (let item = 0; item < end2; item++) {
        const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
        const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
        const binding = isEvaluated ? bound.entityRootBinding(item) : null;
        if (binding === null) continue;
        if (canReachMocks(binding)) {
          found = true;
          break outer;
        }
      }
      for (const implicitReference of implicitReferences) {
        const node = implicitReference.node;
        if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
        if (canReachMocks(implicitReference.binding)) {
          found = true;
          break outer;
        }
      }
    }
    if (found) return false;
    const isLiveReferenceToNamespaceImport = (mention: ExprId): boolean =>
      namespaceNames.length !== 0 &&
      bound.isEvaluatedIdent(mention) &&
      isNamespaceImport(bound.binding(mention)) &&
      !analysis.decisions.isDeadExpr(mention) &&
      !bound.isInTypeQuery(mention);
    const end3 = hir.exprs.length;
    return allFrom(0, end3, i => {
      const f = (mention: ExprId): boolean => {
        const builtin2 = builtins.builtinOfExpression(mention);
        let builtin: BuiltinId;
        if (builtin2 !== null) builtin = canonicalId(builtin2);
        else if (builtin2 === null && isLiveReferenceToNamespaceImport(mention)) builtin = testRunnerObject();
        else return true;
        return !leadsToMocks(builtin) || this.showsUse(mention, builtin);
      };
      return f(i);
    });
  }

  showsUse(mention: ExprId, builtin: BuiltinId): boolean {
    const { hir, bound } = this;
    let callee: ExprId = findOutermostTypeAssertion(hir, bound, mention);
    for (;;) {
      const choice = findUser(bound, callee);
      if (choice === null) break;
      const kind = hir.exprs[choice].kind;
      if (!(kind.kind === ExprKindTag.Cond && kind.test !== callee)) break;
      callee = findOutermostTypeAssertion(hir, bound, choice);
    }
    if (isOnlyTested(hir, bound, callee)) return true;
    if (isObjectOfMember(hir, bound, callee)) {
      const member = findUser(bound, callee);
      if (member === null) return false;
      const read = findOutermostTypeAssertion(hir, bound, member);
      if (isOnlyTested(hir, bound, read) || this.isCalleeOfMockSite(read)) return true;
      const found = this.builtins.builtinOfExpression(member);
      if (found !== null) return allowsMember(builtin, canonicalId(found));
      const written = this.findMemberWritten(builtin, member);
      return written !== null && leavesModulesAlone(written);
    }
    const call = findCallOf(hir, bound, callee);
    if (call !== null) return !returnsTestRunnerObject(builtin) || this.showsUse(call, testRunnerObject());
    const parentOfExpr = bound.parentOfExpr(callee);
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      return this.takesAllowedMembers(declaration, builtin);
    }
    return false;
  }

  findMemberWritten(holder: BuiltinId, member: ExprId): BuiltinId | null {
    const key = fileInMemberKey(this.hir, member);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const name = getValueOfMemberKey(key[1]);
    const builtinName = findName(this.atoms.bytes(name));
    if (builtinName === null) return null;
    return ownMember(holder, builtinName);
  }

  isCalleeOfMockSite(callee: ExprId): boolean {
    const analysis = this.analysis;
    const call = findCallOf(this.hir, this.bound, callee);
    const site = call !== null ? analysis.importSiteOfCall(call) : null;
    return site !== null && analysis.importSites[site].kind.kind === ImportSiteKindTag.MockModule;
  }

  takesAllowedMembers(declaration: VarDeclId, holder: BuiltinId): boolean {
    const { hir, bound } = this;
    const declaration2 = hir.varDecls[declaration];
    const kind = hir.pats[declaration2.pat].kind;
    if (kind.kind !== PatKindTag.Object) return false;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const all: Pinned<Vec<PatPropId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) all.push(patPropIdFrom(i));
    let left = all.all();
    if ((declaration2.flags & FLAGS_EXPORT) !== 0) return false;
    let found: boolean = true;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const it = hir.patProps[item];
      const name = bound.declaredSymbol({ kind: DeclKind.Var, value: it.value });
      const symbolId = symbolIdSome(name);
      const member = symbolId !== null ? this.builtins.ofSymbol(symbolId) : null;
      const member2 = member !== null ? canonicalId(member.id) : null;
      if (!(
        !it.isRest &&
        exprIdIsNone(it.default_) &&
        it.key.kind === PropKeyKind.Name &&
        member2 !== null &&
        allowsMember(holder, member2)
      )) {
        found = false;
        break;
      }
    }
    return found;
  }
}

export function asksForOriginalBesideMock(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  analysis: Pinned<FileAnalysis>,
  builtins: Pinned<ResolvedBuiltins>,
  atoms: Pinned<Interner>,
  isTestRunner: (a: usize) => boolean,
): boolean {
  const mayWordComeFromOutside =
    namesWordThatMockLooksFor(cowDeref_U8s(hir.text)) || analysis.decisions.foldsTextThat(it => namesWordThatMockLooksFor(atoms.bytes(it)));
  const textNamesOriginal = (factory: ExprId): boolean => {
    const from = hir.exprs[factory].pos;
    const to = hir.exprs[factory].end;
    const all = cowDeref_U8s(hir.text);
    const text = from <= to && to <= all.length ? all.subarray(from, to) : null;
    return mayWordComeFromOutside || text === null || maySpellWordThatMockLooksFor(text);
  };
  const takesNothing = (factory: ExprId): boolean => {
    const factory2 = fileInSkipTypeAssertions(hir, factory);
    const kind = hir.exprs[factory2].kind;
    if (kind.kind !== ExprKindTag.Fn) return false;
    const function_ = kind.value;
    return (
      hir.fns[function_].kind === FnKind.Arrow &&
      hir.fns[function_].params.isEmpty() &&
      (hir.fns[function_].flags & FLAGS_ASYNC) === 0 &&
      !textNamesOriginal(factory2)
    );
  };
  for (const site of analysis.importSites) {
    const isDead = (call: ExprId): boolean => analysis.decisions.isDeadExpr(call);
    const kind = site.kind;
    switch (kind.kind) {
      case ImportSiteKindTag.ImportByTestRunner: {
        const call = kind.value;
        if (!isDead(call)) return true;
        break;
      }
      case ImportSiteKindTag.RequireByTestRunner: {
        const call = kind.value;
        if (!isDead(call)) return true;
        break;
      }
      case ImportSiteKindTag.MockModule: {
        const call = kind.value;
        if (!isDead(call) && !isModuleCallOfPlugin(hir, bound, call)) {
          const kind = hir.exprs[call].kind;
          if (kind.kind !== ExprKindTag.Call) return true;
          const call2 = kind.value;
          const arguments_ = hir.calls[call2].args;
          if (arguments_.len !== 2 || !takesNothing(fileInIdAt(hir, arguments_, 1))) return true;
          continue;
        }
        break;
      }
    }
  }
  const uses = new TestRunnerUses(hir, bound, analysis, builtins, atoms, isTestRunner);
  return !uses.showsEveryUse();
}
