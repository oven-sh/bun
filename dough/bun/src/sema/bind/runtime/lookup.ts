"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, filled, searchBy } from "../../../../rust/vec.ts";
import { int, u64, wrapU64 } from "dough";
import { u32Cmp } from "../../../common/answers.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { type Intern, KNOWN_arguments, KNOWN_default, type SemaAtom } from "../../atom.ts";
import {
  type BoundInGrowable,
  type Decl,
  GrowingDeclsKind,
  SCOPE_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_ONLY,
  SYM_FLAGS_MODULE_MEMBER,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VARIABLE,
  type Scope,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymbolId,
  bitOfNestedName,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
} from "../index.ts";
import { type Binding, BindingTag, CodeUnitKind, CommonJsVariable, commonJsVariableName } from "../runtime.ts";
import { hasBit } from "./bits.ts";
import { DeclarationKind, declarationKind } from "./declaration-kinds.ts";
import type { RuntimeScopes } from "./declarations.ts";
import type { DynamicScopes } from "./direct-evals.ts";
import { isBlockBinding } from "./namespace-exports.ts";
import { findSymbol, isAmongParameters } from "./queries.ts";
import { type FnId, FnKind, GlobalCode, fileInIsInKnownEvaluation, globalCodeIsScript } from "../../hir.ts";
import { ModuleFormat } from "../../module-format.ts";
import { findMarkedFormat } from "../../module-format/decide.ts";
import type { FileInInArena } from "../../node.ts";

export const COMMONJS_VARIABLES: [CommonJsVariable, CommonJsVariable, CommonJsVariable, CommonJsVariable, CommonJsVariable] = [
  CommonJsVariable.Module,
  CommonJsVariable.Exports,
  CommonJsVariable.Require,
  CommonJsVariable.Filename,
  CommonJsVariable.Dirname,
];

