"use on demand";
"use among threads";
import { isSame } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { divCeil } from "../../../../rust/integers.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import { Vec, filled, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { catchUp, int, subarray, u64, wrapU64 } from "dough";
import {
  BuiltinPath,
  CommonJsBuiltins,
  type EvaluatedText,
  ExposedReceivers,
  GLOBALS_LEFT_ALONE,
  LOADED_BELOW_VITEST,
  LOADED_BY_WORKER,
  type ModuleObjectMention,
  type ResolveInput,
  type Resolved,
  ResolvedBuiltins,
  ResolvedKind,
  SourceDialect,
  type SpyCall,
  WhereMoreIsHandedOn,
  WhereTestsLayNamesAbove,
} from "../resolve.ts";
import { collectDeclaredAliases, collectPathsReadByPatterns, collectSymbolPaths, computeSymbolState, findAliasSource } from "./aliases.ts";
import { collectEvaluatedTexts } from "./evaluated-text.ts";
import { collectImportAliases, computeCallState, computeStateOfAwaitedImport, visitImportSites } from "./imports.ts";
import { classifyMentions, collectExportedSymbols, exposeIn, visitImplicitReferences } from "./mentions.ts";
import type { KeyOfModuleCache } from "./module-cache.ts";
import { collectModuleObjectMentions } from "./module-objects.ts";
import { classifyStoresToExports, computeCommonjsState, computeImportMetaState, resolveCommonjsVariables } from "./module-values.ts";
import { computeFreeNameState, computeMemberState, resolveGlobalPath } from "./paths.ts";
import {
  SyntaxOutsideExpressions,
  collectWhatIsReachedWithoutAName,
  mayReadFunctionConstructor,
  noteNamesOfPath,
  spellsNameThatEveryFileIsAskedFor,
} from "./unnamed-uses.ts";
import { Resolver, findWhatOpensWhereHandedOn } from "./written-members.ts";
import {
  ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF,
  Mentions,
  type RoadsToNamespaces,
  RuntimeUses,
  type SyntaxWithHelpers,
  isEvaluator,
  isUnknownModuleLoader,
  reachesUnknownModuleLoader,
  runtimeUsesInternalBitFlagsDefault,
  runtimeUses_1InternalBitFlagsDefault,
} from "../runtime-uses.ts";
import { BUILTIN_FLAGS_EVALUATES_TEXT, Mutability, type Platforms, mutabilityCmp } from "../table/entries.ts";
import { type Intrinsic, IntrinsicKind } from "../table/syntax.ts";
import { BuiltinId, type BuiltinName, type RuntimeFunction, RuntimeModule, builtinIdCmp } from "../../../codegen/aot-builtin-ids.ts";
import {
  canonicalId,
  hasFlag,
  lookupEntry,
  resetsModules as aotBuiltinTableResetsModules,
  rootOf,
  wellKnownSymbol,
} from "../../../codegen/aot-builtin-table.ts";
import type { WellKnownSymbol } from "../../../codegen/aot-schema-builtins.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfSymbolIdAndBoolean, OfSymbolIdAndU32, OfU32AndBuiltinId } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap, Keys } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type SemaAtom, constructor, require } from "../../../sema/atom.ts";
import { DeclKind, OfSymbolId, ParentKind, type SymbolId, symbolIdIsNone } from "../../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingTag, CommonJsVariable, InitialState } from "../../../sema/bind/runtime.ts";
import { type Constant, DecisionKind } from "../../../sema/fold.ts";
import { KnownSets } from "../../../sema/fold/known-sets.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_EXPORT,
  type FnId,
  OfExprId,
  OfFnId,
  type PatId,
  PatKindTag,
  UnOp,
  exprIdCmp,
  fileInBranches,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { findModulePrintedAsRequire } from "../../../sema/import-sites/call-sites.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import { sharedSortByKey, sharedSortUnstable, sharedSortUnstable3 } from "../../../sema/util.ts";

function cloneAliasSource(aliasSource: AliasSource): AliasSource {
  switch (aliasSource.kind) {
    case AliasSourceKind.Known:
      return { kind: AliasSourceKind.Known, value: aliasSource.value };
    case AliasSourceKind.Initializer:
      return { kind: AliasSourceKind.Initializer, initializer: aliasSource.initializer, members: pinned(aliasSource.members.clone()) };
  }
}

export const enum HolderKind {
  ModuleNamespace,
  Object,
}

export class ResolvedValue implements Value {
  constructor(
    readonly path: BuiltinPath,
    readonly kind: HolderKind,
    readonly hasSideEffects: boolean,
  ) {}

  withPath(value: BuiltinPath): ResolvedValue {
    "use inline";
    return new ResolvedValue(value, this.kind, this.hasSideEffects);
  }

  withHasSideEffects(value: boolean): ResolvedValue {
    "use inline";
    return new ResolvedValue(this.path, this.kind, value);
  }

  static object(path: BuiltinPath): ResolvedValue {
    return new ResolvedValue(path, HolderKind.Object, false);
  }

  predicted(): ResolvedValue {
    "use inline";
    let self: ResolvedValue = this;
    const other = self.path.mutability;
    self = self.withPath(
      self.path.withMutability(mutabilityCmp(Mutability.ConstantUnlessWritten, other) < 0 ? Mutability.ConstantUnlessWritten : other),
    );
    return self;
  }

  withSideEffects(): ResolvedValue {
    let self: ResolvedValue = this;
    self = self.withHasSideEffects(true);
    return self.predicted();
  }

  stored(): ResolvedValue {
    let self: ResolvedValue = this;
    self = self.withHasSideEffects(false);
    return self.predicted();
  }
}

export const enum ExprStateKind {
  Unvisited,
  InProgress,
  NotEvaluated,
  Unresolved,
  Builtin,
  Held,
  DynamicGlobal,
  Intrinsic,
}
export type ExprState =
  | { readonly kind: ExprStateKind.Unvisited }
  | { readonly kind: ExprStateKind.InProgress }
  | { readonly kind: ExprStateKind.NotEvaluated }
  | { readonly kind: ExprStateKind.Unresolved }
  | { readonly kind: ExprStateKind.Builtin; readonly value: ResolvedValue }
  | { readonly kind: ExprStateKind.Held; readonly value: ResolvedValue }
  | { readonly kind: ExprStateKind.DynamicGlobal; readonly value: BuiltinPath }
  | { readonly kind: ExprStateKind.Intrinsic; readonly value: Intrinsic };

export function exprStateOfValue(value: ResolvedValue | null): ExprState {
  "use inline";
  if (value !== null) return { kind: ExprStateKind.Builtin, value };
  return { kind: ExprStateKind.Unresolved };
}

export function exprStateOfPath(path: BuiltinPath | null): ExprState {
  "use inline";
  return exprStateOfValue(path !== null ? ResolvedValue.object(path) : null);
}

function exprStateIsFound(self: ExprState): boolean {
  "use inline";
  if (
    self.kind === ExprStateKind.Builtin ||
    self.kind === ExprStateKind.Held ||
    self.kind === ExprStateKind.DynamicGlobal ||
    self.kind === ExprStateKind.Intrinsic
  )
    return true;
  return false;
}

/** The states of the expressions from `first` on. */
export class ExprStates implements Value {
  constructor(
    readonly first: u32,
    readonly codes: Inline<Pinned<Vec<u32>>>,
    /** The codes from `FIRST_FOUND` on are places in this list. */
    readonly found: Inline<Pinned<Vec<ExprState>>>,
  ) {}

  moved(): ExprStates {
    return new ExprStates(this.first, this.codes.moved(), this.found.moved());
  }

  static new(exprs: [u32, u32]): Pinned<ExprStates> {
    "use inline";
    return new ExprStates(exprs[0], vecOf(filled(Math.max(exprs[1] - exprs[0], 0), UNVISITED)), new Vec<ExprState>());
  }

  ids(this: Pinned<ExprStates>): [u32, u32] {
    return [this.first, (this.first + this.codes.length) >>> 0];
  }

  code(this: Pinned<ExprStates>, expr: ExprId): u32 {
    "use inline";
    const at = (expr - this.first) >>> 0;
    const code = at < this.codes.length ? this.codes.room[at] : null;
    return code ?? NOT_EVALUATED;
  }

