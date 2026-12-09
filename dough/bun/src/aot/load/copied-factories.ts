"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { caught, orderOf, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, partitionPoint, pinned, sortPart } from "../../../rust/vec.ts";
import { subarray, swap, u64 } from "dough";
import { FunctionCopier } from "./copied-factories/copier.ts";
import { finishFile } from "./react-compiler/module-items.ts";
import { ThrownNotCopied } from "./records.ts";
import { u32Hash } from "../../common/answers.ts";
import { OfBindScopeIdAndAtomAtom, OfU32AndCallScope } from "../../common/manuals.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { init } from "../../model/core/util.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap, Keys, Values, ValuesMut } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { type Interner, type SemaAtom, __proto__, prototype } from "../../sema/atom.ts";
import {
  type BoundInInArena,
  ClassOwnerKind,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  type Parent,
  ParentKind,
  type ScopeId,
  ScopeKindTag,
  type SymbolId,
  scopeIdIsSome,
  scopeIdSome,
  symbolIdIsSome,
  symbolIdSome,
} from "../../sema/bind/index.ts";
import {
  BindingInitializerKind,
  BindingTag,
  CodeUnitKind,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  equalsCodeUnit,
} from "../../sema/bind/runtime.ts";
import type { Decisions } from "../../sema/fold.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ClassId,
  CopiedFactory,
  type DecoratorOwner,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REPLACED_BODY,
  FLAGS_REST,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type FunctionWrittenByLoader,
  type KnownEvaluation,
  type Member,
  OfExprId,
  OfFnId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  endOfExpr,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInExpr,
  fileInFromFile,
  fileInWrittenTextEnd,
  paramIdFrom,
  stmtIdFrom,
  stmtIdIsSome,
  stmtIdSome,
} from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../sema/hir/runtime-syntax.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { TreeChange } from "../../sema/resolve/code-host.ts";

function equalsCreated(created: Created, created2: Created): boolean {
  switch (created.kind) {
    case CreatedKind.Function:
      return created2.kind === CreatedKind.Function && created.value === created2.value;
    case CreatedKind.Class:
      return created2.kind === CreatedKind.Class && created.value === created2.value;
  }
}

class Place implements Value {
  constructor(
    readonly root: SymbolId,
    readonly names: Inline<Pinned<Vec<SemaAtom>>>,
  ) {}

  clone(this: Pinned<Place>): Place {
    return new Place(this.root, this.names.clone());
  }

  eq(this: Pinned<Place>, other: Pinned<Place>): boolean {
    return this.equals(other);
  }

  hash(this: Pinned<Place>, other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(this: Pinned<Place>): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  equals(this: Pinned<Place>, place: Pinned<Place>): boolean {
    return this.root === place.root && isSameList(this.names.all(), place.names.all(), (x, y) => x === y);
  }

  hash2(this: Pinned<Place>, state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.root, state);
    state.writeUsize(this.names.length);
    for (const name of this.names.all()) u32Hash(name, state);
  }
}

const enum CreatedKind {
  Function,
  Class,
}
type Created =
  { readonly kind: CreatedKind.Function; readonly value: FnId } | { readonly kind: CreatedKind.Class; readonly value: ClassId };

class CalledFactory implements Value {
  constructor(
    readonly sequence: ExprId,
    readonly call: CallId,
    readonly factory: FnId,
  ) {}
}

export class CallScope implements Value {
  constructor(
    readonly innermost: ScopeId,
    readonly ofStatement: ScopeId,
  ) {}

  eq(other: CallScope): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  equals(callScope: CallScope): boolean {
    return this.innermost === callScope.innermost && this.ofStatement === callScope.ofStatement;
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.innermost, state);
    u32Hash(this.ofStatement, state);
  }
}

class Finder implements Value {
  constructor(
    public hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly atoms: Pinned<Interner>,
    public expressions: Pinned<Vec<[u32, u32]>> | null,
    public appended: Pinned<HashMap<[ScopeId, SemaAtom], Pinned<Vec<SymbolId>>, typeof OfBindScopeIdAndAtomAtom>> | null,
  ) {}

