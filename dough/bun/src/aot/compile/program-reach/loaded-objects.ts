"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, filled, pinned, searchBy, sortPart, vecOf } from "../../../../rust/vec.ts";
import {
  BindingKind,
  BindingStability,
  BindingTag,
  ConstantKind,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_MENTIONS_OWN_NAME,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  NodeDataKind,
  equalsModuleRef,
  fileInSkipTypeAssertions,
  symbolIdCmp,
} from "../../../ahead.ts";
import { FileScan, type Interest, InterestKind, isOnlyRead, moduleWithCode } from "../program-reach.ts";
import { ExportBindingKind, type ImportBinding, ImportBindingKind } from "../../modules/bindings.ts";
import { moduleGraphExports, moduleGraphMemberBinding } from "../../modules/graph.ts";
import { callsPromiseAll, findMethodOfPromise } from "../../modules/names-of-import-calls.ts";
import type { ModuleRef } from "../../modules/plan.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { ImportPhase } from "../../../codegen/aot-schema.ts";
import { subarray } from "dough";
import { KNOWN_then, type SemaAtom } from "../../../sema/atom.ts";
import {
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  type SymbolId,
  getValueOfParent,
  symbolIdSome,
} from "../../../sema/bind/index.ts";
import {
  type Binding,
  type BindingInitializer,
  BindingInitializerKind,
  CodeUnitKind,
  type ParameterVarCopy,
  bindingInitializerFunction,
  hasMappedArguments,
} from "../../../sema/bind/runtime.ts";
import { FoldedValueKind } from "../../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REST,
  FnBodyKind,
  type FnId,
  FnKind,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  PropKind,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  UnOp,
  VarKind,
  exprIdFrom,
  exprIdSome,
  fileInIdAt,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdSome,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { fileInRuntimeBindingKey, fileInRuntimePropertyKey } from "../../../sema/hir/runtime-syntax.ts";
import { filesAnalysis } from "../../../sema/program/code-graph.ts";

const MOST_STEPS_TO_PROMISE: usize = 16;

export const enum Holds {
  Object,
  Promise,
}

export class NameRead implements Value {
  constructor(
    readonly name: SemaAtom,
    readonly isCalled: boolean,
    readonly isVariable: boolean,
  ) {}
}

/** What the search asks of a file, found when it is asked for the first time. */
export class ReferencesOfFile implements Value {
  constructor(
    public bySymbol: ReferencesBySymbol | null,
    /** Sorted: the variables of the file that other files read, or that no expression names where they are read. */
    public readElsewhere: Pinned<Vec<SymbolId>> | null,
  ) {}

  moved(): ReferencesOfFile {
    return new ReferencesOfFile(this.bySymbol, this.readElsewhere);
  }

  static default(): Pinned<ReferencesOfFile> {
    return new ReferencesOfFile(null, null);
  }
}

class ReferencesBySymbol implements Value {
  constructor(
    /** Where the references to each symbol begin. */
    readonly firsts: Pinned<Vec<u32>>,
    readonly references: Pinned<Vec<ExprId>>,
  ) {}

  static collect(scan: Pinned<FileScan>): ReferencesBySymbol {
    const { hir, bound } = scan;
    const decisions = filesAnalysis(scan.input.files, scan.file).decisions;
    const end = scan.hir.exprs.length;
    const named = pinned(new Vec<[u32, u32]>());
    for (let item = 0; item < end; item++) {
      if (!(
        bound.isEvaluatedIdent(item) &&
        hir.exprs[item].kind.kind === ExprKindTag.Ident &&
        !decisions.isDeadExpr(item) &&
        !bound.isInTypeQuery(item)
      ))
        continue;
      const binding = bound.binding(item);
      const symbolId: [SymbolId, ExprId] | null = binding.kind === BindingTag.Symbol ? [binding.value, item] : null;
      if (symbolId === null) continue;
      named.push(symbolId);
    }
    const all = named.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const item2 = item[0] + 1;
      if (top === null || orderOf(item2, top) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const symbolCount = best ?? 0;
    const firsts = pinned(vecOf<u32>(filled<u32>(symbolCount + 1, 0)));
    const namedAll = named.all();
    for (const [symbol] of namedAll) {
      const at = symbol + 1;
      firsts.room[at] = (firsts.room[at] + 1) >>> 0;
    }
    let count: u32 = 0;
    const firstsAll = firsts.all();
    for (let i = 0; i < firstsAll.length; i++) {
      count = (count + firstsAll[i]) >>> 0;
      firstsAll[i] = count;
    }
    const places = pinned(firsts.clone());
    const references = pinned(vecOf<u32>(filled<u32>(named.length, 0)));
    const all2 = named.all();
    for (const [symbol, reference] of all2) {
      references.room[places.room[symbol]] = reference;
      places.room[symbol] = (places.room[symbol] + 1) >>> 0;
    }
    return new ReferencesBySymbol(firsts, references);
  }

  of(symbol: SymbolId): Lasting<ExprId[]> {
    const to = symbol + 2;
    if (symbol <= to && to <= this.firsts.length && to - symbol === 2) {
      const first = this.firsts.room[symbol];
      const end = this.firsts.room[symbol + 1];
      return subarray(this.references.room, first, end);
    }
    return [];
  }
}

class Search implements Value {
  constructor(
    readonly scan: Pinned<FileScan>,
    readonly pending: Inline<Pinned<Vec<[ExprId, Holds]>>>,
    readonly variables: Inline<Pinned<Vec<[SymbolId, Holds]>>>,
    readonly functions: Inline<Pinned<Vec<[FnId, Holds]>>>,
    readonly callbacksOfThen: Inline<Pinned<Vec<[FnId, ExprId]>>>,
    readonly names: Inline<Pinned<Vec<NameRead>>>,
  ) {}