  get(this: Pinned<ExprStates>, expr: ExprId): ExprState {
    const found = this.code(expr);
    switch (found) {
      case UNVISITED:
        return { kind: ExprStateKind.Unvisited };
      case IN_PROGRESS:
        return { kind: ExprStateKind.InProgress };
      case NOT_EVALUATED:
        return { kind: ExprStateKind.NotEvaluated };
      case UNRESOLVED:
        return { kind: ExprStateKind.Unresolved };
      default:
        return this.found.room[(found - FIRST_FOUND) >>> 0];
    }
  }

  setCode(this: Pinned<ExprStates>, expr: ExprId, code: u32): void {
    this.codes.room[(expr - this.first) >>> 0] = code;
  }

  setFound(this: Pinned<ExprStates>, expr: ExprId, state: ExprState): void {
    "use inline";
    this.setCode(expr, FIRST_FOUND + this.found.length);
    this.found.push(state);
  }
}

const UNVISITED: u32 = 0;

const IN_PROGRESS: u32 = 1;

const NOT_EVALUATED: u32 = 2;

const UNRESOLVED: u32 = 3;

const FIRST_FOUND: u32 = 4;

const enum StepKind {
  Dependency,
  State,
}
type Step = { readonly kind: StepKind.Dependency; readonly value: ExprId } | { readonly kind: StepKind.State; readonly value: ExprState };

export const enum AliasSourceKind {
  Known,
  Initializer,
}
export type AliasSource =
  | { readonly kind: AliasSourceKind.Known; readonly value: ResolvedValue }
  | { readonly kind: AliasSourceKind.Initializer; readonly initializer: ExprId; readonly members: Pinned<Vec<BuiltinName>> };

export class FileFacts implements Value {
  readonly syntaxOutsideExpressionsAt: Inline<Lasting<(SyntaxOutsideExpressions | null)[]>, 1>;

  get syntaxOutsideExpressions(): SyntaxOutsideExpressions | null {
    return this.syntaxOutsideExpressionsAt[0];
  }

  set syntaxOutsideExpressions(x: SyntaxOutsideExpressions | null) {
    this.syntaxOutsideExpressionsAt[0] = x;
  }

  readonly namesByTextAt: Inline<Lasting<(Pinned<Vec<[u32, u32]>> | null)[]>, 1>;

  get namesByText(): Pinned<Vec<[u32, u32]>> | null {
    return this.namesByTextAt[0];
  }

  set namesByText(x: Pinned<Vec<[u32, u32]>> | null) {
    this.namesByTextAt[0] = x;
  }

  constructor(
    readonly exprsByPosition: Inline<Pinned<Vec<u64>>>,
    readonly declaredAliases: Inline<Pinned<Vec<[SymbolId, AliasSource]>>>,
    readonly aliasesByPosition: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly aliasesByInitializer: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly symbolsExportedByName: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly symbolsExportedWhereDeclared: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    syntaxOutsideExpressions: SyntaxOutsideExpressions | null,
    namesByText: Pinned<Vec<[u32, u32]>> | null,
  ) {
    this.syntaxOutsideExpressionsAt = [syntaxOutsideExpressions];
    this.namesByTextAt = [namesByText];
  }

  static new(input: Pinned<ResolveInput>): Pinned<FileFacts> {
    const hir = input.hir;
    const resolver = newResolver(input, null, null);
    collectExportedSymbols(resolver);
    const end = hir.exprs.length;
    const all = pinned(new Vec<u64>());
    all.reserve(end);
    for (let i = 0; i < end; i++) all.push(wrapU64(u64(hir.exprs[i].pos) << 32n) | u64(i));
    const next = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    resolver.exportedSymbols.swapWith(next);
    const facts = pinned(
      new FileFacts(
        /* exprsByPosition */ all.moved(),
        /* declaredAliases */ new Vec<[u32, AliasSource]>(),
        /* aliasesByPosition */ new Vec<[u32, u32]>(),
        /* aliasesByInitializer */ new Vec<[u32, u32]>(),
        /* symbolsExportedByName */ next.moved(),
        /* symbolsExportedWhereDeclared */ HashSet.default2(OfSymbolId),
        /* syntaxOutsideExpressions */ null,
        /* namesByText */ null,
      ),
    );
    const inputEnd = input.hir.pats.length;
    for (let i = 0; i < inputEnd; i++) {
      const f = (name: PatId): [PatId, SymbolId] | null => {
        if (input.hir.pats[name].kind.kind !== PatKindTag.Ident) return null;
        const symbol = input.bound.declaredSymbol({ kind: DeclKind.Var, value: name });
        return !symbolIdIsNone(symbol) ? [name, symbol] : null;
      };
      const patId = f(i);
      if (patId === null) continue;
      const [name, symbol] = patId;
      const flags = input.bound.modifierFlags(hir, { kind: DeclKind.Var, value: name });
      if ((flags & FLAGS_EXPORT) !== 0) facts.symbolsExportedWhereDeclared.insert(symbol);
      const source = findAliasSource(resolver, symbol);
      if (source === null) continue;
      const index = facts.declaredAliases.length;
      if (source.kind === AliasSourceKind.Initializer) {
        const initializer = fileInSkipTypeAssertions(hir, source.initializer);
        facts.aliasesByInitializer.push([initializer, index]);
      }
      facts.aliasesByPosition.push([hir.pats[name].pos, index]);
      facts.declaredAliases.push([symbol, source]);
    }
    sortPart(facts.exprsByPosition.room, 0, facts.exprsByPosition.length, (x, y) => orderOf(x, y));
    sharedSortUnstable3<u32, u32>(facts.aliasesByPosition.all());
    sharedSortUnstable3<u32, u32>(facts.aliasesByInitializer.all());
    return facts;
  }

  withSyntaxOutsideExpressions(this: Pinned<FileFacts>, hir: Pinned<FileInInArena>): SyntaxOutsideExpressions {
    makeOnce(this.syntaxOutsideExpressionsAt, 0, () => SyntaxOutsideExpressions.of(hir));
    catchUp();
    return this.syntaxOutsideExpressionsAt[0]!;
  }

  idsWithin(this: Pinned<FileFacts>, ranges: Lasting<[u32, u32][]>): [u32, u32] {
    const entries = this.exprsByPosition.all();
    let ids: [u32, u32] = [0, 0];
    for (const range of ranges) {
      const start = partitionPoint(entries, 0, entries.length, given => given < wrapU64(u64(range[0]) << 32n));
      const end = partitionPoint(entries, 0, entries.length, given => given < wrapU64(u64(range[1]) << 32n));
      const to = Math.max(end, start);
      for (let i = start; i < to; i++) {
        const entry = entries[i];
        const id = int(entry & 0xffffffffn);
        if (ids[0] >= ids[1]) ids = [id, (id + 1) >>> 0];
        ids = [Math.min(ids[0], id), Math.max(ids[1], (id + 1) >>> 0)];
      }
    }
    return ids;
  }
}

/** Each place of the file that names a variable, as (the variable, the expression), in ascending order. */
export function listNamesByVariable(input: Pinned<ResolveInput>): Vec<[u32, u32]> {
  const { hir, bound } = input;
  const end = hir.exprs.length;
  const namesByVariable = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < end; item++) {
    if (hir.exprs[item].kind.kind !== ExprKindTag.Ident) continue;
    const binding = bound.binding(item);
    const x: [u32, u32] | null = binding.kind === BindingTag.Symbol ? [binding.value, item] : null;
    if (x === null) continue;
    namesByVariable.push(x);
  }
  sortPart(namesByVariable.room, 0, namesByVariable.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  return namesByVariable.moved();
}

/** Each expression of the file that is a name, as (the name, the expression), in ascending order. */
function listNamesByText(hir: Pinned<FileInInArena>): Vec<[u32, u32]> {
  const all = hir.exprs;
  const count = all.length;
  const names = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < count; item++) {
    const written = all[item];
    const kind = written.kind;
    const x: [u32, u32] | null = kind.kind === ExprKindTag.Ident ? [kind.value, item] : null;
    if (x === null) continue;
    names.push(x);
  }
  sortPart(names.room, 0, names.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  return names.moved();
}

export function entriesWithin(entries: Lasting<[u32, u32][]>, keys: [u32, u32]): Lasting<[u32, u32][]> {
  const start = partitionPoint(entries, 0, entries.length, entry => entry[0] < keys[0]);
  const end = partitionPoint(entries, 0, entries.length, entry => entry[0] < keys[1]);
  return subarray(entries, start, Math.max(end, start));
}

