"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { type Aim, ToItem } from "../../../rust/pointers.ts";
import { Vec, filled, madeTimes, mappedList, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import type { Platforms } from "../builtins/table/entries.ts";
import { forEachMut } from "../ir/parallel.ts";
import type { KnownHelpers } from "../known-helpers.ts";
import type { KnownFunction } from "../known-helpers/find.ts";
import { Helper, Shape, shapeHelper } from "../known-helpers/published.ts";
import { Quiet } from "../known-helpers/quiet.ts";
import { parsedSource } from "../load/sources.ts";
import { findOutermostTypeAssertion } from "./namespace-members.ts";
import { Finder } from "./wrapped/bootstrap.ts";
import { finderFindBundle, finderFindMentionsOfRequire } from "./wrapped/browserify.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfFnIdAndMaybeAtomAtom, OfU32AndU322 } from "../../common/manuals.ts";
import { BinaryHeap } from "../../model/alloc/collections/binary-heap.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap, entryAndModify } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { ATOM_NONE, type SemaAtom, exports } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  OfSymbolId,
  type Parent,
  ParentKind,
  PatParentKind,
  type SymbolId,
  classOwnerToParent,
  equalsParent,
  scopeIdSome,
  symbolIdCmp,
  symbolIdIsNone,
  symbolIdSome,
} from "../../sema/bind/index.ts";
import {
  BindingInitializerKind,
  BindingTag,
  CodeUnitKind,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_USES_ARGUMENTS,
} from "../../sema/bind/runtime.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  FnKind,
  type MemberId,
  OfStmtId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInIdAt,
  fnIdCmp,
  fnIdSome,
  paramIdFrom,
  paramIdIsNone,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdSome,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey, isProtoSetter } from "../../sema/hir/runtime-syntax.ts";
import { ThisPositions } from "../../sema/module-format/this-of-file.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import type { FileId, Files } from "../../sema/program.ts";
import { filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import { sharedSortUnstableByKey } from "../../sema/util.ts";

export const enum InnerModuleKind {
  CommonJs,
  Esm,
}

export class InnerModule implements Value {
  constructor(
    public callback: FnId,
    readonly kind: InnerModuleKind,
    readonly holder: SymbolId,
    readonly statement: StmtId,
    readonly cachesEvaluationError: boolean,
    public exportsParameter: SymbolId | null,
    public moduleParameter: SymbolId | null,
    readonly requireParameter: SymbolId | null,
    /** The body reads `this`: the exports that it begins with. */
    readonly readsThis: boolean,
    /** The parameter for the exports where the body stores into it: a variable that begins with them. */
    public exportsVariable: SymbolId | null,
    /** The parameter for the module's object where it escapes: a variable that begins with the object. */
    public moduleVariable: SymbolId | null,
  ) {}

  copy(): InnerModule {
    return new InnerModule(
      this.callback,
      this.kind,
      this.holder,
      this.statement,
      this.cachesEvaluationError,
      this.exportsParameter,
      this.moduleParameter,
      this.requireParameter,
      this.readsThis,
      this.exportsVariable,
      this.moduleVariable,
    );
  }

  /** The object of the exports has more names than `exportsParameter` and `module.exports`. */
  exposesFirstExports(this: Pinned<InnerModule>): boolean {
    "use inline";
    return this.readsThis || this.exportsVariable !== null || this.moduleVariable !== null;
  }
}

/** The object that webpack's runtime creates for a module. */
export class ModuleObject implements Value {
  constructor(
    /** The name that is set to true behind the body. */
    readonly mark: SemaAtom | null,
  ) {}
}

export const enum ThisOfBody {
  Unknown,
  Exports,
}

export const enum Role {
  Holder,
  ExportsParameter,
  ModuleParameter,
  Require,
  BootstrapState,
}

/** A function that a wrapper in another function than the file's runs at most once, and the variable that holds the wrapper's result. */
class OnceCallback implements Value {
  constructor(
    readonly callback: FnId,
    readonly holder: SymbolId | null,
  ) {}
}

class ExportStores implements Value {
  constructor(
    readonly last: ExprId,
    readonly position: u32,
    readonly isLastInBody: boolean,
    readonly isOnly: boolean,
  ) {}

  withIsOnly(value: boolean): ExportStores {
    "use inline";
    return new ExportStores(this.last, this.position, this.isLastInBody, /* isOnly */ value);
  }
}

export class FileModules implements Value {
  constructor(
    public modules: Lasting<Pinned<InnerModule>[]>,
    public byCallback: Lasting<[FnId, u32][]>,
    public calls: Lasting<[ExprId, u32][]>,
    public requests: Lasting<[ExprId, u32][]>,
    public namesSuper: boolean,
    public helpers: Lasting<[SemaAtom, Pinned<KnownFunction>][]>,
    public namesOfRequire: Lasting<SymbolId[]>,
    readonly storedExports: Inline<Pinned<HashMap<[FnId, SemaAtom | null], ExprId, typeof OfFnIdAndMaybeAtomAtom>>>,
    public nestedBodies: Lasting<[SymbolId, FnId][]>,
  ) {}

  become(this: Pinned<FileModules>, other: FileModules): void {
    this.modules = other.modules;
    this.byCallback = other.byCallback;
    this.calls = other.calls;
    this.requests = other.requests;
    this.namesSuper = other.namesSuper;
    this.helpers = other.helpers;
    this.namesOfRequire = other.namesOfRequire;
    this.storedExports.become(other.storedExports);
    this.nestedBodies = other.nestedBodies;
  }

  static default(): Pinned<FileModules> {
    return new FileModules(
      /* modules */ [],
      /* byCallback */ [],
      /* calls */ [],
      /* requests */ [],
      /* namesSuper */ false,
      /* helpers */ [],
      /* namesOfRequire */ [],
      /* storedExports */ HashMap.default2(OfFnIdAndMaybeAtomAtom),
      /* nestedBodies */ [],
    );
  }
}

export class WrappedModules implements Value {
  constructor(readonly files: Pinned<Vec<Pinned<FileModules>>>) {}

  static default(): WrappedModules {
    return new WrappedModules(new Vec<Pinned<FileModules>>());
  }

  static compute(
    files: Files,
    helpers: Pinned<KnownHelpers>,
    everyObjectHas: (a: SemaAtom) => boolean,
    replacedBuiltins: Lasting<u32[]>,
    mayBeReevaluated: (a: FileId) => boolean,
    inParallel: (a: usize, b: (a: usize) => void) => void,
  ): WrappedModules {
    const wrapped = WrappedModules.default();
    const all = files.codeGraph.compiledFiles;
    const found = mappedList<u32, [u32, Pinned<FileModules>]>(all, item => [item, FileModules.default()]);
    forEachMut<[FileId, Pinned<FileModules>]>(found.all(), inParallel, given => {
      const modules = given.value[1];
      if (!mayBeReevaluated(given.value[0])) {
        modules.become(findInFile(files, helpers, everyObjectHas, replacedBuiltins, given.value[0]));
        return;
      }
    });
    const x = (): Pinned<FileModules> => {
      return FileModules.default();
    };
    wrapped.files.resizeWith(files.modules.length, x);
    const fileModuless = found.all();
    for (const [file, modules] of fileModuless) wrapped.files.room[file] = modules;
    return wrapped;
  }

  ofFile(file: FileId): Lasting<Pinned<InnerModule>[]> {
    "use inline";
    if (file < this.files.length) return this.files.room[file].modules;
    return [];
  }

  ofCallback(file: FileId, callback: FnId): Pinned<InnerModule> | null {
    if (file >= this.files.length) return null;
    const found = this.files.room[file];
    const byKey = findByKey<FnId, [FnId, u32]>(found.byCallback, callback, entry => entry[0]);
    if (byKey === null) return null;
    const index = byKey[1];
    return found.modules[index];
  }

  /** The value that the module with that body exports whole, or under `name`. */
  exportedValue(file: FileId, body: FnId, name: SemaAtom | null): ExprId | null {
    if (file >= this.files.length) return null;
    const found = this.files.room[file];
    return found.storedExports.get([body, name]);
  }

  namesSuper(file: FileId): boolean {
    "use inline";
    return file < this.files.length && this.files.room[file].namesSuper;
  }

  ofCall(files: Files, file: FileId, call: ExprId): Pinned<InnerModule> | null {
    if (file >= this.files.length) return null;
    const found = this.files.room[file];
    if (found.calls.length === 0) return null;
    const call2 = fileInSkipTypeAssertions(files.hir(file), call);
    const byKey = findByKey<ExprId, [ExprId, u32]>(found.calls, call2, entry => entry[0]);
    if (byKey === null) return null;
    const index = byKey[1];
    return found.modules[index];
  }

  /** The body of the CommonJS module whose exports the call returns. */
  bodyOfCall(files: Files, file: FileId, call: ExprId): FnId | null {
    const inner = this.ofCall(files, file, call);
    if (inner !== null) return inner.kind === InnerModuleKind.CommonJs ? inner.callback : null;
    if (file >= this.files.length) return null;
    const found = this.files.room[file];
    if (found.nestedBodies.length === 0) return null;
    const hir = files.hir(file);
    const bound = files.bound(file);
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, call)].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    const kind2 = hir.exprs[callee].kind;
    const binding = bound.binding(callee);
    if (!(kind2.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const symbol = binding.value;
    const byKey = findByKey<SymbolId, [SymbolId, FnId]>(found.nestedBodies, symbol, entry => entry[0]);
    return byKey !== null ? byKey[1] : null;
  }

  enclosing(files: Files, file: FileId, expression: ExprId): Pinned<InnerModule> | null {
    if (this.ofFile(file).length === 0) return null;
    const functions = findFunctionsAround(files.hir(file), files.bound(file), expression);
    if (functions === null) return null;
    const all = functions.all();
    let found: Pinned<InnerModule> | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const ofCallback = this.ofCallback(file, all[i]);
      if (ofCallback !== null) {
        found = ofCallback;
        break;
      }
    }
    return found;
  }

  /** The helper that `callee` names as a member of the function that evaluates the bodies in webpack's runtime. */
  helperOfMember(files: Files, file: FileId, callee: ExprId): Pinned<KnownFunction> | null {
    if (file >= this.files.length) return null;
    const found = this.files.room[file];
    if (found.helpers.length === 0) return null;
    const hir = files.hir(file);
    const bound = files.bound(file);
    const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, callee));
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const kind = hir.exprs[object2].kind;
    const binding = bound.binding(object2);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
    const symbol = binding.value;
    if (!!(searchBy(found.namesOfRequire, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize)) return null;
    const helper = found.helpers.find(item => item[0] === name) ?? null;
    if (helper === null) return null;
    return helper[1];
  }
}