  follow(this: Pinned<Search>, value: ExprId, holds: Holds): true | null {
    const parent2 = this.scan.findParent(value);
    const value2 = parent2[0];
    const parent: Parent = parent2[1];
    switch (parent.kind) {
      case ParentKind.Expr: {
        const user = parent.value;
        const exprId = exprIdSome(user);
        if (exprId === null) return null;
        return this.followIntoExpression(exprId, value2, holds);
      }
      case ParentKind.Stmt: {
        const statement = parent.value;
        const stmtId = stmtIdSome(statement);
        if (stmtId === null) return null;
        return this.followIntoStatement(stmtId, value2, holds);
      }
      case ParentKind.VarInit: {
        const declaration = parent.value;
        const declaration2 = this.scan.hir.varDecls[declaration];
        const kind = declaration2.kind;
        if (kind === VarKind.Var || kind === VarKind.Let || kind === VarKind.Const) return this.followIntoPattern(declaration2.pat, holds);
        return null;
      }
      case ParentKind.FnBody: {
        const function_ = parent.value;
        return this.followOutOf(function_, holds);
      }
      default:
        return null;
    }
  }

  followIntoStatement(this: Pinned<Search>, statement: StmtId, value: ExprId, holds: Holds): true | null {
    const kind = this.scan.hir.stmts[statement].kind;
    {
      let test: ExprId;
      arm: {
        switch (kind.kind) {
          case StmtKindTag.Expr:
            return true;
          case StmtKindTag.If:
            test = kind.test;
            break arm;
          case StmtKindTag.While:
            test = kind.test;
            break arm;
          case StmtKindTag.DoWhile:
            test = kind.test;
            break arm;
          case StmtKindTag.For: {
            const { test, update } = kind;
            return test === value || update === value ? true : null;
          }
          case StmtKindTag.Return: {
            const function_: FnId | null = fileScanFindFunctionAround(this.scan, statement);
            if (function_ === null) return null;
            return this.followOutOf(function_, holds);
          }
          default:
            return null;
        }
        unreachable();
      }
      return test === value ? true : null;
    }
  }

