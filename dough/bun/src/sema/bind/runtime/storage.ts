"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, int, u64 } from "dough";
import { parts2Cmp, u32Cmp } from "../../../common/answers.ts";
import type { SemaAtom } from "../../atom.ts";
import { type MetadataReference, metadataReferenceCmp } from "../decorator-metadata.ts";
import { type Decl, SCOPE_ID_NONE, type ScopeId, type SymbolId, declCmp } from "../index.ts";
import {
  type AnnexBFunction,
  type Binding,
  type BindingKind,
  type BindingStability,
  type CodeUnit,
  type CommonJsVariable,
  type EarlyRedeclaration,
  type EvalScope,
  type FunctionFlags,
  type ImplicitReference,
  ImplicitReferenceKindTag,
  type ParameterVarCopy,
  type PrivateName,
  type PrivateNameId,
  type StoreKind,
  type SymbolStore,
} from "../runtime.ts";
import { findEntry } from "./queries.ts";
import {
  type ClassId,
  type ExportSpecId,
  type ExprId,
  type ImportEqualsId,
  type MemberId,
  type PatId,
  type StmtId,
  copyToArena,
  exprIdCmp,
  fewToArena,
} from "../../hir.ts";
import { NodeDataKind } from "../../node.ts";
import { sharedSortByKey } from "../../util.ts";