class WrapperShape implements Value {
  constructor(
    readonly kind: InnerModuleKind,
    readonly cachesEvaluationError: boolean,
    readonly takesLiteral: boolean,
  ) {}
}

function classify(shape: Shape): WrapperShape | null {
  let kind: InnerModuleKind;
  let cachesEvaluationError: boolean;
  let takesLiteral: boolean;
  switch (shape) {
    case Shape.CommonJsRunsCallbackOnce:
    case Shape.CommonJsRunsCallbackOnceThenDropsIt:
      kind = InnerModuleKind.CommonJs;
      cachesEvaluationError = false;
      takesLiteral = false;
      break;
    case Shape.CommonJsRunsFirstKeyOnce:
    case Shape.CommonJsRunsFirstOwnNameOnce:
    case Shape.CommonJsRunsFirstOwnNameOnceThenDropsIt:
      kind = InnerModuleKind.CommonJs;
      cachesEvaluationError = false;
      takesLiteral = true;
      break;
    case Shape.EsmRunsFunctionOnce:
      kind = InnerModuleKind.Esm;
      cachesEvaluationError = false;
      takesLiteral = false;
      break;
    case Shape.EsmRunsFunctionOnceRethrows:
      kind = InnerModuleKind.Esm;
      cachesEvaluationError = true;
      takesLiteral = false;
      break;
    case Shape.EsmRunsFirstKeyOnce:
    case Shape.EsmRunsFirstOwnNameOnce:
      kind = InnerModuleKind.Esm;
      cachesEvaluationError = false;
      takesLiteral = true;
      break;
    case Shape.EsmRunsFirstOwnNameOnceRethrows:
      kind = InnerModuleKind.Esm;
      cachesEvaluationError = true;
      takesLiteral = true;
      break;
    case Shape.CommonJsRunsFirstOwnNameAgainAfterThrow:
      return null;
    default:
      return null;
  }
  return new WrapperShape(kind, cachesEvaluationError, takesLiteral);
}

export const enum SiteTimeKind {
  At,
  WithBodyOf,
}
export type SiteTime =
  { readonly kind: SiteTimeKind.At; readonly value: u32 } | { readonly kind: SiteTimeKind.WithBodyOf; readonly value: usize };

export class Candidate implements Value {
  constructor(
    readonly module: Inline<Pinned<InnerModule>>,
    readonly definedAt: u32,
    readonly sites: Inline<Pinned<Vec<SiteTime>>>,
    readonly calls: Inline<Pinned<Vec<ExprId>>>,
    readonly requests: Inline<Pinned<Vec<ExprId>>>,
    public isRefused: boolean,
    public exposesModuleObject: boolean,
  ) {}

  acceptedModule(this: Pinned<Candidate>): Pinned<InnerModule> {
    const module = pinned(this.module.copy());
    if (this.exposesModuleObject) {
      const old = module.moduleParameter;
      module.moduleParameter = null;
      module.moduleVariable = old;
      const parameter = module.exportsParameter;
      module.exportsParameter = null;
      module.exportsVariable = module.exportsVariable ?? parameter;
    }
    return module.copy();
  }
}

function findByKey<K extends number, T>(entries: Lasting<T[]>, key: K, keyOf2: (a: T) => K): T | null {
  "use inline";
  const at = searchBy(entries, x => u32Cmp(keyOf2(x), key));
  if (!!(at instanceof ThrownUsize)) return null;
  return entries[at];
}

function parentOfPattern(bound: Pinned<BoundInInArena>, pattern: PatId): Parent {
  for (;;) {
    const item = bound.patParent[pattern];
    switch (item.kind) {
      case PatParentKind.Prop:
        pattern = item.first;
        break;
      case PatParentKind.Elem:
        pattern = item.first;
        break;
      case PatParentKind.Var: {
        const declaration = item.value;
        return { kind: ParentKind.VarInit, value: declaration };
      }
      case PatParentKind.Param: {
        const parameter = item.value;
        return { kind: ParentKind.ParamDefault, value: parameter };
      }
      case PatParentKind.None:
        return { kind: ParentKind.None };
    }
  }
}