  followIntoExpression(this: Pinned<Search>, user: ExprId, value: ExprId, holds: Holds): true | null {
    const kind = this.scan.hir.exprs[user].kind;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Await:
          this.resolvePromiseWith(holds);
          this.pending.push([user, Holds.Object]);
          break matched;
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
          return this.followIntoMember(user, value, holds);
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not || kind.op === UnOp.Typeof || kind.op === UnOp.Void) break matched;
          break;
        case ExprKindTag.Binary: {
          const op = kind.op;
          const { left, right } = kind;
          matched2: {
            arm: {
              switch (op) {
                case BinOp.And:
                case BinOp.Comma:
                  if (left === value) break matched2;
                  break arm;
                case BinOp.Or:
                case BinOp.Nullish:
                  break arm;
                case BinOp.EqEqEq:
                case BinOp.NotEqEq:
                  break matched2;
                case BinOp.EqEq:
                case BinOp.NotEq:
                  return this.isNullOrUndefined(left === value ? right : left) || null;
                default:
                  return null;
              }
              unreachable();
            }
            this.pending.push([user, holds]);
          }
          break matched;
        }
        case ExprKindTag.Cond:
          if (kind.test !== value) this.pending.push([user, holds]);
          break matched;
        case ExprKindTag.Assign: {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const { target, value: assigned } = kind;
          return this.followAssignment(user, op, target, assigned === value, holds);
        }
        case ExprKindTag.Array:
          return this.followIntoPromiseAll(user, value, holds);
      }
      return null;
    }
    return true;
  }

  isNullOrUndefined(this: Pinned<Search>, expression: ExprId): boolean {
    const scan = this.scan;
    const decisions = filesAnalysis(scan.input.files, scan.file).decisions;
    const constant = decisions.constant(scan.hir, fileInSkipTypeAssertions(scan.hir, expression));
    if (
      constant.kind === FoldedValueKind.Constant &&
      (constant.value.kind === ConstantKind.Null || constant.value.kind === ConstantKind.Undefined)
    )
      return true;
    return false;
  }

  /** Resolving a promise with an object calls the object's `then`. */
  resolvePromiseWith(this: Pinned<Search>, holds: Holds): void {
    "use inline";
    if (holds === Holds.Object) {
      this.names.push(new NameRead(KNOWN_then, true, false));
    }
  }

  followAssignment(
    this: Pinned<Search>,
    assignment: ExprId,
    op: BinOp | null,
    target: ExprId,
    isAssigned: boolean,
    holds: Holds,
  ): true | null {
    const { hir, bound } = this.scan;
    if (op === null && !isAssigned) return true;
    if (!(op === null || (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)))) return null;
    this.pending.push([assignment, holds]);
    if (!isAssigned) return true;
    const target2 = fileInSkipTypeAssertions(hir, target);
    const kind = hir.exprs[target2].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const staticBinding: Binding | null = bound.staticBinding(target2);
      if (staticBinding === null) return null;
      if (staticBinding.kind === BindingTag.Symbol) {
        const variable = staticBinding.value;
        return this.followIntoVariable(variable, holds);
      }
      return null;
    }
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      if (holds === Holds.Object) {
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const kind = hir.props[property].kind;
          const isName = kind === PropKind.Init || kind === PropKind.Shorthand;
          const propertyKey = fileInRuntimePropertyKey(hir, property);
          if (propertyKey.kind === PropKeyKind.Name && isName) {
            const name = propertyKey.value;
            this.readNameByPattern(name, false);
          } else {
            return null;
          }
        }
        return true;
      }
    }
    return null;
  }

  readNameByPattern(this: Pinned<Search>, name: SemaAtom, isVariable: boolean): void {
    this.names.push(new NameRead(name, false, isVariable));
  }

  followIntoMember(this: Pinned<Search>, member: ExprId, object: ExprId, holds: Holds): true | null {
    const scan = this.scan;
    const key = fileInMemberKey(scan.hir, member);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
    const readFrom = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (readFrom !== object) return null;
    switch (holds) {
      case Holds.Object:
        if (isOnlyRead(scan.hir, scan.bound, member)) {
          const binding = moduleGraphMemberBinding(scan.input.graph, scan.file, member);
          this.names.push(new NameRead(name, scan.isCalled(member), binding !== null && binding.kind === ImportBindingKind.Variable));
          return true;
        }
        return null;
      default:
        return this.followIntoMethodOfPromise(member, name);
    }
  }

  findCallOf(this: Pinned<Search>, callee: ExprId): [ExprId, CallId] | null {
    const parent = this.scan.findParent(callee);
    if (parent[1].kind !== ParentKind.Expr) return null;
    const parentCallee = parent[0];
    const user = getValueOfParent(parent[1]);
    const exprId = exprIdSome(user);
    if (exprId === null) return null;
    const kind = this.scan.hir.exprs[exprId].kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (this.scan.hir.calls[call].callee === parentCallee) return [user, call];
    }
    return null;
  }

  followIntoMethodOfPromise(this: Pinned<Search>, method: ExprId, name: SemaAtom): true | null {
    const hir = this.scan.hir;
    const callOf: [ExprId, CallId] | null = this.findCallOf(method);
    if (callOf === null) return null;
    const written = callOf[0];
    const call = callOf[1];
    const methodOfPromise: BuiltinId | null = findMethodOfPromise(this.scan.input.files.atoms, name);
    if (methodOfPromise === null) return null;
    if (methodOfPromise === BuiltinId.PromisePrototypeCatch || methodOfPromise === BuiltinId.PromisePrototypeFinally) {
      this.pending.push([written, Holds.Promise]);
      return true;
    }
    if (methodOfPromise === BuiltinId.PromisePrototypeThen) {
      const range = hir.calls[call].args.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      if (!(from < to)) {
        this.pending.push([written, Holds.Promise]);
        return true;
      }
      const first = exprIdFrom(all[from]);
      if (this.isNullOrUndefined(first)) {
        this.pending.push([written, Holds.Promise]);
        return true;
      }
      const parameter: PatId | null | undefined = this.enterCallbackOfThen(written, first);
      if (parameter === undefined) return null;
      if (parameter !== null) return this.followIntoPattern(parameter, Holds.Object);
      return true;
    }
    return null;
  }

  /** The first parameter of the function that is written as the argument of a call of `then`. */
  enterCallbackOfThen(this: Pinned<Search>, call: ExprId, argument: ExprId): PatId | null | undefined {
    const { hir, bound } = this.scan;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
    if (kind.kind !== ExprKindTag.Fn) return undefined;
    const callback = kind.value;
    const function_ = hir.fns[callback];
    const waysToArguments = FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL | FUNCTION_FLAGS_MENTIONS_OWN_NAME;
    const kind2 = function_.kind;
    const isInSight = kind2 === FnKind.Arrow || (kind2 === FnKind.Expr && (bound.functionFlags(callback) & waysToArguments) === 0);
    if (!isInSight || (function_.flags & FLAGS_GENERATOR) !== 0) return undefined;
    this.callbacksOfThen.push([callback, call]);
    const fromStart = function_.params.start;
    const end = (function_.params.start + function_.params.len) >>> 0;
    let found: u32 | null = null;
    for (let i = fromStart; i < end; i++) {
      found = paramIdFrom(i);
      break;
    }
    const parameter = found;
    if (parameter !== null && (hir.params[parameter].flags & FLAGS_REST) !== 0) return undefined;
    return parameter !== null ? hir.params[parameter].pat : null;
  }

  followIntoPromiseAll(this: Pinned<Search>, list: ExprId, value: ExprId, holds: Holds): true | null {
    const hir = this.scan.hir;
    const files = this.scan.input.files;
    const kind = hir.exprs[list].kind;
    if (kind.kind !== ExprKindTag.Array) return null;
    const items = kind.value;
    const isSpread = (exprId: ExprId): boolean => {
      if (hir.exprs[exprId].kind.kind === ExprKindTag.Spread) return true;
      return false;
    };
    const range: [usize, usize] = items.range();
    const all = hir.ids;
    const from = range[0];
    const to = range[1];
    if (anyFrom(from, to, i => isSpread(exprIdFrom(all[i])))) return null;
    const itemsRange: [usize, usize] = items.range();
    const ids = hir.ids;
    const itemsRangeFrom = itemsRange[0];
    const itemsRangeTo = itemsRange[1];
    const place = positionFrom(itemsRangeFrom, itemsRangeTo, i => exprIdFrom(ids[i]) === value);
    if (place === null) return null;
    const parent2 = this.scan.findParent(list);
    if (parent2[1].kind !== ParentKind.Expr) return null;
    const list2 = parent2[0];
    const exprId = getValueOfParent(parent2[1]);
    const some2 = exprIdSome(exprId);
    if (some2 === null) return null;
    const kind2 = hir.exprs[some2].kind;
    if (kind2.kind !== ExprKindTag.Call) return null;
    const call = kind2.value;
    const call2 = hir.calls[call];
    if (!callsPromiseAll(files, this.scan.file, call2.callee) || call2.args.len !== 1 || fileInIdAt(hir, call2.args, 0) !== list2)
      return null;
    this.resolvePromiseWith(holds);
    const parent3 = this.scan.findParent(exprId);
    const all2 = parent3[0];
    const parent: Parent = parent3[1];
    if (parent.kind === ParentKind.Stmt) {
      const statement = parent.value;
      return hir.stmts[statement].kind.kind === StmtKindTag.Expr ? true : null;
    }
    if (parent.kind === ParentKind.Expr) {
      const user = parent.value;
      const kind = hir.exprs[user].kind;
      if (kind.kind === ExprKindTag.Await) {
        const parent = this.scan.findParent(user);
        if (parent[1].kind === ParentKind.VarInit) {
          const declaration = getValueOfParent(parent[1]);
          const pattern = hir.varDecls[declaration].pat;
          return this.followIntoElement(pattern, place);
        }
        if (parent[1].kind === ParentKind.Stmt) {
          const statement = getValueOfParent(parent[1]);
          return (hir.stmts[statement].kind as StmtKind).kind === StmtKindTag.Expr ? true : null;
        }
        return null;
      }
      if (kind.kind === ExprKindTag.Dot) {
        const { obj, name } = kind;
        if (obj === all2) {
          const method: BuiltinId | null = findMethodOfPromise(files.atoms, name);
          if (method === null) return null;
          if ((method as BuiltinId) !== BuiltinId.PromisePrototypeThen) return null;
          const callOf: [ExprId, CallId] | null = this.findCallOf(user);
          if (callOf === null) return null;
          const written = callOf[0];
          const call = callOf[1];
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const rangeFrom = range[0];
          const to = range[1];
          if (!(rangeFrom < to)) return null;
          const first = exprIdFrom(ids[rangeFrom]);
          const pattern: PatId | null | undefined = this.enterCallbackOfThen(written, first);
          if (pattern === undefined) return null;
          if (pattern !== null) return this.followIntoElement(pattern, place);
          return true;
        }
      }
      return null;
    }
    return null;
  }

  followIntoElement(this: Pinned<Search>, list: PatId, index: usize): true | null {
    const hir = this.scan.hir;
    const kind = hir.pats[list].kind;
    if (kind.kind !== PatKindTag.Array) return null;
    const elements = kind.value;
    const from = elements.start;
    const end = (elements.start + elements.len) >>> 0;
    if (anyFrom(from, end, i => hir.patElems[patElemIdFrom(i)].isRest)) return null;
    const fromStart = elements.start;
    const end2 = (elements.start + elements.len) >>> 0;
    const from2 = fromStart + index;
    if (from2 < end2) {
      const element = patElemIdFrom(from2);
      return this.followIntoPattern(hir.patElems[element].pat, Holds.Object);
    }
    return true;
  }

  followIntoPattern(this: Pinned<Search>, pattern: PatId, holds: Holds): true | null {
    const { hir, bound } = this.scan;
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return true;
      case PatKindTag.Ident: {
        const variable = bound.staticInitializedSymbol(pattern);
        return variable !== null ? this.followIntoVariable(variable, holds) : null;
      }
      case PatKindTag.Object: {
        const properties = kind.value;
        if (holds === Holds.Object) {
          const isVariable = this.scan.input.graph.moduleOfPattern(this.scan.file, pattern) !== null;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          for (let i = from; i < end; i++) {
            const property = patPropIdFrom(i);
            const bindingKey: PropKey = fileInRuntimeBindingKey(hir, property);
            if (bindingKey.kind === PropKeyKind.Name && !hir.patProps[property].isRest) {
              const name = bindingKey.value;
              this.readNameByPattern(name, isVariable);
            } else {
              return null;
            }
          }
          return true;
        }
        return null;
      }
      case PatKindTag.Array:
        return null;
    }
  }

  followIntoVariable(this: Pinned<Search>, variable: SymbolId, holds: Holds): true | null {
    if (this.variables.all().some(other => other[0] === variable && other[1] === holds)) return true;
    this.variables.push([variable, holds]);
    if (!fileScanIsFollowedVariable(this.scan, variable)) return null;
    const scan = this.scan;
    for (const reference of fileScanReferencesTo(scan, variable)) {
      if (scan.bound.staticBinding(reference) === null) return null;
      this.pending.push([reference, holds]);
    }
    return true;
  }

  findInitializerOfStable(this: Pinned<Search>, name: ExprId): BindingInitializer | null {
    const { hir, bound } = this.scan;
    const binding = bound.staticBinding(name);
    if (binding === null || binding.kind !== BindingTag.Symbol || !bound.isStableBinding(binding.value)) return null;
    return bound.bindingInitializer(hir, binding.value);
  }

  findCalledFunction(this: Pinned<Search>, callee: ExprId): FnId | null {
    const hir = this.scan.hir;
    const kind = hir.exprs[callee].kind;
    let function_: FnId | null = null;
    if (kind.kind === ExprKindTag.Fn) {
      function_ = kind.value;
    } else if (kind.kind === ExprKindTag.Ident) {
      const initializer = this.findInitializerOfStable(callee);
      if (initializer !== null) function_ = bindingInitializerFunction(initializer, hir);
    }
    return function_ !== null && (hir.fns[function_].flags & FLAGS_GENERATOR) === 0 ? function_ : null;
  }

  findOnlyResult(this: Pinned<Search>, function_: FnId): ExprId | null {
    const hir = this.scan.hir;
    const body = hir.fns[function_].body;
    if (body.kind === FnBodyKind.Expr) return body.value;
    if (body.kind === FnBodyKind.None || body.value.len === 0) return null;
    const first = hir.stmts[hir.ids[body.value.range()[0]]].kind;
    return first.kind === StmtKindTag.Return ? exprIdSome(first.value) : null;
  }

  /** False if `value` may be an object that is no promise. */
  provePromise(this: Pinned<Search>, value: ExprId): boolean {
    const hir = this.scan.hir;
    const files = this.scan.input.files;
    for (let step: usize = 0; step < MOST_STEPS_TO_PROMISE; step++) {
      value = fileInSkipTypeAssertions(hir, value);
      const kind = hir.exprs[value].kind;
      if (kind.kind === ExprKindTag.ImportCall) return true;
      if (kind.kind === ExprKindTag.Ident) {
        const initializer = this.findInitializerOfStable(value);
        if (initializer === null || initializer.kind !== BindingInitializerKind.Expression) return false;
        value = initializer.value;
        continue;
      }
      if (kind.kind !== ExprKindTag.Call) return false;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[kind.value].callee);
      if (callsPromiseAll(files, this.scan.file, callee)) return true;
      const key = fileInMemberKey(hir, callee);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        if (findMethodOfPromise(files.atoms, getValueOfMemberKey(key[1])) === null) return false;
        value = key[0];
        continue;
      }
      const function_ = this.findCalledFunction(callee);
      if (function_ === null) return false;
      if ((hir.fns[function_].flags & FLAGS_ASYNC) !== 0) return true;
      const result = this.findOnlyResult(function_);
      if (result === null) return false;
      value = result;
    }
    return false;
  }

  followOutOf(this: Pinned<Search>, function_: FnId, holds: Holds): true | null {
    const { hir, bound } = this.scan;
    const callbacks = this.callbacksOfThen;
    const result = callbacks.all().find(item => item[0] === function_) ?? null;
    if (result !== null) {
      const call = result[1];
      // The `then` of another object sees what its callback returns.
      if (!this.provePromise(call)) return null;
      this.resolvePromiseWith(holds);
      this.pending.push([call, Holds.Promise]);
      return true;
    }
    if (this.functions.all().some(other => other[0] === function_ && other[1] === holds)) return true;
    this.functions.push([function_, holds]);
    const flags = hir.fns[function_].flags;
    if ((flags & FLAGS_GENERATOR) !== 0) return null;
    const x = (flags & FLAGS_ASYNC) !== 0;
    let result2: Holds;
    if (x) {
      this.resolvePromiseWith(holds);
      result2 = Holds.Promise;
    } else {
      result2 = holds;
    }
    const owner = bound.fns[function_].owner;
    let name: SymbolId;
    switch (owner.kind) {
      case FnOwnerKind.Stmt: {
        const hasCallee = hasMappedArguments(hir, { kind: CodeUnitKind.Function, value: function_ });
        if (hasCallee && bound.findsItself(hir, function_)) return null;
        const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
        if (symbolId === null) return null;
        name = symbolId;
        break;
      }
      case FnOwnerKind.Expr: {
        const written = owner.value;
        if (bound.findsItself(hir, function_)) return null;
        const callOf: [ExprId, CallId] | null = this.findCallOf(written);
        if (callOf !== null) {
          const call = callOf[0];
          this.pending.push([call, result2]);
          return true;
        }
        const parent = this.scan.findParent(written);
        if (parent[1].kind !== ParentKind.VarInit) return null;
        const declaration = getValueOfParent(parent[1]);
        const pattern = hir.varDecls[declaration].pat;
        const symbol = hir.pats[pattern].kind.kind === PatKindTag.Ident ? bound.staticInitializedSymbol(pattern) : null;
        if (symbol === null) return null;
        name = symbol;
        break;
      }
      case FnOwnerKind.Member:
      case FnOwnerKind.Type:
      case FnOwnerKind.None:
        return null;
    }
    const kind = hir.fns[function_].kind;
    if (!(kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow) || !fileScanIsFollowedVariable(this.scan, name))
      return null;
    for (const reference of fileScanReferencesTo(this.scan, name)) {
      if (bound.staticBinding(reference) === null) return null;
      const callOf: [ExprId, CallId] | null = this.findCallOf(reference);
      if (callOf === null) return null;
      const call = callOf[0];
      this.pending.push([call, result2]);
    }
    return true;
  }
}