export class Lookup implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: BoundInGrowable,
    readonly scopes: Pinned<RuntimeScopes>,
    readonly atoms: Intern,
    readonly dynamic: Pinned<DynamicScopes>,
    readonly globalCode: Pinned<Vec<[FnId, GlobalCode]>>,
  ) {}

  findBinding(start: ScopeId, name: SemaAtom): Binding {
    return this.find(start, name, 0xffffffff).binding;
  }

  find(start: ScopeId, name: SemaAtom, pos: u32): Found {
    const from: ScopeKind = { kind: ScopeKindTag.Block };
    let at: ScopeId = start;
    let fromScopeKind: ScopeKind = from;
    let dynamicScope: ScopeId = SCOPE_ID_NONE;
    let inner: ScopeId = SCOPE_ID_NONE;
    const isEvaluated = pos !== 0xffffffff && fileInIsInKnownEvaluation(this.hir, pos);
    const dynamic = this.dynamic;
    const hasEvalScopes = dynamic.scopes.length !== 0 || dynamic.parameterEvalScopes.length !== 0;
    const mayBeAppended = mayHoldName(this.scopes.appendedNames.all(), name);
    if (
      !hasEvalScopes &&
      this.globalCode.length === 0 &&
      !mayBeAppended &&
      name !== KNOWN_arguments &&
      !mayHoldName(this.bound.nestedNames.all(), name)
    ) {
      while (scopeIdIsSome(at)) {
        const scope = this.bound.scopes.room[at];
        if (symbolIdIsSome(scope.symbol) || scopeIdIsNone(scope.parent)) break;
        if (scope.kind.kind === ScopeKindTag.With && scopeIdIsNone(dynamicScope)) dynamicScope = at;
        fromScopeKind = scope.kind;
        inner = at;
        at = scope.kind.kind === ScopeKindTag.ClassDecorators ? this.bound.runtimeParentScope(this.hir, at) : scope.parent;
      }
    }
    while (scopeIdIsSome(at)) {
      const scope = this.bound.scopes.room[at];
      if (scope.kind.kind === ScopeKindTag.With && scopeIdIsNone(dynamicScope)) dynamicScope = at;
      const binding = this.findInScope(at, scope, fromScopeKind, name, mayBeAppended);
      const binding2: Binding | null = binding !== null && (!isEvaluated || this.findContainer(binding) === null) ? binding : null;
      if (binding2 !== null) return new Found(binding2, /* scope */ at, /* enteredFrom */ fromScopeKind, dynamicScope);
      if (
        hasEvalScopes &&
        scopeIdIsNone(dynamicScope) &&
        this.hasVisibleEvalVariables(at, fromScopeKind, pos) &&
        this.dynamic.mayDeclare(this.atoms, at, name)
      ) {
        dynamicScope = fromScopeKind.kind === ScopeKindTag.Param ? inner : at;
      }
      fromScopeKind = scope.kind;
      if (this.globalCodeOf(scope.kind) !== null) break;
      inner = at;
      at = scope.kind.kind === ScopeKindTag.ClassDecorators ? this.bound.runtimeParentScope(this.hir, at) : scope.parent;
    }
    return new Found({ kind: BindingTag.Free }, SCOPE_ID_NONE, /* enteredFrom */ fromScopeKind, dynamicScope);
  }

  globalCodeOf(scope: ScopeKind): GlobalCode | null {
    if (scope.kind !== ScopeKindTag.Fn) return null;
    const function_ = scope.value;
    const found = searchBy(this.globalCode.all(), x => {
      return orderOf(x[0], function_);
    });
    const result = found instanceof ThrownUsize ? null : found;
    return result !== null ? this.globalCode.room[result][1] : null;
  }

  findContainer(binding: Binding): SymbolId | null {
    if (binding.kind !== BindingTag.Symbol) return null;
    const symbol = binding.value;
    const parent = symbolIdSome(this.bound.symbols.room[symbol].parent);
    return parent !== null && parent !== this.bound.fileSymbol ? parent : null;
  }

  findWithInside(start: ScopeId, body: ScopeId): ScopeId {
    let at: ScopeId = start;
    while (scopeIdIsSome(at) && at !== body) {
      if (this.bound.scopes.room[at].kind.kind === ScopeKindTag.With) return at;
      at = this.bound.runtimeParentScope(this.hir, at);
    }
    return SCOPE_ID_NONE;
  }

  hasVisibleEvalVariables(at: ScopeId, from: ScopeKind, pos: u32): boolean {
    if (hasBit(this.dynamic.parameterEvalScopes.all(), at)) return true;
    if (!(hasBit(this.dynamic.scopes.all(), at) && !this.dynamic.isInOnlyEval(this.hir, at, pos))) return false;
    const kind = this.bound.scopes.room[at].kind;
    return !(kind.kind === ScopeKindTag.Fn && isAmongParameters(this.hir, kind.value, from, pos));
  }

  isBehindEvalVariables(found: Found, name: SemaAtom, pos: u32): boolean {
    if (!hasBit(this.dynamic.scopes.all(), found.scope) || !this.dynamic.mayDeclare(this.atoms, found.scope, name)) return false;
    const kind = this.bound.scopes.room[found.scope].kind;
    if (kind.kind !== ScopeKindTag.Fn) return false;
    const function_ = kind.value;
    return this.bound.isOutsideBodyVariables(found.binding) && !isAmongParameters(this.hir, function_, found.enteredFrom, pos);
  }

  findInScope(at: ScopeId, scope: Scope, from: ScopeKind, name: SemaAtom, mayBeAppended: boolean): Binding | null {
    const bound = this.bound;
    const local = bound.findInTable(scope.locals, name);
    if (local !== null) {
      const binding = this.localBinding(scope.kind, from, name, local);
      if (binding !== null) {
        const isOfScript = this.globalCodeOf(scope.kind) === GlobalCode.Script;
        if (isOfScript && isGlobalOfScript(this.hir, this.bound, local)) return { kind: BindingTag.Free };
        return binding;
      }
    }
    if (mayBeAppended && isAppendedVisible(from)) {
      const x = this.scopes.appendedBindings.lookUp([at, name]);
      if (x !== undefined) {
        const appended = x[0];
        return { kind: BindingTag.Symbol, value: appended };
      }
    }
    const member = this.findExportedMember(at, scope, name);
    if (member !== null) return { kind: BindingTag.Symbol, value: member };
    const kind = scope.kind;
    if (kind.kind === ScopeKindTag.Enum) {
      const it = kind.value;
      const list = this.hir.enums;
      if ((list !== null ? list.all() : [])[it].name === name) {
        const parameter = findSymbol(bound.runtime.tables!.declarations.containerParameters.all(), at, u32Cmp);
        if (parameter !== null) return { kind: BindingTag.Symbol, value: parameter };
      }
    }
    if (name === KNOWN_arguments) {
      const binding = this.findArgumentsObject(scope.kind);
      if (binding !== null) return binding;
    }
    if (scope.kind.kind !== ScopeKindTag.File) return null;
    let variable: CommonJsVariable | null = null;
    for (const item of [
      COMMONJS_VARIABLES[0],
      COMMONJS_VARIABLES[1],
      COMMONJS_VARIABLES[2],
      COMMONJS_VARIABLES[3],
      COMMONJS_VARIABLES[4],
    ] as const) {
      if (commonJsVariableName(item) === name) {
        variable = item;
        break;
      }
    }
    if (variable === null) return null;
    const isWrittenModule = findMarkedFormat(cowDeref_U8s(this.hir.text)) === ModuleFormat.Esm;
    return !isWrittenModule ? { kind: BindingTag.CommonJs, value: variable } : null;
  }

  localBinding(kind: ScopeKind, from: ScopeKind, name: SemaAtom, local: SymbolId): Binding | null {
    const bound = this.bound;
    const flags = bound.symbols.room[local].flags;
    const isFromParameters = from.kind === ScopeKindTag.Param;
    const isClassTypeParameter =
      (flags & SYM_FLAGS_TYPE_PARAMETER) !== 0 && (kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface);
    if (!this.scopes.isScopeBinding(bound, local) || isClassTypeParameter || (isFromParameters && (flags & SYM_FLAGS_PARAMETER) === 0))
      return null;
    const isOfBlock = kind.kind === ScopeKindTag.Module && isBlockBinding(bound, kind, local);
    const symbol = isOfBlock ? local : bound.exportedValue(local);
    if (!isFromParameters && name === KNOWN_arguments && this.isVar(local)) {
      const arguments_ = this.findArgumentsObject(kind);
      if (arguments_ !== null && arguments_.kind === BindingTag.Arguments) return arguments_;
    }
    if (isFromParameters || kind.kind !== ScopeKindTag.Fn) return { kind: BindingTag.Symbol, value: symbol };
    const variable = findSymbol(this.scopes.bodyVariables.all(), symbol, u32Cmp);
    return { kind: BindingTag.Symbol, value: variable ?? symbol };
  }

  isVar(local: SymbolId): boolean {
    const decls2 = this.bound.symbols.room[local].decls;
    let decls: Lasting<Decl[]>;
    switch (decls2.kind) {
      case GrowingDeclsKind.None:
        decls = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls2.value;
        decls = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls = decls2.value.all();
        break;
    }
    return decls.every(x => {
      const kind = declarationKind(this.hir, this.bound, x);
      return (
        kind === DeclarationKind.NoBinding ||
        kind === DeclarationKind.ImplicitBlockFunction ||
        kind === DeclarationKind.BlockScopedRequire ||
        kind === DeclarationKind.Var
      );
    });
  }

  findExportedMember(at: ScopeId, scope: Scope, name: SemaAtom): SymbolId | null {
    const bound = this.bound;
    if (symbolIdIsNone(scope.symbol) || name === KNOWN_default) return null;
    const member = bound.findInTable(bound.symbols.room[scope.symbol].exports, name);
    if (member === null) return null;
    const flags = bound.symbols.room[member].flags;
    const visibleFlags =
      scope.kind.kind === ScopeKindTag.Enum ? SYM_FLAGS_ENUM_MEMBER : ((SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS) & SYM_FLAGS_MODULE_MEMBER) >>> 0;
    const isVariableOfNamespace = scope.kind.kind === ScopeKindTag.Module && (flags & SYM_FLAGS_VARIABLE) !== 0;
    const hasValue = !hasBit(bound.runtime.tables!.declarations.valuelessSymbols.all(), member);
    const isVisible =
      (hasValue || isVariableOfNamespace) &&
      !((flags & SYM_FLAGS_EXPORT_ONLY) !== 0 && bound.isExternalModule(this.hir, at)) &&
      !(scope.kind.kind === ScopeKindTag.File && bound.commonjsIndicator !== null) &&
      (flags & visibleFlags) !== 0;
    return isVisible ? member : null;
  }

  findArgumentsObject(kind: ScopeKind): Binding | null {
    switch (kind.kind) {
      case ScopeKindTag.Fn: {
        const globalCode = this.globalCodeOf(kind);
        if (globalCode !== null && globalCodeIsScript(globalCode)) return { kind: BindingTag.Free };
        const f = kind.value;
        if (this.bound.hasArguments(this.hir, f)) return { kind: BindingTag.Arguments, value: { kind: CodeUnitKind.Function, value: f } };
        const f2 = kind.value;
        if (this.hir.fns[f2].kind === FnKind.StaticBlock) return { kind: BindingTag.Free };
        break;
      }
      case ScopeKindTag.File:
        return { kind: BindingTag.Arguments, value: { kind: CodeUnitKind.File } };
      case ScopeKindTag.FieldInitializer:
        return { kind: BindingTag.Free };
    }
    return null;
  }
}

