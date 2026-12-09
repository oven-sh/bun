"use on demand";
"use among threads";
import { bytesOf, isText } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom } from "../../../rust/lists.ts";
import { Vec, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { subarray } from "dough";
import type { ResolvedBuiltins } from "../builtins/resolve.ts";
import { Mutability } from "../builtins/table/entries.ts";
import { type Reference, ReferenceKind, findByKey } from "../known-helpers.ts";
import { type CanonicalFunction, CanonicalInput, type OuterName, OuterNameKind, canonicalFunction } from "./canonical.ts";
import { Shape, shapeHelper, shapeReplacesItself } from "./published.ts";
import { Quiet, isAbsentFromObjectPrototype, isGlobalName, isInStatementOfFile, plainMember } from "./quiet.ts";
import { Table, type TableEntry, signatureOf } from "./table.ts";
import { parsedSource } from "../load/sources.ts";
import { BuiltinId, type BuiltinName } from "../../codegen/aot-builtin-ids.ts";
import {
  MemberLookupKind,
  findName,
  global,
  isLocked,
  lookupEntry,
  member as aotBuiltinTableMember,
} from "../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../common/answers.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { type Interner, KNOWN_default, type SemaAtom } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  ParentKind,
  type SymbolId,
  equalsParent,
  symbolIdCmp,
  symbolIdSome,
} from "../../sema/bind/index.ts";
import {
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  CommonJsVariable,
  StoreKindTag,
  type SymbolStore,
  equalsBinding,
} from "../../sema/bind/runtime.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { DecisionKind, type Decisions } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FnBodyKind,
  type FnId,
  OfFnId,
  type StmtId,
  StmtKindTag,
  exportSpecIdFrom,
  exprIdIsNone,
  fileInBranches,
  stmtIdFrom,
} from "../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../sema/hir/expr-flags.ts";
import { ModuleFormat } from "../../sema/module-format.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

export const enum KnownReferenceKind {
  Helper,
  Global,
  Loaded,
  Holder,
}
export type KnownReference =
  | { readonly kind: KnownReferenceKind.Helper; readonly symbol: SymbolId; readonly isInitializedFirst: boolean }
  | {
      readonly kind: KnownReferenceKind.Global;
      readonly symbol: SymbolId;
      readonly builtin: BuiltinId;
      readonly isInitializedFirst: boolean;
    }
  | { readonly kind: KnownReferenceKind.Loaded }
  | { readonly kind: KnownReferenceKind.Holder; readonly symbol: SymbolId };

export class KnownFunction implements Value {
  constructor(
    readonly shape: Shape,
    public functions: Lasting<FnId[]>,
    readonly references: Lasting<KnownReference[]>,
    public reliesOnFacts: boolean,
  ) {}

  clone(this: Pinned<KnownFunction>): KnownFunction {
    return new KnownFunction(this.shape, this.functions.slice(), this.references.slice(), this.reliesOnFacts);
  }
}

export class HeldFunction implements Value {
  constructor(
    readonly definition: FnId,
    readonly closure: FnId,
  ) {}
}

export const enum Certainty {
  MayHoldOtherValues,
  OnceInitialized,
  Always,
}

export class BindingValues implements Value {
  constructor(
    readonly functions: Inline<Pinned<Vec<HeldFunction>>>,
    public certainty: Certainty,
    public holdsFromTheStart: boolean,
    public definedBy: StmtId | null,
  ) {}

  clone(this: Pinned<BindingValues>): BindingValues {
    return new BindingValues(this.functions.clone(), this.certainty, this.holdsFromTheStart, this.definedBy);
  }

  static default(): Pinned<BindingValues> {
    "use inline";
    return new BindingValues(
      /* functions */ new Vec<HeldFunction>(64),
      Certainty.MayHoldOtherValues,
      /* holdsFromTheStart */ false,
      /* definedBy */ null,
    );
  }
}

export class FileHelpers implements Value {
  constructor(
    public functions: Lasting<[FnId, Pinned<KnownFunction>][]>,
    public bindings: Lasting<[SymbolId, Pinned<BindingValues>][]>,
    readonly headAllowsReadsOfOpenGlobals: boolean,
  ) {}

  static default(): Pinned<FileHelpers> {
    return new FileHelpers([], [], false);
  }

  function(this: Pinned<FileHelpers>, function_: FnId): Pinned<KnownFunction> | null {
    return findByKey<FnId, Pinned<KnownFunction>>(this.functions, function_);
  }

  binding(this: Pinned<FileHelpers>, symbol: SymbolId): Pinned<BindingValues> | null {
    return findByKey<SymbolId, Pinned<BindingValues>>(this.bindings, symbol);
  }