/** The names read off the object of a module that `value` holds or promises, unless the object goes out of sight. */
export function fileScanFindNamesReadOff(self: Pinned<FileScan>, value: ExprId, holdss: Holds): Pinned<Vec<NameRead>> | null {
  if (!self.input.makesExecutable) return null;
  const count = 1;
  const vec = pinned(new Vec<[u32, Holds]>(64));
  let exprIds: Pinned<Vec<[ExprId, Holds]>>;
  if (count <= 8) {
    vec.push([value, holdss]);
    exprIds = vec;
  } else {
    exprIds = vecOf<[u32, Holds]>([[value, holdss]]);
  }
  const search = pinned(
    new Search(
      /* scan */ self,
      /* pending */ exprIds.moved(),
      /* variables */ new Vec<[u32, Holds]>(64),
      /* functions */ new Vec<[u32, Holds]>(64),
      /* callbacksOfThen */ new Vec<[u32, u32]>(64),
      /* names */ new Vec<NameRead>(),
    ),
  );
  for (;;) {
    const exprId: [ExprId, Holds] | null = search.pending.length > 0 ? search.pending.pop() : null;
    if (exprId === null) break;
    if (search.follow(exprId[0], exprId[1]) === null) return null;
  }
  return search.names;
}

export function fileScanAddNamesRead(self: Pinned<FileScan>, at: ExprId, module: ModuleRef, names: Lasting<NameRead[]>): void {
  for (const read of names) {
    const interest: Interest =
      !(read.isCalled as boolean) && !(read.isVariable as boolean)
        ? { kind: InterestKind.Export, first: module, second: read.name }
        : (read.isCalled as boolean) && !(read.isVariable as boolean)
          ? { kind: InterestKind.CalledExport, first: module, second: read.name }
          : !(read.isCalled as boolean) && (read.isVariable as boolean)
            ? { kind: InterestKind.BoundExport, first: module, second: read.name }
            : { kind: InterestKind.CalledBoundExport, first: module, second: read.name };
    self.addInterest(at, interest);
  }
}