export function findFunctionsAround(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  expression: ExprId,
): Pinned<Vec<FnId>> | null {
  let parent = bound.parentOfExpr(expression);
  let innermost: FnId | null;
  outer: for (;;) {
    let parent3: Parent;
    matched: {
      let property: PropId;
      let property2: PatPropId;
      let class_: ClassId;
      let member: MemberId;
      arm4: {
        arm3: {
          arm2: {
            switch (parent.kind) {
              case ParentKind.Expr: {
                const outer2 = parent.value;
                parent3 = bound.parentOfExpr(outer2);
                break matched;
              }
              case ParentKind.Prop:
                property = parent.value;
                break;
              case ParentKind.PropKey:
                property = parent.value;
                break;
              case ParentKind.MethodKey:
                property = parent.value;
                break;
              case ParentKind.VarInit: {
                const declaration = parent.value;
                parent3 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
                break matched;
              }
              case ParentKind.PatPropDefault:
                property2 = parent.value;
                break arm2;
              case ParentKind.PatKey:
                property2 = parent.value;
                break arm2;
              case ParentKind.PatElemDefault: {
                const element = parent.value;
                parent3 = parentOfPattern(bound, hir.patElems[element].pat);
                break matched;
              }
              case ParentKind.Case: {
                const case_ = parent.value;
                parent3 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
                break matched;
              }
              case ParentKind.ClassExtends:
                class_ = parent.value;
                break arm3;
              case ParentKind.ClassDecorator:
                class_ = parent.value;
                break arm3;
              case ParentKind.MemberKey:
                member = parent.value;
                break arm4;
              case ParentKind.MemberInit:
                member = parent.value;
                break arm4;
              case ParentKind.MemberDecorator:
                member = parent.value;
                break arm4;
              case ParentKind.Stmt: {
                const statement = parent.value;
                const stmtId = stmtIdSome(statement);
                if (stmtId === null) return null;
                const scope = scopeIdSome(bound.scopeOfStmt(stmtId));
                if (scope === null) return null;
                const codeUnit = bound.codeUnit(scope);
                switch (codeUnit.kind) {
                  case CodeUnitKind.File:
                    innermost = null;
                    break outer;
                  case CodeUnitKind.Function:
                    innermost = codeUnit.value;
                    break outer;
                  case CodeUnitKind.FieldInitializer: {
                    const member = codeUnit.value;
                    const memberClass = bound.memberClass(member);
                    if (memberClass === null) return null;
                    parent3 = classOwnerToParent(bound.classOwner[memberClass]);
                    break;
                  }
                }
                break matched;
              }
              case ParentKind.File:
                innermost = null;
                break outer;
              case ParentKind.FnBody:
                innermost = parent.value;
                break outer;
              case ParentKind.ParamDefault: {
                const parameter = parent.value;
                innermost = bound.paramFn[parameter];
                break outer;
              }
              case ParentKind.None:
              case ParentKind.EnumInit:
              case ParentKind.ParamDecorator:
              case ParentKind.Module:
                return null;
            }
            parent3 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
            break matched;
          }
          parent3 = parentOfPattern(bound, hir.patProps[property2].value);
          break matched;
        }
        parent3 = classOwnerToParent(bound.classOwner[class_]);
        break matched;
      }
      const memberClass = bound.memberClass(member);
      if (memberClass === null) return null;
      parent3 = classOwnerToParent(bound.classOwner[memberClass]);
    }
    parent = parent3;
  }
  const functions = pinned(new Vec<u32>(64));
  let next: FnId | null = innermost;
  for (;;) {
    if (next === null) break;
    functions.push(next);
    next = fnIdSome(bound.fns[next].enclosing);
  }
  return functions;
}

function findPlainCallOf(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: ExprId): ExprId | null {
  const callee = findOutermostTypeAssertion(hir, bound, name);
  const parentOfExpr = bound.parentOfExpr(callee);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const call = parentOfExpr.value;
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const site = kind.value;
  const site2 = hir.calls[site];
  return site2.callee === callee && site2.chain === Chain.No && site2.args.isEmpty() ? call : null;
}

export function finderFindPlainParameter(self: Pinned<Finder>, function_: FnId, index: usize): SymbolId | null {
  const { hir, bound } = self;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + index;
  if (from2 >= end) return null;
  const parameter = hir.params[paramIdFrom(from2)];
  const isPlain2 =
    hir.pats[parameter.pat].kind.kind === PatKindTag.Ident && exprIdIsNone(parameter.default_) && (parameter.flags & FLAGS_REST) === 0;
  const symbol2 = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Param, value: parameter.pat }));
  if (symbol2 === null) return null;
  return isPlain2 && bound.isStableBinding(symbol2) ? symbol2 : null;
}

export function finderFindReassignedParameter(self: Pinned<Finder>, function_: FnId, index: usize): SymbolId | null {
  const { hir, bound } = self;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + index;
  if (from2 >= end) return null;
  const parameter = hir.params[paramIdFrom(from2)];
  const isPlain2 =
    hir.pats[parameter.pat].kind.kind === PatKindTag.Ident && exprIdIsNone(parameter.default_) && (parameter.flags & FLAGS_REST) === 0;
  const symbol2 = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Param, value: parameter.pat }));
  if (symbol2 === null) return null;
  const isReassigned = !bound.isStableBinding(symbol2) && !bound.isVisibleToEval(symbol2);
  return isPlain2 && isReassigned ? symbol2 : null;
}

function finderFindCallback(self: Pinned<Finder>, argument: ExprId, takesLiteral: boolean): FnId | null {
  const hir = self.hir;
  const argument2 = fileInSkipTypeAssertions(hir, argument);
  const kind = hir.exprs[argument2].kind;
  let written: ExprId;
  if (kind.kind === ExprKindTag.Fn && !takesLiteral) {
    written = argument2;
  } else if (kind.kind === ExprKindTag.Object && takesLiteral && kind.value.len === 1) {
    const properties = kind.value;
    const property = hir.props[properties.at(0)];
    const propertyKind = property.kind;
    const isPlain2 =
      (propertyKind === PropKind.Init || propertyKind === PropKind.Method) &&
      property.key.kind === PropKeyKind.Name &&
      !isProtoSetter(property);
    if (!isPlain2) return null;
    written = fileInSkipTypeAssertions(hir, property.value);
  } else {
    return null;
  }
  const kind2 = hir.exprs[written].kind;
  if (kind2.kind === ExprKindTag.Fn) return kind2.value;
  return null;
}

export function finderReadsOwnThis(self: Pinned<Finder>, function_: FnId): boolean {
  if (self.bound.fns[function_].containsThis) return true;
  const jsxTakesThis = filesAnalysis(self.files, self.file).jsxTakesThis();
  self.thisPositions ??= ThisPositions.of(self.hir, jsxTakesThis);
  const positions = self.thisPositions;
  return positions.evaluatesOwnThis(self.hir, function_);
}

export function finderReadsThisOfCall(self: Pinned<Finder>, callback: FnId): boolean {
  "use inline";
  return self.hir.fns[callback].kind !== FnKind.Arrow && finderReadsOwnThis(self, callback);
}