  leaveReplaceableVariables(this: Pinned<FileHelpers>, isReplaceable: (a: SymbolId) => boolean): void {
    const all = this.bindings;
    for (let i = 0; i < all.length; i++) {
      const values = all[i][1];
      if (isReplaceable(all[i][0])) {
        values.certainty = Certainty.MayHoldOtherValues;
        values.holdsFromTheStart = false;
      }
    }
    const left = pinned(new Vec<u32>(64));
    for (;;) {
      const count = left.length;
      const functions = this.functions;
      for (let i = 0; i < functions.length; i++) {
        const known = functions[i][1];
        const namesReplaceable = (reference: KnownReference): boolean => {
          switch (reference.kind) {
            case KnownReferenceKind.Helper: {
              const symbol = reference.symbol;
              const values = findByKey(this.bindings, symbol);
              if (isReplaceable(symbol)) return true;
              let holds: boolean;
              if (values !== null) {
                holds = values.functions.all().some(x => {
                  const definition = x.definition;
                  return left.all().includes(definition);
                });
              } else {
                holds = false;
              }
              return holds;
            }
            case KnownReferenceKind.Global:
              return isReplaceable(reference.symbol);
            case KnownReferenceKind.Holder:
              return isReplaceable(reference.symbol);
            case KnownReferenceKind.Loaded:
              return false;
          }
          unreachable();
        };
        const x = functions[i][0];
        if (left.all().includes(x) || !known.references.some(x => namesReplaceable(x))) continue;
        known.reliesOnFacts = false;
        left.push(functions[i][0]);
      }
      if (left.length === count) return;
    }
  }
}

const enum Verdict {
  Unknown,
  InProgress,
  Accepted,
  Rejected,
}

class Matched implements Value {
  constructor(
    readonly entry: TableEntry,
    readonly canonical: CanonicalFunction,
    readonly references: Inline<Pinned<Vec<KnownReference>>>,
    public verdict: Verdict,
    public reliesOnFacts: boolean | null,
  ) {}
}

class Definition implements Value {
  constructor(
    readonly value: ExprId,
    readonly statement: StmtId | null,
    readonly isStoredAgain: boolean,
  ) {}
}

class Finder implements Value {
  constructor(
    readonly file: Pinned<FindInput>,
    readonly isEsModule: boolean,
    readonly matched: Inline<Pinned<HashMap<FnId, Pinned<Matched>, typeof OfFnId>>>,
    readonly bindings: Inline<Pinned<HashMap<SymbolId, Pinned<BindingValues>, typeof OfSymbolId>>>,
    public endOfHead: u32 | null,
    public endOfSilentHead: u32 | null,
    public mayStartEarly: boolean | null,
  ) {}

  quiet(this: Pinned<Finder>): Quiet {
    "use inline";
    return new Quiet(
      this.file.atoms,
      this.file.hir,
      this.file.bound,
      this.file.decisions,
      this.file.builtins,
      /* allowsReadsOfOpenGlobals */ false,
      isCallThatRunsNothing,
    );
  }