  findPlace(this: Pinned<Finder>, expression: ExprId): Pinned<Place> | null {
    const { hir, bound } = this;
    const names = pinned(new Vec<u32>(64));
    for (;;) {
      expression = fileInSkipTypeAssertions(hir, expression);
      const key = fileInMemberKey(hir, expression);
      if (
        key !== null &&
        key[1].kind === MemberKeyKind.Name &&
        (getValueOfMemberKey(key[1]) === prototype || getValueOfMemberKey(key[1]) === __proto__)
      )
        return null;
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const object = key[0];
        const name = getValueOfMemberKey(key[1]);
        names.push(name);
        expression = object;
      } else {
        if (key !== null) return null;
        break;
      }
    }
    const kind = hir.exprs[expression].kind;
    const binding = bound.binding(expression);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const root = binding.value;
      return new Place(root, names.moved());
    }
    return null;
  }

  findHolder(this: Pinned<Finder>, expression: ExprId): Pinned<Place> | null {
    const { hir, bound } = this;
    const names = pinned(new Vec<u32>(64));
    let value: ExprId = bound.outermostTypeAssertion(hir, expression);
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(value);
      switch (parentOfExpr.kind) {
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          const pattern = hir.varDecls[declaration].pat;
          if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return null;
          const root = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: pattern }));
          if (root === null) return null;
          return new Place(root, names.moved());
        }
        case ParentKind.Prop: {
          const property = parentOfExpr.value;
          const propertyKey = fileInRuntimePropertyKey(hir, property);
          if (propertyKey.kind !== PropKeyKind.Name) return null;
          const name = propertyKey.value;
          const literal = bound.propOwner[property];
          const kind = hir.props[property].kind;
          const isValue = kind === PropKind.Init || kind === PropKind.Method;
          if (!isValue || hir.exprs[literal].kind.kind !== ExprKindTag.Object) return null;
          names.push(name);
          value = bound.outermostTypeAssertion(hir, literal);
          break;
        }
        case ParentKind.Expr: {
          const parent = parentOfExpr.value;
          const exprId = exprIdSome(parent);
          if (exprId === null) return null;
          const kind = hir.exprs[exprId].kind;
          if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
            const { target, value: stored } = kind;
            if (stored === value) {
              const place = this.findPlace(target);
              if (place === null) return null;
              names.add(place.names.all());
              place.names.become(names);
              return place;
            }
          }
          return null;
        }
        default:
          return null;
      }
    }
  }

  findCreatedByValue(this: Pinned<Finder>, factory: FnId, value: ExprId): Created | null {
    const { hir, bound } = this;
    const value2 = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        return this.createdConstructor(function_);
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        return { kind: CreatedKind.Class, value: class_ };
      }
      case ExprKindTag.Ident: {
        const binding = bound.binding(value2);
        if (binding.kind !== BindingTag.Symbol) return null;
        const symbol = binding.value;
        const unit = bound.codeUnit(bound.symbolScope(symbol));
        if (!equalsCodeUnit(unit, { kind: CodeUnitKind.Function, value: factory }) || !bound.isStableBinding(symbol)) return null;
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        switch (bindingInitializer.kind) {
          case BindingInitializerKind.Function: {
            const function_ = bindingInitializer.value;
            return this.createdConstructor(function_);
          }
          case BindingInitializerKind.Class: {
            const class_ = bindingInitializer.value;
            return { kind: CreatedKind.Class, value: class_ };
          }
          case BindingInitializerKind.Expression: {
            const value = bindingInitializer.value;
            const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
            if (kind.kind === ExprKindTag.Fn) {
              const function_ = kind.value;
              return this.createdConstructor(function_);
            }
            if (kind.kind === ExprKindTag.Class) {
              const class_ = kind.value;
              return { kind: CreatedKind.Class, value: class_ };
            }
            return null;
          }
          default:
            return null;
        }
        break;
      }
      default:
        return null;
    }
  }

  createdConstructor(this: Pinned<Finder>, function_: FnId): Created | null {
    const written = this.hir.fns[function_];
    const kind = written.kind;
    const isConstructor =
      (kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow) && (written.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    return isConstructor ? { kind: CreatedKind.Function, value: function_ } : null;
  }

  capturesFrom(this: Pinned<Finder>, factory: FnId, function_: FnId): boolean {
    const { hir, bound } = this;
    const text = findText(hir, bound, function_);
    if (text === null) return false;
    const [start, end] = text;
    const outer = bound.fns[factory].scope;
    const inner = bound.fns[function_].scope;
    if (this.expressions === null) {
      const all = this.hir.exprs;
      const vec = pinned(new Vec<[u32, u32]>());
      vec.reserve(all.length);
      for (let i = 0; i < all.length; i++) vec.push([all[i].pos, i >>> 0]);
      sortPart(vec.room, 0, vec.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      this.expressions = vec;
    }
    const all = this.expressions;
    const first = partitionPoint(all.room, 0, all.length, it => it[0] < start);
    let found: boolean = false;
    for (let i = first; i < all.length; i++) {
      const item = all.room[i];
      if (item[0] >= end) break;
      const f = (expression: ExprId): boolean => {
        const binding = bound.binding(expression);
        if (binding.kind !== BindingTag.Symbol) return false;
        const symbol = binding.value;
        const declaring = bound.symbolScope(symbol);
        return hir.exprs[expression].kind.kind === ExprKindTag.Ident && this.isInside(declaring, outer) && !this.isInside(declaring, inner);
      };
      if (f(item[1])) {
        found = true;
        break;
      }
    }
    return found;
  }

  isIterationCallback(this: Pinned<Finder>, callback: ExprId): boolean {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(callback);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return false;
    const kind = hir.exprs[parent2].kind;
    if (kind.kind !== ExprKindTag.Call) return false;
    const call = kind.value;
    const kind2 = hir.exprs[hir.calls[call].callee].kind;
    if (kind2.kind !== ExprKindTag.Dot) return false;
    const name = kind2.name;
    const bytes = this.atoms.bytes(name);
    if (
      isText(bytes, "every") ||
      isText(bytes, "filter") ||
      isText(bytes, "find") ||
      isText(bytes, "findIndex") ||
      isText(bytes, "findLast") ||
      isText(bytes, "flatMap") ||
      isText(bytes, "forEach") ||
      isText(bytes, "map") ||
      isText(bytes, "reduce") ||
      isText(bytes, "reduceRight") ||
      isText(bytes, "some") ||
      isText(bytes, "sort")
    )
      return true;
    return false;
  }

  isLiteral(this: Pinned<Finder>, expression: ExprId): boolean {
    const kind = this.hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
        return true;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Minus) {
          const operand = kind.operand;
          if (this.hir.exprs[operand].kind.kind === ExprKindTag.Number) return true;
          return false;
        }
        break;
    }
    return false;
  }

  canBeLiteral(this: Pinned<Finder>, read: ExprId): boolean {
    const hir = this.hir;
    const parentOfExpr = this.bound.parentOfExpr(read);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      const parent = parentOfExpr.value;
      const kind = hir.exprs[parent].kind;
      matched: {
        let call: CallId;
        switch (kind.kind) {
          case ExprKindTag.Call:
            call = kind.value;
            break;
          case ExprKindTag.New:
            call = kind.value;
            break;
          case ExprKindTag.Binary:
          case ExprKindTag.Index:
          case ExprKindTag.Cond:
            return true;
          case ExprKindTag.Unary:
            switch (kind.op) {
              case UnOp.Not:
              case UnOp.Minus:
              case UnOp.Plus:
              case UnOp.BitNot:
              case UnOp.Typeof:
                return true;
              default:
                return false;
            }
            break matched;
          case ExprKindTag.Assign:
            return kind.target !== read;
          default:
            return false;
        }
        return hir.calls[call].callee !== read;
      }
    } else {
      if (parentOfExpr.kind === ParentKind.FnBody || parentOfExpr.kind === ParentKind.VarInit || parentOfExpr.kind === ParentKind.Stmt)
        return true;
      return false;
    }
  }

  findLiterals(this: Pinned<Finder>, it: CalledFactory): Pinned<HashMap<ExprId, ExprId, typeof OfExprId>> {
    const { hir, bound } = this;
    const values = pinned(HashMap.default2<SymbolId, ExprId, typeof OfSymbolId>(OfSymbolId));
    const range = hir.calls[it.call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const self = hir.fns[it.factory].params;
    const fromStart = self.start;
    const end = (self.start + self.len) >>> 0;
    const count = Math.min(end - fromStart, to - from);
    for (let i = 0; i < count; i++) {
      const param = paramIdFrom(fromStart + i);
      const argument = exprIdFrom(all[from + i]);
      const pat = hir.params[param].pat;
      const flags = hir.params[param].flags;
      if (hir.exprs[argument].kind.kind === ExprKindTag.Spread || (flags & FLAGS_REST) !== 0) break;
      const argument2 = fileInSkipTypeAssertions(hir, argument);
      if (hir.pats[pat].kind.kind === PatKindTag.Ident && this.isLiteral(argument2)) {
        const symbol = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Param, value: pat }));
        if (symbol !== null && bound.isStableBinding(symbol)) values.insert(symbol, argument2);
      }
    }
    const text = findText(hir, bound, it.factory);
    if (text === null) return HashMap.default2(OfExprId);
    const [start, textEnd] = text;
    if (values.rows.keys.length === 0) return HashMap.default2(OfExprId);
    const literalAt = (read: ExprId): [ExprId, ExprId] | null => {
      const kind = hir.exprs[read].kind;
      const binding = bound.binding(read);
      if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        if (this.canBeLiteral(read)) {
          const finish = values.find(symbol);
          if (finish === null) return null;
          return [read, values.rows.values.room[finish]];
        }
      }
      return null;
    };
    if (this.expressions === null) {
      const exprs = this.hir.exprs;
      const all = pinned(new Vec<[u32, u32]>());
      all.reserve(exprs.length);
      for (let i = 0; i < exprs.length; i++) all.push([exprs[i].pos, i >>> 0]);
      sortPart(all.room, 0, all.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      this.expressions = all;
    }
    const expressions = this.expressions;
    const first = partitionPoint(expressions.room, 0, expressions.length, it => it[0] < start);
    const map = pinned(HashMap.default2<ExprId, ExprId, typeof OfExprId>(OfExprId));
    for (let i = first; i < expressions.length; i++) {
      const expression = expressions.room[i];
      if (expression[0] >= textEnd) break;
      const literal = literalAt(expression[1]);
      if (literal === null) continue;
      const [k, v] = literal;
      map.insert(k, v);
    }
    return map;
  }

  isInLoop(this: Pinned<Finder>, expression: ExprId): boolean {
    const { hir, bound } = this;
    let parent = bound.parentOfExpr(expression);
    for (;;) {
      let parent3: Parent;
      matched: {
        let property: PropId;
        switch (parent.kind) {
          case ParentKind.Expr: {
            const above = parent.value;
            if (exprIdIsSome(above)) {
              parent3 = bound.parentOfExpr(above);
              break matched;
            }
            return false;
          }
          case ParentKind.VarInit: {
            const declaration = parent.value;
            const statement = stmtIdSome(bound.varStmt[declaration]);
            if (statement === null) return false;
            parent3 = bound.parentOfStmt(statement);
            break matched;
          }
          case ParentKind.Prop:
            property = parent.value;
            break;
          case ParentKind.PropKey:
            property = parent.value;
            break;
          case ParentKind.Stmt: {
            const statement = parent.value;
            if (stmtIdIsSome(statement)) {
              switch (hir.stmts[statement].kind.kind) {
                case StmtKindTag.For:
                case StmtKindTag.ForIn:
                case StmtKindTag.ForOf:
                case StmtKindTag.While:
                case StmtKindTag.DoWhile:
                  return true;
                default:
                  parent3 = bound.parentOfStmt(statement);
              }
              break matched;
            }
            return false;
          }
          case ParentKind.FnBody: {
            const function_ = parent.value;
            const owner = bound.fns[function_].owner;
            if (owner.kind !== FnOwnerKind.Expr) return false;
            const callback = owner.value;
            if (this.isIterationCallback(callback)) return true;
            if (!bound.isCalledOnlyWhereWritten(hir, function_)) return false;
            parent3 = bound.parentOfExpr(callback);
            break matched;
          }
          default:
            return false;
        }
        const literal = exprIdSome(bound.propOwner[property]);
        if (literal === null) return false;
        parent3 = bound.parentOfExpr(literal);
      }
      parent = parent3;
    }
  }

  findFinalHolder(this: Pinned<Finder>, sequence: ExprId, sequences: Pinned<HashSet<ExprId, typeof OfExprId>>): Pinned<Place> | null {
    const { hir, bound } = this;
    let value: ExprId = sequence;
    for (;;) {
      const holder = this.findHolder(value);
      if (holder !== null) return holder;
      const parentOfExpr = bound.parentOfExpr(bound.outermostTypeAssertion(hir, value));
      if (parentOfExpr.kind === ParentKind.Expr) {
        const call = parentOfExpr.value;
        if (sequences.has(call)) {
          value = call;
          continue;
        }
      }
      return null;
    }
  }

  findPlacesCalledInLoops(
    this: Pinned<Finder>,
    places: Pinned<HashSet<Pinned<Place>, typeof OfCopiedFactoriesPlace>>,
  ): Pinned<HashSet<Pinned<Place>, typeof OfCopiedFactoriesPlace>> {
    const hir = this.hir;
    const found = pinned(HashSet.default2<Pinned<Place>, typeof OfCopiedFactoriesPlace>(OfCopiedFactoriesPlace));
    const all = hir.exprs;
    for (let index = 0; index < all.length; index++) {
      const expression = all[index];
      const kind = expression.kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const place = this.findPlace(hir.calls[call].callee);
        if (place !== null) {
          if (places.has(place)) {
            if (!found.has(place) && this.isInLoop(index >>> 0)) found.insert(place);
          }
        }
      }
    }
    return found;
  }

  findCreated(this: Pinned<Finder>, factory: FnId): Created | null {
    const { hir, bound } = this;
    const written = hir.fns[factory];
    const kind = written.kind;
    if (
      !(kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method) ||
      (written.flags & (FLAGS_ASYNC | FLAGS_GENERATOR | FLAGS_AMBIENT | FLAGS_REPLACED_BODY)) !== 0
    )
      return null;
    const body = written.body;
    switch (body.kind) {
      case FnBodyKind.None:
        return null;
      case FnBodyKind.Expr:
        return this.findCreatedByValue(factory, body.value);
      case FnBodyKind.Block: {
        let created: Created | null = null;
        const range = bound.fns[factory].returns.range();
        const all = bound.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const statement = stmtIdFrom(all[i]);
          const kind = hir.stmts[statement].kind;
          if (kind.kind !== StmtKindTag.Return) return null;
          const exprId = exprIdSome(kind.value);
          if (exprId === null) return null;
          const found = this.findCreatedByValue(factory, exprId);
          if (found === null) return null;
          if (created !== null && !equalsCreated(created, found)) return null;
          created = found;
        }
        return created;
      }
    }
  }

  findLastDeclaration(this: Pinned<Finder>, symbol: SymbolId): FnId | null {
    const all = this.bound.symbol(symbol).decls;
    let found: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const declaration = all[i];
      const fnId =
        declaration.kind === DeclKind.Fn && this.hir.fns[declaration.value].body.kind !== FnBodyKind.None ? declaration.value : null;
      if (fnId !== null) {
        found = fnId;
        break;
      }
    }
    return found;
  }

  findCalledFactory(this: Pinned<Finder>, stored: Lasting<FnId[]>, call: ExprId): FnId | null {
    const hir = this.hir;
    const before = partitionPoint(stored, 0, stored.length, given => hir.fns[given].start < hir.exprs[call].pos);
    const called = before > 0 ? stored[before - 1] : stored.length > 0 ? stored[stored.length - 1] : null;
    return called;
  }

  findNamedSymbols(this: Pinned<Finder>): Pinned<HashSet<SymbolId, typeof OfSymbolId>> {
    const { hir, bound } = this;
    const end = hir.exprs.length;
    const set = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
    for (let value = 0; value < end; value++) {
      if (hir.exprs[value].kind.kind !== ExprKindTag.Ident) continue;
      const binding = bound.binding(value);
      const symbolId = binding.kind === BindingTag.Symbol ? binding.value : null;
      if (symbolId === null) continue;
      set.insert(symbolId);
    }
    return set;
  }

  findOnlyName(this: Pinned<Finder>, function_: FnId): SymbolId | null {
    const { hir, bound } = this;
    const owner = bound.fns[function_].owner;
    let symbol: SymbolId;
    switch (owner.kind) {
      case FnOwnerKind.Stmt: {
        const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
        if (symbolId === null) return null;
        symbol = symbolId;
        break;
      }
      case FnOwnerKind.Expr: {
        const expression = owner.value;
        const parentOfExpr = bound.parentOfExpr(bound.outermostTypeAssertion(hir, expression));
        if (parentOfExpr.kind !== ParentKind.VarInit) return null;
        const declaration = parentOfExpr.value;
        const pattern = hir.varDecls[declaration].pat;
        if (hir.pats[pattern].kind.kind !== PatKindTag.Ident) return null;
        const symbolId = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Var, value: pattern }));
        if (symbolId === null) return null;
        symbol = symbolId;
        break;
      }
      case FnOwnerKind.None:
      case FnOwnerKind.Member:
      case FnOwnerKind.Type:
        return null;
    }
    const declared = bound.symbol(symbol);
    const annexBFunctions = bound.runtime.annexBFunctions();
    const hasOtherNames =
      symbolIdIsSome(declared.parent) ||
      symbolIdIsSome(declared.exportSymbol) ||
      bound.isVisibleToEval(symbol) ||
      bound.isNamedByExport(symbol) ||
      bound.runtime.isNamedImplicitly(symbol) ||
      annexBFunctions.some(x => x.function_ === function_);
    return !hasOtherNames ? symbol : null;
  }

  isInUnnamedFunction(this: Pinned<Finder>, factory: FnId, named: Pinned<HashSet<SymbolId, typeof OfSymbolId>>): boolean {
    const bound = this.bound;
    let inner: FnId = factory;
    for (;;) {
      const around = bound.scopes[bound.fns[inner].scope].parent;
      const codeUnit = bound.codeUnit(around);
      if (codeUnit.kind !== CodeUnitKind.Function) return false;
      const outer = codeUnit.value;
      const symbolId = this.findOnlyName(outer);
      if (symbolId !== null) {
        if (!named.has(symbolId)) return true;
      }
      inner = outer;
    }
  }

  findPlaceOfFactory(this: Pinned<Finder>, factory: FnId): Pinned<Place> | null {
    const owner = this.bound.fns[factory].owner;
    switch (owner.kind) {
      case FnOwnerKind.Stmt: {
        const root = symbolIdSome(this.bound.declaredSymbol({ kind: DeclKind.Fn, value: factory }));
        if (root === null) return null;
        const isLast = this.findLastDeclaration(root) === factory;
        return isLast ? new Place(root, new Vec<u32>(64)) : null;
      }
      case FnOwnerKind.Expr: {
        const expression = owner.value;
        return this.findHolder(expression);
      }
      case FnOwnerKind.None:
      case FnOwnerKind.Member:
      case FnOwnerKind.Type:
        return null;
    }
  }

  findScopeEvaluatedOnce(this: Pinned<Finder>, expression: ExprId): CallScope | null {
    const { hir, bound } = this;
    let innermost: ScopeId | null = null;
    let ofStatement: ScopeId | null = null;
    let node: Node = { kind: NodeKind.Expression, value: expression };
    for (;;) {
      let parent: Parent;
      if (node.kind === NodeKind.Expression) {
        const expression = node.value;
        parent = bound.parentOfExpr(expression);
      } else {
        const statement = node.value;
        const scope = bound.scopeOfStmt(statement);
        if (innermost === null) innermost = scope;
        if (ofStatement === null) ofStatement = scope;
        parent = bound.parentOfStmt(statement);
      }
      const parent2 = parent;
      let node3: Node;
      matched: {
        let property: PropId;
        switch (parent2.kind) {
          case ParentKind.File:
            if (innermost === null) return null;
            if (ofStatement === null) return null;
            return new CallScope(innermost, ofStatement);
          case ParentKind.Expr: {
            const parent = parent2.value;
            const exprId = exprIdSome(parent);
            if (exprId === null) return null;
            node3 = { kind: NodeKind.Expression, value: exprId };
            break matched;
          }
          case ParentKind.VarInit: {
            const declaration = parent2.value;
            const stmtId = stmtIdSome(bound.varStmt[declaration]);
            if (stmtId === null) return null;
            node3 = { kind: NodeKind.Statement, value: stmtId };
            break matched;
          }
          case ParentKind.Prop:
            property = parent2.value;
            break;
          case ParentKind.PropKey:
            property = parent2.value;
            break;
          case ParentKind.ClassExtends: {
            const class_ = parent2.value;
            if (innermost === null) innermost = bound.classScope[class_];
            const item = bound.classOwner[class_];
            if (item.kind === ClassOwnerKind.Stmt) {
              const statement = item.value;
              const stmtId = stmtIdSome(statement);
              if (stmtId === null) return null;
              node3 = { kind: NodeKind.Statement, value: stmtId };
            } else {
              const expression = item.value;
              node3 = { kind: NodeKind.Expression, value: expression };
            }
            break matched;
          }
          case ParentKind.Stmt: {
            const statement = parent2.value;
            const stmtId = stmtIdSome(statement);
            if (stmtId === null) return null;
            switch (hir.stmts[stmtId].kind.kind) {
              case StmtKindTag.For:
              case StmtKindTag.ForIn:
              case StmtKindTag.ForOf:
              case StmtKindTag.While:
              case StmtKindTag.DoWhile:
              case StmtKindTag.With:
                return null;
              default:
                node3 = { kind: NodeKind.Statement, value: statement };
            }
            break matched;
          }
          case ParentKind.FnBody: {
            const function_ = parent2.value;
            const runsLater = (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0;
            if (runsLater || !bound.isCalledOnlyWhereWritten(hir, function_)) return null;
            const owner = bound.fns[function_].owner;
            if (owner.kind !== FnOwnerKind.Expr) return null;
            const callee = owner.value;
            if (innermost === null) innermost = bound.fns[function_].scope;
            node3 = { kind: NodeKind.Expression, value: callee };
            break matched;
          }
          default:
            return null;
        }
        const exprId = exprIdSome(bound.propOwner[property]);
        if (exprId === null) return null;
        node3 = { kind: NodeKind.Expression, value: exprId };
      }
      node = node3;
    }
  }

  isInside(this: Pinned<Finder>, scope: ScopeId, outer: ScopeId): boolean {
    const iterator = this.scopesAround(scope);
    let found: boolean = false;
    for (let next: ScopeId | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next === outer) {
        found = true;
        break;
      }
    }
    return found;
  }

  scopesAround(this: Pinned<Finder>, scope: ScopeId): Pinned<Successors<ScopeId>> {
    const bound = this.bound;
    const parentOf2 = (scope: ScopeId): ScopeId | null => scopeIdSome(bound.scopes[scope].parent);
    return new Successors<ScopeId>(scopeIdSome(scope), parentOf2);
  }

  findConstructedPlaces(this: Pinned<Finder>): Pinned<HashSet<Pinned<Place>, typeof OfCopiedFactoriesPlace>> {
    const { hir, bound } = this;
    const places = pinned(HashSet.default2<Pinned<Place>, typeof OfCopiedFactoriesPlace>(OfCopiedFactoriesPlace));
    for (const expression of hir.exprs) {
      const kind = expression.kind;
      let constructor_: ExprId;
      switch (kind.kind) {
        case ExprKindTag.New: {
          const call = kind.value;
          constructor_ = hir.calls[call].callee;
          break;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Instanceof) {
            constructor_ = kind.right;
            break;
          }
          continue;
        case ExprKindTag.Dot:
          if (kind.name === prototype) {
            constructor_ = kind.obj;
            break;
          }
          continue;
        default:
          continue;
      }
      places.extend2(this.findPlace(constructor_));
    }
    for (let index = 0; index < hir.classes.length; index++) {
      const class_ = hir.classes[index];
      if (scopeIdIsSome(bound.classScope[index])) {
        const extends_ = exprIdSome(class_.extends_);
        if (extends_ !== null) places.extend2(this.findPlace(extends_));
      }
    }
    return places;
  }

  findTextsWithOwnThis(this: Pinned<Finder>, factory: FnId, start: u32, end: u32): Vec<[u32, u32]> {
    const { hir, bound } = this;
    const isInside = (pos: u32): boolean => pos >= start && pos < end;
    const all = hir.fns;
    const members = hir.members;
    const vec = pinned(new Vec<[u32, u32]>(64));
    for (let item = 0; item < all.length; item++) {
      const f = ([index, function_]: [usize, Func]): [u32, u32] | null => {
        const isOther = index !== factory && function_.kind !== FnKind.Arrow;
        if (!isOther || !isInside(function_.start)) return null;
        const text = findText(hir, bound, index >>> 0);
        if (text === null) return null;
        const [start, end] = text;
        const owner = bound.fns[index].owner;
        let key: PropKey;
        switch (owner.kind) {
          case FnOwnerKind.Member: {
            const member = owner.value;
            key = hir.members[member].key;
            break;
          }
          case FnOwnerKind.Expr: {
            const expression = owner.value;
            const parentOfExpr = bound.parentOfExpr(expression);
            if (parentOfExpr.kind === ParentKind.Prop) {
              const property = parentOfExpr.value;
              key = hir.props[property].key;
            } else {
              key = { kind: PropKeyKind.None };
            }
            break;
          }
          case FnOwnerKind.None:
          case FnOwnerKind.Stmt:
          case FnOwnerKind.Type:
            key = { kind: PropKeyKind.None };
            break;
        }
        const key2 = key;
        if (key2.kind === PropKeyKind.Computed) {
          const key = key2.value;
          return [Math.max(start, endOfExpr(hir, key)), end];
        }
        return [start, end];
      };
      const f2 = f([item, all[item]]);
      if (f2 === null) continue;
      vec.push(f2);
    }
    for (const member of members) {
      const f = (member: Member): [u32, u32] | null => {
        const value = exprIdSome(member.init);
        if (value === null) return null;
        const start = hir.exprs[value].pos;
        return isInside(start) ? [start, endOfExpr(hir, value)] : null;
      };
      const memberF = f(member);
      if (memberF === null) continue;
      vec.push(memberF);
    }
    return vec.moved();
  }

  canBeCopiedInto(this: Pinned<Finder>, factory: FnId, call: CallScope): boolean {
    const { hir, bound } = this;
    const text = findText(hir, bound, factory);
    if (text === null) return false;
    const [start, end] = text;
    const scope = call.innermost;
    const ownScope = bound.fns[factory].scope;
    const isInside = (pos: u32): boolean => pos >= start && pos < end;
    const isStrictAround = bound.isStrictScope(call.ofStatement);
    let holds: boolean =
      hir.fns[factory].isStrict !== isStrictAround || (hir.fns[factory].kind !== FnKind.Arrow && bound.findsItself(hir, factory));
    if (!holds) {
      const list = hir.bigintNames;
      const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
      holds = all.some(x => isInside(x[0]));
    }
    let holds2 = holds;
    if (!holds2) {
      const list = hir.decorators;
      const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
      holds2 = all.some(x => isInside(hir.exprs[x[1]].pos));
    }
    let holds3 = holds2;
    if (!holds3) {
      const list = hir.functionsWrittenByLoader;
      const all: Lasting<FunctionWrittenByLoader[]> = list !== null ? list.all() : [];
      holds3 = all.some(x => isInside(hir.fns[x.function_].start));
    }
    let holds4 = holds3;
    if (!holds4) {
      const end = hir.fns.length;
      holds4 = anyFrom(0, end, i => {
        const flags = bound.functionFlags(i);
        return (flags & FUNCTION_FLAGS_HAS_DIRECT_EVAL) === FUNCTION_FLAGS_HAS_DIRECT_EVAL && isInside(hir.fns[i].start);
      });
    }
    let holds5: boolean = holds4;
    if (!holds5) {
      const list = hir.knownEvaluations;
      const all: Lasting<KnownEvaluation[]> = list !== null ? list.all() : [];
      holds5 = all.some(x => isInside(hir.exprs[hir.calls[x.call].callee].pos));
    }
    if (holds5 || this.hasNamesOfEvals(ownScope, scope)) return false;
    const withOwnThis = pinned(this.findTextsWithOwnThis(factory, start, end));
    const isLexical = (pos: u32): boolean => {
      return !withOwnThis.all().some(x => pos >= x[0] && pos < x[1]);
    };
    const isArrow = hir.fns[factory].kind === FnKind.Arrow;
    if (this.expressions === null) {
      const all = this.hir.exprs;
      const vec = pinned(new Vec<[u32, u32]>());
      vec.reserve(all.length);
      for (let i = 0; i < all.length; i++) vec.push([all[i].pos, i >>> 0]);
      sortPart(vec.room, 0, vec.length, (x, y) => {
        const x2 = x[0];
        const x3 = y[0];
        const x4 = x[1];
        const x5 = y[1];
        return orderOf(x2, x3) || orderOf(x4, x5);
      });
      this.expressions = vec;
    }
    const all = this.expressions;
    const first = partitionPoint(all.room, 0, all.length, it => it[0] < start);
    for (let i = first; i < all.length; i++) {
      const item = all.room[i];
      if (item[0] >= end) break;
      const id = item[1];
      const expression = hir.exprs[id];
      const kind = expression.kind;
      let meansTheSame: boolean;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          const binding = bound.binding(id);
          const dynamicLookupScope = bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: id });
          if (dynamicLookupScope !== null && !this.isInside(scope, dynamicLookupScope)) {
            meansTheSame = false;
          } else {
            switch (binding.kind) {
              case BindingTag.Symbol: {
                const symbol = binding.value;
                meansTheSame = this.isInside(bound.symbolScope(symbol), ownScope) || this.isFoundFrom(scope, name, symbol);
                break;
              }
              case BindingTag.Free:
                meansTheSame = this.isFoundFrom(scope, name, null);
                break;
              case BindingTag.Arguments:
                if (binding.value.kind === CodeUnitKind.Function) {
                  const function_ = binding.value.value;
                  meansTheSame = function_ !== factory && isInside(hir.fns[function_].start);
                  break;
                }
                if (binding.value.kind === CodeUnitKind.File || binding.value.kind === CodeUnitKind.FieldInitializer) {
                  meansTheSame = false;
                  break;
                }
                unreachable();
              case BindingTag.CommonJs:
                meansTheSame = false;
                break;
            }
          }
          break;
        }
        case ExprKindTag.This:
        case ExprKindTag.NewTarget:
          meansTheSame = !isArrow || !isLexical(expression.pos);
          break;
        case ExprKindTag.Super:
          meansTheSame = !isLexical(expression.pos);
          break;
        case ExprKindTag.PrivateIdentifier:
          meansTheSame = this.isPrivateNameDeclaredIn(id, start, end);
          break;
        case ExprKindTag.Dot: {
          const key = fileInMemberKey(hir, id);
          if (key !== null && key[1].kind === MemberKeyKind.PrivateName) meansTheSame = this.isPrivateNameDeclaredIn(id, start, end);
          else meansTheSame = true;
          break;
        }
        case ExprKindTag.Await:
        case ExprKindTag.Yield:
        case ExprKindTag.Missing:
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.String:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.Template:
        case ExprKindTag.Array:
        case ExprKindTag.Object:
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Index:
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.Unary:
        case ExprKindTag.Binary:
        case ExprKindTag.Assign:
        case ExprKindTag.Cond:
        case ExprKindTag.Spread:
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.AsConst:
        case ExprKindTag.NonNull:
        case ExprKindTag.Instantiation:
          meansTheSame = true;
          break;
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Jsx:
        case ExprKindTag.JsxText:
        case ExprKindTag.ImportCall:
        case ExprKindTag.ImportMeta:
          meansTheSame = false;
          break;
      }
      if (!meansTheSame) return false;
    }
    return true;
  }

  isPrivateNameDeclaredIn(this: Pinned<Finder>, reference: ExprId, start: u32, end: u32): boolean {
    const { hir, bound } = this;
    const name = bound.privateNameOfReference(reference);
    if (name === null) return false;
    const id = bound.privateName(name).class_;
    const start2 = hir.classes[id].start;
    return start2 >= start && start2 < end;
  }

  hasNamesOfEvals(this: Pinned<Finder>, ownScope: ScopeId, scope: ScopeId): boolean {
    const bound = this.bound;
    const aroundCall = this.scopesAround(scope);
    let found: boolean = false;
    for (let around: ScopeId | null = aroundCall.iteratorNext(); around !== null; around = aroundCall.iteratorNext()) {
      const kind = bound.scopes[around].kind;
      if (kind.kind === ScopeKindTag.Fn) {
        const function_ = kind.value;
        const flags = bound.functionFlags(function_);
        if (
          (flags & FUNCTION_FLAGS_HAS_DIRECT_EVAL) === FUNCTION_FLAGS_HAS_DIRECT_EVAL &&
          !bound.isStrictScope(around) &&
          !this.isInside(ownScope, around)
        ) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  findAppended(this: Pinned<Finder>, scope: ScopeId, name: SemaAtom): Lasting<SymbolId[]> {
    const bound = this.bound;
    if (this.appended === null) {
      const appended = pinned(
        HashMap.default2<[ScopeId, SemaAtom], Pinned<Vec<SymbolId>>, typeof OfBindScopeIdAndAtomAtom>(OfBindScopeIdAndAtomAtom),
      );
      const end = bound.symbols.list.length;
      for (let index = 0; index < end; index++) {
        const symbol = bound.symbols.at(index);
        const id = index >>> 0;
        if (bound.isAppendedSymbol(id)) {
          const symbolIds = appended.getOrInsertWith([bound.symbolScope(id), symbol.name], () => new Vec<u32>(64));
          symbolIds.push(id);
        }
      }
      this.appended = appended;
    }
    const all = this.appended;
    const x = all.lookUp([scope, name]);
    return x !== undefined ? x.all() : [];
  }

  isFoundFrom(this: Pinned<Finder>, scope: ScopeId, name: SemaAtom, symbol: SymbolId | null): boolean {
    const bound = this.bound;
    const declaring = symbol !== null ? bound.symbolScope(symbol) : null;
    const iterator = this.scopesAround(scope);
    for (let around: ScopeId | null = iterator.iteratorNext(); around !== null; around = iterator.iteratorNext()) {
      const appended = this.findAppended(around, name);
      if (declaring === around) return appended.length === 0 || (symbol !== null && appended.includes(symbol));
      if (appended.length !== 0 || bound.lookup(bound.scopes[around].locals, name) !== null) return false;
    }
    return declaring === null;
  }
}

const enum NodeKind {
  Expression,
  Statement,
}
type Node = { readonly kind: NodeKind.Expression; readonly value: ExprId } | { readonly kind: NodeKind.Statement; readonly value: StmtId };

function findText(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): [u32, u32] | null {
  const owner = bound.fns[function_].owner;
  let end: u32;
  switch (owner.kind) {
    case FnOwnerKind.Expr: {
      const expression = owner.value;
      end = endOfExpr(hir, expression);
      break;
    }
    case FnOwnerKind.Stmt: {
      const statement = owner.value;
      end = hir.stmts[statement].loc.end;
      break;
    }
    case FnOwnerKind.Member: {
      const member = owner.value;
      end = hir.members[member].loc.end;
      break;
    }
    case FnOwnerKind.None:
    case FnOwnerKind.Type:
      return null;
  }
  return [hir.fns[function_].start, end];
}

function findCalledFactories(
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
): Vec<[CalledFactory, Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>]> {
  const finder = pinned(new Finder(hir, bound, atoms, /* expressions */ null, /* appended */ null));
  const factories = pinned(HashMap.default2<Pinned<Place>, Pinned<Vec<FnId>>, typeof OfCopiedFactoriesPlace>(OfCopiedFactoriesPlace));
  const created = pinned(HashMap.default2<FnId, Created, typeof OfFnId>(OfFnId));
  const end = hir.fns.length;
  for (let function_ = 0; function_ < end; function_++) {
    if (!decisions.isDeadFunction(function_)) {
      const it = finder.findCreated(function_);
      if (it !== null) {
        const place = finder.findPlaceOfFactory(function_);
        if (place !== null) {
          const fnIds = factories.getOrInsertWith(place, () => new Vec<u32>(64));
          fnIds.push(function_);
          created.insert(function_, it);
        }
      }
    }
  }
  let named: Pinned<HashSet<SymbolId, typeof OfSymbolId>> | null = null;
  const all = factories.rows.values.all();
  const iterator: Pinned<ValuesMut<Pinned<Place>, Pinned<Vec<FnId>>, Pinned<Vec<FnId>>>> = new ValuesMut<
    Pinned<Place>,
    Pinned<Vec<FnId>>,
    Pinned<Vec<FnId>>
  >(all);
  for (;;) {
    const left = iterator.inner;
    if (left.length > 0) iterator.inner = subarray(left, 1);
    if (left.length === 0) break;
    const stored = left[0];
    if (stored.length <= 1) continue;
    if (named === null) named = finder.findNamedSymbols();
    let kept = 0;
    for (let i = 0; i < stored.length; i++) if (!finder.isInUnnamedFunction(stored.room[i], named)) swap(stored.room, kept++, i);
    stored.length = kept;
    sortPart(stored.room, 0, stored.length, (x, y) => {
      return orderOf(hir.fns[x].start, hir.fns[y].start);
    });
  }
  if (factories.rows.keys.length === 0) return new Vec<[CalledFactory, Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>]>();
  const called = pinned(new Vec<[CalledFactory, CallScope]>());
  const exprs = hir.exprs;
  for (let index = 0; index < exprs.length; index++) {
    const expression = exprs[index];
    const kind = expression.kind;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      if (hir.calls[call].chain === Chain.No) {
        const place = finder.findPlace(hir.calls[call].callee);
        if (place !== null) {
          const stored = factories.lookUp(place);
          if (stored !== undefined) {
            const sequence = index >>> 0;
            const factory = finder.findCalledFactory(stored.all(), sequence);
            if (factory !== null) {
              const scope = finder.findScopeEvaluatedOnce(sequence);
              if (scope !== null) {
                const calledFactory: CalledFactory = new CalledFactory(sequence, call, factory);
                called.push([calledFactory, scope]);
              }
            }
          }
        }
      }
    }
  }
  if (called.length === 0) return new Vec<[CalledFactory, Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>]>();
  const constructed = finder.findConstructedPlaces();
  const calledFactorys = called.all();
  const set = pinned(HashSet.default2<ExprId, typeof OfExprId>(OfExprId));
  for (const calledFactory of calledFactorys) set.insert(calledFactory[0].sequence);
  const calledFactorys2 = called.all();
  const map = pinned(HashMap.default2<ExprId, Pinned<Place>, typeof OfExprId>(OfExprId));
  for (const item of calledFactorys2) {
    const f = ([it]: [CalledFactory, CallScope]): [ExprId, Pinned<Place>] | null => {
      const sequence = it.sequence;
      const finalHolder = finder.findFinalHolder(it.sequence, set);
      if (finalHolder === null) return null;
      return [sequence, finalHolder];
    };
    const exprId = f(item);
    if (exprId === null) continue;
    const [k, v] = exprId;
    map.insert(k, v);
  }
  const values: Pinned<Values<ExprId, Pinned<Place>, Pinned<Place>>> = new Values<ExprId, Pinned<Place>, Pinned<Place>>(
    map.iter<Pinned<Place>, Pinned<Place>>(),
  );
  const set2 = pinned(HashSet.default2<Pinned<Place>, typeof OfCopiedFactoriesPlace>(OfCopiedFactoriesPlace));
  for (;;) {
    const next = values.next<Pinned<Place>, Pinned<Place>>();
    if (next === null) break;
    const value = pinned(next.clone());
    set2.insert(value);
  }
  const calledInLoops = finder.findPlacesCalledInLoops(set2);
  const usesPassed = pinned(HashMap.default2<FnId, boolean, typeof OfFnId>(OfFnId));
  called.retain(([it]) => {
    const x = created.rows.values.room[created.find(it.factory)!];
    if (x.kind === CreatedKind.Class) return true;
    const function_ = x.value;
    const holder = finder.findHolder(it.sequence);
    if (holder !== null) {
      if (constructed.has(holder)) return true;
    }
    const finish = map.find(it.sequence);
    if (finish === null) return false;
    if (!calledInLoops.has(map.rows.values.room[finish])) return false;
    return usesPassed.getOrInsertWith(it.factory, () => finder.capturesFrom(it.factory, function_));
  });
  const calls = pinned(HashMap.default2<FnId, u32, typeof OfFnId>(OfFnId));
  for (const item of called.all()) {
    const x = calls.findOrInsert(item[0].factory, 0);
    calls.rows.values.room[x] = (calls.rows.values.room[x] + 1) >>> 0;
  }
  const isOnlyConstructor = (it: CalledFactory): boolean => {
    if (fileInMemberKey(hir, fileInSkipTypeAssertions(hir, hir.calls[it.call].callee)) === null) return false;
    if (created.rows.values.room[created.find(it.factory)!].kind !== CreatedKind.Function) return false;
    const holder = finder.findHolder(it.sequence);
    if (holder !== null) {
      return constructed.has(holder);
    }
    return false;
  };
  const isPassedLiteral = (it: CalledFactory): boolean => {
    const x = created.rows.values.room[created.find(it.factory)!];
    if (x.kind !== CreatedKind.Function) return false;
    const function_ = x.value;
    const text = findText(hir, bound, function_);
    if (text === null) return false;
    const [start, end] = text;
    const literals = finder.findLiterals(it);
    const iterator = pinned(new Keys<ExprId, ExprId, u32>(literals.iter<u32, u32>()));
    let found: boolean = false;
    for (let next: ExprId | null = iterator.next(); next !== null; next = iterator.next()) {
      const pos = hir.exprs[next].pos;
      if (pos >= start && pos < end) {
        found = true;
        break;
      }
    }
    return found;
  };
  const canBeCopied = pinned(HashMap.default2<[FnId, CallScope], boolean, typeof OfU32AndCallScope>(OfU32AndCallScope));
  called.retain(([it, scope]) => {
    if (!(calls.rows.values.room[calls.find(it.factory)!] > 1 || isOnlyConstructor(it) || isPassedLiteral(it))) return false;
    return canBeCopied.getOrInsertWith([it.factory, scope], () => finder.canBeCopiedInto(it.factory, scope));
  });
  const withLiterals = ([it]: [CalledFactory, CallScope]): [CalledFactory, Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>] => {
    const literals = finder.findLiterals(it);
    return [it, literals];
  };
  const calledFactorys3 = called.all();
  const vec = pinned(new Vec<[CalledFactory, Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>]>());
  vec.reserve(calledFactorys3.length);
  for (const item of calledFactorys3) vec.push(withLiterals(item));
  return vec.moved();
}

export function copyFactories(
  atoms: Pinned<Interner>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
): TreeChange {
  const list = hir.copiedFactories;
  const holds =
    (list !== null ? list.all() : []).length !== 0 ||
    hir.hasErrors ||
    hir.ranOutOfStack ||
    (hir.withBodies !== null ? hir.withBodies.all() : []).length !== 0;
  if (holds || !bound.runtime.isComputed()) return TreeChange.Unchanged;
  const called = pinned(findCalledFactories(atoms, hir, bound, decisions));
  if (called.length === 0) return TreeChange.Unchanged;
  const file = fileInFromFile(hir);
  const writtenEnd = fileInWrittenTextEnd(hir);
  const stack = init();
  const copies = pinned(new Vec<CopiedFactory>());
  const all = called.all();
  for (const [calledFactory, literals] of all) {
    const { sequence, call, factory } = calledFactory;
    const boundText = findText(hir, bound, factory);
    if (boundText === null) continue;
    const [writtenStart, end] = boundText;
    const text = cowDeref_U8s(hir.text).subarray(writtenStart, end);
    const start = ((cowDeref_U8s(file.text).length >>> 0) + 1) >>> 0;
    const fileText = file.text;
    if (fileText.kind === CowKind.Borrowed) {
      file.text = { kind: CowKind.Owned, value: pinned(Buf.of(fileText.value)) } as Cow<Bytes, Pinned<Buf>>;
    }
    const x = file.text;
    if (x.kind === CowKind.Borrowed) unreachable();
    const it = x.value;
    it.push(10);
    it.add(text);
    it.push(10);
    const copier = pinned(new FunctionCopier(file, /* distance */ (start - writtenStart) >>> 0, literals, stack));
    const result = caught(() => copier.functionExpression(factory), ThrownNotCopied);
    if (!!(result instanceof ThrownNotCopied)) return TreeChange.Unchanged;
    const copy_ = result as u32;
    const end2 = (start + (text.length >>> 0)) >>> 0;
    const function_ = fileInExpr(file, { kind: ExprKindTag.Fn, value: copy_ }, start, end2);
    const written = file.exprs.room[sequence];
    const right = fileInExpr(file, written.kind, written.pos, written.end);
    file.exprs.room[sequence] = file.exprs.room[sequence].withKind({ kind: ExprKindTag.Binary, op: BinOp.Comma, left: function_, right });
    copies.push(new CopiedFactory(sequence, call, function_, start, end2, writtenStart));
  }
  file.copiedFactories.become(copies);
  file.sourceLen = writtenEnd;
  hir.become(finishFile(file, atoms));
  return TreeChange.Changed;
}

class OfCopiedFactoriesPlace {
  static hashOne(self: Pinned<Place>): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Pinned<Place>, other: Pinned<Place>): boolean {
    "use inline";
    return self.eq(other);
  }
}