function implicitReferenceOrderCmp(self: ImplicitReferenceOrder, other: ImplicitReferenceOrder): int {
  if (self.kind === ImplicitReferenceOrderKind.Jsx && other.kind === ImplicitReferenceOrderKind.Jsx) {
    const { element: self0, isFragment: self1 } = self;
    const { element: arg10, isFragment: arg11 } = other;
    const cmp = exprIdCmp(self0, arg10);
    if (cmp === 0) return bitOf(self1) - bitOf(arg11);
    return cmp;
  }
  if (self.kind === ImplicitReferenceOrderKind.DecoratorMetadata && other.kind === ImplicitReferenceOrderKind.DecoratorMetadata) {
    const self0 = self.value;
    const arg10 = other.value;
    return metadataReferenceCmp(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

const enum ImplicitReferenceOrderKind {
  Jsx,
  DecoratorMetadata,
}
type ImplicitReferenceOrder =
  | { readonly kind: ImplicitReferenceOrderKind.Jsx; readonly element: ExprId; readonly isFragment: boolean }
  | { readonly kind: ImplicitReferenceOrderKind.DecoratorMetadata; readonly value: MetadataReference };

function implicitReferenceOrder(reference: ImplicitReference): ImplicitReferenceOrder {
  const kind = reference.kind;
  let isFragment: boolean;
  switch (kind.kind) {
    case ImplicitReferenceKindTag.JsxFactory:
    case ImplicitReferenceKindTag.DefinedPath:
      isFragment = false;
      break;
    case ImplicitReferenceKindTag.JsxFragment:
      isFragment = true;
      break;
    case ImplicitReferenceKindTag.DecoratorMetadata: {
      const recorded = kind.value;
      return { kind: ImplicitReferenceOrderKind.DecoratorMetadata, value: recorded };
    }
  }
  const node = reference.node;
  if (node.kind !== NodeDataKind.Expr) unreachable();
  const element = node.value;
  return { kind: ImplicitReferenceOrderKind.Jsx, element, isFragment };
}

function sortByKey<T, K>(list: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  "use inline";
  if (list.length > 1) sortSeveralByKey(list, key, cmp);
}

function sortByKey2<T>(list: Lasting<T[]>, key: (a: T) => [u32, u32]): void {
  "use inline";
  if (list.length > 1) sortSeveralByKey2(list, key);
}

function sortByKey_U32U32Fn(list: Lasting<u32[]>, key: (a: u32) => u32): void {
  "use inline";
  if (list.length > 1) sortSeveralByKey_U32U32Fn(list, key);
}

function sortSeveralByKey<T, K>(list: Lasting<T[]>, key: (a: T) => K, cmp: (self: K, other: K) => int): void {
  "use noinline";
  if (!allFrom(1, list.length, i => cmp(key(list[i - 1]), key(list[i])) <= 0)) sharedSortByKey(list, key, cmp);
}

function sortSeveralByKey2<T>(list: Lasting<T[]>, key: (a: T) => [u32, u32]): void {
  "use noinline";
  if (
    !allFrom(1, list.length, i => {
      const pair = key(list[i - 1]);
      const key2 = key(list[i]);
      return (u32Cmp(pair[0], key2[0]) || u32Cmp(pair[1], key2[1])) <= 0;
    })
  ) {
    sharedSortByKey(list, key, (self: [u32, u32], other: [u32, u32]): int => parts2Cmp<u32, u32>(self, other, u32Cmp, u32Cmp));
  }
}

function sortSeveralByKey_U32U32Fn(list: Lasting<u32[]>, key: (a: u32) => u32): void {
  "use noinline";
  if (
    !allFrom(1, list.length, i => {
      return orderOf(key(list[i - 1]), key(list[i])) <= 0;
    })
  ) {
    sharedSortByKey(list, key, u32Cmp);
  }
}

function arenaFewFromGrowable<T>(list: Pinned<Vec<T>>): Pinned<Vec<T>> | null {
  "use inline";
  if (list.length === 0) return null;
  return fewToArena(list);
}

class BindingStabilitiesInGrowable implements Value {
  constructor(
    readonly stabilities: Inline<Pinned<Vec<BindingStability>>>,
    readonly initializers: Inline<Pinned<Vec<Decl | null>>>,
  ) {}

  moved(): BindingStabilitiesInGrowable {
    return new BindingStabilitiesInGrowable(this.stabilities.moved(), this.initializers.moved());
  }

  static default(): BindingStabilitiesInGrowable {
    "use inline";
    return new BindingStabilitiesInGrowable(new Vec<BindingStability>(), new Vec<Decl | null>());
  }

  intoArena(this: Pinned<BindingStabilitiesInGrowable>): BindingStabilitiesInInArena {
    "use inline";
    return new BindingStabilitiesInInArena(copyToArena(this.stabilities), copyToArena(this.initializers));
  }
}

class BindingStabilitiesInInArena implements Value {
  constructor(
    public stabilities: Lasting<BindingStability[]>,
    public initializers: Lasting<(Decl | null)[]>,
  ) {}
}

class PrivateNamesInGrowable implements Value {
  constructor(
    readonly references: Inline<Pinned<Vec<[ExprId, PrivateNameId]>>>,
    readonly members: Inline<Pinned<Vec<[MemberId, PrivateNameId]>>>,
    readonly names: Inline<Pinned<Vec<PrivateName>>>,
  ) {}

  moved(): PrivateNamesInGrowable {
    return new PrivateNamesInGrowable(this.references.moved(), this.members.moved(), this.names.moved());
  }

  static default(): PrivateNamesInGrowable {
    "use inline";
    return new PrivateNamesInGrowable(new Vec<[u32, u32]>(), new Vec<[u32, u32]>(), new Vec<PrivateName>());
  }

  sort(this: Pinned<PrivateNamesInGrowable>): void {
    sortByKey(this.references.all(), entry => entry[0], u32Cmp);
    sortByKey(this.members.all(), (entry): MemberId => entry[0], u32Cmp);
    sortByKey2(this.names.all(), (name: PrivateName): [ClassId, MemberId] => [name.class_, name.firstMember]);
  }

  intoArena(this: Pinned<PrivateNamesInGrowable>): PrivateNamesInInArena {
    "use inline";
    return new PrivateNamesInInArena(
      arenaFewFromGrowable(this.references),
      arenaFewFromGrowable(this.members),
      arenaFewFromGrowable(this.names),
    );
  }
}

class PrivateNamesInInArena implements Value {
  constructor(
    public references: Pinned<Vec<[ExprId, PrivateNameId]>> | null,
    public members: Pinned<Vec<[MemberId, PrivateNameId]>> | null,
    public names: Pinned<Vec<PrivateName>> | null,
  ) {}
}

export class RuntimeDeclarationsInGrowable implements Value {
  constructor(
    public goalIndependentRedeclarationCount: u32,
    readonly declaredSymbols: Inline<Pinned<Vec<[Decl, SymbolId]>>>,
    readonly innerClassSymbols: Inline<Pinned<Vec<[ClassId, SymbolId]>>>,
    readonly ownBindingsOfDecoratedClasses: Inline<Pinned<Vec<[SymbolId, SymbolId]>>>,
    readonly containerParameters: Inline<Pinned<Vec<[ScopeId, SymbolId]>>>,
    readonly namesTakenFromImports: Inline<Pinned<Vec<[SymbolId, SymbolId]>>>,
    readonly exportedValues: Inline<Pinned<Vec<[SymbolId, SymbolId]>>>,
    readonly ownScopes: Inline<Pinned<Vec<[StmtId, ScopeId]>>>,
    readonly annexBFunctions: Inline<Pinned<Vec<AnnexBFunction>>>,
    readonly parameterVarCopies: Inline<Pinned<Vec<ParameterVarCopy>>>,
    readonly importDefaultSymbols: Inline<Pinned<Vec<SymbolId>>>,
    readonly importNamespaceSymbols: Inline<Pinned<Vec<SymbolId>>>,
    readonly importSpecSymbols: Inline<Pinned<Vec<SymbolId>>>,
    readonly importEqualsSymbols: Inline<Pinned<Vec<SymbolId>>>,
    readonly symbolScopes: Inline<Pinned<Vec<ScopeId>>>,
    readonly scopeUnits: Inline<Pinned<Vec<CodeUnit>>>,
    readonly valuelessSymbols: Inline<Pinned<Vec<u64>>>,
    readonly boundWithoutExport: Inline<Pinned<Vec<u64>>>,
    readonly bindingKinds: Inline<Pinned<Vec<BindingKind>>>,
    readonly earlyRedeclarations: Inline<Pinned<Vec<EarlyRedeclaration>>>,
    readonly parametersWithFunctionOfBody: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): RuntimeDeclarationsInGrowable {
    return new RuntimeDeclarationsInGrowable(
      this.goalIndependentRedeclarationCount,
      this.declaredSymbols.moved(),
      this.innerClassSymbols.moved(),
      this.ownBindingsOfDecoratedClasses.moved(),
      this.containerParameters.moved(),
      this.namesTakenFromImports.moved(),
      this.exportedValues.moved(),
      this.ownScopes.moved(),
      this.annexBFunctions.moved(),
      this.parameterVarCopies.moved(),
      this.importDefaultSymbols.moved(),
      this.importNamespaceSymbols.moved(),
      this.importSpecSymbols.moved(),
      this.importEqualsSymbols.moved(),
      this.symbolScopes.moved(),
      this.scopeUnits.moved(),
      this.valuelessSymbols.moved(),
      this.boundWithoutExport.moved(),
      this.bindingKinds.moved(),
      this.earlyRedeclarations.moved(),
      this.parametersWithFunctionOfBody.moved(),
    );
  }

  createdScope(this: Pinned<RuntimeDeclarationsInGrowable>, stmt: StmtId): ScopeId {
    return findEntry<StmtId, ScopeId>(this.ownScopes.all(), stmt, u32Cmp) ?? SCOPE_ID_NONE;
  }

  static default(): RuntimeDeclarationsInGrowable {
    "use inline";
    return new RuntimeDeclarationsInGrowable(
      /* goalIndependentRedeclarationCount */ 0,
      /* declaredSymbols */ new Vec<[Decl, u32]>(),
      /* innerClassSymbols */ new Vec<[u32, u32]>(),
      /* ownBindingsOfDecoratedClasses */ new Vec<[u32, u32]>(),
      /* containerParameters */ new Vec<[u32, u32]>(),
      /* namesTakenFromImports */ new Vec<[u32, u32]>(),
      /* exportedValues */ new Vec<[u32, u32]>(),
      /* ownScopes */ new Vec<[u32, u32]>(),
      /* annexBFunctions */ new Vec<AnnexBFunction>(),
      /* parameterVarCopies */ new Vec<ParameterVarCopy>(),
      /* importDefaultSymbols */ new Vec<u32>(),
      /* importNamespaceSymbols */ new Vec<u32>(),
      /* importSpecSymbols */ new Vec<u32>(),
      /* importEqualsSymbols */ new Vec<u32>(),
      /* symbolScopes */ new Vec<u32>(),
      /* scopeUnits */ new Vec<CodeUnit>(),
      /* valuelessSymbols */ new Vec<u64>(),
      /* boundWithoutExport */ new Vec<u64>(),
      /* bindingKinds */ new Vec<BindingKind>(),
      /* earlyRedeclarations */ new Vec<EarlyRedeclaration>(),
      /* parametersWithFunctionOfBody */ new Vec<u64>(),
    );
  }

  sort(this: Pinned<RuntimeDeclarationsInGrowable>): void {
    sortByKey(this.declaredSymbols.all(), entry => entry[0], declCmp);
    sortByKey(this.innerClassSymbols.all(), entry => entry[0], u32Cmp);
    sortByKey(this.ownBindingsOfDecoratedClasses.all(), entry => entry[0], u32Cmp);
    sortByKey(this.containerParameters.all(), entry => entry[0], u32Cmp);
    sortByKey(this.namesTakenFromImports.all(), entry => entry[0], u32Cmp);
    sortByKey(this.exportedValues.all(), entry => entry[0], u32Cmp);
    sortByKey(this.ownScopes.all(), entry => entry[0], u32Cmp);
    sortByKey(this.annexBFunctions.all(), entry => entry.function_, u32Cmp);
    sortByKey(this.parameterVarCopies.all(), entry => entry.function_, u32Cmp);
  }

  intoArena(this: Pinned<RuntimeDeclarationsInGrowable>): RuntimeDeclarationsInInArena {
    return new RuntimeDeclarationsInInArena(
      this.goalIndependentRedeclarationCount,
      arenaFewFromGrowable(pinned(this.declaredSymbols.moved())),
      arenaFewFromGrowable(pinned(this.innerClassSymbols.moved())),
      arenaFewFromGrowable(pinned(this.ownBindingsOfDecoratedClasses.moved())),
      arenaFewFromGrowable(pinned(this.containerParameters.moved())),
      arenaFewFromGrowable(pinned(this.namesTakenFromImports.moved())),
      arenaFewFromGrowable(pinned(this.exportedValues.moved())),
      copyToArena(this.ownScopes.moved()),
      arenaFewFromGrowable(pinned(this.annexBFunctions.moved())),
      arenaFewFromGrowable(pinned(this.parameterVarCopies.moved())),
      copyToArena(this.importDefaultSymbols.moved()),
      copyToArena(this.importNamespaceSymbols.moved()),
      copyToArena(this.importSpecSymbols.moved()),
      arenaFewFromGrowable(pinned(this.importEqualsSymbols.moved())),
      copyToArena(this.symbolScopes.moved()),
      copyToArena(this.scopeUnits.moved()),
      copyToArena(this.valuelessSymbols.moved()),
      arenaFewFromGrowable(pinned(this.boundWithoutExport.moved())),
      copyToArena(this.bindingKinds.moved()),
      arenaFewFromGrowable(pinned(this.earlyRedeclarations.moved())),
      arenaFewFromGrowable(pinned(this.parametersWithFunctionOfBody.moved())),
    );
  }
}

class RuntimeDeclarationsInInArena implements Value {
  constructor(
    public goalIndependentRedeclarationCount: u32,
    public declaredSymbols: Pinned<Vec<[Decl, SymbolId]>> | null,
    readonly innerClassSymbols: Pinned<Vec<[ClassId, SymbolId]>> | null,
    readonly ownBindingsOfDecoratedClasses: Pinned<Vec<[SymbolId, SymbolId]>> | null,
    readonly containerParameters: Pinned<Vec<[ScopeId, SymbolId]>> | null,
    readonly namesTakenFromImports: Pinned<Vec<[SymbolId, SymbolId]>> | null,
    public exportedValues: Pinned<Vec<[SymbolId, SymbolId]>> | null,
    public ownScopes: Lasting<[StmtId, ScopeId][]>,
    readonly annexBFunctions: Pinned<Vec<AnnexBFunction>> | null,
    readonly parameterVarCopies: Pinned<Vec<ParameterVarCopy>> | null,
    public importDefaultSymbols: Lasting<SymbolId[]>,
    public importNamespaceSymbols: Lasting<SymbolId[]>,
    public importSpecSymbols: Lasting<SymbolId[]>,
    public importEqualsSymbols: Pinned<Vec<SymbolId>> | null,
    public symbolScopes: Lasting<ScopeId[]>,
    public scopeUnits: Lasting<CodeUnit[]>,
    public valuelessSymbols: Lasting<u64[]>,
    public boundWithoutExport: Pinned<Vec<u64>> | null,
    public bindingKinds: Lasting<BindingKind[]>,
    public earlyRedeclarations: Pinned<Vec<EarlyRedeclaration>> | null,
    readonly parametersWithFunctionOfBody: Pinned<Vec<u64>> | null,
  ) {}
}

export class RuntimeReferencesInGrowable implements Value {
  constructor(
    readonly identBindings: Inline<Pinned<Vec<[ExprId, Binding]>>>,
    readonly initializedBindings: Inline<Pinned<Vec<[PatId, Binding]>>>,
    readonly exportedBindings: Inline<Pinned<Vec<[ExportSpecId, Binding]>>>,
    readonly entityRootBindings: Inline<Pinned<Vec<[ImportEqualsId, Binding]>>>,
    readonly redeclaredCommonjsVariables: Inline<Pinned<Vec<[SymbolId, CommonJsVariable]>>>,
    readonly unboundNameStores: Inline<Pinned<Vec<[ExprId, StoreKind]>>>,
    readonly dynamicIdentLookups: Inline<Pinned<Vec<[ExprId, ScopeId]>>>,
    readonly dynamicDeclaratorLookups: Inline<Pinned<Vec<[PatId, ScopeId]>>>,
    readonly evalScopes: Inline<Pinned<Vec<[ExprId, EvalScope]>>>,
    readonly jumpTargets: Inline<Pinned<Vec<[StmtId, StmtId]>>>,
    readonly stores: Inline<Pinned<Vec<SymbolStore>>>,
    readonly implicitReferences: Inline<Pinned<Vec<ImplicitReference>>>,
    readonly identBindingRuns: Inline<Pinned<Vec<u32>>>,
    readonly evaluatedIdents: Inline<Pinned<Vec<u64>>>,
    readonly evalVisibleSymbols: Inline<Pinned<Vec<u64>>>,
    readonly identsBehindEvalVariables: Inline<Pinned<Vec<u64>>>,
    readonly storeTargets: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): RuntimeReferencesInGrowable {
    return new RuntimeReferencesInGrowable(
      this.identBindings.moved(),
      this.initializedBindings.moved(),
      this.exportedBindings.moved(),
      this.entityRootBindings.moved(),
      this.redeclaredCommonjsVariables.moved(),
      this.unboundNameStores.moved(),
      this.dynamicIdentLookups.moved(),
      this.dynamicDeclaratorLookups.moved(),
      this.evalScopes.moved(),
      this.jumpTargets.moved(),
      this.stores.moved(),
      this.implicitReferences.moved(),
      this.identBindingRuns.moved(),
      this.evaluatedIdents.moved(),
      this.evalVisibleSymbols.moved(),
      this.identsBehindEvalVariables.moved(),
      this.storeTargets.moved(),
    );
  }

  become(this: Pinned<RuntimeReferencesInGrowable>, other: RuntimeReferencesInGrowable): void {
    this.identBindings.become(other.identBindings);
    this.initializedBindings.become(other.initializedBindings);
    this.exportedBindings.become(other.exportedBindings);
    this.entityRootBindings.become(other.entityRootBindings);
    this.redeclaredCommonjsVariables.become(other.redeclaredCommonjsVariables);
    this.unboundNameStores.become(other.unboundNameStores);
    this.dynamicIdentLookups.become(other.dynamicIdentLookups);
    this.dynamicDeclaratorLookups.become(other.dynamicDeclaratorLookups);
    this.evalScopes.become(other.evalScopes);
    this.jumpTargets.become(other.jumpTargets);
    this.stores.become(other.stores);
    this.implicitReferences.become(other.implicitReferences);
    this.identBindingRuns.become(other.identBindingRuns);
    this.evaluatedIdents.become(other.evaluatedIdents);
    this.evalVisibleSymbols.become(other.evalVisibleSymbols);
    this.identsBehindEvalVariables.become(other.identsBehindEvalVariables);
    this.storeTargets.become(other.storeTargets);
  }

  static default(): RuntimeReferencesInGrowable {
    "use inline";
    return new RuntimeReferencesInGrowable(
      /* identBindings */ new Vec<[u32, Binding]>(),
      /* initializedBindings */ new Vec<[u32, Binding]>(),
      /* exportedBindings */ new Vec<[u32, Binding]>(),
      /* entityRootBindings */ new Vec<[u32, Binding]>(),
      /* redeclaredCommonjsVariables */ new Vec<[u32, CommonJsVariable]>(),
      /* unboundNameStores */ new Vec<[u32, StoreKind]>(),
      /* dynamicIdentLookups */ new Vec<[u32, u32]>(),
      /* dynamicDeclaratorLookups */ new Vec<[u32, u32]>(),
      /* evalScopes */ new Vec<[u32, EvalScope]>(),
      /* jumpTargets */ new Vec<[u32, u32]>(),
      /* stores */ new Vec<SymbolStore>(),
      /* implicitReferences */ new Vec<ImplicitReference>(),
      /* identBindingRuns */ new Vec<u32>(),
      /* evaluatedIdents */ new Vec<u64>(),
      /* evalVisibleSymbols */ new Vec<u64>(),
      /* identsBehindEvalVariables */ new Vec<u64>(),
      /* storeTargets */ new Vec<u64>(),
    );
  }

  sort(this: Pinned<RuntimeReferencesInGrowable>): void {
    sortByKey(this.identBindings.all(), entry => entry[0], u32Cmp);
    sortByKey(this.initializedBindings.all(), entry => entry[0], u32Cmp);
    sortByKey(this.exportedBindings.all(), entry => entry[0], u32Cmp);
    sortByKey(this.entityRootBindings.all(), entry => entry[0], u32Cmp);
    sortByKey(this.redeclaredCommonjsVariables.all(), entry => entry[0], u32Cmp);
    sortByKey(this.unboundNameStores.all(), (entry): ExprId => entry[0], u32Cmp);
    sortByKey(this.dynamicIdentLookups.all(), (entry: [ExprId, ScopeId]): ExprId => entry[0], u32Cmp);
    sortByKey(this.dynamicDeclaratorLookups.all(), (entry: [PatId, ScopeId]): PatId => entry[0], u32Cmp);
    sortByKey(this.evalScopes.all(), (entry: [ExprId, EvalScope]): ExprId => entry[0], u32Cmp);
    sortByKey(this.jumpTargets.all(), (entry: [StmtId, StmtId]): StmtId => entry[0], u32Cmp);
    sortByKey2(this.stores.all(), (store: SymbolStore): [SymbolId, ExprId] => [store.symbol, store.target]);
    sortByKey(this.implicitReferences.all(), implicitReferenceOrder, implicitReferenceOrderCmp);
  }

  intoArena(this: Pinned<RuntimeReferencesInGrowable>): RuntimeReferencesInInArena {
    return new RuntimeReferencesInInArena(
      copyToArena(this.identBindings.moved()),
      arenaFewFromGrowable(pinned(this.initializedBindings.moved())),
      arenaFewFromGrowable(pinned(this.exportedBindings.moved())),
      arenaFewFromGrowable(pinned(this.entityRootBindings.moved())),
      arenaFewFromGrowable(pinned(this.redeclaredCommonjsVariables.moved())),
      arenaFewFromGrowable(pinned(this.unboundNameStores.moved())),
      arenaFewFromGrowable(pinned(this.dynamicIdentLookups.moved())),
      arenaFewFromGrowable(pinned(this.dynamicDeclaratorLookups.moved())),
      arenaFewFromGrowable(pinned(this.evalScopes.moved())),
      arenaFewFromGrowable(pinned(this.jumpTargets.moved())),
      copyToArena(this.stores.moved()),
      arenaFewFromGrowable(pinned(this.implicitReferences.moved())),
      copyToArena(this.identBindingRuns.moved()),
      copyToArena(this.evaluatedIdents.moved()),
      copyToArena(this.evalVisibleSymbols.moved()),
      copyToArena(this.identsBehindEvalVariables.moved()),
      copyToArena(this.storeTargets.moved()),
    );
  }
}

class RuntimeReferencesInInArena implements Value {
  constructor(
    public identBindings: Lasting<[ExprId, Binding][]>,
    public initializedBindings: Pinned<Vec<[PatId, Binding]>> | null,
    public exportedBindings: Pinned<Vec<[ExportSpecId, Binding]>> | null,
    public entityRootBindings: Pinned<Vec<[ImportEqualsId, Binding]>> | null,
    public redeclaredCommonjsVariables: Pinned<Vec<[SymbolId, CommonJsVariable]>> | null,
    public unboundNameStores: Pinned<Vec<[ExprId, StoreKind]>> | null,
    public dynamicIdentLookups: Pinned<Vec<[ExprId, ScopeId]>> | null,
    public dynamicDeclaratorLookups: Pinned<Vec<[PatId, ScopeId]>> | null,
    public evalScopes: Pinned<Vec<[ExprId, EvalScope]>> | null,
    public jumpTargets: Pinned<Vec<[StmtId, StmtId]>> | null,
    public stores: Lasting<SymbolStore[]>,
    public implicitReferences: Pinned<Vec<ImplicitReference>> | null,
    public identBindingRuns: Lasting<u32[]>,
    public evaluatedIdents: Lasting<u64[]>,
    public evalVisibleSymbols: Lasting<u64[]>,
    public identsBehindEvalVariables: Lasting<u64[]>,
    public storeTargets: Lasting<u64[]>,
  ) {}
}

export class RuntimeTablesInGrowable implements Value {
  readonly mayRequireGetMembersAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get mayRequireGetMembers(): boolean | null {
    return this.mayRequireGetMembersAt[0];
  }

  set mayRequireGetMembers(x: boolean | null) {
    this.mayRequireGetMembersAt[0] = x;
  }

  readonly letsMadeRequiresOutOfSightAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get letsMadeRequiresOutOfSight(): boolean | null {
    return this.letsMadeRequiresOutOfSightAt[0];
  }

  set letsMadeRequiresOutOfSight(x: boolean | null) {
    this.letsMadeRequiresOutOfSightAt[0] = x;
  }

  readonly redeclaredOwnRequireAt: Inline<Lasting<(u32 | null | undefined)[]>, 1>;

  get redeclaredOwnRequire(): SymbolId | null | undefined {
    return this.redeclaredOwnRequireAt[0];
  }

  set redeclaredOwnRequire(x: SymbolId | null | undefined) {
    this.redeclaredOwnRequireAt[0] = x;
  }

  constructor(
    public isModule: boolean,
    public areAllScopesStrict: boolean,
    public dependsOnSloppyMode: boolean,
    public fileUsesArguments: boolean,
    public importMetaMayBeModified: boolean,
    public writesImportMetaPath: boolean,
    public mayNameOwnRequire: boolean,
    public mayNameOwnPath: boolean,
    mayRequireGetMembers: boolean | null,
    letsMadeRequiresOutOfSight: boolean | null,
    redeclaredOwnRequire: SymbolId | null | undefined,
    public hoistsTopLevelVariables: boolean,
    public jsxPaths: [SemaAtom | null, SemaAtom | null],
    public firstAppendedSymbol: u32,
    public appendedSymbolEnd: u32,
    readonly declarations: Inline<Pinned<RuntimeDeclarationsInGrowable>>,
    readonly references: Inline<Pinned<RuntimeReferencesInGrowable>>,
    readonly privateNames: Inline<Pinned<PrivateNamesInGrowable>>,
    readonly stability: Inline<Pinned<BindingStabilitiesInGrowable>>,
    readonly fieldInitializerScopes: Inline<Pinned<Vec<[MemberId, ScopeId]>>>,
    readonly earlyErrorRedeclarations: Inline<Pinned<Vec<u32>>>,
    readonly strictScopes: Inline<Pinned<Vec<u64>>>,
    readonly variablesStoredByFunctionsOfBlocks: Inline<Pinned<Vec<u64>>>,
    readonly functionFlags: Inline<Pinned<Vec<FunctionFlags>>>,
  ) {
    this.mayRequireGetMembersAt = [mayRequireGetMembers];
    this.letsMadeRequiresOutOfSightAt = [letsMadeRequiresOutOfSight];
    this.redeclaredOwnRequireAt = [redeclaredOwnRequire];
  }

  static default(): RuntimeTablesInGrowable {
    return new RuntimeTablesInGrowable(
      /* isModule */ false,
      /* areAllScopesStrict */ false,
      /* dependsOnSloppyMode */ false,
      /* fileUsesArguments */ false,
      /* importMetaMayBeModified */ false,
      /* writesImportMetaPath */ false,
      /* mayNameOwnRequire */ false,
      /* mayNameOwnPath */ false,
      /* mayRequireGetMembers */ null,
      /* letsMadeRequiresOutOfSight */ null,
      /* redeclaredOwnRequire */ undefined,
      /* hoistsTopLevelVariables */ false,
      /* jsxPaths */ [null, null],
      /* firstAppendedSymbol */ 0,
      /* appendedSymbolEnd */ 0,
      RuntimeDeclarationsInGrowable.default(),
      RuntimeReferencesInGrowable.default(),
      PrivateNamesInGrowable.default(),
      /* stability */ BindingStabilitiesInGrowable.default(),
      /* fieldInitializerScopes */ new Vec<[u32, u32]>(),
      /* earlyErrorRedeclarations */ new Vec<u32>(),
      /* strictScopes */ new Vec<u64>(),
      /* variablesStoredByFunctionsOfBlocks */ new Vec<u64>(),
      new Vec<u16>(),
    );
  }

  sort(this: Pinned<RuntimeTablesInGrowable>): void {
    this.declarations.sort();
    this.references.sort();
    this.privateNames.sort();
    sortByKey(this.fieldInitializerScopes.all(), (entry: [MemberId, ScopeId]): MemberId => entry[0], u32Cmp);
    sortByKey_U32U32Fn(this.earlyErrorRedeclarations.all(), (given: u32): u32 => given);
  }

  intoArena(this: Pinned<RuntimeTablesInGrowable>): RuntimeTablesInInArena {
    return new RuntimeTablesInInArena(
      this.isModule,
      this.areAllScopesStrict,
      this.dependsOnSloppyMode,
      this.fileUsesArguments,
      this.importMetaMayBeModified,
      this.writesImportMetaPath,
      this.mayNameOwnRequire,
      this.mayNameOwnPath,
      this.mayRequireGetMembersAt[0],
      this.letsMadeRequiresOutOfSightAt[0],
      this.redeclaredOwnRequireAt[0],
      this.hoistsTopLevelVariables,
      this.jsxPaths,
      this.firstAppendedSymbol,
      this.appendedSymbolEnd,
      this.declarations.moved().intoArena(),
      this.references.moved().intoArena(),
      this.privateNames.moved().intoArena(),
      this.stability.moved().intoArena(),
      arenaFewFromGrowable(pinned(this.fieldInitializerScopes.moved())),
      arenaFewFromGrowable(pinned(this.earlyErrorRedeclarations.moved())),
      copyToArena(this.strictScopes.moved()),
      copyToArena(this.variablesStoredByFunctionsOfBlocks.moved()),
      copyToArena(this.functionFlags.moved()),
    );
  }
}

export class RuntimeTablesInInArena implements Value {
  readonly mayRequireGetMembersAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get mayRequireGetMembers(): boolean | null {
    return this.mayRequireGetMembersAt[0];
  }

  set mayRequireGetMembers(x: boolean | null) {
    this.mayRequireGetMembersAt[0] = x;
  }

  readonly letsMadeRequiresOutOfSightAt: Inline<Lasting<(boolean | null)[]>, 1>;

  get letsMadeRequiresOutOfSight(): boolean | null {
    return this.letsMadeRequiresOutOfSightAt[0];
  }

  set letsMadeRequiresOutOfSight(x: boolean | null) {
    this.letsMadeRequiresOutOfSightAt[0] = x;
  }

  readonly redeclaredOwnRequireAt: Inline<Lasting<(u32 | null | undefined)[]>, 1>;

  get redeclaredOwnRequire(): SymbolId | null | undefined {
    return this.redeclaredOwnRequireAt[0];
  }

  set redeclaredOwnRequire(x: SymbolId | null | undefined) {
    this.redeclaredOwnRequireAt[0] = x;
  }

  constructor(
    public isModule: boolean,
    public areAllScopesStrict: boolean,
    public dependsOnSloppyMode: boolean,
    public fileUsesArguments: boolean,
    public importMetaMayBeModified: boolean,
    public writesImportMetaPath: boolean,
    public mayNameOwnRequire: boolean,
    public mayNameOwnPath: boolean,
    mayRequireGetMembers: boolean | null,
    letsMadeRequiresOutOfSight: boolean | null,
    redeclaredOwnRequire: SymbolId | null | undefined,
    public hoistsTopLevelVariables: boolean,
    public jsxPaths: [SemaAtom | null, SemaAtom | null],
    public firstAppendedSymbol: u32,
    public appendedSymbolEnd: u32,
    readonly declarations: Inline<Pinned<RuntimeDeclarationsInInArena>>,
    readonly references: Inline<Pinned<RuntimeReferencesInInArena>>,
    readonly privateNames: Inline<Pinned<PrivateNamesInInArena>>,
    readonly stability: Inline<Pinned<BindingStabilitiesInInArena>>,
    public fieldInitializerScopes: Pinned<Vec<[MemberId, ScopeId]>> | null,
    readonly earlyErrorRedeclarations: Pinned<Vec<u32>> | null,
    public strictScopes: Lasting<u64[]>,
    readonly variablesStoredByFunctionsOfBlocks: Lasting<u64[]>,
    public functionFlags: Lasting<FunctionFlags[]>,
  ) {
    this.mayRequireGetMembersAt = [mayRequireGetMembers];
    this.letsMadeRequiresOutOfSightAt = [letsMadeRequiresOutOfSight];
    this.redeclaredOwnRequireAt = [redeclaredOwnRequire];
  }
}