  matchFunctions(this: Pinned<Finder>): Vec<FnId> {
    const table = Table.get();
    const functions = pinned(new Vec<u32>());
    const input = new CanonicalInput(
      this.file,
      table.maxBytes,
      /* isOuterName */ (given: SemaAtom): boolean => false,
      /* known */ table.functions.all(),
    );
    const end = this.file.hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      let holds = this.file.hir.fns[function_].body.kind === FnBodyKind.None;
      if (!holds) {
        const value = signatureOf(this.file.hir, function_);
        holds = !table.signatures.has(value);
      }
      if (holds || this.file.decisions.isDeadFunction(function_)) continue;
      const canonical = canonicalFunction(input, function_);
      if (canonical === null) continue;
      const entry = table.entries.lookUp(canonical.bytes.bytes());
      if (entry === undefined) continue;
      if (entry.references.length !== canonical.outerNames.length || this.storesToNameOfExpression(function_)) continue;
      functions.push(function_);
      this.matched.insert(
        function_,
        new Matched(entry, canonical, /* references */ new Vec<KnownReference>(), Verdict.Unknown, /* reliesOnFacts */ null),
      );
    }
    return functions.moved();
  }

  storesToNameOfExpression(this: Pinned<Finder>, function_: FnId): boolean {
    const bound = this.file.bound;
    const ownName = bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
    return bound.bindingKind(ownName) === BindingKind.FunctionName && bound.storesTo(ownName).length !== 0;
  }

  verify(this: Pinned<Finder>, function_: FnId): boolean {
    const i = this.matched.find(function_);
    if (i === null) return false;
    const matched = this.matched.rows.values.room[i];
    switch (matched.verdict) {
      case Verdict.Accepted:
        return true;
      case Verdict.Rejected:
      case Verdict.InProgress:
        return false;
      default:
        matched.verdict = Verdict.InProgress;
        break;
    }
    const entry = matched.entry;
    const outerNames = pinned(matched.canonical.outerNames.clone());
    const all = entry.references;
    const outerNames2 = outerNames.all();
    const count = Math.min(all.length, outerNames2.length);
    const vec = pinned(new Vec<KnownReference>());
    let found: boolean = true;
    for (let i = 0; i < count; i++) {
      const reference = all[i];
      const outer = outerNames2[i];
      const verifyReference = this.verifyReference(function_, reference, outer);
      if (verifyReference !== null) vec.push(verifyReference);
      if (verifyReference === null) {
        found = false;
        break;
      }
    }
    const references = found ? vec : null;
    const i2 = this.matched.find(function_);
    if (i2 === null) unreachable();
    const matched2 = this.matched.rows.values.room[i2];
    matched2.verdict = references !== null ? Verdict.Accepted : Verdict.Rejected;
    matched2.references.become(references ?? pinned(new Vec<KnownReference>()));
    return matched2.verdict === Verdict.Accepted;
  }

  verifyReference(this: Pinned<Finder>, function_: FnId, reference: Reference, outer: OuterName): KnownReference | null {
    if (outer.kind !== OuterNameKind.Symbol) return null;
    const symbol = outer.value;
    switch (reference.kind) {
      case ReferenceKind.Holder:
        return { kind: KnownReferenceKind.Holder, symbol };
      case ReferenceKind.Helper: {
        if (this.isLoadedFromAnotherFile(symbol)) return { kind: KnownReferenceKind.Loaded };
        const referenceHelper = reference.value;
        const values = this.valuesOf(symbol);
        const all = values.functions.all();
        let isOfFamily = values.functions.length !== 0;
        if (isOfFamily) {
          const found = all.every(item => {
            return shapeHelper(this.matched.rows.values.room[this.matched.find(item.definition)!].entry.shape) === referenceHelper;
          });
          isOfFamily = found;
        }
        return isOfFamily
          ? { kind: KnownReferenceKind.Helper, symbol, isInitializedFirst: this.isInitializedBefore(symbol, function_) }
          : null;
      }
      case ReferenceKind.Global: {
        const path = reference.value;
        const builtin = findGlobal(path);
        if (builtin === null) return null;
        return this.isAliasOfGlobal(symbol, path)
          ? { kind: KnownReferenceKind.Global, symbol, builtin, isInitializedFirst: this.isInitializedBefore(symbol, function_) }
          : null;
      }
    }
  }

  isLoadedFromAnotherFile(this: Pinned<Finder>, symbol: SymbolId): boolean {
    const { hir, bound } = this.file;
    if (bound.bindingKind(symbol) === BindingKind.Import) return true;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind !== BindingInitializerKind.Expression) return false;
    let value: ExprId = fileInSkipTypeAssertions(hir, bindingInitializer.value);
    const key = fileInMemberKey(hir, value);
    if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === KNOWN_default) {
      const object = key[0];
      value = fileInSkipTypeAssertions(hir, object);
    }
    const kind = hir.exprs[value].kind;
    if (kind.kind !== ExprKindTag.Call) return false;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    return (
      bound.isStableBinding(symbol) && equalsBinding(bound.binding(callee), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require })
    );
  }

  isAliasOfGlobal(this: Pinned<Finder>, symbol: SymbolId, path: Lasting<string[]>): boolean {
    const recorded = this.file.bound.bindingStabilityIgnoring(symbol, given => true);
    const definition = this.findDefinition(symbol);
    return (
      definition !== null && !definition.isStoredAgain && recorded === BindingStability.Stable && this.namesGlobal(definition.value, path)
    );
  }

  namesGlobal(this: Pinned<Finder>, expression: ExprId, path: Lasting<string[]>): boolean {
    const { hir, bound } = this.file;
    if (path.length === 0) return false;
    const last = path[path.length - 1];
    const holders = subarray(path, 0, path.length - 1);
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    if (this.file.decisions.decision(expression2).kind !== DecisionKind.Unknown) return false;
    const isLast = (name: SemaAtom): boolean => {
      return isText(this.file.atoms.bytes(name), last);
    };
    const kind = hir.exprs[expression2].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      return holders.length === 0 && isLast(name) && isGlobalName(bound, expression2);
    }
    const member = plainMember(hir, expression2);
    return member !== null && isLast(member[1]) && this.namesGlobal(member[0], holders);
  }

  findOwner(this: Pinned<Finder>, function_: FnId): SymbolId | null {
    const { hir, bound } = this.file;
    const owner = bound.fns[function_].owner;
    let exprId: ExprId;
    switch (owner.kind) {
      case FnOwnerKind.Expr:
        exprId = owner.value;
        break;
      case FnOwnerKind.Stmt:
        return symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
      case FnOwnerKind.None:
      case FnOwnerKind.Member:
      case FnOwnerKind.Type:
        return null;
    }
    let child: ExprId = exprId;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(child);
      if (parentOfExpr.kind !== ParentKind.Expr) {
        if (parentOfExpr.kind === ParentKind.VarInit) {
          const declaration = parentOfExpr.value;
          return symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: hir.varDecls[declaration].pat }));
        }
        return null;
      }
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Or || kind.op === BinOp.And || kind.op === BinOp.Nullish || kind.op === BinOp.Comma) break matched;
            break;
          case ExprKindTag.Cond:
            if (kind.test !== child) break matched;
            break;
          case ExprKindTag.Call: {
            const call = kind.value;
            if (hir.calls[call].callee === child && hir.calls[call].args.isEmpty()) break matched;
            break;
          }
          case ExprKindTag.Assign:
            if (kind.op === 255) {
              const target = kind.target;
              if (kind.value === child) {
                const binding = bound.binding(target);
                if (binding.kind === BindingTag.Symbol) {
                  const symbol = binding.value;
                  if (hir.exprs[target].kind.kind === ExprKindTag.Ident) return symbol;
                }
                return null;
              }
            }
            break;
        }
        if (fileInTypeAssertionOperand(hir, parent) === child) break matched;
        return null;
      }
      child = parent;
    }
  }

  isInitializedBefore(this: Pinned<Finder>, symbol: SymbolId, function_: FnId): boolean {
    const definition = this.findDefinition(symbol);
    if (definition === null) return false;
    const { hir, bound } = this.file;
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return false;
    const written = owner.value;
    const defined = definition.statement;
    const created = bound.statementOfExpr(written);
    if (!(defined !== null && created !== null)) return false;
    const parent = bound.parentOfStmt(defined);
    if (!((parent.kind === ParentKind.File || parent.kind === ParentKind.FnBody) && equalsParent(parent, bound.parentOfStmt(created))))
      return false;
    const holds =
      hir.stmts[defined].start < hir.stmts[created].start ||
      (defined === created &&
        hir.stmts[defined].kind.kind === StmtKindTag.Var &&
        hir.exprs[definition.value].end <= hir.exprs[written].pos);
    return holds;
  }

  findDefinition(this: Pinned<Finder>, symbol: SymbolId): Definition | null {
    const { hir, bound } = this.file;
    const stores = bound.storesTo(symbol);
    const isLive = (target: ExprId): boolean => !this.file.decisions.isDeadExpr(target);
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Expression) {
      const value = bindingInitializer.value;
      return new Definition(
        value,
        bound.statementOfExpr(value),
        stores.some(x => isLive(x.target)),
      );
    }
    if (bindingInitializer.kind === BindingInitializerKind.Opaque && bound.bindingKind(symbol) === BindingKind.Var) {
      let left = stores;
      let store: SymbolStore | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!isLive(item.target)) continue;
        store = item;
        break;
      }
      if (store === null) return null;
      let symbolStore: SymbolStore | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (!isLive(item.target)) continue;
        symbolStore = item;
        break;
      }
      if (symbolStore !== null) return null;
      if (store.kind.kind !== StoreKindTag.Assign) return null;
      const parentOfExpr = bound.parentOfExpr(store.target);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const assignment = parentOfExpr.value;
      const kind = hir.exprs[assignment].kind;
      if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
      const { target, value } = kind;
      const boundParentOfExpr = bound.parentOfExpr(assignment);
      if (boundParentOfExpr.kind !== ParentKind.Stmt) return null;
      const statement = boundParentOfExpr.value;
      return target === store.target ? new Definition(value, statement, false) : null;
    }
    return null;
  }

  isUndefinedThis(this: Pinned<Finder>, expression: ExprId): boolean {
    "use inline";
    return (
      this.isEsModule && this.file.hir.exprs[expression].kind.kind === ExprKindTag.This && isInStatementOfFile(this.file.bound, expression)
    );
  }

  isCallOfRequireFactory(this: Pinned<Finder>, call: CallId): boolean {
    const hir = this.file.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[call].callee)].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const function_ = kind.value;
      const finish = this.matched.lookUp(function_);
      return finish !== undefined && finish.entry.shape === Shape.RequireFactoryPrefersRequire;
    }
    return false;
  }

  getMayStartEarly(this: Pinned<Finder>): boolean {
    "use inline";
    return (this.mayStartEarly ??= this.isEsModule && this.exportsFunctionDeclaration() && this.file.isHeldEarly());
  }

  askQuietOfHead<R>(this: Pinned<Finder>, ask: (a: Quiet) => R): R {
    const base = this.quiet();
    return ask(
      new Quiet(
        base.atoms,
        base.hir,
        base.bound,
        base.decisions,
        base.builtins,
        /* allowsReadsOfOpenGlobals */ !this.getMayStartEarly(),
        /* runsNothing */ (call: CallId): boolean => this.isCallOfRequireFactory(call),
      ),
    );
  }

  getEndOfHead(this: Pinned<Finder>): u32 {
    "use inline";
    return (this.endOfHead ??= this.askQuietOfHead<u32>(quiet => quiet.findEndOfHead()));
  }

  isInHead(this: Pinned<Finder>, definition: Definition): boolean {
    const hir = this.file.hir;
    const statement = definition.statement;
    if (statement === null) return false;
    if (this.file.bound.parentOfStmt(statement).kind !== ParentKind.File) return false;
    if (hir.stmts[statement].kind.kind === StmtKindTag.Var) return hir.exprs[definition.value].pos < this.getEndOfHead();
    return hir.stmts[statement].start <= this.getEndOfHead() && this.askQuietOfHead(quiet => quiet.isQuietExpression(definition.value));
  }

  isInSilentHead(this: Pinned<Finder>, expression: ExprId): boolean {
    this.endOfSilentHead ??= this.quiet().findEndOfHead();
    const end = this.endOfSilentHead;
    return isInStatementOfFile(this.file.bound, expression) && this.file.hir.exprs[expression].pos < end;
  }

  exportsFunctionDeclaration(this: Pinned<Finder>): boolean {
    const { hir, bound } = this.file;
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const kind = hir.stmts[statement].kind;
      let holds: boolean;
      if (kind.kind === StmtKindTag.Fn) {
        const function_ = kind.value;
        holds = (hir.fns[function_].flags & (FLAGS_EXPORT | FLAGS_DEFAULT)) !== 0;
      } else if (kind.kind === StmtKindTag.ExportNamed && !hir.exports[kind.value].hasModuleSpecifier) {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const fromStart = self.start;
        const end = (self.start + self.len) >>> 0;
        let holds2: boolean = false;
        for (let i2 = fromStart; i2 < end; i2++) {
          const item = exportSpecIdFrom(i2);
          const exportedBinding = bound.exportedBinding(item);
          if (exportedBinding.kind === BindingTag.Symbol && bound.bindingKind(exportedBinding.value) === BindingKind.Function) {
            holds2 = true;
            break;
          }
        }
        holds = holds2;
      } else {
        holds = false;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  isDefinedInHead(this: Pinned<Finder>, symbol: SymbolId): boolean {
    const definition = this.findDefinition(symbol);
    return !this.getMayStartEarly() && definition !== null && this.isInHead(definition);
  }

  readsUntouchedExports(this: Pinned<Finder>, this_: ExprId, member: ExprId): boolean {
    if (this.isEsModule) return false;
    const quiet = this.quiet();
    const hir = this.file.hir;
    const member2 = fileInSkipTypeAssertions(hir, member);
    const exprId = plainMember(hir, member2);
    if (exprId === null) return false;
    const [object, name] = exprId;
    return (
      quiet.isThisOfFile(this_) &&
      quiet.isThisOfFile(object) &&
      isAbsentFromObjectPrototype(this.file.atoms, this.file.namesAddedToBuiltins, name) &&
      this.isInSilentHead(member2)
    );
  }

  isWrittenIn(this: Pinned<Finder>, function_: FnId, expression: ExprId): boolean {
    const hir = this.file.hir;
    const owner = this.file.bound.fns[function_].owner;
    let start: u32;
    let end: u32;
    switch (owner.kind) {
      case FnOwnerKind.Expr: {
        const owner2 = owner.value;
        start = hir.exprs[owner2].pos;
        end = hir.exprs[owner2].end;
        break;
      }
      case FnOwnerKind.Stmt: {
        const owner2 = owner.value;
        start = hir.stmts[owner2].start;
        end = hir.stmts[owner2].loc.end;
        break;
      }
      case FnOwnerKind.None:
      case FnOwnerKind.Member:
      case FnOwnerKind.Type:
        return false;
    }
    const pos = hir.exprs[expression].pos;
    return pos >= start && pos < end;
  }

  collectAlternatives(this: Pinned<Finder>, expression: ExprId, dropsUndefined: boolean, alternatives: Pinned<Vec<Alternative>>): boolean {
    const hir = this.file.hir;
    if (this.file.decisions.isDeadExpr(expression)) return false;
    if (!isSafeToRecurse(init())) {
      alternatives.push({ kind: AlternativeKind.Other });
      return true;
    }
    const expression2 = fileInSkipTypeAssertions(hir, expression);
    const kind = hir.exprs[expression2].kind;
    let held: Alternative;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Fn: {
          const function_ = kind.value;
          held = { kind: AlternativeKind.Function, value: new HeldFunction(function_, function_) };
          break matched;
        }
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.And: {
              const { left, right } = kind;
              if (this.isUndefinedThis(fileInSkipTypeAssertions(hir, left)) || this.readsUntouchedExports(left, right)) {
                if (!dropsUndefined) alternatives.push({ kind: AlternativeKind.Undefined });
                return false;
              }
              const { left: left2, right: right2 } = kind;
              const ofLeft = pinned(new Vec<Alternative>(64));
              const reachesRight = this.collectAlternatives(left2, dropsUndefined, ofLeft);
              const mayBeFalsy = (held: Alternative): boolean => held.kind !== AlternativeKind.Function;
              for (const item of ofLeft.all()) {
                if (!mayBeFalsy(item)) continue;
                alternatives.push(item);
              }
              if (reachesRight) this.collectAlternatives(right2, dropsUndefined, alternatives);
              return reachesRight;
            }
            case BinOp.Or:
            case BinOp.Nullish: {
              const { left, right } = kind;
              const left2 = this.collectAlternatives(left, true, alternatives);
              return this.collectAlternatives(right, dropsUndefined, alternatives) || left2;
            }
            case BinOp.Comma:
              return this.collectAlternatives(kind.right, dropsUndefined, alternatives);
          }
          break;
        case ExprKindTag.Cond: {
          const test = kind.test;
          const branches2 = fileInBranches(hir, kind.branches);
          const yes = this.collectAlternatives(branches2.yes, dropsUndefined, alternatives);
          return (!this.quiet().namesLockedObject(test) && this.collectAlternatives(branches2.no, dropsUndefined, alternatives)) || yes;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (hir.calls[call].args.isEmpty()) {
            const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[call].callee)].kind;
            if (kind.kind === ExprKindTag.Fn) {
              const definition = kind.value;
              const closure = this.returnedFunction(definition);
              if (closure !== null) held = { kind: AlternativeKind.Function, value: new HeldFunction(definition, closure) };
              else held = { kind: AlternativeKind.Other };
            } else {
              held = { kind: AlternativeKind.Other };
            }
            break matched;
          }
          break;
        }
      }
      held = { kind: AlternativeKind.Other };
    }
    alternatives.push(held);
    return true;
  }

  returnedFunction(this: Pinned<Finder>, function_: FnId): FnId | null {
    const hir = this.file.hir;
    const body = hir.fns[function_].body;
    if (body.kind !== FnBodyKind.Block) return null;
    const statements = body.value;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    if (from >= to) return null;
    const x = hir.stmts[stmtIdFrom(all[to - 1 - 0])].kind;
    if (x.kind !== StmtKindTag.Return) return null;
    const exprId = x.value;
    const returns = this.file.bound.fns[function_].returns;
    if (returns.len !== 1 || exprIdIsNone(exprId)) return null;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, exprId)].kind;
    if (kind.kind === ExprKindTag.Fn) return kind.value;
    return null;
  }

  valuesOf(this: Pinned<Finder>, symbol: SymbolId): Pinned<BindingValues> {
    const finish = this.bindings.lookUp(symbol);
    if (finish !== undefined) {
      const values = finish;
      return values.clone();
    }
    const values = this.computeValues(symbol);
    this.bindings.insert(symbol, values.clone());
    return values;
  }

  computeValues(this: Pinned<Finder>, symbol: SymbolId): Pinned<BindingValues> {
    const { hir, bound } = this.file;
    const bindingInitializer = bound.bindingInitializer(hir, symbol);
    if (bindingInitializer.kind === BindingInitializerKind.Function) {
      const function_ = bindingInitializer.value;
      if (!this.verify(function_)) return BindingValues.default();
      const stability = bound.bindingStabilityIgnoring(symbol, target => this.isWrittenIn(function_, target));
      const isStable = stability === BindingStability.Stable;
      const isDeclaration = bound.bindingKind(symbol) === BindingKind.Function;
      const x = isStable && isDeclaration;
      return new BindingValues(
        vecOf([new HeldFunction(function_, function_)]),
        x ? Certainty.Always : Certainty.MayHoldOtherValues,
        /* holdsFromTheStart */ isStable && isDeclaration,
        /* definedBy */ null,
      );
    }
    const definition = this.findDefinition(symbol);
    if (definition === null) return BindingValues.default();
    const alternatives = pinned(new Vec<Alternative>(64));
    this.collectAlternatives(definition.value, false, alternatives);
    const values = BindingValues.default();
    let hasOther = definition.isStoredAgain;
    for (const held of alternatives.all()) {
      if (held.kind === AlternativeKind.Function && this.verify(held.value.definition)) {
        const held2 = held.value;
        values.functions.push(held2);
      } else {
        hasOther = true;
      }
    }
    const recorded = bound.bindingStabilityIgnoring(symbol, given => true);
    hasOther ||= recorded !== BindingStability.Stable;
    const bindingKind = bound.bindingKind(symbol);
    values.certainty = hasOther
      ? Certainty.MayHoldOtherValues
      : !hasOther && (bindingKind === BindingKind.Let || bindingKind === BindingKind.Const)
        ? Certainty.Always
        : Certainty.OnceInitialized;
    values.holdsFromTheStart = !hasOther && !this.getMayStartEarly() && this.isInHead(definition);
    values.definedBy = definition.statement;
    return values;
  }

  namesOnlyLockedGlobals(this: Pinned<Finder>, globals: Lasting<ExprId[]>): boolean {
    const { hir, bound } = this.file;
    const findName2 = (name: SemaAtom): BuiltinName | null => findName(this.file.atoms.bytes(name));
    return globals.every(x => {
      const f = (given: ExprId): boolean => {
        const kind = hir.exprs[given].kind;
        if (kind.kind !== ExprKindTag.Ident) return false;
        const name = kind.value;
        const name2 = findName2(name);
        const builtin = name2 !== null ? global(name2) : null;
        if (builtin === null) return false;
        let builtin2 = builtin;
        if (!isLocked(builtin2) || this.file.builtins.isUnlocked(builtin2)) return false;
        let object: ExprId = given;
        for (;;) {
          const parentOfExpr = bound.parentOfExpr(object);
          if (parentOfExpr.kind !== ParentKind.Expr) break;
          const parent = parentOfExpr.value;
          const key = fileInMemberKey(hir, parent);
          if (!(key !== null && key[1].kind === MemberKeyKind.Name)) break;
          const accessed = key[0];
          const name = getValueOfMemberKey(key[1]);
          if (accessed !== object) break;
          const name2 = findName2(name);
          if (name2 === null) break;
          const memberLookup = aotBuiltinTableMember(builtin2, name2);
          if (memberLookup.kind !== MemberLookupKind.Found) break;
          const member = memberLookup.value;
          if (lookupEntry(member).mutability !== Mutability.AlwaysLocked || this.file.builtins.isUnlocked(member)) return false;
          builtin2 = member;
          object = parent;
        }
        return true;
      };
      return f(x);
    });
  }

  findsLockedMembers(this: Pinned<Finder>, shape: Shape): boolean {
    "use inline";
    const isLockedMember = (member: BuiltinId): boolean =>
      isLocked(member) && lookupEntry(member).mutability === Mutability.AlwaysLocked && !this.file.builtins.isUnlocked(member);
    if (shape === Shape.ExportStarOfKeysIfMissing) return isLockedMember(BuiltinId.ArrayPrototypeForEach);
    return true;
  }

  isFact(this: Pinned<Finder>, reference: KnownReference): boolean {
    switch (reference.kind) {
      case KnownReferenceKind.Helper: {
        const { symbol, isInitializedFirst } = reference;
        const values = this.valuesOf(symbol);
        if (values.functions.length !== 1) return false;
        const held = values.functions.room[0];
        const isSettled = values.holdsFromTheStart || (isInitializedFirst && values.certainty !== Certainty.MayHoldOtherValues);
        return isSettled && this.reliesOnFacts(held.definition);
      }
      case KnownReferenceKind.Global: {
        const { symbol, builtin, isInitializedFirst } = reference;
        return isLocked(builtin) && !this.file.builtins.isUnlocked(builtin) && (isInitializedFirst || this.isDefinedInHead(symbol));
      }
      case KnownReferenceKind.Loaded:
        return false;
      case KnownReferenceKind.Holder:
        return true;
    }
  }

  reliesOnFacts(this: Pinned<Finder>, function_: FnId): boolean {
    const matched = this.matched.lookUp(function_);
    if (matched === undefined) return false;
    const known = matched.reliesOnFacts;
    if (known !== null) return known;
    const references = pinned(matched.references.clone());
    const answer =
      matched.verdict === Verdict.Accepted &&
      this.findsLockedMembers(matched.entry.shape) &&
      this.namesOnlyLockedGlobals(matched.canonical.globals.all()) &&
      references.all().every(x => this.isFact(x));
    const i = this.matched.find(function_);
    if (i === null) unreachable();
    const matched2 = this.matched.rows.values.room[i];
    matched2.reliesOnFacts = answer;
    return answer;
  }

  isNamedOnlyToBeCalled(this: Pinned<Finder>, function_: FnId): boolean {
    const { hir, bound } = this.file;
    const owner = this.findOwner(function_);
    if (owner === null) return false;
    const analysis = this.file.analysis;
    const list = hir.importEquals;
    const end = (list !== null ? list.all() : []).length;
    const all = bound.runtime.implicitReferences();
    if (bound.isVisibleToEval(owner) || this.exportsFunctionDeclaration()) return false;
    let found: boolean = false;
    outer: {
      for (let item = 0; item < end; item++) {
        const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
        const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
        const binding = isEvaluated ? bound.entityRootBinding(item) : null;
        if (binding === null) continue;
        if (equalsBinding(binding, { kind: BindingTag.Symbol, value: owner })) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        const node = item.node;
        if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
        if (equalsBinding(item.binding, { kind: BindingTag.Symbol, value: owner })) {
          found = true;
          break outer;
        }
      }
    }
    if (found) return false;
    const end2 = hir.exprs.length;
    return allFrom(0, end2, i => {
      const f = (name: ExprId): boolean => {
        const namesOwner =
          hir.exprs[name].kind.kind === ExprKindTag.Ident && equalsBinding(bound.binding(name), { kind: BindingTag.Symbol, value: owner });
        if (!namesOwner || this.isWrittenIn(function_, name)) return true;
        const parentOfExpr = bound.parentOfExpr(name);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const call = parentOfExpr.value;
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === name) return true;
        }
        return false;
      };
      return f(i);
    });
  }

  finish(this: Pinned<Finder>): Pinned<FileHelpers> {
    const headAllowsReadsOfOpenGlobals = !this.getMayStartEarly();
    const iterator = pinned(this.matched.iter<Pinned<Matched>, Pinned<Matched>>());
    const onlyCalled = pinned(new Vec<u32>(64));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const matched = next[1];
      if (!(matched.verdict === Verdict.Accepted && shapeReplacesItself(matched.entry.shape))) continue;
      const item = next[0];
      if (!this.isNamedOnlyToBeCalled(item)) continue;
      onlyCalled.push(item);
    }
    const iterator2 = pinned(this.matched.iter<Pinned<Matched>, Pinned<Matched>>());
    const namesLockedGlobals = pinned(new Vec<u32>(64));
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      const matched = next[1];
      if (!this.namesOnlyLockedGlobals(matched.canonical.globals.all())) continue;
      namesLockedGlobals.push(next[0]);
    }
    const iterator3 = pinned(this.matched.intoIter());
    const functions = pinned(new Vec<[u32, Pinned<KnownFunction>]>());
    for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
      const [function_, matched] = next;
      if (matched.verdict !== Verdict.Accepted) continue;
      const known = pinned(
        new KnownFunction(
          matched.entry.shape,
          matched.canonical.innerFunctions.all(),
          matched.references.all(),
          matched.reliesOnFacts ?? false,
        ),
      );
      const fnId: [FnId, Pinned<KnownFunction>] | null = [function_, known];
      if (fnId === null) continue;
      functions.push(fnId);
    }
    sharedSortUnstableByKey(functions.all(), entry => entry[0], u32Cmp);
    const held = pinned(this.bindings.intoIter());
    const bindings = pinned(new Vec<[u32, Pinned<BindingValues>]>());
    for (let next = held.next(); next !== null; next = held.next()) {
      if (next[1].functions.length === 0) continue;
      bindings.push(next);
    }
    sharedSortUnstableByKey(bindings.all(), entry => entry[0], u32Cmp);
    return new FileHelpers(functions.all(), bindings.all(), headAllowsReadsOfOpenGlobals);
  }
}