export class ResolverOutput implements Value {
  constructor(
    readonly mentioned: Inline<Pinned<Vec<BuiltinId>>>,
    public mentionsTextEvaluatorIndirectly: boolean,
    readonly calledWithOtherTexts: Inline<Pinned<Vec<BuiltinId>>>,
    readonly calledWithoutOtherCode: Inline<Pinned<Vec<BuiltinId>>>,
    readonly called: Inline<Pinned<Vec<BuiltinId>>>,
    readonly loaded: Inline<Pinned<Vec<BuiltinId>>>,
    readonly exposed: Inline<Pinned<Vec<BuiltinId>>>,
    readonly handedToHooksOfInstanceof: Inline<Pinned<Vec<BuiltinId>>>,
    readonly namesAskedForThatAreNotListed: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly importedReplacements: Inline<Pinned<Vec<[BuiltinId, ExprId]>>>,
    public readsNameLeadingToHookOfInstanceof: boolean,
    readonly linkedFunctions: Inline<Pinned<Vec<RuntimeFunction>>>,
    readonly evaluatedTexts: Inline<Pinned<Vec<EvaluatedText>>>,
    readonly moduleObjectMentions: Inline<Pinned<Vec<ModuleObjectMention>>>,
    public mayStorePathOfMainModule: boolean,
    readonly storesWithModuleExports: Inline<Pinned<Vec<ExprId>>>,
    readonly replacedMembers: Inline<Pinned<Vec<BuiltinId>>>,
    readonly openedHolders: Inline<Pinned<Vec<BuiltinId>>>,
    public replacesPromise: boolean,
    readonly namesAdded: Inline<Pinned<Vec<[BuiltinId, SemaAtom]>>>,
    readonly spyCalls: Inline<Pinned<Vec<SpyCall>>>,
    public handsSpyOn: boolean,
    public handsMockOn: boolean,
    public resetsModules: boolean,
    public storesLoaderFunctions: boolean,
    public processReachesCodeOnItsPrototypes: boolean,
    public inspectsPrototypeChainOfProcess: boolean,
    public methodThatHandsOutGlobalObjectMayComeOut: boolean,
    readonly tablesOfLoadersWritten: Inline<Pinned<Vec<ExprId>>>,
    readonly keysTakenOutOfModuleCache: Inline<Pinned<Vec<KeyOfModuleCache>>>,
    readonly entriesDeletedFromModuleCache: Inline<Pinned<Vec<ExprId>>>,
    readonly entriesStoredInModuleCache: Inline<Pinned<Vec<ExprId>>>,
    readonly placesThatHandModuleCacheOn: Inline<Pinned<Vec<ExprId>>>,
    readonly passedModuleCaches: Inline<Pinned<Vec<ExprId>>>,
    readonly keysOfEntriesHandedOn: Inline<Pinned<Vec<KeyOfModuleCache>>>,
    public losesSightOfModuleCache: boolean,
    public handsModuleCacheOn: boolean,
    public getsAtEntriesOfModuleCache: boolean,
    readonly membersRead: Inline<Pinned<Vec<BuiltinName>>>,
    readonly escapedObjects: Inline<Pinned<Vec<BuiltinId>>>,
    public readsByUnknownKey: boolean,
    public mayCallEvaluator: boolean,
    public globalObjectMayBeLookedThrough: boolean,
    public aliasesGlobalObject: boolean,
    public syntax: SyntaxWithHelpers,
    public mayHandValuesToNatives: boolean,
    public roadsToNamespaces: RoadsToNamespaces,
    readonly namespaceNamesRead: Inline<Pinned<Vec<BuiltinName>>>,
  ) {}

  moved(): ResolverOutput {
    return new ResolverOutput(
      this.mentioned.moved(),
      this.mentionsTextEvaluatorIndirectly,
      this.calledWithOtherTexts.moved(),
      this.calledWithoutOtherCode.moved(),
      this.called.moved(),
      this.loaded.moved(),
      this.exposed.moved(),
      this.handedToHooksOfInstanceof.moved(),
      this.namesAskedForThatAreNotListed.moved(),
      this.importedReplacements.moved(),
      this.readsNameLeadingToHookOfInstanceof,
      this.linkedFunctions.moved(),
      this.evaluatedTexts.moved(),
      this.moduleObjectMentions.moved(),
      this.mayStorePathOfMainModule,
      this.storesWithModuleExports.moved(),
      this.replacedMembers.moved(),
      this.openedHolders.moved(),
      this.replacesPromise,
      this.namesAdded.moved(),
      this.spyCalls.moved(),
      this.handsSpyOn,
      this.handsMockOn,
      this.resetsModules,
      this.storesLoaderFunctions,
      this.processReachesCodeOnItsPrototypes,
      this.inspectsPrototypeChainOfProcess,
      this.methodThatHandsOutGlobalObjectMayComeOut,
      this.tablesOfLoadersWritten.moved(),
      this.keysTakenOutOfModuleCache.moved(),
      this.entriesDeletedFromModuleCache.moved(),
      this.entriesStoredInModuleCache.moved(),
      this.placesThatHandModuleCacheOn.moved(),
      this.passedModuleCaches.moved(),
      this.keysOfEntriesHandedOn.moved(),
      this.losesSightOfModuleCache,
      this.handsModuleCacheOn,
      this.getsAtEntriesOfModuleCache,
      this.membersRead.moved(),
      this.escapedObjects.moved(),
      this.readsByUnknownKey,
      this.mayCallEvaluator,
      this.globalObjectMayBeLookedThrough,
      this.aliasesGlobalObject,
      this.syntax,
      this.mayHandValuesToNatives,
      this.roadsToNamespaces,
      this.namespaceNamesRead.moved(),
    );
  }

  static default(): Pinned<ResolverOutput> {
    return new ResolverOutput(
      /* mentioned */ new Vec<BuiltinId>(),
      /* mentionsTextEvaluatorIndirectly */ false,
      /* calledWithOtherTexts */ new Vec<BuiltinId>(),
      /* calledWithoutOtherCode */ new Vec<BuiltinId>(),
      /* called */ new Vec<BuiltinId>(),
      /* loaded */ new Vec<BuiltinId>(),
      /* exposed */ new Vec<BuiltinId>(),
      /* handedToHooksOfInstanceof */ new Vec<BuiltinId>(),
      /* namesAskedForThatAreNotListed */ new Vec<[BuiltinId, u32]>(),
      /* importedReplacements */ new Vec<[BuiltinId, u32]>(),
      /* readsNameLeadingToHookOfInstanceof */ false,
      /* linkedFunctions */ new Vec<u32>(),
      /* evaluatedTexts */ new Vec<EvaluatedText>(),
      new Vec<ModuleObjectMention>(),
      /* mayStorePathOfMainModule */ false,
      /* storesWithModuleExports */ new Vec<u32>(),
      /* replacedMembers */ new Vec<BuiltinId>(),
      /* openedHolders */ new Vec<BuiltinId>(),
      /* replacesPromise */ false,
      /* namesAdded */ new Vec<[BuiltinId, u32]>(),
      new Vec<SpyCall>(),
      /* handsSpyOn */ false,
      /* handsMockOn */ false,
      /* resetsModules */ false,
      /* storesLoaderFunctions */ false,
      /* processReachesCodeOnItsPrototypes */ false,
      /* inspectsPrototypeChainOfProcess */ false,
      /* methodThatHandsOutGlobalObjectMayComeOut */ false,
      /* tablesOfLoadersWritten */ new Vec<u32>(),
      /* keysTakenOutOfModuleCache */ new Vec<KeyOfModuleCache>(),
      /* entriesDeletedFromModuleCache */ new Vec<u32>(),
      /* entriesStoredInModuleCache */ new Vec<u32>(),
      /* placesThatHandModuleCacheOn */ new Vec<u32>(),
      /* passedModuleCaches */ new Vec<u32>(),
      /* keysOfEntriesHandedOn */ new Vec<KeyOfModuleCache>(),
      /* losesSightOfModuleCache */ false,
      /* handsModuleCacheOn */ false,
      /* getsAtEntriesOfModuleCache */ false,
      /* membersRead */ new Vec<u32>(),
      /* escapedObjects */ new Vec<BuiltinId>(),
      /* readsByUnknownKey */ false,
      /* mayCallEvaluator */ false,
      /* globalObjectMayBeLookedThrough */ false,
      /* aliasesGlobalObject */ false,
      /* syntax */ runtimeUsesInternalBitFlagsDefault(),
      /* mayHandValuesToNatives */ false,
      /* roadsToNamespaces */ runtimeUses_1InternalBitFlagsDefault(),
      /* namespaceNamesRead */ new Vec<u32>(),
    );
  }
}