export function finderCanBeBody(self: Pinned<Finder>, callback: FnId, kind: InnerModuleKind, this_: ThisOfBody): boolean {
  const { hir, bound } = self;
  const record = hir.fns[callback];
  const hasOwnName = record.kind === FnKind.Expr && record.name !== ATOM_NONE;
  const flags = bound.functionFlags(callback);
  const seesItsCall = (flags & (FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL)) !== 0;
  const recordKind = record.kind;
  const isPlain2 =
    (recordKind === FnKind.Expr || recordKind === FnKind.Arrow || recordKind === FnKind.Method) &&
    (record.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0 &&
    paramIdIsNone(record.thisParam) &&
    record.body.kind === FnBodyKind.Block;
  const mayReadThis = this_ === ThisOfBody.Exports && record.kind !== FnKind.Arrow;
  if (!isPlain2 || hasOwnName || seesItsCall || (!mayReadThis && finderReadsOwnThis(self, callback))) return false;
  if (record.kind === FnKind.Arrow && bound.fileUsesArguments()) return false;
  if (kind === InnerModuleKind.CommonJs) return true;
  const range = bound.fns[callback].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let found: boolean = true;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    if (!(kind.kind === StmtKindTag.Return && exprIdIsNone(kind.value))) {
      found = false;
      break;
    }
  }
  return found;
}

function finderCollectExportedSymbols(wrappedFinder: Pinned<Finder>): void {
  const { hir, bound } = wrappedFinder;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    const kind = hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.ExportNamed) continue;
    const export_ = kind.value;
    if (hir.exports[export_].hasModuleSpecifier) continue;
    const self = hir.exports[export_].items;
    const fromStart = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i2 = fromStart; i2 < end; i2++) {
      const item = exportSpecIdFrom(i2);
      const exportedBinding = bound.exportedBinding(item);
      if (exportedBinding.kind === BindingTag.Symbol) {
        const symbol = exportedBinding.value;
        wrappedFinder.exportedSymbols.insert(symbol);
      }
    }
  }
}

function finderReadDeclaration(self: Pinned<Finder>, statement: StmtId, declaration: VarDeclId): Pinned<Candidate> | null {
  const { hir, bound } = self;
  const record = hir.varDecls[declaration];
  if (hir.pats[record.pat].kind.kind !== PatKindTag.Ident || (record.flags & FLAGS_EXPORT) !== 0) return null;
  const exprId = exprIdSome(record.init);
  if (exprId === null) return null;
  const call = fileInSkipTypeAssertions(hir, exprId);
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const site = kind.value;
  const site2 = hir.calls[site];
  if (site2.chain !== Chain.No || site2.args.len !== 1) return null;
  const known = self.helpers.certainCallee(self.files, self.file, site2.callee);
  if (known === null) return null;
  const shape = classify(known.shape);
  if (shape === null) return null;
  const callback = finderFindCallback(self, fileInIdAt(hir, site2.args, 0), shape.takesLiteral);
  if (callback === null) return null;
  if (!finderCanBeBody(self, callback, shape.kind, ThisOfBody.Unknown)) return null;
  const parameterCount = hir.fns[callback].params.len;
  const shapeKind = shape.kind;
  let exportsParameter: u32 | null;
  let moduleParameter: u32 | null;
  if (parameterCount === 0) {
    exportsParameter = null;
    moduleParameter = null;
  } else if (shapeKind === InnerModuleKind.CommonJs && parameterCount === 1) {
    const plainParameter = finderFindPlainParameter(self, callback, 0);
    if (plainParameter === null) return null;
    exportsParameter = plainParameter;
    moduleParameter = null;
  } else if (shapeKind === InnerModuleKind.CommonJs && parameterCount === 2) {
    const plainParameter = finderFindPlainParameter(self, callback, 0);
    if (plainParameter === null) return null;
    const parameter = finderFindPlainParameter(self, callback, 1);
    if (parameter === null) return null;
    exportsParameter = plainParameter;
    moduleParameter = parameter;
  } else {
    return null;
  }
  const holder = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: record.pat }));
  if (holder === null) return null;
  let isOnlySeenHere: boolean = bound.isStableBinding(holder) && !bound.isVisibleToEval(holder);
  if (isOnlySeenHere) {
    isOnlySeenHere = !self.exportedSymbols.has(holder);
  }
  if (!isOnlySeenHere) return null;
  return new Candidate(
    new InnerModule(
      callback,
      shape.kind,
      holder,
      statement,
      shape.cachesEvaluationError,
      exportsParameter,
      moduleParameter,
      /* requireParameter */ null,
      /* readsThis */ false,
      /* exportsVariable */ null,
      /* moduleVariable */ null,
    ),
    /* definedAt */ hir.exprs[call].end,
    /* sites */ new Vec<SiteTime>(),
    /* calls */ new Vec<u32>(),
    /* requests */ new Vec<u32>(),
    /* isRefused */ false,
    /* exposesModuleObject */ false,
  );
}

function finderCollectCandidates(self: Pinned<Finder>, hasHelpers: boolean): void {
  const hir = self.hir;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const statement = stmtIdFrom(all[i]);
    if (!hasHelpers) continue;
    const kind = hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Var) continue;
    const declarations = kind.value;
    if (self.decisions.isDeadStmt(statement)) continue;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    for (let i2 = fromStart; i2 < end; i2++) {
      const declaration = varDeclIdFrom(i2);
      const candidate = finderReadDeclaration(self, statement, declaration);
      if (candidate !== null) self.candidates.push(candidate);
    }
  }
  self.findBootstrap();
  if (self.bootstrap === null) finderFindBundle(self);
  const bootstrap = self.bootstrap;
  if (bootstrap !== null && !bootstrap.isBrowserify()) {
    self.bySymbol.push([bootstrap.require, Role.Require, 0xffffffff]);
    const { modules: state, cache: state2 } = bootstrap;
    self.bySymbol.push([state, Role.BootstrapState, 0xffffffff]);
    self.bySymbol.push([state2, Role.BootstrapState, 0xffffffff]);
  }
  const candidates = self.candidates.all();
  const count = candidates.length;
  for (let i = 0; i < count; i++) {
    const candidate = candidates[i];
    const module = pinned(candidate.module.copy());
    self.byCallback.push([module.callback, i]);
    const holder = symbolIdSome(module.holder);
    if (holder !== null) self.bySymbol.push([holder, Role.Holder, i]);
    const parameter = module.requireParameter;
    if (parameter !== null) self.bySymbol.push([parameter, Role.Require, i]);
    const moduleParameter = module.exportsParameter;
    if (moduleParameter !== null) self.bySymbol.push([moduleParameter, Role.ExportsParameter, i]);
    const parameter2 = module.moduleParameter;
    if (parameter2 !== null) self.bySymbol.push([parameter2, Role.ModuleParameter, i]);
  }
  sharedSortUnstableByKey<[FnId, u32], FnId>(self.byCallback.all(), entry => entry[0], u32Cmp);
  sharedSortUnstableByKey<[SymbolId, Role, u32], SymbolId>(self.bySymbol.all(), entry => entry[0], u32Cmp);
}