/** `import * as names`, where what is read off the object is in sight though the object itself goes somewhere. */
export function fileScanAddNamesReadOffNamespace(
  self: Pinned<FileScan>,
  given: [SymbolId, ExprId],
  binding: ImportBinding,
  interest: Interest,
): boolean {
  const symbol = given[0];
  const reference = given[1];
  if (!(
    binding.kind === ImportBindingKind.Namespace &&
    binding.phase === ImportPhase.Evaluation &&
    interest.kind === InterestKind.EveryExport &&
    (self.input.makesExecutable as boolean)
  ))
    return false;
  const module = binding.module;
  const names: Pinned<Vec<NameRead>> | null = fileScanFindNamesReadOff(self, reference, Holds.Object);
  if (names === null) return false;
  self.addInterest(reference, { kind: InterestKind.Evaluation, value: module });
  const importedFrom = self.findModuleImportedFrom(symbol);
  if (importedFrom !== null && !equalsModuleRef(moduleWithCode(importedFrom), moduleWithCode(module))) {
    const handedOn: Interest = { kind: InterestKind.HandedOnNamespace, value: moduleWithCode(module) } as Interest;
    self.addInterest(reference, handedOn);
  }
  fileScanAddNamesRead(self, reference, module, names.all());
  return true;
}