export const enum HooksOfInstanceof {
  OnWhatIsNoBuiltin,
  Nowhere,
  Everywhere,
}

export class FunctionsReadingThis implements Value {
  constructor(
    readonly found: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    public isAnyThisOfNobodyKnown: boolean,
  ) {}

  static default(): Pinned<FunctionsReadingThis> {
    return new FunctionsReadingThis(HashSet.default2(OfFnId), false);
  }
}

function canStandForBuiltin(kind: ExprKind): boolean {
  switch (kind.kind) {
    case ExprKindTag.Ident:
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call:
    case ExprKindTag.Await:
    case ExprKindTag.ImportMeta:
      return true;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma || kind.op === BinOp.And) return true;
      break;
  }
  return false;
}

function listsOrTrapsSymbols(id: BuiltinId): boolean {
  "use inline";
  const canonicalId2 = canonicalId(id);
  return (
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[0] ||
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[1] ||
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[2] ||
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[3] ||
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[4] ||
    canonicalId2 === ENTRIES_LEADING_TO_HOOK_OF_INSTANCEOF[5]
  );
}

function holdsWhatLeadsToHookOfInstanceof(id: BuiltinId): boolean {
  "use inline";
  const canonicalId2 = canonicalId(id);
  if (
    canonicalId2 === BuiltinId.GlobalThis ||
    canonicalId2 === BuiltinId.Symbol ||
    canonicalId2 === BuiltinId.Object ||
    canonicalId2 === BuiltinId.Reflect
  )
    return true;
  return false;
}

function sortedUnique<T>(list: Pinned<Vec<T>>, cmp: (builtinId: T, other: T) => int): Lasting<T[]> {
  sharedSortUnstable<T>(list.all(), cmp);
  list.dedup((x, y) => x === y);
  return list.all();
}

export function evaluatesText(id: BuiltinId): boolean {
  const evaluatesText2 = BUILTIN_FLAGS_EVALUATES_TEXT;
  return hasFlag(id, evaluatesText2) || hasFlag(canonicalId(id), evaluatesText2);
}

export function isOfLoader(id: BuiltinId): boolean {
  const id2 = canonicalId(id);
  const root = rootOf(id2);
  if (isUnknownModuleLoader(id2) || lookupEntry(root).module === RuntimeModule.NodeModule) return true;
  const rootCanonicalId = canonicalId(root);
  return (
    rootCanonicalId === BuiltinId.ModuleObject ||
    rootCanonicalId === BuiltinId.ModuleRequire ||
    rootCanonicalId === BuiltinId.ModuleRequireMain
  );
}

function reachesLoaderOfPaths(
  loaded: Lasting<BuiltinId[]>,
  called: Lasting<BuiltinId[]>,
  exposed: Lasting<BuiltinId[]>,
  platform: Platforms,
): boolean {
  const takesPaths = (id: BuiltinId): boolean => canonicalId(id) !== canonicalId(BuiltinId.ProcessGetBuiltinModule);
  const all: Lasting<Lasting<BuiltinId[]>[]> = [loaded, called, exposed];
  if (all.every(x => x.every(x => takesPaths(x)))) return true;
  const loaded2 = pinned(new Vec<BuiltinId>());
  for (const item of loaded) {
    if (!takesPaths(item)) continue;
    loaded2.push(item);
  }
  const called2 = pinned(new Vec<BuiltinId>());
  for (const item of called) {
    if (!takesPaths(item)) continue;
    called2.push(item);
  }
  const exposed2 = pinned(new Vec<BuiltinId>());
  for (const item of exposed) {
    if (!takesPaths(item)) continue;
    exposed2.push(item);
  }
  return reachesUnknownModuleLoader(loaded2.all(), called2.all(), exposed2.all(), platform);
}

export function run(
  input: Pinned<ResolveInput>,
  within: Lasting<[u32, u32][]> | null,
  facts: Pinned<FileFacts> | null,
): Pinned<ResolvedBuiltins> {
  const resolver = newResolver(input, within, facts);
  markUnevaluatedExprs(resolver);
  resolveCommonjsVariables(resolver);
  collectExportedSymbols(resolver);
  collectImportAliases(resolver);
  collectDeclaredAliases(resolver);
  resolveExprs(resolver);
  collectEvaluatedTexts(resolver);
  resolver.collectReplacedMembers();
  classifyMentions(resolver);
  resolver.collectNamesAdded();
  classifyStoresToExports(resolver);
  collectModuleObjectMentions(resolver);
  visitImplicitReferences(resolver);
  visitImportSites(resolver);
  if (input.isTextAsked || spellsNameThatEveryFileIsAskedFor(resolver)) collectWhatIsReachedWithoutAName(resolver);
  return finish(resolver);
}

function bindingOfDefinedRoot(input: Pinned<ResolveInput>, expression: ExprId): Binding {
  "use inline";
  if (input.hir.exprs[expression].kind.kind === ExprKindTag.Ident) return input.bound.binding(expression);
  return input.bound.runtime.bindingOfDefinedPath(expression);
}

function newResolver(input: Pinned<ResolveInput>, within: Lasting<[u32, u32][]> | null, facts: Pinned<FileFacts> | null): Resolver {
  const evaluated: [u32, u32] = within !== null && facts !== null ? facts.idsWithin(within) : [0, input.hir.exprs.length];
  const x = pinned(KnownSets.new(input.hir, input.bound, input.decisions, input.atoms));
  const x2 = ExprStates.new(evaluated);
  const x3 = CommonJsBuiltins.default();
  const list = input.hir.importedRequires;
  let mayHoldMadeRequire: boolean = (list !== null ? list.all() : []).length !== 0;
  if (!mayHoldMadeRequire) {
    const found = input.targets.targets.all().some(([, module]) => {
      if (module === null) return false;
      return module === RuntimeModule.NodeModule;
    });
    mayHoldMadeRequire = found;
  }
  const output = ResolverOutput.default();
  return new Resolver(
    input,
    /* states */ x2.moved(),
    facts,
    /* hasSeenDeclarations */ false,
    /* aliases */ HashMap.default2(OfSymbolId),
    /* exportedSymbols */ HashSet.default2(OfSymbolId),
    /* commonjs */ x3.moved(),
    /* exposesOwnModuleObject */ false,
    /* exposesOwnRequire */ false,
    /* storesToExports */ new Vec<u32>(),
    mayHoldMadeRequire,
    HooksOfInstanceof.OnWhatIsNoBuiltin,
    /* functionsReadingThis */ null,
    /* placesOfThis */ null,
    /* endsOfRows */ HashMap.default2(OfExprId),
    /* whoseThisIsBelow */ HashMap.default2(OfExprId),
    /* exposesSpyReceivers */ null,
    /* usesOfVariables */ null,
    /* valuesOfFunctions */ null,
    /* importedSpyImplementations */ null,
    output.moved(),
    within,
    /* namedOutside */ null,
    /* namesByVariable */ null,
    /* namesByText */ null,
    /* keptVariables */ HashMap.default2(OfU32AndBuiltinId),
    /* variablesAskedForNumbers */ HashMap.default2(OfSymbolIdAndU32),
    /* variablesThatMayBeUndefined */ HashMap.default2(OfSymbolId),
    /* variablesFollowedToSymbols */ HashMap.default2(OfSymbolIdAndBoolean),
    /* variablesLetOutOfSight */ null,
    /* knownSets */ x.moved(),
    evaluated,
    /* computed */ new Vec<u32>(),
    /* constructorReads */ new Vec<u32>(),
    /* calls */ new Vec<u32>(),
    /* writtenPatterns */ new Vec<u32>(),
    /* foundOrThis */ new Vec<u32>(),
    /* workStack */ new Vec<u32>(),
  );
}

export function knownSet(self: Resolver, expr: ExprId): Vec<Constant> {
  "use inline";
  return vecOf<Constant>(self.knownSets.of(expr).slice());
}

export function state(self: Resolver, expr: ExprId): ExprState {
  return self.states.get(expr);
}

function setState(self: Resolver, expr: ExprId, state: ExprState): void {
  switch (state.kind) {
    case ExprStateKind.Unresolved:
      self.states.setCode(expr, UNRESOLVED);
      return;
    case ExprStateKind.NotEvaluated:
      self.states.setCode(expr, NOT_EVALUATED);
      return;
    case ExprStateKind.Unvisited:
      self.states.setCode(expr, UNVISITED);
      return;
    case ExprStateKind.InProgress:
      self.states.setCode(expr, IN_PROGRESS);
      return;
    default:
      self.states.setFound(expr, state);
      return;
  }
}