/** The functions that calls of wrappers run at most once, wherever the calls are. A call creates a wrapper of its own. */
function finderFindOnceCallbacks(self: Pinned<Finder>): Vec<OnceCallback> {
  const hir = self.hir;
  const callbacks = pinned(new Vec<OnceCallback>());
  const helpers = self.helpers.file(self.file);
  const hasWrapper = helpers !== null && helpers.functions.some(x => classify(x[1].shape) !== null);
  if (!hasWrapper) return callbacks.moved();
  const end = hir.exprs.length;
  for (let expression = 0; expression < end; expression++) {
    const kind = hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const site = hir.calls[call];
    if (site.chain !== Chain.No || site.args.len !== 1) continue;
    const onlyCallee = self.helpers.onlyCallee(self.files, self.file, site.callee);
    const shape = onlyCallee !== null ? classify(onlyCallee.shape) : null;
    const callback = shape !== null ? finderFindCallback(self, fileInIdAt(hir, site.args, 0), shape.takesLiteral) : null;
    if (callback !== null && finderCanBeBody(self, callback, InnerModuleKind.CommonJs, ThisOfBody.Unknown)) {
      const holder = finderFindHolderOfWrapper(self, expression);
      callbacks.push(new OnceCallback(callback, holder));
    }
  }
  sortPart(callbacks.room, 0, callbacks.length, (x, y) => fnIdCmp(x.callback, y.callback));
  return callbacks.moved();
}

function finderFindHolderOfWrapper(self: Pinned<Finder>, call: ExprId): SymbolId | null {
  const { hir, bound } = self;
  const parentOfExpr = bound.parentOfExpr(call);
  if (parentOfExpr.kind !== ParentKind.VarInit) return null;
  const declaration = parentOfExpr.value;
  const pattern = hir.varDecls[declaration].pat;
  const holder = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: pattern }));
  if (holder === null) return null;
  const isPlain2 = hir.pats[pattern].kind.kind === PatKindTag.Ident && bound.isStableBinding(holder) && !bound.isVisibleToEval(holder);
  return isPlain2 ? holder : null;
}

function finderCollectBodyParameters(
  self: Pinned<Finder>,
  nested: Lasting<OnceCallback[]>,
): Pinned<HashMap<SymbolId, [Role, FnId], typeof OfSymbolId>> {
  const parameters = pinned(HashMap.default2<SymbolId, [Role, FnId], typeof OfSymbolId>(OfSymbolId));
  for (const candidate of self.candidates.all()) {
    if (candidate.isRefused) continue;
    const module = pinned(candidate.module.copy());
    const named: [[SymbolId | null, Role], [SymbolId | null, Role], [SymbolId | null, Role]] = [
      [module.exportsParameter, Role.ExportsParameter],
      [module.moduleParameter, Role.ModuleParameter],
      [module.requireParameter, Role.Require],
    ];
    for (const [symbol, role] of [named[0], named[1], named[2]] as const) {
      parameters.extend(symbol !== null ? [symbol, [role, module.callback]] : null);
    }
  }
  for (const item of nested) {
    const callback = item.callback;
    const roles: Lasting<Role[]> = [Role.ExportsParameter, Role.ModuleParameter];
    for (let index = 0; index < 2; index++) {
      const role = roles[index];
      const symbol = finderFindPlainParameter(self, callback, index);
      parameters.extend(symbol !== null ? [symbol, [role, callback]] : null);
    }
  }
  const bootstrap = self.bootstrap;
  if (bootstrap !== null) parameters.insert(bootstrap.require, [Role.Require, FN_ID_NONE]);
  return parameters;
}

function finderCandidateOfCallback(self: Pinned<Finder>, function_: FnId): usize | null {
  const byKey = findByKey<FnId, [FnId, u32]>(self.byCallback.all(), function_, entry => entry[0]);
  return byKey !== null ? byKey[1] : null;
}

function finderHoldsNewEmptyObject(self: Pinned<Finder>, expression: ExprId): boolean {
  const { hir, bound } = self;
  const expression2 = fileInSkipTypeAssertions(hir, expression);
  const binding = bound.binding(expression2);
  if (binding.kind !== BindingTag.Symbol) return false;
  const symbol = binding.value;
  const bindingInitializer = bound.bindingInitializer(hir, symbol);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return false;
  const value = bindingInitializer.value;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  const isEmptyLiteral = kind.kind === ExprKindTag.Object && kind.value.isEmpty();
  return hir.exprs[expression2].kind.kind === ExprKindTag.Ident && isEmptyLiteral && bound.isStableBinding(symbol);
}

function finderRunsNothing(self: Pinned<Finder>, call: CallId): boolean {
  const hir = self.hir;
  const site = hir.calls[call];
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, site.callee)].kind;
  if (kind.kind === ExprKindTag.Fn) {
    const factory = kind.value;
    const known = self.helpers.function(self.file, factory);
    return known !== null && shapeHelper(known.shape) === Helper.Require;
  }
  const known = self.helpers.certainCallee(self.files, self.file, site.callee);
  if (known === null) return false;
  const helper2 = shapeHelper(known.shape);
  if (helper2 === Helper.CommonJs || helper2 === Helper.Esm) return true;
  if (helper2 === Helper.Export) {
    const range = site.args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const target = rangeFrom < to ? exprIdFrom(ids[rangeFrom]) : null;
    return target !== null && finderHoldsNewEmptyObject(self, target);
  }
  return false;
}

function finderFindEndOfHead(self: Pinned<Finder>): u32 {
  const helpers = self.helpers.file(self.file);
  const quiet = new Quiet(
    self.files.atoms,
    self.hir,
    self.bound,
    self.decisions,
    self.builtins,
    helpers !== null && helpers.headAllowsReadsOfOpenGlobals,
    call => finderRunsNothing(self, call),
  );
  return quiet.findEndOfHead();
}

export function finderFindSiteTime(self: Pinned<Finder>, call: ExprId, endOfHead: u32): SiteTime | null {
  const hir = self.hir;
  const functions = findFunctionsAround(hir, self.bound, call);
  if (functions === null) return null;
  if (functions.length === 0) return { kind: SiteTimeKind.At, value: hir.exprs[call].pos };
  const outermost = functions.room[functions.length - 1];
  const all = functions.all();
  let around: usize | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const candidate = finderCandidateOfCallback(self, all[i]);
    if (candidate !== null) {
      around = candidate;
      break;
    }
  }
  if (around !== null) return { kind: SiteTimeKind.WithBodyOf, value: around };
  return {
    kind: SiteTimeKind.At,
    value: hir.fns[outermost].kind === FnKind.Decl ? endOfHead : Math.max(endOfHead, hir.fns[outermost].start),
  };
}

export function finderIsExportsOf(self: Pinned<Finder>, module: ExprId): boolean {
  const { hir, bound } = self;
  const object = findOutermostTypeAssertion(hir, bound, module);
  const parentOfExpr = bound.parentOfExpr(object);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const member = parentOfExpr.value;
  const key = fileInMemberKey(hir, member);
  let namesExports: boolean = false;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const accessed = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (accessed === object && name === exports) namesExports = true;
  }
  const kind = hir.exprs[member].kind;
  const isPlain2 =
    (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) || (kind.kind === ExprKindTag.Index && kind.chain === Chain.No);
  const outermost = findOutermostTypeAssertion(hir, bound, member);
  const boundParentOfExpr = bound.parentOfExpr(outermost);
  let isDeletedOrCalled: boolean;
  if (boundParentOfExpr.kind === ParentKind.Expr) {
    const user = boundParentOfExpr.value;
    const kind = hir.exprs[user].kind;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) {
      isDeletedOrCalled = true;
    } else if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      // `module` is the receiver of the call.
      isDeletedOrCalled = hir.calls[call].callee === outermost;
    } else {
      isDeletedOrCalled = false;
    }
  } else {
    isDeletedOrCalled = false;
  }
  return namesExports && isPlain2 && !isDeletedOrCalled;
}