function fileScanReferencesTo(self: Pinned<FileScan>, symbol: SymbolId): Lasting<ExprId[]> {
  "use inline";
  if (self.references.bySymbol === null) {
    self.references.bySymbol = null as ReferencesBySymbol | null;
    self.references.bySymbol = ReferencesBySymbol.collect(self);
  }
  return self.references.bySymbol!.of(symbol);
}

function fileScanListVariablesReadElsewhere(self: Pinned<FileScan>): Vec<SymbolId> {
  const all = moduleGraphExports(self.input.graph, self.file);
  const analysis = filesAnalysis(self.input.files, self.file);
  const list = self.hir.importEquals;
  const end = (list !== null ? list.all() : []).length;
  const implicitReferences = self.bound.runtime.implicitReferences();
  const found = pinned(new Vec<u32>());
  for (const item of all) {
    const binding = item.binding;
    const symbolId: SymbolId | null =
      binding.kind === ExportBindingKind.Variable && binding.value.file === self.file ? binding.value.id : null;
    if (symbolId === null) continue;
    found.push(symbolId);
  }
  {
    for (let item = 0; item < end; item++) {
      const name = self.bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: item });
      const isEvaluated = searchBy(analysis.unusedImportSymbols, x => symbolIdCmp(x, name)) instanceof ThrownUsize;
      const binding = isEvaluated ? self.bound.entityRootBinding(item) : null;
      if (binding === null) continue;
      const symbolId: SymbolId | null = binding.kind === BindingTag.Symbol ? binding.value : null;
      if (symbolId === null) continue;
      found.push(symbolId);
    }
    for (const implicitReference of implicitReferences) {
      const node = implicitReference.node;
      if (node.kind === NodeDataKind.Expr && analysis.decisions.isDeadExpr(node.value)) continue;
      const binding = implicitReference.binding as Binding;
      const symbolId: SymbolId | null = binding.kind === BindingTag.Symbol ? binding.value : null;
      if (symbolId === null) continue;
      found.push(symbolId);
    }
  }
  sortPart(found.room, 0, found.length, (x, y) => symbolIdCmp(x, y));
  found.dedup((x, y) => x === y);
  return found.moved();
}