export function isExported(self: Resolver, symbol: SymbolId): boolean {
  if (self.exportedSymbols.has(symbol)) return true;
  const facts = self.facts;
  if (facts !== null) {
    let finish: boolean = facts.symbolsExportedByName.has(symbol);
    if (!finish) {
      finish = self.hasSeenDeclarations;
      if (finish) {
        finish = facts.symbolsExportedWhereDeclared.find(symbol) !== null;
      }
    }
    return finish;
  }
  return false;
}

export function addDeclaredAliasesOfPart(self: Resolver, facts: Pinned<FileFacts>): void {
  self.hasSeenDeclarations = true;
  const ids = self.states.ids();
  const byInitializer = entriesWithin(facts.aliasesByInitializer.all(), ids);
  const within = self.within;
  const all: Lasting<[u32, u32][]> = within !== null ? within : [];
  for (const [, index] of byInitializer) {
    const [symbol, source] = facts.declaredAliases.room[index];
    self.aliases.findOrInsertWith(symbol, () => cloneAliasSource(source));
  }
  for (const part of all) {
    const within = entriesWithin(facts.aliasesByPosition.all(), part);
    for (const [, index] of within) {
      const [symbol, source] = facts.declaredAliases.room[index];
      self.aliases.findOrInsertWith(symbol, () => cloneAliasSource(source));
    }
  }
}

export function valueOf(self: Resolver, expr: ExprId): ResolvedValue | null {
  const exprState = state(self, fileInSkipTypeAssertions(self.input.hir, expr));
  if (exprState.kind === ExprStateKind.Builtin) return exprState.value;
  if (exprState.kind === ExprStateKind.Intrinsic && exprState.value.kind === IntrinsicKind.Builtin) {
    return ResolvedValue.object(new BuiltinPath(exprState.value.value, Mutability.AlwaysLocked));
  }
  return null;
}

/** `const steps = Symbol.iterator; list[steps]`: the value that a computed key is taken for, where it is a well-known symbol. The wire holds a read under a computed key there, and the engine */
export function symbolThatKeyIs(self: Resolver, key: ExprId): [ResolvedValue, WellKnownSymbol] | null {
  const value = valueOf(self, key);
  if (value === null) return null;
  const symbol2 = wellKnownSymbol(value.path.id);
  if (symbol2 === null) return null;
  const followed = pinned(new Vec<[u32, boolean]>(64));
  const isFound = leadsToSymbol(self, key, followed);
  if (followed.length > 1) {
    const answers = self.variablesFollowedToSymbols;
    for (const item of followed.all()) answers.insert(item, isFound);
  }
  return isFound ? [value, symbol2] : null;
}

function leadsToSymbol(self: Resolver, key: ExprId, followed: Pinned<Vec<[SymbolId, boolean]>>): boolean {
  const { hir, bound } = self.input;
  let isKeyItself: boolean = true;
  let current: ExprId = key;
  // Twice as far each time, the step at which the walk looks whether it came back to where it was.
  let marked: [SymbolId, boolean] | null = null;
  let nextMark: usize = 8;
  for (;;) {
    current = fileInSkipTypeAssertions(hir, current);
    const kind = hir.exprs[current].kind;
    let exprId: ExprId;
    matched: {
      let chain: Chain;
      switch (kind.kind) {
        case ExprKindTag.Dot:
          chain = kind.chain;
          break;
        case ExprKindTag.Index:
          chain = kind.chain;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            exprId = kind.right;
            break matched;
          }
          return true;
        case ExprKindTag.Ident: {
          const binding = bound.binding(current);
          if (binding.kind === BindingTag.Symbol) {
            const variable = binding.value;
            const isFilledOnce = bound.initialState(variable) === InitialState.Uninitialized;
            const mayBeReplaced = self.input.runsTests && isExported(self, variable);
            const place = isKeyItself;
            if (!isFilledOnce || mayBeReplaced || (marked !== null && marked[0] === variable && marked[1] === place)) return false;
            const known = self.variablesFollowedToSymbols.get([variable, place]);
            if (known !== null) return known;
            followed.push([variable, place]);
            if (followed.length === nextMark) {
              marked = [variable, place];
              nextMark *= 2;
            }
            const bindingInitializer = bound.bindingInitializer(hir, variable);
            if (bindingInitializer.kind === BindingInitializerKind.Expression) {
              exprId = bindingInitializer.value;
            } else if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
              const source = bindingInitializer.source;
              isKeyItself = false;
              exprId = source;
            } else {
              return false;
            }
          } else {
            return true;
          }
          break matched;
        }
        default:
          return true;
      }
      const isConstant = (): boolean => {
        const value = valueOf(self, current);
        return value !== null && value.path.mutability === Mutability.AlwaysLocked;
      };
      switch (chain) {
        case Chain.No:
          isKeyItself = false;
          break;
        default:
          if (isKeyItself && !isConstant()) return false;
          break;
      }
      const key = fileInMemberKey(hir, current);
      if (key !== null) {
        const object = key[0];
        exprId = object;
      } else {
        return false;
      }
    }
    current = exprId;
  }
}

export function heldValueOf(self: Resolver, expr: ExprId): ResolvedValue | null {
  const exprState = state(self, fileInSkipTypeAssertions(self.input.hir, expr));
  if (exprState.kind === ExprStateKind.Held) return exprState.value;
  return null;
}

export function isResolved(self: Resolver, expr: ExprId): boolean {
  "use inline";
  const exprState = state(self, expr);
  if (exprState.kind === ExprStateKind.Builtin || exprState.kind === ExprStateKind.Held || exprState.kind === ExprStateKind.Intrinsic)
    return true;
  return false;
}

function isUnvisited(self: Resolver, expr: ExprId): boolean {
  "use inline";
  return self.states.code(expr) === UNVISITED;
}

function resolverIsWithin(self: Resolver, position: u32): boolean {
  "use inline";
  const ranges = self.within;
  if (ranges === null) return true;
  if (ranges !== null && ranges.length === 1) {
    const range = ranges[0];
    return position >= range[0] && position < range[1];
  }
  const following = partitionPoint(ranges, 0, ranges.length, range => range[0] <= position);
  return following > 0 && position < ranges[following - 1][1];
}

/** Every expression of the file that is this name, whatever the name is bound to, in ascending order. */
export function placesThatWrite(self: Resolver, name: SemaAtom): Vec<ExprId> {
  const facts = self.facts;
  let names: Pinned<Vec<[u32, u32]>>;
  if (facts !== null) {
    makeOnce(facts.namesByTextAt, 0, () => pinned(listNamesByText(self.input.hir)));
    names = facts.namesByTextAt[0]!;
  } else {
    self.namesByText ??= listNamesByText(self.input.hir);
    names = self.namesByText!;
  }
  const all = entriesWithin(names.all(), [name, (name + 1) >>> 0]);
  const vec = pinned(new Vec<u32>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item[1]);
  return vec.moved();
}

export function isNamedOutside(self: Resolver, symbol: SymbolId): boolean {
  if (self.within === null) return false;
  const input = self.input;
  if (self.namedOutside === null) {
    const end = input.hir.exprs.length;
    const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    for (let value = 0; value < end; value++) {
      if (!(input.hir.exprs[value].kind.kind === ExprKindTag.Ident && !resolverIsWithin(self, input.hir.exprs[value].pos))) continue;
      const binding = input.bound.binding(value);
      const symbolId = binding.kind === BindingTag.Symbol ? binding.value : null;
      if (symbolId === null) continue;
      set.insert(symbolId);
    }
    self.namedOutside = set;
  }
  const namedOutside = self.namedOutside;
  return namedOutside.has(symbol);
}

function isEvaluated(self: Resolver, expr: ExprId): boolean {
  const input = self.input;
  const isUnevaluatedName = (): boolean => {
    return input.hir.exprs[expr].kind.kind === ExprKindTag.Ident && !input.bound.isEvaluatedIdent(expr);
  };
  const holds =
    resolverIsWithin(self, input.hir.exprs[expr].pos) &&
    !isUnevaluatedName() &&
    !input.decisions.isDeadExpr(expr) &&
    input.bound.parentOfExpr(expr).kind !== ParentKind.None;
  return holds;
}