function finderRefuseOwnerOf(self: Pinned<Finder>, expression: ExprId): void {
  const functions = findFunctionsAround(self.hir, self.bound, expression);
  if (functions === null) {
    for (const candidate of self.candidates.all()) candidate.isRefused = true;
    return;
  }
  for (const function_ of functions.all()) {
    const owner = finderCandidateOfCallback(self, function_);
    if (owner !== null) {
      self.candidates.room[owner].isRefused = true;
      return;
    }
    if (self.hir.fns[function_].kind !== FnKind.Arrow) return;
  }
}

function finderReadMentions(self: Pinned<Finder>, endOfHead: u32): void {
  const { hir, bound } = self;
  const end = hir.exprs.length;
  for (let expression = 0; expression < end; expression++) {
    const kind = hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Ident) {
      if (kind.kind === ExprKindTag.NewTarget || kind.kind === ExprKindTag.Super) {
        if (!self.decisions.isDeadExpr(expression)) {
          const kind = hir.exprs[expression].kind;
          self.namesSuper ||= kind.kind === ExprKindTag.Super;
          finderRefuseOwnerOf(self, expression);
        }
        continue;
      }
      continue;
    }
    if (!bound.isEvaluatedIdent(expression) || self.decisions.isDeadExpr(expression)) continue;
    const binding = bound.binding(expression);
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const byKey = findByKey<SymbolId, [SymbolId, Role, u32]>(self.bySymbol.all(), symbol, entry => entry[0]);
    if (byKey === null) continue;
    const [, role, index] = byKey;
    const isLookedUp = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expression }) !== null;
    if (isLookedUp) {
      if (index < self.candidates.length) {
        const candidate = self.candidates.room[index];
        candidate.isRefused = true;
      } else {
        self.refuseBootstrap();
      }
      continue;
    }
    switch (role) {
      case Role.Require:
        self.readMentionOfRequire(expression, endOfHead, index);
        break;
      case Role.BootstrapState:
        if (!self.isInRequireFunction(expression)) self.refuseBootstrap();
        break;
      case Role.Holder: {
        const call = findPlainCallOf(hir, bound, expression);
        const time = call !== null ? finderFindSiteTime(self, call, endOfHead) : null;
        if (call !== null && time !== null) {
          self.candidates.room[index].sites.push(time);
          self.candidates.room[index].calls.push(call);
        } else {
          self.candidates.room[index].isRefused = true;
        }
        break;
      }
      case Role.ExportsParameter:
        break;
      default:
        if (!finderIsExportsOf(self, expression)) {
          const canEscape = self.canExposeModuleObject(index);
          self.candidates.room[index].exposesModuleObject ||= canEscape;
          self.candidates.room[index].isRefused ||= !canEscape;
        }
        break;
    }
  }
  const analysis = filesAnalysis(self.files, self.file);
  const list = hir.importEquals;
  const end2 = (list !== null ? list.all() : []).length;
  const all = bound.runtime.implicitReferences();
  for (let binding = 0; binding < end2; binding++) {
    const name = bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: binding });
    const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
    const binding2 = isEvaluated ? bound.entityRootBinding(binding) : null;
    if (binding2 === null) continue;
    if (binding2.kind === BindingTag.Symbol) {
      const symbol = binding2.value;
      const byKey = findByKey<SymbolId, [SymbolId, Role, u32]>(self.bySymbol.all(), symbol, entry => entry[0]);
      if (byKey !== null) {
        const index = byKey[2];
        if (index < self.candidates.length) {
          const candidate = self.candidates.room[index];
          candidate.isRefused = true;
        } else {
          self.refuseBootstrap();
        }
      }
    }
  }
  for (const binding of all) {
    const node = binding.node;
    if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
    const binding2 = binding.binding;
    if (binding2.kind === BindingTag.Symbol) {
      const symbol = binding2.value;
      const byKey = findByKey<SymbolId, [SymbolId, Role, u32]>(self.bySymbol.all(), symbol, entry => entry[0]);
      if (byKey !== null) {
        const index = byKey[2];
        if (index < self.candidates.length) {
          const candidate = self.candidates.room[index];
          candidate.isRefused = true;
        } else {
          self.refuseBootstrap();
        }
      }
    }
  }
}

function finderFindFirstCalls(self: Pinned<Finder>): Vec<u32> {
  const count = self.candidates.length;
  const each = pinned(new Vec<u32>());
  const calledInBody = pinned(vecOf(madeTimes(count, (): Pinned<Vec<u32>> => each.clone())));
  const pending = pinned(new BinaryHeap<[u32, u32], typeof OfU32AndU322>(new Vec<[u32, u32]>(), OfU32AndU322));
  const all = self.candidates.all();
  const allCount = all.length;
  for (let i = 0; i < allCount; i++) {
    const candidate = all[i];
    for (const site of candidate.sites.all()) {
      if (site.kind === SiteTimeKind.At) {
        const position = site.value;
        pending.push([position, i]);
      } else {
        const around = site.value;
        calledInBody.room[around].push(i);
      }
    }
  }
  const candidates = self.candidates.all();
  const calledInBodyAll = calledInBody.all();
  const count2 = Math.min(candidates.length, calledInBodyAll.length);
  for (let i = 0; i < count2; i++) {
    const candidate = candidates[i];
    const called = calledInBodyAll[i];
    if (candidate.isRefused) {
      for (const item of called.all()) pending.push([candidate.definedAt, item]);
    }
  }
  const firstCalls = pinned(vecOf(filled<u32>(count, 0xffffffff)));
  const isKnown = pinned(vecOf(filled(count, false)));
  for (let item = pending.pop(); item !== null; item = pending.pop()) {
    const [time, index] = item;
    const old = isKnown.room[index];
    isKnown.room[index] = true;
    if (old) continue;
    firstCalls.room[index] = time;
    const candidate = self.candidates.room[index];
    if (candidate.isRefused) continue;
    const start = Math.max(time, candidate.definedAt);
    for (const item of calledInBody.room[index].all()) pending.push([start, item]);
  }
  return firstCalls.moved();
}

function finderFindBodyOfParameter(
  self: Pinned<Finder>,
  parameters: Pinned<HashMap<SymbolId, [Role, FnId], typeof OfSymbolId>>,
  expression: ExprId,
  sought: Role,
): FnId | null {
  const expression2 = fileInSkipTypeAssertions(self.hir, expression);
  const kind = self.hir.exprs[expression2].kind;
  const binding = self.bound.binding(expression2);
  if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
  const symbol = binding.value;
  const finish = parameters.lookUp(symbol);
  if (finish === undefined) return null;
  const [role, body] = finish;
  return role === sought ? body : null;
}