function fileScanIsReadElsewhere(self: Pinned<FileScan>, symbol: SymbolId): boolean {
  if (self.references.readElsewhere === null) {
    self.references.readElsewhere = null as Pinned<Vec<u32>> | null;
    self.references.readElsewhere = fileScanListVariablesReadElsewhere(self);
  }
  const readElsewhere = self.references.readElsewhere!;
  return (
    self.bound.isNamedByExport(symbol) ||
    !(searchBy(readElsewhere.all(), x => symbolIdCmp(x, symbol)) instanceof ThrownUsize) ||
    self.input.graph.commonjsExports.isExportedBinding(self.file, symbol)
  );
}

/** The code that TypeScript writes for an export of a namespace or a parameter property reads the variable. */
function fileScanIsReadByTypescript(self: Pinned<FileScan>, symbol: SymbolId): boolean {
  const { hir, bound } = self;
  if (bound.exportedValue(symbol) !== symbol) return true;
  for (const declaration of bound.symbol(symbol).decls) {
    if (declaration.kind !== DeclKind.Param) continue;
    const parent = bound.patParent[declaration.value];
    if (parent.kind === PatParentKind.Param && (hir.params[parent.value].flags & FLAGS_PARAMETER_PROPERTY) !== 0) return true;
  }
  return false;
}