function markUnevaluatedExprs(self: Resolver): void {
  const input = self.input;
  const list = input.bound.typeQueryOperands;
  const operands: Lasting<ExprId[]> = list !== null ? list.all() : [];
  const first = self.evaluated[0];
  let typeQueryOperands = subarray(
    operands,
    partitionPoint(operands, 0, operands.length, it => it < first),
  );
  let evaluated: [u32, u32] = [0, 0];
  self.computed.reserve(Math.max(self.evaluated[1] - self.evaluated[0], 0));
  const from = self.evaluated[0];
  const end = self.evaluated[1];
  for (let expr = from; expr < end; expr++) {
    while (typeQueryOperands.length >= 1) {
      const operand = typeQueryOperands[0];
      const rest = subarray(typeQueryOperands, 1);
      if (!(exprIdCmp(operand, expr) < 0)) break;
      typeQueryOperands = rest;
    }
    const isInTypeQuery = typeQueryOperands.length > 0 && typeQueryOperands[0] === expr;
    if (isInTypeQuery || !isEvaluated(self, expr)) {
      self.states.setCode(expr, NOT_EVALUATED);
      continue;
    }
    if (evaluated[0] >= evaluated[1]) evaluated = [expr, evaluated[1]];
    evaluated = [evaluated[0], (expr + 1) >>> 0];
    const kind = input.hir.exprs[expr].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) self.calls.push(expr);
    const decision = input.decisions.decision(expr);
    switch (decision.kind) {
      case DecisionKind.Unknown:
        if (canStandForBuiltin(kind) || (input.runsTests && kind.kind === ExprKindTag.Cond)) {
          self.computed.push(expr);
          let readsConstructor: boolean;
          if (kind.kind === ExprKindTag.Dot) {
            readsConstructor = kind.name === constructor;
          } else if (kind.kind === ExprKindTag.Index) {
            const key = fileInMemberKey(input.hir, expr);
            if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === constructor) readsConstructor = true;
            else readsConstructor = false;
          } else {
            readsConstructor = false;
          }
          if (readsConstructor) self.constructorReads.push(expr);
          continue;
        }
        break;
      case DecisionKind.Constant:
      case DecisionKind.Data:
      case DecisionKind.DeferredData:
        break;
      case DecisionKind.GlobalPath: {
        const path = decision.value;
        const state: ExprState =
          bindingOfDefinedRoot(input, expr).kind === BindingTag.Free ? resolveGlobalPath(self, path) : { kind: ExprStateKind.Unresolved };
        if (exprStateIsFound(state) || kind.kind === ExprKindTag.This) self.foundOrThis.push(expr);
        if (!exprStateIsFound(state)) noteNamesOfPath(self, path);
        setState(self, expr, state);
        continue;
      }
    }
    if (kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Super) self.foundOrThis.push(expr);
    self.states.setCode(expr, UNRESOLVED);
  }
  self.evaluated = evaluated;
}

export function evaluatedCalls(self: Resolver): Lasting<ExprId[]> {
  return self.calls.all();
}

/** A bit for each variable, set where it has an alias. */
function markAliases(self: Resolver): Vec<u64> {
  const marked = pinned(vecOf(filled(divCeil(self.input.bound.symbols.len(), 64), 0n)));
  const iterator: Pinned<Keys<SymbolId, AliasSource, AliasSource>> = new Keys<SymbolId, AliasSource, AliasSource>(
    self.aliases.iter<AliasSource, AliasSource>(),
  );
  for (let iteratorSymbol: SymbolId | null = iterator.next(); iteratorSymbol !== null; iteratorSymbol = iterator.next()) {
    marked.room[Math.trunc(iteratorSymbol / 64)] |= wrapU64(1n << u64(iteratorSymbol % 64));
  }
  return marked.moved();
}

function resolveExprs(self: Resolver): void {
  const { hir, bound } = self.input;
  // A part of a file has few expressions, and may have many variables around it.
  const aliases: Pinned<Vec<u64>> | null = self.within === null ? markAliases(self) : null;
  const isNameWithoutAlias = (expr: ExprId): boolean => {
    if (aliases === null) return false;
    if (hir.exprs[expr].kind.kind !== ExprKindTag.Ident) return false;
    const binding = bound.binding(expr);
    return binding.kind === BindingTag.Symbol && ((aliases.room[Math.trunc(binding.value / 64)] >> u64(binding.value % 64)) & 1n) === 0n;
  };
  const end = self.computed.length;
  for (let index = 0; index < end; index++) {
    const expr = self.computed.room[index];
    if (!isUnvisited(self, expr)) continue;
    if (isNameWithoutAlias(expr)) self.states.setCode(expr, UNRESOLVED);
    else resolve(self, expr);
  }
  sortPart(self.foundOrThis.room, 0, self.foundOrThis.length, (x, y) => exprIdCmp(x, y));
}

function resolve(self: Resolver, start: ExprId): void {
  let expr: ExprId = start;
  for (;;) {
    const step = takeStep(self, expr);
    if (step.kind === StepKind.Dependency) {
      const dependency = step.value;
      self.states.setCode(expr, IN_PROGRESS);
      self.workStack.push(expr);
      expr = dependency;
    } else {
      const state = step.value;
      if (exprStateIsFound(state)) self.foundOrThis.push(expr);
      setState(self, expr, state);
      const waiting: ExprId | null = self.workStack.length > 0 ? self.workStack.pop() : null;
      if (waiting !== null) expr = waiting;
      else return;
    }
  }
}

function takeStep(self: Resolver, expr: ExprId): Step {
  const kind = self.input.hir.exprs[expr].kind;
  if (kind.kind !== ExprKindTag.Ident) {
    const dependency = findUnvisitedDependency(self, expr);
    if (dependency !== null) return { kind: StepKind.Dependency, value: dependency };
    return { kind: StepKind.State, value: computeState(self, expr) };
  }
  const name = kind.value;
  const binding = self.input.bound.binding(expr);
  let symbol: SymbolId;
  switch (binding.kind) {
    case BindingTag.Symbol:
      symbol = binding.value;
      break;
    case BindingTag.Free:
      return { kind: StepKind.State, value: computeFreeNameState(self, expr, name) };
    case BindingTag.CommonJs: {
      const variable = binding.value;
      return { kind: StepKind.State, value: computeCommonjsState(self, expr, variable, name) };
    }
    case BindingTag.Arguments:
      return { kind: StepKind.State, value: { kind: ExprStateKind.Unresolved } };
  }
  const symbol2 = symbol;
  const aliasSource = self.aliases.get(symbol2);
  let initializer: ExprId | null;
  if (aliasSource !== null && aliasSource.kind === AliasSourceKind.Initializer) initializer = aliasSource.initializer;
  else if (aliasSource !== null && aliasSource.kind === AliasSourceKind.Known) initializer = null;
  else return { kind: StepKind.State, value: { kind: ExprStateKind.Unresolved } };
  const dependency = initializer !== null ? findUnvisited(self, initializer) : null;
  if (dependency !== null) return { kind: StepKind.Dependency, value: dependency };
  return { kind: StepKind.State, value: computeSymbolState(self, expr, symbol2) };
}

function findUnvisited(self: Resolver, operand: ExprId): ExprId | null {
  const operand2 = fileInSkipTypeAssertions(self.input.hir, operand);
  return isUnvisited(self, operand2) ? operand2 : null;
}

function asksWhoLoads(self: Resolver, test: ExprId): boolean {
  const hir = self.input.hir;
  for (;;) {
    const kind = hir.exprs[test].kind;
    let exprId: ExprId;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Or) {
            const left = kind.left;
            if (asksWhoLoads(self, kind.right)) {
              exprId = left;
              break matched;
            }
          }
          if (kind.op === BinOp.BitAnd) {
            exprId = kind.left;
            break matched;
          }
          break;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) {
            exprId = kind.operand;
            break matched;
          }
          break;
      }
      return isLoaderCheckStore(self, test);
    }
    test = exprId;
  }
}

function isLoaderCheckStore(self: Resolver, test: ExprId): boolean {
  const { hir, atoms } = self.input;
  const kind = hir.exprs[test].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op !== 255 && (kind.op as BinOp) === BinOp.Nullish) {
    const target = kind.target;
    const kind2 = hir.exprs[target].kind;
    if (kind2.kind === ExprKindTag.Ident) {
      const name = kind2.value;
      const bytes = atoms.bytes(name);
      if (isSame(bytes, LOADED_BY_WORKER) || isSame(bytes, LOADED_BELOW_VITEST) || isSame(bytes, GLOBALS_LEFT_ALONE)) return true;
    }
    return false;
  }
  return false;
}