/** The body whose exports `expression` reads: `exports`, `module.exports`. */
function finderFindOwnerOfExports(
  self: Pinned<Finder>,
  parameters: Pinned<HashMap<SymbolId, [Role, FnId], typeof OfSymbolId>>,
  expression: ExprId,
): FnId | null {
  const expression2 = fileInSkipTypeAssertions(self.hir, expression);
  const key = fileInMemberKey(self.hir, expression2);
  if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === exports) {
    const module = key[0];
    return finderFindBodyOfParameter(self, parameters, module, Role.ModuleParameter);
  }
  if (key !== null) return null;
  return finderFindBodyOfParameter(self, parameters, expression2, Role.ExportsParameter);
}

/** A statement of the body evaluates the expression. */
function finderIsEvaluatedByBody(self: Pinned<Finder>, body: FnId, expression: ExprId): boolean {
  for (;;) {
    const parentOfExpr = self.bound.parentOfExpr(expression);
    let statement: StmtId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const outer = parentOfExpr.value;
        const kind = self.hir.exprs[outer].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.value === expression) {
          expression = outer;
          continue;
        }
        if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
          expression = outer;
          continue;
        }
        return false;
      }
      case ParentKind.Stmt:
        statement = parentOfExpr.value;
        break;
      case ParentKind.VarInit: {
        const declaration = parentOfExpr.value;
        statement = self.bound.varStmt[declaration];
        break;
      }
      default:
        return false;
    }
    const stmtId = stmtIdSome(statement);
    return stmtId !== null && equalsParent(self.bound.parentOfStmt(stmtId), { kind: ParentKind.FnBody, value: body });
  }
}

/** `() => value`, `function () { return value; }` */
function finderFindValueOfGetter(self: Pinned<Finder>, getter: ExprId): ExprId | null {
  const hir = self.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, getter)].kind;
  if (kind.kind !== ExprKindTag.Fn) return null;
  const function_ = kind.value;
  const body = hir.fns[function_].body;
  if (body.kind === FnBodyKind.Expr) return body.value;
  if (body.kind === FnBodyKind.Block) {
    const statements = body.value;
    if (statements.len === 1) {
      const kind = hir.stmts[fileInIdAt(hir, statements, 0)].kind;
      if (kind.kind === StmtKindTag.Return) return exprIdSome(kind.value);
      return null;
    }
  }
  return null;
}

/** `__webpack_require__.d(exports, { Name: () => Name })`, `__webpack_require__.d(exports, "Name", function () { return Name; })` */
function finderCollectDefinedExports(
  self: Pinned<Finder>,
  parameters: Pinned<HashMap<SymbolId, [Role, FnId], typeof OfSymbolId>>,
  call: CallId,
  found: Pinned<HashMap<[FnId, SemaAtom | null], ExprId, typeof OfFnIdAndMaybeAtomAtom>>,
): void {
  const hir = self.hir;
  const site = hir.calls[call];
  if (site.chain !== Chain.No || !(site.args.len >= 2 && site.args.len <= 3)) return;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, site.callee));
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return;
  const holder = key[0];
  const exports = fileInIdAt(hir, site.args, 0);
  const body = finderFindOwnerOfExports(self, parameters, exports);
  if (body === null) return;
  const holder2 = finderFindBodyOfParameter(self, parameters, holder, Role.Require);
  if (holder2 === null) return;
  const second = fileInSkipTypeAssertions(hir, fileInIdAt(hir, site.args, 1));
  const kind = hir.exprs[second].kind;
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    if (site.args.len === 2) {
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = propIdFrom(i);
        const propertyKey = fileInRuntimePropertyKey(hir, property);
        if (propertyKey.kind === PropKeyKind.Name) {
          const name = propertyKey.value;
          const kind = hir.props[property].kind;
          if (kind === PropKind.Init || kind === PropKind.Method) {
            const value = finderFindValueOfGetter(self, hir.props[property].value);
            if (value !== null) found.insert([body, name], value);
          }
        }
      }
      return;
    }
  }
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    if ((site.args.len as usize) === 3) {
      const value = finderFindValueOfGetter(self, fileInIdAt(hir, site.args, 2));
      if (value !== null) found.insert([body, name], value);
    }
  }
}

/** The last store of a name decides where a statement of the body makes it; another store decides where it is the only one. */
function finderCollectStoredExports(
  self: Pinned<Finder>,
  nested: Lasting<OnceCallback[]>,
): Pinned<HashMap<[FnId, SemaAtom | null], ExprId, typeof OfFnIdAndMaybeAtomAtom>> {
  const hir = self.hir;
  const found = pinned(HashMap.default2<[FnId, SemaAtom | null], ExprId, typeof OfFnIdAndMaybeAtomAtom>(OfFnIdAndMaybeAtomAtom));
  const parameters = finderCollectBodyParameters(self, nested);
  if (parameters.rows.keys.length === 0) return found;
  const stores = pinned(HashMap.default2<[FnId, SemaAtom | null], ExportStores, typeof OfFnIdAndMaybeAtomAtom>(OfFnIdAndMaybeAtomAtom));
  const end = hir.exprs.length;
  for (let node = 0; node < end; node++) {
    const kind = hir.exprs[node].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      finderCollectDefinedExports(self, parameters, call, found);
    } else if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      const key = fileInMemberKey(hir, target);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const whole = name === exports ? finderFindBodyOfParameter(self, parameters, object, Role.ModuleParameter) : null;
      let body: u32;
      let name2: u32 | null;
      if (whole !== null) {
        body = whole;
        name2 = null;
      } else {
        const body2 = finderFindOwnerOfExports(self, parameters, object);
        if (body2 !== null) {
          body = body2;
          name2 = name;
        } else {
          continue;
        }
      }
      if (self.decisions.isDeadExpr(target)) continue;
      let store: ExportStores = new ExportStores(
        /* last */ value,
        hir.exprs[node].pos,
        finderIsEvaluatedByBody(self, body, node),
        /* isOnly */ true,
      );
      const default_ = store;
      const entry = entryAndModify<[FnId, SemaAtom | null], ExportStores>(stores.entry([body, name2]), known => {
        store = store.withIsOnly(false);
        known.value = known.value.withIsOnly(false);
        if (known.value.position < store.position) {
          known.value = store;
          return;
        }
      });
      let exportStores: Aim<ExportStores>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        const at = it.at;
        exportStores = new ToItem<ExportStores>(it.rows.values, at);
      } else {
        const it = entry.value;
        const at = it.rows.add(it.hash, it.key, default_);
        exportStores = new ToItem<ExportStores>(it.rows.values, at);
      }
    }
  }
  const iterator = pinned(stores.intoIter());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [key, store] = next;
    if (store.isLastInBody || store.isOnly) found.insert(key, store.last);
  }
  return found;
}

function finderCountHoldersByStatement(self: Pinned<Finder>): Pinned<HashMap<StmtId, usize, typeof OfStmtId>> {
  const counts = pinned(HashMap.default2<StmtId, usize, typeof OfStmtId>(OfStmtId));
  for (const candidate of self.candidates.all()) {
    if (candidate.isRefused) continue;
    const x = counts.findOrInsert(candidate.module.statement, 0);
    counts.rows.values.room[x] = counts.rows.values.room[x] + 1;
  }
  return counts;
}

function finderCountDeclarations(self: Pinned<Finder>, statement: StmtId): usize {
  "use inline";
  const kind = self.hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Var) return kind.value.len;
  return 0;
}