export class FindInput implements Value {
  constructor(
    public atoms: Pinned<Interner>,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly analysis: Pinned<FileAnalysis>,
    readonly decisions: Pinned<Decisions>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly moduleFormat: ModuleFormat,
    readonly namesAddedToBuiltins: Lasting<[BuiltinId, SemaAtom][]>,
    readonly isHeldEarly: () => boolean,
  ) {}
}

function isCallThatRunsNothing(given: CallId): boolean {
  return false;
}

function findGlobal(path: Lasting<string[]>): BuiltinId | null {
  if (path.length === 0) return null;
  const root = path[0];
  const members = subarray(path, 1);
  const name = findName(bytesOf(root));
  if (name === null) return null;
  const builtinId = global(name);
  if (builtinId === null) return null;
  let builtin = builtinId;
  for (const member of members) {
    const name = findName(bytesOf(member));
    if (name === null) return null;
    const memberLookup = aotBuiltinTableMember(builtin, name);
    if (memberLookup.kind !== MemberLookupKind.Found) return null;
    builtin = memberLookup.value;
  }
  return builtin;
}

export function findInFile(
  files: Files,
  file: FileId,
  namesAddedToBuiltins: Lasting<[BuiltinId, SemaAtom][]>,
  isHeldEarly: () => boolean,
): Pinned<FileHelpers> {
  const compiled = filesCompiled(files, file);
  const source = parsedSource(files, file);
  if (!(compiled !== null && source !== null)) return FileHelpers.default();
  return find(
    new FindInput(
      files.atoms,
      files.hir(file),
      files.bound(file),
      compiled.analysis,
      compiled.analysis.decisions,
      source.builtins,
      compiled.analysis.moduleFormat,
      namesAddedToBuiltins,
      isHeldEarly,
    ),
  );
}

function find(input: Pinned<FindInput>): Pinned<FileHelpers> {
  const finder = pinned(
    new Finder(
      /* file */ input,
      input.moduleFormat === ModuleFormat.Esm,
      /* matched */ HashMap.default2(OfFnId),
      /* bindings */ HashMap.default2(OfSymbolId),
      /* endOfHead */ null,
      /* endOfSilentHead */ null,
      /* mayStartEarly */ null,
    ),
  );
  const functions = pinned(finder.matchFunctions());
  if (functions.length === 0) return FileHelpers.default();
  for (const function_ of functions.all()) finder.verify(function_);
  for (const function_ of functions.all()) {
    if (finder.matched.rows.values.room[finder.matched.find(function_)!].verdict === Verdict.Accepted) {
      const owner = finder.findOwner(function_);
      if (owner !== null) finder.valuesOf(owner);
    }
  }
  for (const function_ of functions.all()) finder.reliesOnFacts(function_);
  return finder.finish();
}

const enum AlternativeKind {
  Function,
  Undefined,
  Other,
}
type Alternative =
  | { readonly kind: AlternativeKind.Function; readonly value: HeldFunction }
  | { readonly kind: AlternativeKind.Undefined }
  | { readonly kind: AlternativeKind.Other };