function findUnvisitedDependency(self: Resolver, expr: ExprId): ExprId | null {
  const hir = self.input.hir;
  const key = fileInMemberKey(hir, expr);
  if (key !== null) {
    const [object, key2] = key;
    const unvisited = findUnvisited(self, object);
    if (unvisited !== null) return unvisited;
    const exprId = key2.kind === MemberKeyKind.Computed ? findUnvisited(self, key2.value) : null;
    return exprId;
  }
  const kind = hir.exprs[expr].kind;
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma || kind.op === BinOp.And) return findUnvisited(self, kind.right);
      break;
    case ExprKindTag.Call: {
      const call = kind.value;
      return findUnvisited(self, hir.calls[call].callee);
    }
    case ExprKindTag.Cond:
      return findUnvisited(self, fileInBranches(hir, kind.branches).no);
  }
  return null;
}

function computeState(self: Resolver, expr: ExprId): ExprState {
  const kind = self.input.hir.exprs[expr].kind;
  switch (kind.kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index: {
      const module = findModulePrintedAsRequire(self.input.hir, self.input.bound, expr);
      if (module !== null) return computeCommonjsState(self, module, CommonJsVariable.Require, require);
      return computeMemberState(self, expr);
    }
    case ExprKindTag.Call:
      return computeCallState(self, expr);
    case ExprKindTag.Await: {
      const promise = kind.value;
      return computeStateOfAwaitedImport(self, promise);
    }
    case ExprKindTag.ImportMeta:
      return computeImportMetaState(self);
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) {
        const resolvedValue = valueOf(self, kind.right);
        return exprStateOfValue(resolvedValue !== null ? resolvedValue.withSideEffects() : null);
      }
      if (kind.op === BinOp.And) {
        const right = kind.right;
        const value = valueOf(self, right) ?? heldValueOf(self, right);
        if (value !== null && canonicalId(value.path.id) === BuiltinId.ModuleObject) {
          return { kind: ExprStateKind.Held, value: value.withSideEffects() };
        }
        return { kind: ExprStateKind.Unresolved };
      }
      break;
    case ExprKindTag.Cond: {
      const { test, branches } = kind;
      if (asksWhoLoads(self, test)) {
        const ofRunner = fileInBranches(self.input.hir, branches).no;
        const value = valueOf(self, ofRunner) ?? heldValueOf(self, ofRunner);
        if (value !== null) return { kind: ExprStateKind.Held, value: value.withSideEffects() };
        return { kind: ExprStateKind.Unresolved };
      }
      break;
    }
  }
  return { kind: ExprStateKind.Unresolved };
}