function finderRefuseMisfits(self: Pinned<Finder>): void {
  const firstCalls = pinned(finderFindFirstCalls(self));
  const all = self.candidates.all();
  const firstCallsAll = firstCalls.all();
  const count = Math.min(all.length, firstCallsAll.length);
  for (let i = 0; i < count; i++) {
    const candidate = all[i];
    const firstCall = firstCallsAll[i];
    candidate.isRefused ||= firstCall < candidate.definedAt;
  }
  self.refuseBodiesNamingOuterScope();
  self.findIdsOfModules();
  const holders = finderCountHoldersByStatement(self);
  const end = self.candidates.length;
  for (let index = 0; index < end; index++) {
    const statement = self.candidates.room[index].module.statement;
    if (stmtIdIsNone(statement)) continue;
    const finish = holders.lookUp(statement);
    const declaresHoldersAlone = finish !== undefined && finish === finderCountDeclarations(self, statement);
    self.candidates.room[index].isRefused ||= !declaresHoldersAlone;
  }
  self.settleBootstrap();
}

function finderFinish(self: Pinned<Finder>, onceCallbacks: Lasting<OnceCallback[]>): Pinned<FileModules> {
  const all = self.candidates.all();
  const vec = pinned(new Vec<Pinned<InnerModule>>());
  for (const item of all) {
    if (item.isRefused) continue;
    vec.push(item.acceptedModule());
  }
  const modules = vec.all();
  const byCallback = pinned(roomy<[u32, u32]>(modules.length));
  const calls = pinned(new Vec<[u32, u32]>());
  const requests = pinned(new Vec<[u32, u32]>());
  const vec2 = pinned(new Vec<Pinned<Candidate>>());
  for (const item of all) {
    if (item.isRefused) continue;
    vec2.push(item);
  }
  const candidates = vec2.all();
  const count = candidates.length;
  for (let i = 0; i < count; i++) {
    const candidate = candidates[i];
    for (const request of candidate.requests.all()) requests.push([request, i]);
    byCallback.push([candidate.module.callback, i]);
    for (const call of candidate.calls.all()) calls.push([call, i]);
  }
  sortPart(byCallback.room, 0, byCallback.length, (x, y) => fnIdCmp(x[0], y[0]));
  sortPart(calls.room, 0, calls.length, (x, y) => exprIdCmp(x[0], y[0]));
  sortPart(requests.room, 0, requests.length, (x, y) => exprIdCmp(x[0], y[0]));
  const nested = pinned(vecOf(onceCallbacks.slice()));
  nested.retain(it => findByKey<FnId, [FnId, u32]>(byCallback.all(), it.callback, entry => entry[0]) === null);
  const storedExports = finderCollectStoredExports(self, nested.all());
  const nestedBodies = listNestedBodies(nested.all());
  mappedList<OnceCallback, u32>(nested.all(), item => item.callback).all();
  const namesOfRequire = self.namesOfRequire();
  const helpers = self.helpersOfBootstrap();
  return new FileModules(
    modules,
    byCallback.all(),
    calls.all(),
    requests.all(),
    self.namesSuper,
    helpers,
    namesOfRequire,
    storedExports.moved(),
    nestedBodies,
  );
}

function listNestedBodies(nested: Lasting<OnceCallback[]>): Lasting<[SymbolId, FnId][]> {
  const bodies = pinned(new Vec<[u32, u32]>());
  for (const item of nested) {
    const f = (it: OnceCallback): [SymbolId, FnId] | null => {
      const holder = it.holder;
      if (holder === null) return null;
      return [holder, it.callback];
    };
    const symbolId = f(item);
    if (symbolId === null) continue;
    bodies.push(symbolId);
  }
  sortPart(bodies.room, 0, bodies.length, (x, y) => symbolIdCmp(x[0], y[0]) || fnIdCmp(x[1], y[1]));
  return bodies.all();
}

function newFinder(
  files: Files,
  helpers: Pinned<KnownHelpers>,
  everyObjectHas: (a: SemaAtom) => boolean,
  replacedBuiltins: Lasting<u32[]>,
  file: FileId,
): Pinned<Finder> | null {
  const compiledModule = filesCompiled(files, file);
  if (compiledModule === null) return null;
  const source = parsedSource(files, file);
  if (source === null) return null;
  return new Finder(
    files,
    helpers,
    file,
    files.hir(file),
    files.bound(file),
    compiledModule.analysis.decisions,
    source.builtins,
    /* exportedSymbols */ HashSet.default2(OfSymbolId),
    /* candidates */ new Vec<Pinned<Candidate>>(),
    /* byCallback */ new Vec<[u32, u32]>(),
    /* bySymbol */ new Vec<[u32, Role, u32]>(),
    /* namesSuper */ false,
    /* thisPositions */ null,
    /* bootstrap */ null,
    everyObjectHas,
    replacedBuiltins,
  );
}

/** A bundle of browserify's that loads nothing from outside: its runtime calls the file's `require` for names that no body has, and has a body for each name. */
export function isClosedBundle(
  files: Files,
  helpers: Pinned<KnownHelpers>,
  everyObjectHas: (a: SemaAtom) => boolean,
  replacedBuiltins: Lasting<u32[]>,
  file: FileId,
  platform: Platforms,
): boolean {
  const finder = newFinder(files, helpers, everyObjectHas, replacedBuiltins, file);
  if (finder === null) return false;
  const mentions = finderFindMentionsOfRequire(finder, platform);
  if (mentions === null) return false;
  finderCollectExportedSymbols(finder);
  finderCollectCandidates(finder, helpers.hasFunctions(file));
  const endOfHead = finderFindEndOfHead(finder);
  finderReadMentions(finder, endOfHead);
  finderRefuseMisfits(finder);
  const bootstrap = finder.bootstrap;
  if (bootstrap === null) return false;
  const isBrowserify = symbolIdIsNone(bootstrap.require) && exprIdIsSome(bootstrap.call);
  if (!isBrowserify) return false;
  const found = mentions.all().every(item => {
    const around = findFunctionsAround(finder.hir, finder.bound, item);
    return around !== null && holdsFor(bootstrap.function_, function2 => around.all().includes(function2));
  });
  return found;
}

function findInFile(
  files: Files,
  helpers: Pinned<KnownHelpers>,
  everyObjectHas: (a: SemaAtom) => boolean,
  replacedBuiltins: Lasting<u32[]>,
  file: FileId,
): Pinned<FileModules> {
  const finder = newFinder(files, helpers, everyObjectHas, replacedBuiltins, file);
  if (finder === null) return FileModules.default();
  finderCollectExportedSymbols(finder);
  finderCollectCandidates(finder, helpers.hasFunctions(file));
  const onceCallbacks = pinned(finderFindOnceCallbacks(finder));
  if (finder.candidates.length === 0) {
    const storedExports = finderCollectStoredExports(finder, onceCallbacks.all());
    const nestedBodies = listNestedBodies(onceCallbacks.all());
    mappedList<OnceCallback, u32>(onceCallbacks.all(), item => item.callback).all();
    return new FileModules(
      /* modules */ [],
      /* byCallback */ [],
      /* calls */ [],
      /* requests */ [],
      /* namesSuper */ false,
      /* helpers */ [],
      /* namesOfRequire */ [],
      storedExports.moved(),
      nestedBodies,
    );
  }
  const endOfHead = finderFindEndOfHead(finder);
  finderReadMentions(finder, endOfHead);
  finderRefuseMisfits(finder);
  return finderFinish(finder, onceCallbacks.all());
}