export class Found implements Value {
  constructor(
    readonly binding: Binding,
    readonly scope: ScopeId,
    readonly enteredFrom: ScopeKind,
    readonly dynamicScope: ScopeId,
  ) {}
}

export class RecentLookups implements Value {
  constructor(
    public isPositionIgnored: boolean,
    readonly entries: Lasting<([ScopeId, SemaAtom, Found] | null)[]>,
  ) {}

  static new(lookup: Lookup): RecentLookups {
    const dynamic = lookup.dynamic;
    const list = lookup.hir.knownEvaluations;
    return new RecentLookups(
      (list !== null ? list.all() : []).length === 0 && dynamic.scopes.length === 0 && dynamic.parameterEvalScopes.length === 0,
      filled(256, null),
    );
  }

  find(this: Pinned<RecentLookups>, lookup: Lookup, start: ScopeId, name: SemaAtom, pos: u32): Found {
    if (!this.isPositionIgnored) return lookup.find(start, name, pos);
    const key: u64 = wrapU64(u64(start) << 32n) | u64(name);
    const at = int(wrapU64(key * 0x9e3779b97f4a7c15n) >> 56n);
    const entry = this.entries[at];
    if (entry !== null) {
      const [scope, foundName, found] = entry;
      if (scope === start && foundName === name) return found;
    }
    const found = lookup.find(start, name, pos);
    this.entries[at] = [start, name, found];
    return found;
  }
}

/** `local` is declared at the top of a script. */
export function isGlobalOfScript(hir: Pinned<FileInInArena>, bound: BoundInGrowable, local: SymbolId): boolean {
  const decls = bound.symbols.room[local].decls;
  let decls2: Lasting<Decl[]>;
  switch (decls.kind) {
    case GrowingDeclsKind.None:
      decls2 = [];
      break;
    case GrowingDeclsKind.One: {
      const decl = decls.value;
      decls2 = [decl];
      break;
    }
    case GrowingDeclsKind.Many:
      decls2 = decls.value.all();
      break;
  }
  return decls2.some(x => {
    const kind = declarationKind(hir, bound, x);
    return kind === DeclarationKind.Var || kind === DeclarationKind.TopLevelFunction;
  });
}

export function isAppendedVisible(from: ScopeKind): boolean {
  return from.kind !== ScopeKindTag.Param;
}

function mayHoldName(names: Lasting<u64[]>, name: SemaAtom): boolean {
  "use inline";
  if (names.length === 0) return false;
  const [word, bit] = bitOfNestedName(names.length, name);
  return (names[word] & bit) !== 0n;
}