function finish(self: Resolver): Pinned<ResolvedBuiltins> {
  const symbols = pinned(collectSymbolPaths(self));
  const namesInPatterns = pinned(collectPathsReadByPatterns(self));
  const mayCallUnnamedEvaluator = mayReadFunctionConstructor(self);
  const { input, output } = self;
  for (const symbol2 of symbols.all()) output.mentioned.push(symbol2[1].id);
  const mentioned = pinned(vecOf(sortedUnique(output.mentioned, builtinIdCmp)));
  const calledWithOtherTexts = pinned(vecOf(sortedUnique(output.calledWithOtherTexts, builtinIdCmp)));
  calledWithOtherTexts.retain(id => searchBy(mentioned.all(), x => builtinIdCmp(x, id)) instanceof ThrownUsize);
  const calledWithoutOtherCode = pinned(vecOf(sortedUnique(output.calledWithoutOtherCode, builtinIdCmp)));
  calledWithoutOtherCode.retain(
    id =>
      searchBy(mentioned.all(), x => builtinIdCmp(x, id)) instanceof ThrownUsize &&
      searchBy(calledWithOtherTexts.all(), x => builtinIdCmp(x, id)) instanceof ThrownUsize,
  );
  mentioned.add(calledWithOtherTexts.all());
  mentioned.add(calledWithoutOtherCode.all());
  const mentioned2 = sortedUnique(mentioned, builtinIdCmp);
  const exposed = sortedUnique(output.exposed, builtinIdCmp);
  const mentions = pinned(
    new Mentions(
      mentioned2,
      calledWithOtherTexts.all(),
      calledWithoutOtherCode.all(),
      exposed,
      output.linkedFunctions.all(),
      sortedUnique(output.membersRead, u32Cmp),
      sortedUnique(output.escapedObjects, builtinIdCmp),
      output.readsByUnknownKey,
      output.mayCallEvaluator,
      output.globalObjectMayBeLookedThrough,
      output.aliasesGlobalObject,
      output.syntax,
      output.mayHandValuesToNatives,
      output.roadsToNamespaces,
      sortedUnique(output.namespaceNamesRead, u32Cmp),
      output.called.all(),
      input.dialect === SourceDialect.Program,
      input.holdsLanguage,
    ),
  );
  const uses = RuntimeUses.ofMentions(mentions, input.platform);
  const leadsAlone = (id: BuiltinId): boolean => input.runsTests && !isOfLoader(id);
  const withoutWhatLeads = (list: Lasting<BuiltinId[]>): Pinned<Vec<BuiltinId>> => {
    const vec = pinned(new Vec<BuiltinId>());
    for (const item of list) {
      if (leadsAlone(item)) continue;
      vec.push(item);
    }
    return vec;
  };
  const called = withoutWhatLeads(output.called.all());
  const handedOn = withoutWhatLeads(exposed);
  const loadsUnknownModules =
    input.dialect === SourceDialect.Program &&
    reachesUnknownModuleLoader(output.loaded.all(), called.all(), handedOn.all(), input.platform);
  const handsOnLoaderOfPaths =
    loadsUnknownModules && reachesLoaderOfPaths(output.loaded.all(), called.all(), handedOn.all(), input.platform);
  const holdWhereHandedOn = (handedOn: Lasting<BuiltinId[]>): WhereMoreIsHandedOn => {
    const called = pinned(output.called.clone());
    const exposed2 = pinned(vecOf(exposed.slice()));
    for (const id of handedOn) exposeIn(called, exposed2, id);
    const exposed3 = sortedUnique(exposed2, builtinIdCmp);
    const mentions2 = pinned(
      new Mentions(
        mentions.mentioned,
        mentions.calledWithOtherTexts,
        mentions.calledWithoutOtherCode,
        exposed3,
        mentions.linkedFunctions,
        mentions.membersRead,
        mentions.escapedObjects,
        mentions.readsByUnknownKey,
        mentions.mayCallEvaluator,
        mentions.globalObjectMayBeLookedThrough,
        mentions.aliasesGlobalObject,
        mentions.syntax,
        mentions.mayHandValuesToNatives,
        mentions.roadsToNamespaces,
        mentions.namespaceNamesRead,
        called.all(),
        mentions.isOfProgram,
        mentions.holdsLanguage,
      ),
    );
    const uses = RuntimeUses.ofMentions(mentions2, input.platform);
    const called2 = withoutWhatLeads(called.all());
    const handedOn2 = withoutWhatLeads(exposed3);
    const loadsUnknownModules = reachesUnknownModuleLoader(output.loaded.all(), called2.all(), handedOn2.all(), input.platform);
    return new WhereMoreIsHandedOn(
      uses,
      loadsUnknownModules,
      loadsUnknownModules && reachesLoaderOfPaths(output.loaded.all(), called2.all(), handedOn2.all(), input.platform),
    );
  };
  const handedToHooks = output.handedToHooksOfInstanceof;
  const whereHooksOfInstanceofExist = handedToHooks.length !== 0 ? boxed(holdWhereHandedOn(handedToHooks.all())) : null;
  const namesAskedFor = output.namesAskedForThatAreNotListed;
  let whereTestsLayNamesAbove: Pinned<WhereTestsLayNamesAbove> | null;
  if (namesAskedFor.length !== 0) {
    const builtinIds = namesAskedFor.all();
    const vec = pinned(new Vec<BuiltinId>());
    vec.reserve(builtinIds.length);
    for (const builtinId of builtinIds) vec.push(builtinId[0]);
    const objects = sortedUnique(vec, builtinIdCmp);
    const [replacedMembers, openedHolders, storesLoaderFunctions]: [Pinned<Vec<BuiltinId>>, Pinned<Vec<BuiltinId>>, boolean] =
      findWhatOpensWhereHandedOn(objects);
    const held = holdWhereHandedOn(objects);
    const list = pinned(namesAskedFor.clone());
    const replacedMembers2 = sortedUnique(replacedMembers, builtinIdCmp);
    const openedHolders2 = sortedUnique(openedHolders, builtinIdCmp);
    whereTestsLayNamesAbove = new WhereTestsLayNamesAbove(
      /* namesAskedFor */ list.all(),
      held,
      replacedMembers2,
      openedHolders2,
      storesLoaderFunctions,
    );
  } else {
    whereTestsLayNamesAbove = null;
  }
  const importedReplacements = output.importedReplacements;
  let exposedReceivers: Gc<Ref<ExposedReceivers>> | null;
  if (importedReplacements.length !== 0) {
    const builtinIds = importedReplacements.all();
    const list = pinned(new Vec<BuiltinId>());
    list.reserve(builtinIds.length);
    for (const builtinId of builtinIds) list.push(builtinId[0]);
    const receivers = sortedUnique(list, builtinIdCmp);
    const [replacedMembers, openedHolders, storesLoaderFunctions]: [Pinned<Vec<BuiltinId>>, Pinned<Vec<BuiltinId>>, boolean] =
      findWhatOpensWhereHandedOn(receivers);
    const namesAskedForBuiltinIds = namesAskedFor.all();
    const handedToHooksBuiltinIds = handedToHooks.all();
    const handedOn = pinned(new Vec<BuiltinId>());
    handedOn.add(receivers);
    for (const namesAskedForBuiltinId of namesAskedForBuiltinIds) handedOn.push(namesAskedForBuiltinId[0]);
    handedOn.add(handedToHooksBuiltinIds);
    exposedReceivers = boxed(
      new ExposedReceivers(
        /* held */ holdWhereHandedOn(sortedUnique(handedOn, builtinIdCmp)),
        sortedUnique(replacedMembers, builtinIdCmp),
        sortedUnique(openedHolders, builtinIdCmp),
        storesLoaderFunctions,
      ),
    );
  } else {
    exposedReceivers = null;
  }
  const canListSymbolsOfObjects =
    input.dialect === SourceDialect.Program &&
    (input.runsTests ||
      output.readsNameLeadingToHookOfInstanceof ||
      mentioned2.some(x => listsOrTrapsSymbols(x)) ||
      exposed.some(x => holdsWhatLeadsToHookOfInstanceof(x)));
  const canComeByHookOfInstanceof =
    canListSymbolsOfObjects ||
    (input.dialect === SourceDialect.Program && (uses.letsInWhatNobodyNames || mentioned2.some(x => isEvaluator(canonicalId(x)))));
  // A proxy that the program lays above what stands above `process` answers every name, and needs to spell none.
  // Whatever is called, constructed or goes out of sight stands in this list, by whichever road; what is only asked about does not.
  let sourceEvaluatorEscapes = output.mentionsTextEvaluatorIndirectly;
  if (!sourceEvaluatorEscapes) {
    const builtinIds = output.called.all();
    const handedToHooksBuiltinIds = handedToHooks.all();
    let found: boolean = false;
    outer: {
      for (const builtinId of builtinIds) {
        if (evaluatesText(builtinId)) {
          found = true;
          break outer;
        }
      }
      for (const handedToHooksBuiltinId of handedToHooksBuiltinIds) {
        if (evaluatesText(handedToHooksBuiltinId)) {
          found = true;
          break outer;
        }
      }
    }
    sourceEvaluatorEscapes = found;
  }
  let mayMakeProxy = input.dialect === SourceDialect.Program;
  if (mayMakeProxy) {
    const builtinIds = output.called.all();
    const handedToHooksBuiltinIds = handedToHooks.all();
    let found: boolean = false;
    outer: {
      for (const builtinId of builtinIds) {
        if (rootOf(builtinId) === BuiltinId.Proxy) {
          found = true;
          break outer;
        }
      }
      for (const handedToHooksBuiltinId of handedToHooksBuiltinIds) {
        if (rootOf(handedToHooksBuiltinId) === BuiltinId.Proxy) {
          found = true;
          break outer;
        }
      }
    }
    mayMakeProxy = found;
  }
  const reachesModuleCache = input.dialect === SourceDialect.Program && output.getsAtEntriesOfModuleCache;
  const namesPlugin2 = mentioned2.some(x => canonicalId(x) === BuiltinId.BunPlugin || aotBuiltinTableResetsModules(x));
  const exprs = pinned(new Vec<[u32, Resolved]>());
  const exprBits = pinned(vecOf(filled(divCeil(input.hir.exprs.length, 64), 0n)));
  const exprsWithSideEffects = pinned(new Vec<u32>());
  for (const expr of self.foundOrThis.all()) {
    const exprState = self.states.get(expr);
    let resolved: Resolved;
    switch (exprState.kind) {
      case ExprStateKind.Builtin:
        if (exprState.value.kind === HolderKind.Object) {
          const path = exprState.value.path;
          if (exprState.value.hasSideEffects) exprsWithSideEffects.push(expr);
          resolved = { kind: ResolvedKind.Builtin, value: path };
          break;
        }
        if (exprState.value.kind === HolderKind.ModuleNamespace) continue;
        unreachable();
      case ExprStateKind.DynamicGlobal: {
        const path = exprState.value;
        resolved = { kind: ResolvedKind.DynamicGlobal, value: path };
        break;
      }
      case ExprStateKind.Intrinsic: {
        const intrinsic = exprState.value;
        resolved = { kind: ResolvedKind.Intrinsic, value: intrinsic };
        break;
      }
      case ExprStateKind.Unvisited:
      case ExprStateKind.InProgress:
      case ExprStateKind.NotEvaluated:
      case ExprStateKind.Held:
      case ExprStateKind.Unresolved:
        continue;
    }
    exprs.push([expr, resolved]);
    exprBits.room[Math.trunc(expr / 64)] |= wrapU64(1n << u64(expr % 64));
  }
  sharedSortByKey(output.spyCalls.all(), spy => spy.call, u32Cmp);
  const mayStorePathOfMainModule = output.mayStorePathOfMainModule;
  const exposesGlobalObject = exposed.includes(BuiltinId.GlobalThis);
  const replacedMembers = sortedUnique(output.replacedMembers, builtinIdCmp);
  const openedHolders = sortedUnique(output.openedHolders, builtinIdCmp);
  const { handsSpyOn, handsMockOn, resetsModules: resetsModules2, storesLoaderFunctions } = output;
  const processReachesCodeOnItsPrototypes = output.processReachesCodeOnItsPrototypes || mayMakeProxy;
  const { inspectsPrototypeChainOfProcess, methodThatHandsOutGlobalObjectMayComeOut } = output;
  const losesSightOfModuleCache = output.losesSightOfModuleCache || namesPlugin2;
  const handsModuleCacheOn = output.handsModuleCacheOn;
  return new ResolvedBuiltins(
    exprs.all(),
    exprBits.all(),
    exprsWithSideEffects.all(),
    symbols.all(),
    namesInPatterns.all(),
    output.evaluatedTexts.all(),
    output.moduleObjectMentions.all(),
    mayStorePathOfMainModule,
    exposesGlobalObject,
    output.storesWithModuleExports.all(),
    replacedMembers,
    openedHolders,
    output.replacesPromise,
    output.namesAdded.all(),
    output.spyCalls.all(),
    handsSpyOn,
    handsMockOn,
    resetsModules2,
    storesLoaderFunctions,
    processReachesCodeOnItsPrototypes,
    inspectsPrototypeChainOfProcess,
    methodThatHandsOutGlobalObjectMayComeOut,
    output.tablesOfLoadersWritten.all(),
    /* unlocked */ null,
    mentioned2,
    sourceEvaluatorEscapes,
    mayCallUnnamedEvaluator,
    exposed,
    uses.moved(),
    loadsUnknownModules,
    handsOnLoaderOfPaths,
    whereHooksOfInstanceofExist,
    /* hooksOfInstanceofMayExist */ null,
    whereTestsLayNamesAbove,
    /* testsLayNamesAbove */ null,
    output.importedReplacements.all(),
    exposedReceivers,
    /* areReceiversExposed */ null,
    canComeByHookOfInstanceof,
    output.keysTakenOutOfModuleCache.all(),
    output.entriesDeletedFromModuleCache.all(),
    output.entriesStoredInModuleCache.all(),
    output.placesThatHandModuleCacheOn.all(),
    output.passedModuleCaches.all(),
    output.keysOfEntriesHandedOn.all(),
    losesSightOfModuleCache,
    handsModuleCacheOn,
    namesPlugin2,
    reachesModuleCache,
  );
}