function fileScanIsFollowedVariable(self: Pinned<FileScan>, symbol: SymbolId): boolean {
  const bound = self.bound;
  const bindingKind = bound.bindingKind(symbol);
  let isVariable: boolean;
  switch (bindingKind) {
    case BindingKind.Var:
    case BindingKind.Let:
    case BindingKind.Const:
    case BindingKind.Function:
    case BindingKind.Parameter:
      isVariable = true;
      break;
    default:
      isVariable = false;
  }
  const bindingStability = bound.bindingStability(symbol);
  let isInSight: boolean;
  switch (bindingStability) {
    case BindingStability.Stable:
    case BindingStability.NotInitializedOnce:
      isInSight = true;
      break;
    case BindingStability.Stored:
      isInSight = bound.storesTo(symbol).length !== 0;
      break;
    default:
      isInSight = false;
      break;
  }
  const all = bound.runtime.annexBFunctions();
  const parameterVarCopies: Lasting<ParameterVarCopy[]> = bound.runtime.parameterVarCopies();
  return (
    isVariable &&
    isInSight &&
    !all.some(x => x.blockSymbol === symbol) &&
    !parameterVarCopies.some(x => x.parameter === symbol) &&
    !bound.isVisibleToEval(symbol) &&
    !fileScanIsReadElsewhere(self, symbol) &&
    !fileScanIsReadByTypescript(self, symbol)
  );
}

function fileScanFindFunctionAround(self: Pinned<FileScan>, statement: StmtId): FnId | null {
  for (;;) {
    const parentOfStmt = self.bound.parentOfStmt(statement);
    switch (parentOfStmt.kind) {
      case ParentKind.Stmt: {
        const outer = parentOfStmt.value;
        const stmtId = stmtIdSome(outer);
        if (stmtId === null) return null;
        statement = stmtId;
        break;
      }
      case ParentKind.Case: {
        const case_ = parentOfStmt.value;
        const stmtId = stmtIdSome(self.bound.caseStmt[case_]);
        if (stmtId === null) return null;
        statement = stmtId;
        break;
      }
      case ParentKind.FnBody:
        return parentOfStmt.value;
      default:
        return null;
    }
  }
}
