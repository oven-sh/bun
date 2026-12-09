"use on demand";
"use among threads";
import { Buf, concat, oneByte } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { isAscii } from "../../../../rust/highway.ts";
import { allFrom, anyFrom, lastPositionFrom } from "../../../../rust/lists.ts";
import { type Aim, ToPlace, aim, boxed } from "../../../../rust/pointers.ts";
import { Pulled, Vec, isSameList, mappedList, partitionPoint, pinned, reversePart, roomy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { floatOf, letters, subarray, u64 } from "dough";
import { endOfBody, startOfCode } from "../known-evaluations.ts";
import { callMethod, expandReplacement, findMatches, parsePattern } from "./strings.ts";
import {
  type EnvironmentId,
  Global,
  type ObjectId,
  type Pattern,
  ValuesObject,
  type ValuesValue,
  ValuesValueKind,
  cloneValuesValue,
  equalsValuesValue,
  valueAsNumber,
  valueAsString,
  valueIsIdentical,
  valueIsKnown,
  valueString,
  valueToBoolean,
  valueToText,
} from "./values.ts";
import { contains } from "../../../bun-core/string/immutable.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { findName, isLocked, ownMember } from "../../../codegen/aot-builtin-table.ts";
import { partsHashOne, u32Hash } from "../../../common/answers.ts";
import { OfU32 as ManualsOfU32, OfU32AndFnIdAndFnId } from "../../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter as SetIntoIter, Iter } from "../../../model/std/collections/hash/set.ts";
import { type Interner, OfU32 as AtomOfU32, type SemaAtom } from "../../../sema/atom.ts";
import { type BoundInInArena, type Decl, DeclKind, OfSymbolId, type SymbolId } from "../../../sema/bind/index.ts";
import {
  BindingKind,
  BindingTag,
  CodeUnitKind,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS,
  FUNCTION_FLAGS_USES_ARGUMENTS,
} from "../../../sema/bind/runtime.ts";
import {
  BinOp,
  type Call,
  type CallId,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FnBodyKind,
  type FnId,
  type IdList,
  OfCallId,
  OfFnId,
  type PatId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  atomFrom,
  callIdCmp,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  fileInKnownEvaluationsOf,
  fileInTemplateTexts,
  fileInWrittenArgs,
  fnIdCmp,
  fnIdIsSome,
  paramIdFrom,
  patIdCmp,
  propIdFrom,
  stmtIdCmp,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import type { FileInInArena } from "../../../sema/node.ts";

function equalsOwner(owner: Owner, owner2: Owner): boolean {
  switch (owner.kind) {
    case OwnerKind.File:
      return owner2.kind === OwnerKind.File;
    case OwnerKind.Function:
      return owner2.kind === OwnerKind.Function && owner.value === owner2.value;
    case OwnerKind.FieldValue:
      return owner2.kind === OwnerKind.FieldValue;
  }
}

function ownerEq(self: Owner, other: Owner): boolean {
  return equalsOwner(self, other);
}

const MAX_STEPS: u32 = 1 << 20;

const MAX_STEPS_OF_STATEMENT: u32 = 1 << 12;

const MAX_DEPTH: u32 = 128;

function ownerHash_22(self: Owner, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === OwnerKind.Function) {
    const self0 = self.value;
    u32Hash(self0, state);
  }
}

const enum OwnerKind {
  File,
  Function,
  FieldValue,
}
type Owner =
  { readonly kind: OwnerKind.File } | { readonly kind: OwnerKind.Function; readonly value: FnId } | { readonly kind: OwnerKind.FieldValue };

const enum FlowKind {
  Next,
  Break,
  Continue,
  Return,
}
type Flow =
  | { readonly kind: FlowKind.Next }
  | { readonly kind: FlowKind.Break }
  | { readonly kind: FlowKind.Continue }
  | { readonly kind: FlowKind.Return; readonly value: ValuesValue };

class Evals implements Value {
  constructor(
    readonly calls: Inline<Pinned<HashSet<CallId, typeof OfCallId>>>,
    readonly positions: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): Pinned<Evals> {
    "use inline";
    return new Evals(HashSet.default2(OfCallId), new Vec<u32>());
  }

  mayStore(this: Pinned<Evals>, hir: Pinned<FileInInArena>, atoms: Pinned<Interner>, name: SemaAtom): boolean {
    const atomsName = atoms.bytes(name);
    const iterator = pinned(new Iter<CallId>(this.calls.all.all(), 0));
    let found: boolean = false;
    for (let next: CallId | null = iterator.next(); next !== null; next = iterator.next()) {
      const f = (given: CallId): boolean => {
        const [from, to]: [usize, usize] = fileInWrittenArgs(hir, given).range();
        const range = fileInWrittenArgs(hir, given).range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const first = rangeFrom < rangeTo ? exprIdFrom(ids[rangeFrom]) : null;
        const first2 = first !== null ? hir.exprs[fileInSkipTypeAssertions(hir, first)].kind : null;
        if (!(first2 !== null && first2.kind === ExprKindTag.String)) return true;
        const text = first2.value;
        const atomsText = atoms.bytes(text);
        return contains(atomsText, atomsName) || contains(atomsText, letters("eval")) || contains(atomsText, letters("\\"));
      };
      if (f(next)) {
        found = true;
        break;
      }
    }
    return found;
  }
}

class SettledFunction implements Value {
  constructor(
    readonly function_: FnId,
    readonly evals: Pinned<Evals>,
    readonly called: Pinned<HashSet<FnId, typeof OfFnId>>,
    readonly named: Pinned<HashSet<SemaAtom, typeof AtomOfU32>>,
  ) {}
}

class Activation implements Value {
  constructor(
    readonly function_: FnId,
    readonly environment: EnvironmentId,
    readonly variables: Inline<Pinned<HashMap<SymbolId, ValuesValue, typeof OfSymbolId>>>,
  ) {}
}

class Identifiers implements Value {
  constructor(
    readonly identifiers: Pinned<Vec<[u32, ExprId, Owner]>>,
    readonly names: Pinned<Vec<[u32, PatId]>>,
    readonly jumps: Pinned<Vec<[u32, StmtId, Owner]>>,
    readonly captured: Pinned<HashSet<SymbolId, typeof OfSymbolId>>,
    readonly storedElsewhere: Pinned<HashSet<SymbolId, typeof OfSymbolId>>,
    readonly callbacks: Pinned<Vec<[u32, FnId, FnId]>>,
    readonly decoratedClasses: Pinned<HashMap<u32, u32, typeof ManualsOfU32>>,
  ) {}
}

class Settler implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly atoms: Pinned<Interner>,
    readonly identifiers: Identifiers,
    readonly function_: FnId,
    readonly evals: Pinned<Evals>,
    readonly activations: Inline<Pinned<Vec<Pinned<Activation>>>>,
    readonly objects: Inline<Pinned<Vec<Pinned<ValuesObject>>>>,
    readonly found: Inline<Pinned<Vec<[CallId, Pinned<Rc<Bytes, Bytes>>]>>>,
    readonly called: Inline<Pinned<HashSet<FnId, typeof OfFnId>>>,
    readonly named: Inline<Pinned<HashSet<SemaAtom, typeof AtomOfU32>>>,
    public environments: usize,
    public hasLostCallback: boolean,
    public steps: u32,
    public depth: u32,
    public loops: u32,
  ) {}

  settles(this: Pinned<Settler>): boolean {
    if (this.runFunction() === null || this.hasLostCallback) return false;
    const { hir, atoms } = this;
    const all = this.found.all();
    let found: boolean = true;
    for (const [call, text] of all) {
      const knownEvaluations = fileInKnownEvaluationsOf(hir, call);
      const atomsText = atoms.intern(text.it.value);
      const isFunction = (root: ExprId): boolean => {
        if (hir.exprs[root].kind.kind === ExprKindTag.Fn) return true;
        return false;
      };
      let holds: boolean = false;
      for (const knownEvaluation of knownEvaluations) {
        if (
          !knownEvaluation.isInGlobalScope &&
          !knownEvaluation.isCalled() &&
          isFunction(fileInSkipTypeAssertions(hir, knownEvaluation.function_))
        ) {
          const range = knownEvaluation.arguments_.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          if (rangeFrom < to && atomFrom(ids[rangeFrom]) === atomsText) {
            holds = true;
            break;
          }
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  runFunction(this: Pinned<Settler>): true | null {
    const { hir, function_ } = this;
    const self = hir.fns[function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const inParameters = anyFrom(from, end, i => {
      const param = paramIdFrom(i);
      const pat = hir.params[param].pat;
      const default_ = hir.params[param].default_;
      const end2 = exprIdIsSome(default_) ? hir.exprs[default_].end : hir.pats[pat].end;
      return this.holdsEval(hir.pats[pat].pos, end2);
    });
    const flags = this.bound.functionFlags(function_);
    const self2 = hir.fns[function_].params;
    const fromStart = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    const hasPatterns = anyFrom(fromStart, end2, i => {
      const param = paramIdFrom(i);
      const isName = hir.pats[hir.params[param].pat].kind.kind === PatKindTag.Ident;
      return !isName || exprIdIsSome(hir.params[param].default_);
    });
    if (inParameters || hasPatterns || (flags & FUNCTION_FLAGS_HAS_PARAMETER_EXPRESSIONS) !== 0) return null;
    this.activate(function_);
    const body = hir.fns[function_].body;
    switch (body.kind) {
      case FnBodyKind.None:
        return null;
      case FnBodyKind.Expr: {
        const expression = body.value;
        return this.expression(expression) !== null || null;
      }
      case FnBodyKind.Block: {
        const body2 = body.value;
        return this.statements(body2) !== null || null;
      }
    }
  }

  pay(this: Pinned<Settler>, cost: usize): true | null {
    "use inline";
    if (cost > 0xffffffff) return null;
    if (this.steps < cost) return null;
    this.steps -= cost;
    return true;
  }

  activate(this: Pinned<Settler>, function_: FnId): void {
    "use inline";
    this.environments++;
    this.activations.push(new Activation(function_, this.environments, HashMap.default2(OfSymbolId)));
  }

  holdsEval(this: Pinned<Settler>, start: u32, end: u32): boolean {
    "use inline";
    const positions = this.evals.positions;
    const first = partitionPoint(positions.room, 0, positions.length, given => given < start);
    return first < positions.length && positions.room[first] < end;
  }

  activationOf(this: Pinned<Settler>, symbol: SymbolId): usize | null {
    const codeUnit = this.bound.codeUnit(this.bound.symbolScope(symbol));
    if (codeUnit.kind !== CodeUnitKind.Function) return null;
    const declaring = codeUnit.value;
    const isFunction = (decl: Decl): boolean => {
      if (decl.kind === DeclKind.Fn) return true;
      return false;
    };
    const holds =
      this.identifiers.storedElsewhere.has(symbol) ||
      this.bound.runtime.isStoredByFunctionOfBlock(symbol) ||
      (declaring === this.function_ && this.isParameter(symbol)) ||
      this.bound.symbol(symbol).decls.some(x => isFunction(x));
    if (holds || this.bound.bindingKind(symbol) === BindingKind.FunctionName) return null;
    const all = this.activations.all();
    return lastPositionFrom(0, all.length, i => all[i].function_ === declaring);
  }

  isParameter(this: Pinned<Settler>, symbol: SymbolId): boolean {
    const hir = this.hir;
    if (this.bound.bindingKind(symbol) === BindingKind.Parameter) return true;
    const self = hir.fns[this.function_].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    let found: boolean = false;
    for (let i = from; i < end; i++) {
      const param = paramIdFrom(i);
      const declared = this.bound.initializedBinding(hir.params[param].pat);
      if (declared.kind === BindingTag.Symbol && declared.value === symbol) {
        found = true;
        break;
      }
    }
    return found;
  }

  isOneInActivation(this: Pinned<Settler>, symbol: SymbolId, declaring: FnId): boolean {
    const bindingKind = this.bound.bindingKind(symbol);
    if (bindingKind === BindingKind.Var || bindingKind === BindingKind.Parameter) return true;
    return this.bound.symbolScope(symbol) === this.bound.fns[declaring].scope;
  }

  environmentAround(this: Pinned<Settler>, symbol: SymbolId): EnvironmentId | null {
    const codeUnit = this.bound.codeUnit(this.bound.symbolScope(symbol));
    if (codeUnit.kind === CodeUnitKind.File) return 0;
    if (codeUnit.kind === CodeUnitKind.Function) {
      const declaring = codeUnit.value;
      const all = this.activations.all();
      let found: Pinned<Activation> | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (item.function_ === declaring) {
          found = item;
          break;
        }
      }
      if (found === null) return null;
      return found.environment;
    }
    return null;
  }

  functionDeclaredAs(this: Pinned<Settler>, symbol: SymbolId): FnId | null {
    const decls = this.bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (decls.length === 1 && item !== null && item.kind === DeclKind.Fn) {
      const function_ = item.value;
      if (this.bound.storesTo(symbol).length === 0 && !this.bound.runtime.isStoredByFunctionOfBlock(symbol)) return function_;
    }
    return null;
  }

  read(this: Pinned<Settler>, identifier: ExprId, name: SemaAtom): ValuesValue {
    const binding = this.bound.binding(identifier);
    switch (binding.kind) {
      case BindingTag.Symbol: {
        if (isText(this.atoms.bytes(name), "arguments")) return { kind: ValuesValueKind.Unknown };
        const symbol = binding.value;
        const function_ = this.functionDeclaredAs(symbol);
        if (function_ !== null) {
          const environment = this.environmentAround(symbol);
          if (environment === null) return { kind: ValuesValueKind.Unknown };
          if (environment === 0) this.named.insert(name);
          return { kind: ValuesValueKind.Function, first: function_, second: environment };
        }
        const activation = this.activationOf(symbol);
        if (activation === null) return { kind: ValuesValueKind.Unknown };
        const isOwn = activation + 1 === this.activations.length;
        const declaring = this.activations.room[activation].function_;
        if (!isOwn && !this.isOneInActivation(symbol, declaring)) return { kind: ValuesValueKind.Unknown };
        const value = this.activations.room[activation].variables.get(symbol);
        if (value !== null) return cloneValuesValue(value);
        if (value === null && this.bound.bindingKind(symbol) === BindingKind.Var) return { kind: ValuesValueKind.Undefined };
        return { kind: ValuesValueKind.Unknown };
      }
      case BindingTag.Free: {
        const bytes = this.atoms.bytes(name);
        if (isText(bytes, "undefined")) return { kind: ValuesValueKind.Undefined };
        if (isText(bytes, "NaN")) return { kind: ValuesValueKind.Number, value: floatOf(0x7ff8000000000000n) };
        if (isText(bytes, "Infinity")) return { kind: ValuesValueKind.Number, value: floatOf(0x7ff0000000000000n) };
        if (isText(bytes, "Object")) return { kind: ValuesValueKind.Global, value: Global.Object };
        if (isText(bytes, "Array")) return { kind: ValuesValueKind.Global, value: Global.Array };
        if (isText(bytes, "String")) return { kind: ValuesValueKind.Global, value: Global.String };
        if (isText(bytes, "RegExp")) return { kind: ValuesValueKind.Global, value: Global.RegExp };
        return { kind: ValuesValueKind.Unknown };
      }
      case BindingTag.Arguments:
      case BindingTag.CommonJs:
        return { kind: ValuesValueKind.Unknown };
    }
  }

  assign(this: Pinned<Settler>, symbol: SymbolId, value: ValuesValue): void {
    const value2 = withoutPattern(value);
    if (this.identifiers.captured.has(symbol)) this.lose(value2);
    const activation = this.activationOf(symbol);
    if (activation !== null) {
      this.activations.room[activation].variables.insert(symbol, value2);
      return;
    }
    this.lose(value2);
  }

  lose(this: Pinned<Settler>, value: ValuesValue): void {
    if (value.kind === ValuesValueKind.Object) {
      const id = value.value;
      const object = this.objects.room[id];
      const old = object.isOpen;
      object.isOpen = true;
      if (old) return;
      const elements = pinned(object.elements.taken());
      const properties = pinned(object.properties.taken());
      const all = elements.all();
      const rcs = properties.all();
      for (const element of all) this.lose(element);
      for (const [, element] of rcs) this.lose(element);
      return;
    }
    if (value.kind === ValuesValueKind.Function) {
      const function_ = value.first;
      const start = this.hir.fns[function_].start;
      const end = endOfBody(this.hir, function_) ?? start;
      this.loseCallbacks(start, end);
      this.loseNames(start, end);
    }
  }

  loseCallbacks(this: Pinned<Settler>, start: u32, end: u32): void {
    const callbacks = this.identifiers.callbacks;
    const first = partitionPoint(callbacks.room, 0, callbacks.length, it => it[0] < start);
    const isActive = (function_: FnId): boolean => {
      return this.activations.all().some(x => x.function_ === function_);
    };
    let found: boolean = false;
    for (let i = first; i < callbacks.length; i++) {
      const callback = callbacks.room[i];
      if (!(callback[0] < Math.max(end, (start + 1) >>> 0))) break;
      if (isActive(callback[2])) {
        found = true;
        break;
      }
    }
    this.hasLostCallback ||= found;
  }

  convert(this: Pinned<Settler>, value: ValuesValue): void {
    if (value.kind !== ValuesValueKind.Object) return;
    const id = value.value;
    const object = this.objects.room[id];
    const isMethod = (key: Bytes): boolean => {
      if (isText(key, "toString") || isText(key, "valueOf")) return true;
      return false;
    };
    const isObject = (element: ValuesValue): boolean => {
      if (element.kind === ValuesValueKind.Object) return true;
      return false;
    };
    if (object.properties.all().some(x => isMethod(x[0].it.value)) || object.elements.all().some(x => isObject(x))) this.lose(value);
  }

  toKey(this: Pinned<Settler>, value: ValuesValue): Pinned<Rc<Bytes, Bytes>> | null {
    "use inline";
    this.convert(value);
    return valueToText(value);
  }

  create(this: Pinned<Settler>, object: Pinned<ValuesObject>): ValuesValue | null {
    if (this.pay(object.size() + 1) === null) return null;
    this.objects.push(object);
    return { kind: ValuesValueKind.Object, value: this.objects.length - 1 };
  }

  elementsOf(this: Pinned<Settler>, value: ValuesValue): Pinned<Vec<ValuesValue>> | null {
    if (value.kind === ValuesValueKind.Object) {
      const id = value.value;
      const object = this.objects.room[id];
      return object.isArray && !object.isOpen ? vecOf(object.elements.all().map(x => cloneValuesValue(x))) : null;
    }
    return null;
  }

  loseNames(this: Pinned<Settler>, start: u32, end: u32): void {
    const { bound, identifiers } = this;
    const named = rangeOf(identifiers.identifiers.all(), start, end);
    this.steps = Math.max(this.steps - Math.trunc(named.length / 4), 0);
    for (const [, identifier] of named) {
      const binding = bound.binding(identifier);
      if (binding.kind !== BindingTag.Symbol) continue;
      const symbol = binding.value;
      const activation = this.activationOf(symbol);
      if (activation === null) continue;
      const finish = this.activations.room[activation].variables.lookUp(symbol);
      const value = finish !== undefined ? cloneValuesValue(finish) : null;
      if (value !== null && value.kind === ValuesValueKind.Object) this.lose(value);
      if (bound.isStoreTarget(identifier)) this.activations.room[activation].variables.insert(symbol, { kind: ValuesValueKind.Unknown });
    }
    const first = partitionPoint(identifiers.names.room, 0, identifiers.names.length, it => it[0] < start);
    const count = partitionPoint(identifiers.names.room, first, identifiers.names.length, it => it[0] < end);
    const to = first + count;
    for (let i = first; i < to; i++) {
      const name = identifiers.names.room[i][1];
      const initializedBinding = bound.initializedBinding(name);
      if (initializedBinding.kind === BindingTag.Symbol) {
        const symbol = initializedBinding.value;
        const activation = this.activationOf(symbol);
        if (activation !== null) this.activations.room[activation].variables.insert(symbol, { kind: ValuesValueKind.Unknown });
      }
    }
  }

  skip(this: Pinned<Settler>, start: u32, end: u32): true | null {
    const decorated = this.identifiers.decoratedClasses;
    const start2 = decorated.getOr(start, start);
    if (this.holdsEval(start2, end)) return null;
    if (this.pay(1) === null) return null;
    if (this.activations.length === 0) return null;
    const current = this.activations.room[this.activations.length - 1].function_;
    const isOutermost = this.activations.length === 1;
    const all = rangeOf(this.identifiers.jumps.all(), start2, end);
    const found = all.some(
      item =>
        equalsOwner(item[2], { kind: OwnerKind.Function, value: current }) &&
        (this.hir.stmts[item[1]].kind.kind === StmtKindTag.Return ? !isOutermost : this.loops > 0),
    );
    if (found) return null;
    this.loseCallbacks(start2, end);
    this.loseNames(start2, end);
    return true;
  }

  skipStatement(this: Pinned<Settler>, statement: StmtId): Flow | null {
    const start = this.hir.stmts[statement].start;
    const end = this.hir.stmts[statement].loc.end;
    if (this.skip(Math.min(start, this.hir.stmts[statement].loc.pos), end) === null) return null;
    return { kind: FlowKind.Next };
  }

  skipExpression(this: Pinned<Settler>, expression: ExprId): ValuesValue | null {
    const start = this.hir.exprs[expression].pos;
    const end = this.hir.exprs[expression].end;
    if (this.skip(start, end) === null) return null;
    return { kind: ValuesValueKind.Unknown };
  }

  statements(this: Pinned<Settler>, list: IdList<StmtId>): Flow | null {
    const hir = this.hir;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const statement = stmtIdFrom(all[i]);
      const flow = this.statement(statement);
      if (flow === null) return null;
      if (flow.kind !== FlowKind.Next) return flow;
    }
    return { kind: FlowKind.Next };
  }

  statement(this: Pinned<Settler>, statement: StmtId): Flow | null {
    if (stmtIdIsNone(statement)) return { kind: FlowKind.Next };
    if (this.pay(1) === null) return null;
    this.depth = (this.depth + 1) >>> 0;
    const flow = this.depth < MAX_DEPTH ? this.statementOfKind(statement) : null;
    this.depth = (this.depth - 1) >>> 0;
    return flow;
  }

  statementOfKind(this: Pinned<Settler>, statement: StmtId): Flow | null {
    const hir = this.hir;
    const kind = hir.stmts[statement].kind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Fn:
        return { kind: FlowKind.Next };
      case StmtKindTag.Expr: {
        const expression = kind.value;
        const value = this.expression(expression);
        if (value === null) return null;
        this.loseFunctions(value);
        return { kind: FlowKind.Next };
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          const declaration2 = hir.varDecls[declaration];
          const some = exprIdIsSome(declaration2.init);
          let value: ValuesValue;
          if (some) {
            const expression = this.expression(declaration2.init);
            if (expression === null) return null;
            value = expression;
          } else {
            if (!some && declaration2.kind === VarKind.Var) continue;
            value = { kind: ValuesValueKind.Undefined };
          }
          if (this.withBind(declaration2.pat, value) === null) return null;
        }
        return { kind: FlowKind.Next };
      }
      case StmtKindTag.Block:
        return this.statements(kind.value);
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        const knownEvaluationsValuesValue = this.expression(test);
        if (knownEvaluationsValuesValue === null) return null;
        const boolean2 = valueToBoolean(knownEvaluationsValuesValue);
        if (boolean2 !== null && boolean2) return this.statement(yes);
        if (boolean2 !== null && !boolean2) return this.statement(no);
        if (this.skipStatement(yes) === null) return null;
        if (stmtIdIsSome(no)) return this.skipStatement(no);
        return { kind: FlowKind.Next };
      }
      case StmtKindTag.Return: {
        const expression = kind.value;
        const some = exprIdIsSome(expression);
        let value: ValuesValue;
        if (some) {
          const expression2 = this.expression(expression);
          if (expression2 === null) return null;
          value = expression2;
        } else {
          value = { kind: ValuesValueKind.Undefined };
        }
        return { kind: FlowKind.Return, value };
      }
      case StmtKindTag.Break:
        if (kind.value === 240 && this.loops > 0) return { kind: FlowKind.Break };
        break;
      case StmtKindTag.Continue:
        if (kind.value === 240 && this.loops > 0) return { kind: FlowKind.Continue };
        break;
      case StmtKindTag.For:
        return this.repetition(statement);
      case StmtKindTag.ForIn:
        return this.repetition(statement);
      case StmtKindTag.ForOf:
        if (!kind.isAwait) return this.repetition(statement);
        break;
      case StmtKindTag.While:
        return this.repetition(statement);
      case StmtKindTag.DoWhile:
        return this.repetition(statement);
    }
    return this.skipStatement(statement);
  }

  repetition(this: Pinned<Settler>, statement: StmtId): Flow | null {
    const start = this.hir.stmts[statement].loc.pos;
    const end = this.hir.stmts[statement].loc.end;
    if (this.holdsEval(start, end)) return this.followRepetition(statement);
    const all = this.objects.all();
    let sum: usize = 0;
    for (const item of all) sum += item.size();
    if (this.pay(Math.trunc((sum + this.objects.length) / 8)) === null) return null;
    const activations = this.activations.all();
    const variables = pinned(new Vec<Pinned<HashMap<SymbolId, ValuesValue, typeof OfSymbolId>>>());
    variables.reserve(activations.length);
    for (const activation of activations) variables.push(activation.variables.cloneSymbolId());
    const objects = pinned(vecOf(this.objects.all().map(x => pinned(x.clone()))));
    const count = this.activations.length;
    const { loops, depth, steps: all2 } = this;
    this.steps = Math.min(all2, MAX_STEPS_OF_STATEMENT);
    const given = this.steps;
    const followed = this.followRepetition(statement);
    this.steps = (all2 - ((given - this.steps) >>> 0)) >>> 0;
    if (followed !== null) return followed;
    this.activations.truncate(count);
    const activations2 = this.activations.all();
    const hashMaps = variables.all();
    const count2 = Math.min(activations2.length, hashMaps.length);
    for (let i = 0; i < count2; i++) {
      const activation = activations2[i];
      const before = hashMaps[i];
      activation.variables.become(before);
    }
    this.objects.become(objects);
    this.loops = loops;
    this.depth = depth;
    return this.skipStatement(statement);
  }

  followRepetition(this: Pinned<Settler>, statement: StmtId): Flow | null {
    const hir = this.hir;
    this.loops = (this.loops + 1) >>> 0;
    const kind = hir.stmts[statement].kind;
    let flow: Flow | null;
    switch (kind.kind) {
      case StmtKindTag.For: {
        const { init, test, update, body } = kind;
        if (this.statement(init) === null) return null;
        flow = this.repeat(test, body, update, true);
        break;
      }
      case StmtKindTag.While:
        flow = this.repeat(kind.test, kind.body, EXPR_ID_NONE, true);
        break;
      case StmtKindTag.DoWhile: {
        const body = kind.body;
        flow = this.repeat(kind.test, body, EXPR_ID_NONE, false);
        break;
      }
      case StmtKindTag.ForOf: {
        const { left, expr, body } = kind;
        const iterated = this.expression(expr);
        if (iterated === null) return null;
        if (iterated.kind !== ValuesValueKind.Object) return null;
        const id = iterated.value;
        let index: usize = 0;
        outer: for (;;) {
          const object = this.objects.room[id];
          if (object.isOpen || !object.isArray) return null;
          if (index >= object.elements.length) {
            flow = { kind: FlowKind.Next };
            break;
          }
          const value = cloneValuesValue(object.elements.room[index]);
          index++;
          const flow2 = this.iteration(left, value, body);
          if (flow2 === null) return null;
          switch (flow2.kind) {
            case FlowKind.Next:
            case FlowKind.Continue:
              break;
            case FlowKind.Break:
              flow = { kind: FlowKind.Next };
              break outer;
            case FlowKind.Return:
              flow = flow2;
              break outer;
          }
        }
        break;
      }
      case StmtKindTag.ForIn: {
        const { left, expr, body } = kind;
        const iterated = this.expression(expr);
        if (iterated === null) return null;
        if (iterated.kind !== ValuesValueKind.Object) return null;
        const id = iterated.value;
        if (this.objects.room[id].isArray) return null;
        const keys = this.objects.room[id].keys();
        if (keys === null) return null;
        let flow2: Flow = { kind: FlowKind.Next };
        outer: for (const key of keys.all()) {
          if (this.pay(keys.length) === null) return null;
          const iteration = this.iteration(left, { kind: ValuesValueKind.String, value: Rc.another(key.it) }, body);
          if (iteration === null) return null;
          switch (iteration.kind) {
            case FlowKind.Next:
            case FlowKind.Continue:
              break;
            case FlowKind.Break:
              break outer;
            case FlowKind.Return:
              flow2 = { kind: FlowKind.Return, value: iteration.value } as Flow;
              break outer;
          }
          const keys2 = this.objects.room[id].keys();
          if (!(keys2 !== null && isSameList(keys2.all(), keys.all(), (x, y) => isSame(x.it.value, y.it.value)))) return null;
        }
        flow = flow2;
        break;
      }
      default:
        flow = null;
    }
    this.loops = (this.loops - 1) >>> 0;
    return flow;
  }

  iteration(this: Pinned<Settler>, left: StmtId, value: ValuesValue, body: StmtId): Flow | null {
    const hir = this.hir;
    if (this.pay(1) === null) return null;
    const kind = hir.stmts[left].kind;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      const fromStart = declarations.start;
      const end = (declarations.start + declarations.len) >>> 0;
      if (fromStart >= end) return null;
      const declaration = varDeclIdFrom(fromStart);
      if (this.withBind(hir.varDecls[declaration].pat, value) === null) return null;
    } else if (kind.kind === StmtKindTag.Expr) {
      const target = kind.value;
      if (this.store(target, value) === null) return null;
    } else {
      return null;
    }
    return this.statement(body);
  }

  repeat(this: Pinned<Settler>, test: ExprId, body: StmtId, update: ExprId, testsFirst: boolean): Flow | null {
    let isTested = testsFirst;
    for (;;) {
      if (this.pay(1) === null) return null;
      const old = isTested;
      isTested = true;
      if (old && exprIdIsSome(test)) {
        const knownEvaluationsValuesValue = this.expression(test);
        if (knownEvaluationsValuesValue === null) return null;
        const boolean2 = valueToBoolean(knownEvaluationsValuesValue);
        if (boolean2 === null) return null;
        if (!boolean2) return { kind: FlowKind.Next };
      }
      const flow = this.statement(body);
      if (flow === null) return null;
      switch (flow.kind) {
        case FlowKind.Next:
        case FlowKind.Continue:
          break;
        case FlowKind.Break:
          return { kind: FlowKind.Next };
        case FlowKind.Return:
          return flow;
      }
      if (exprIdIsSome(update) && this.expression(update) === null) return null;
    }
  }

  withBind(this: Pinned<Settler>, pat: PatId, value: ValuesValue): true | null {
    const hir = this.hir;
    if (hir.pats[pat].kind.kind === PatKindTag.Ident) {
      const initializedBinding = this.bound.initializedBinding(pat);
      if (initializedBinding.kind === BindingTag.Symbol) {
        const symbol = initializedBinding.value;
        this.assign(symbol, value);
      } else {
        this.lose(value);
      }
      return true;
    }
    this.lose(value);
    return this.skip(hir.pats[pat].pos, hir.pats[pat].end);
  }

  expression(this: Pinned<Settler>, expression: ExprId): ValuesValue | null {
    if (this.pay(1) === null) return null;
    this.depth = (this.depth + 1) >>> 0;
    const value = this.depth < MAX_DEPTH ? this.expressionOfKind(fileInSkipTypeAssertions(this.hir, expression)) : null;
    this.depth = (this.depth - 1) >>> 0;
    return value;
  }

  string(this: Pinned<Settler>, text: Pinned<Buf>): ValuesValue | null {
    if (this.pay(Math.trunc(text.length / 16) + 1) === null) return null;
    if (!isAscii(text.bytes())) return { kind: ValuesValueKind.Unknown };
    return { kind: ValuesValueKind.String, value: Rc.of<Bytes, Bytes>(text.bytes()) };
  }

  expressionOfKind(this: Pinned<Settler>, expression: ExprId): ValuesValue | null {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        return this.read(expression, name);
      }
      case ExprKindTag.Null:
        return { kind: ValuesValueKind.Null };
      case ExprKindTag.True:
        return { kind: ValuesValueKind.Boolean, value: true };
      case ExprKindTag.False:
        return { kind: ValuesValueKind.Boolean, value: false };
      case ExprKindTag.Number: {
        const number = kind.value;
        return { kind: ValuesValueKind.Number, value: hir.numbers[number] };
      }
      case ExprKindTag.String: {
        const text = kind.value;
        return valueString(this.atoms.bytes(text));
      }
      case ExprKindTag.Regex: {
        const { pattern, flags } = kind;
        const source = this.atoms.bytes(pattern);
        const flags2 = this.atoms.bytes(flags);
        const sourcePattern = parsePattern(source, flags2);
        return sourcePattern !== null
          ? { kind: ValuesValueKind.Pattern, value: Rc.of<Pattern, Gc<Ref<Pattern>>>(boxed(sourcePattern)) }
          : { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        const range = fileInTemplateTexts(hir, exprs).range();
        const all = hir.ids;
        const [from, to] = range;
        const vec: Pinned<Vec<SemaAtom>> = new Vec<u32>();
        vec.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) vec.push(atomFrom(all[i]));
        let texts = vec.all();
        const joined = pinned(new Buf());
        let isKnown: boolean = true;
        const left = texts;
        if (left.length > 0) texts = subarray(left, 1);
        const bytes = left.length > 0 ? this.atoms.bytes(left[0]) : OF_TEXT_TABLE;
        joined.add(bytes);
        const exprsRange = exprs.range();
        const ids = hir.ids;
        const [exprsRangeFrom, exprsRangeTo] = exprsRange;
        for (let i = exprsRangeFrom; i < exprsRangeTo; i++) {
          const substitution = exprIdFrom(ids[i]);
          const value = this.expression(substitution);
          if (value === null) return null;
          const text = this.toKey(value);
          if (text !== null) joined.add(text.it.value);
          else isKnown = false;
          const left = texts;
          if (left.length > 0) texts = subarray(left, 1);
          const bytes = left.length > 0 ? this.atoms.bytes(left[0]) : OF_TEXT_TABLE;
          joined.add(bytes);
        }
        if (isKnown) {
          const string2 = this.string(joined);
          if (string2 === null) return null;
          return string2;
        }
        return { kind: ValuesValueKind.Unknown };
      }
      case ExprKindTag.Array: {
        const array = this.array(kind.value);
        if (array === null) return null;
        return array;
      }
      case ExprKindTag.Object: {
        const object2 = this.object(expression);
        if (object2 === null) return null;
        return object2;
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        if (this.activations.length === 0) return null;
        return { kind: ValuesValueKind.Function, first: function_, second: this.activations.room[this.activations.length - 1].environment };
      }
      case ExprKindTag.Dot:
        if (kind.chain === Chain.No) {
          const { obj, name } = kind;
          const object2 = this.expression(obj);
          if (object2 === null) return null;
          return this.property(object2, this.atoms.bytes(name));
        }
        break;
      case ExprKindTag.Index:
        if (kind.chain === Chain.No) {
          const { obj, index } = kind;
          const object2 = this.expression(obj);
          if (object2 === null) return null;
          const index2 = this.expression(index);
          if (index2 === null) return null;
          const key = this.toKey(index2);
          if (key !== null) return this.property(object2, key.it.value);
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        const value = this.withCall(expression, call, hir.calls[call]);
        if (value === null) return null;
        this.forgetEffectsOfRemovableCall(expression, call);
        return value;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        const callee = this.expression(hir.calls[call].callee);
        if (callee === null) return null;
        const args = this.withArguments(fileInWrittenArgs(hir, call));
        if (args === undefined) return null;
        let value: ValuesValue;
        if (callee.kind === ValuesValueKind.Global && callee.value === Global.RegExp && args !== null) {
          for (const arg of args.all()) this.lose(arg);
          value = createPattern(args.all());
        } else {
          const all: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
          for (const part of all) {
            for (const arg of part.all()) this.lose(arg);
          }
          value = { kind: ValuesValueKind.Unknown };
        }
        this.forgetEffectsOfRemovableCall(expression, call);
        return value;
      }
      case ExprKindTag.Unary: {
        if (
          (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) &&
          !this.isVariable(kind.operand)
        ) {
          const skipExpression = this.skipExpression(expression);
          if (skipExpression === null) return null;
          return skipExpression;
        }
        const unary = this.unary(kind.op, kind.operand);
        if (unary === null) return null;
        return unary;
      }
      case ExprKindTag.Binary: {
        const binary = this.binary(kind.op, kind.left, kind.right);
        if (binary === null) return null;
        return binary;
      }
      case ExprKindTag.Assign: {
        if (kind.op !== 255 && !this.isVariable(kind.target)) {
          const skipExpression = this.skipExpression(expression);
          if (skipExpression === null) return null;
          return skipExpression;
        }
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const assignment = this.assignment(op, kind.target, kind.value);
        if (assignment === null) return null;
        return assignment;
      }
      case ExprKindTag.Cond: {
        const test = kind.test;
        const branches2 = fileInBranches(hir, kind.branches);
        const knownEvaluationsValuesValue = this.expression(test);
        if (knownEvaluationsValuesValue === null) return null;
        const boolean2 = valueToBoolean(knownEvaluationsValuesValue);
        if (boolean2 !== null && boolean2) {
          const expression = this.expression(branches2.yes);
          if (expression === null) return null;
          return expression;
        }
        if (boolean2 !== null && !boolean2) {
          const expression = this.expression(branches2.no);
          if (expression === null) return null;
          return expression;
        }
        if (this.skipExpression(branches2.yes) === null) return null;
        const skipExpression = this.skipExpression(branches2.no);
        if (skipExpression === null) return null;
        return skipExpression;
      }
      case ExprKindTag.Missing:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.BigInt:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
        return { kind: ValuesValueKind.Unknown };
    }
    const skipExpression = this.skipExpression(expression);
    if (skipExpression === null) return null;
    return skipExpression;
  }

  array(this: Pinned<Settler>, list: IdList<ExprId>): ValuesValue | null {
    const hir = this.hir;
    const elements = pinned(new Vec<ValuesValue>());
    let isKnown: boolean = true;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const element = exprIdFrom(all[i]);
      const kind = hir.exprs[element].kind;
      if (kind.kind === ExprKindTag.Spread) {
        const operand = kind.value;
        const value = this.expression(operand);
        if (value === null) return null;
        const more = this.elementsOf(value);
        if (more !== null) elements.add(more.all());
        else isKnown = false;
      } else if (kind.kind === ExprKindTag.Missing) {
        isKnown = false;
      } else {
        const expression = this.expression(element);
        if (expression === null) return null;
        elements.push(withoutPattern(expression));
      }
    }
    const array2 = this.create(ValuesObject.array(elements));
    if (array2 === null) return null;
    if (!isKnown) this.lose(array2);
    return array2;
  }

  object(this: Pinned<Settler>, expression: ExprId): ValuesValue | null {
    const hir = this.hir;
    const kind = hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const props = kind.value;
    const object = ValuesObject.default();
    let isKnown: boolean = true;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const prop = propIdFrom(i);
      const prop2 = hir.props[prop];
      const key2 = prop2.key;
      let key: Pinned<Rc<Bytes, Bytes>> | null;
      switch (key2.kind) {
        case PropKeyKind.Name: {
          const name = key2.value;
          key = Rc.of<Bytes, Bytes>(kept(this.atoms.bytes(name)));
          break;
        }
        case PropKeyKind.Computed: {
          const key3 = key2.value;
          const key4 = this.expression(key3);
          if (key4 === null) return null;
          key = this.toKey(key4);
          break;
        }
        case PropKeyKind.None:
        case PropKeyKind.Private:
          key = null;
          break;
      }
      const expression = this.expression(prop2.value);
      if (expression === null) return null;
      const value = withoutPattern(expression);
      const kind = prop2.kind;
      if (
        (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) &&
        key !== null &&
        !isText(key.it.value, "__proto__")
      ) {
        object.set(key.it.value, value);
        continue;
      }
      this.lose(value);
      isKnown = false;
    }
    const object2 = this.create(object);
    if (object2 === null) return null;
    if (!isKnown) this.lose(object2);
    return object2;
  }

  property(this: Pinned<Settler>, object: ValuesValue, key: Bytes): ValuesValue {
    switch (object.kind) {
      case ValuesValueKind.Object: {
        const id = object.value;
        return this.objects.room[id].get(key);
      }
      case ValuesValueKind.String: {
        const text = object.value;
        if (isAscii(text.it.value) && isText(key, "length")) return { kind: ValuesValueKind.Number, value: text.it.value.length };
        const objectText = object.value;
        if (isAscii(objectText.it.value)) {
          const indexOfKey = ValuesObject.indexOfKey(key);
          const character = indexOfKey !== null ? (indexOfKey < objectText.it.value.length ? objectText.it.value[indexOfKey] : null) : null;
          return character !== null ? valueString(oneByte(character)) : { kind: ValuesValueKind.Unknown };
        }
        break;
      }
    }
    return { kind: ValuesValueKind.Unknown };
  }

  unary(this: Pinned<Settler>, op: UnOp, operand: ExprId): ValuesValue | null {
    if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) {
      const value = this.expression(operand);
      if (value === null) return null;
      this.convert(value);
      const step = op === UnOp.PreInc || op === UnOp.PostInc ? 1 : -1;
      const number2 = valueAsNumber(value);
      const after: ValuesValue | null = number2 !== null ? { kind: ValuesValueKind.Number, value: number2 + step } : null;
      const after2: ValuesValue = after ?? { kind: ValuesValueKind.Unknown };
      if (this.store(operand, cloneValuesValue(after2)) === null) return null;
      return after2.kind === ValuesValueKind.Unknown
        ? { kind: ValuesValueKind.Unknown }
        : op === UnOp.PreInc || op === UnOp.PreDec
          ? after2
          : value;
    }
    if ((op as UnOp) === UnOp.Delete) return this.skipExpression(operand);
    const value = this.expression(operand);
    if (value === null) return null;
    if (!(op === UnOp.Not || op === UnOp.Void || op === UnOp.Typeof)) this.convert(value);
    let value2: ValuesValue;
    switch (op) {
      case UnOp.Not: {
        const boolean2 = valueToBoolean(value);
        value2 = boolean2 !== null ? { kind: ValuesValueKind.Boolean, value: !boolean2 } : { kind: ValuesValueKind.Unknown };
        break;
      }
      case UnOp.Minus: {
        const number2 = valueAsNumber(value);
        value2 = number2 !== null ? { kind: ValuesValueKind.Number, value: -number2 } : { kind: ValuesValueKind.Unknown };
        break;
      }
      case UnOp.Plus: {
        const number2 = valueAsNumber(value);
        value2 = number2 !== null ? { kind: ValuesValueKind.Number, value: number2 } : { kind: ValuesValueKind.Unknown };
        break;
      }
      case UnOp.Void:
        value2 = { kind: ValuesValueKind.Undefined };
        break;
      case UnOp.Typeof:
        switch (value.kind) {
          case ValuesValueKind.Unknown:
            value2 = { kind: ValuesValueKind.Unknown };
            break;
          case ValuesValueKind.Undefined:
            value2 = valueString(letters("undefined"));
            break;
          case ValuesValueKind.Boolean:
            value2 = valueString(letters("boolean"));
            break;
          case ValuesValueKind.Number:
            value2 = valueString(letters("number"));
            break;
          case ValuesValueKind.String:
            value2 = valueString(letters("string"));
            break;
          case ValuesValueKind.Function:
          case ValuesValueKind.Evaluated:
          case ValuesValueKind.Global:
            value2 = valueString(letters("function"));
            break;
          case ValuesValueKind.Null:
          case ValuesValueKind.Object:
          case ValuesValueKind.Pattern:
          case ValuesValueKind.Matcher:
          case ValuesValueKind.Path:
          case ValuesValueKind.Contents:
          case ValuesValueKind.Prototype:
            value2 = valueString(letters("object"));
            break;
        }
        break;
      default:
        value2 = { kind: ValuesValueKind.Unknown };
    }
    return value2;
  }

  binary(this: Pinned<Settler>, op: BinOp, left: ExprId, right: ExprId): ValuesValue | null {
    if (op === BinOp.Comma) {
      const left2 = this.expression(left);
      if (left2 === null) return null;
      return this.expression(right);
    }
    if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) {
      const left2 = this.expression(left);
      if (left2 === null) return null;
      let goesOn: boolean | null;
      if (op === BinOp.And) {
        goesOn = valueToBoolean(left2);
      } else if (op === BinOp.Or) {
        const boolean2 = valueToBoolean(left2);
        goesOn = boolean2 !== null ? !boolean2 : null;
      } else if (valueIsKnown(left2)) {
        goesOn = left2.kind === ValuesValueKind.Undefined || left2.kind === ValuesValueKind.Null;
      } else {
        goesOn = null;
      }
      if (goesOn !== null && goesOn) return this.expression(right);
      if (goesOn !== null && !goesOn) return left2;
      return this.skipExpression(right);
    }
    const left2 = this.expression(left);
    if (left2 === null) return null;
    const right2 = this.expression(right);
    if (right2 === null) return null;
    return this.combine(op, left2, right2);
  }

  combine(this: Pinned<Settler>, op: BinOp, left: ValuesValue, right: ValuesValue): ValuesValue | null {
    const left2 = valueAsNumber(left);
    const right2 = valueAsNumber(right);
    if (left2 !== null && right2 !== null) {
      switch (op) {
        case BinOp.Add:
          return { kind: ValuesValueKind.Number, value: left2 + right2 };
        case BinOp.Sub:
          return { kind: ValuesValueKind.Number, value: left2 - right2 };
        case BinOp.Mul:
          return { kind: ValuesValueKind.Number, value: left2 * right2 };
        case BinOp.Div:
          return { kind: ValuesValueKind.Number, value: left2 / right2 };
        case BinOp.Rem:
          return { kind: ValuesValueKind.Number, value: left2 % right2 };
        case BinOp.Lt:
          return { kind: ValuesValueKind.Boolean, value: left2 < right2 };
        case BinOp.Le:
          return { kind: ValuesValueKind.Boolean, value: left2 <= right2 };
        case BinOp.Gt:
          return { kind: ValuesValueKind.Boolean, value: left2 > right2 };
        case BinOp.Ge:
          return { kind: ValuesValueKind.Boolean, value: left2 >= right2 };
        case BinOp.EqEq:
        case BinOp.EqEqEq:
          return { kind: ValuesValueKind.Boolean, value: left2 === right2 };
        case BinOp.NotEq:
        case BinOp.NotEqEq:
          return { kind: ValuesValueKind.Boolean, value: left2 !== right2 };
        default:
          return { kind: ValuesValueKind.Unknown };
      }
    }
    matched: {
      switch (op) {
        case BinOp.EqEqEq:
        case BinOp.NotEqEq:
          break matched;
        case BinOp.EqEq:
        case BinOp.NotEq:
          if (left.kind === ValuesValueKind.Object && right.kind === ValuesValueKind.Object) break matched;
          break;
        case BinOp.In:
          this.convert(left);
          break matched;
        case BinOp.Instanceof:
          if (right.kind === ValuesValueKind.Global) break matched;
          this.lose(left);
          break matched;
      }
      this.convert(left);
      this.convert(right);
    }
    const isCreated = (value: ValuesValue): boolean => {
      if (value.kind === ValuesValueKind.Function || value.kind === ValuesValueKind.Pattern) return true;
      return false;
    };
    const identity = (isEqual: boolean): ValuesValue => {
      if (isCreated(left) && isCreated(right)) return { kind: ValuesValueKind.Unknown };
      const answer = valueIsIdentical(left, right);
      return answer !== null ? { kind: ValuesValueKind.Boolean, value: answer === isEqual } : { kind: ValuesValueKind.Unknown };
    };
    switch (op) {
      case BinOp.Add:
        if (left.kind === ValuesValueKind.String || right.kind === ValuesValueKind.String) {
          const left2 = valueToText(left);
          const right2 = valueToText(right);
          if (left2 !== null && right2 !== null) {
            const string2 = this.string(concat(left2.it.value, right2.it.value));
            if (string2 === null) return null;
            return string2;
          }
          return { kind: ValuesValueKind.Unknown };
        }
        break;
      case BinOp.EqEqEq:
        return identity(true);
      case BinOp.NotEqEq:
        return identity(false);
      case BinOp.EqEq:
        if (left.kind === right.kind) return identity(true);
        break;
      case BinOp.NotEq:
        if (left.kind === right.kind) return identity(false);
        break;
    }
    return { kind: ValuesValueKind.Unknown };
  }

  assignment(this: Pinned<Settler>, op: BinOp | null, target: ExprId, value: ExprId): ValuesValue | null {
    const hir = this.hir;
    let value2: ValuesValue;
    if (op === null) {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, target)].kind;
      if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
        const { obj, name } = kind;
        const object2 = this.expression(obj);
        if (object2 === null) return null;
        const expression = this.expression(value);
        if (expression === null) return null;
        const key = this.atoms.bytes(name);
        this.storeProperty(object2, key, expression);
        return expression;
      }
      if (kind.kind === ExprKindTag.Index && kind.chain === Chain.No) {
        const { obj, index } = kind;
        const object2 = this.expression(obj);
        if (object2 === null) return null;
        const key2 = this.expression(index);
        if (key2 === null) return null;
        const expression = this.expression(value);
        if (expression === null) return null;
        const key = this.toKey(key2);
        this.storeProperty(object2, key !== null ? key.it.value : null, expression);
        return expression;
      }
      const operand = this.expression(value);
      if (operand === null) return null;
      value2 = operand;
    } else if (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) {
      const before = this.expression(target);
      if (before === null) return null;
      this.lose(before);
      const skipExpression = this.skipExpression(value);
      if (skipExpression === null) return null;
      value2 = skipExpression;
    } else {
      const before = this.expression(target);
      if (before === null) return null;
      const operand = this.expression(value);
      if (operand === null) return null;
      const combine = this.combine(op, before, operand);
      if (combine === null) return null;
      value2 = combine;
    }
    if (this.store(target, cloneValuesValue(value2)) === null) return null;
    return value2;
  }

  isVariable(this: Pinned<Settler>, target: ExprId): boolean {
    const target2 = fileInSkipTypeAssertions(this.hir, target);
    if (this.hir.exprs[target2].kind.kind === ExprKindTag.Ident) return true;
    return false;
  }

  store(this: Pinned<Settler>, target: ExprId, value: ValuesValue): true | null {
    const hir = this.hir;
    const target2 = fileInSkipTypeAssertions(hir, target);
    const kind = hir.exprs[target2].kind;
    const binding = this.bound.binding(target2);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      this.assign(symbol, value);
    } else if (kind.kind === ExprKindTag.Ident) {
      this.lose(value);
    } else {
      this.lose(value);
      if (this.skipExpression(target2) === null) return null;
    }
    return true;
  }

  storeProperty(this: Pinned<Settler>, object: ValuesValue, key: Bytes | null, value: ValuesValue): void {
    const value2 = withoutPattern(cloneValuesValue(value));
    if (object.kind === ValuesValueKind.Object && key !== null) {
      const id = object.value;
      if (!this.objects.room[id].isOpen && !isText(key, "__proto__") && !isText(key, "length")) {
        this.objects.room[id].set(key, cloneValuesValue(value2));
        if (this.objects.room[id].isOpen) {
          this.objects.room[id].isOpen = false;
          this.lose(object);
          this.lose(value2);
          return;
        }
        return;
      }
    }
    this.lose(object);
    this.lose(value2);
  }

  forgetEffectsOfRemovableCall(this: Pinned<Settler>, expression: ExprId, call: CallId): void {
    const hir = this.hir;
    const range = fileInWrittenArgs(hir, call).range();
    const all = hir.ids;
    const [from, to] = range;
    const isRemovable =
      hir.calls[call].isPure ||
      (this.namesGlobal(hir.calls[call].callee) && !allFrom(from, to, i => this.hasNoEffects(exprIdFrom(all[i]))));
    if (isRemovable) {
      if (!this.evals.calls.has(call)) {
        const start = hir.exprs[expression].pos;
        const end = hir.exprs[expression].end;
        this.loseCallbacks(start, end);
        this.loseNames(start, end);
      }
    }
  }

  namesGlobal(this: Pinned<Settler>, callee: ExprId): boolean {
    const hir = this.hir;
    let root: ExprId = fileInSkipTypeAssertions(hir, callee);
    for (;;) {
      const kind = hir.exprs[root].kind;
      if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) break;
      root = fileInSkipTypeAssertions(hir, kind.obj);
    }
    const kind = hir.exprs[root].kind;
    if (kind.kind === ExprKindTag.Ident) return this.bound.binding(root).kind === BindingTag.Free;
    if (kind.kind === ExprKindTag.ImportMeta) return true;
    return false;
  }

  hasNoEffects(this: Pinned<Settler>, expression: ExprId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, expression)].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.Regex:
      case ExprKindTag.Fn:
        return true;
      case ExprKindTag.Template: {
        const range = kind.exprs.range();
        const all = hir.ids;
        const [from, to] = range;
        return allFrom(from, to, i => this.hasNoEffects(exprIdFrom(all[i])));
      }
      case ExprKindTag.Dot:
        return this.hasNoEffects(kind.obj);
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        return this.hasNoEffects(obj) && this.hasNoEffects(index);
      }
      case ExprKindTag.Binary: {
        const { left, right } = kind;
        return this.hasNoEffects(left) && this.hasNoEffects(right);
      }
      default:
        return false;
    }
  }

  loseFunctions(this: Pinned<Settler>, value: ValuesValue): void {
    "use inline";
    if (value.kind === ValuesValueKind.Function) this.lose(value);
  }

  withArguments(this: Pinned<Settler>, list: IdList<ExprId>): Pinned<Vec<ValuesValue>> | null | undefined {
    const hir = this.hir;
    const args = pinned(new Vec<ValuesValue>());
    let isKnown: boolean = true;
    const range = list.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const arg = exprIdFrom(all[i]);
      const kind = hir.exprs[arg].kind;
      if (kind.kind === ExprKindTag.Spread) {
        const operand = kind.value;
        const value = this.expression(operand);
        if (value === null) return undefined;
        const elements = this.elementsOf(value);
        if (elements !== null) {
          if (this.pay(elements.length) === null) return undefined;
          args.add(elements.all());
        } else {
          this.lose(value);
          isKnown = false;
        }
      } else {
        const expression = this.expression(arg);
        if (expression === null) return undefined;
        args.push(expression);
      }
    }
    if (!isKnown) {
      for (const arg of args.all()) this.lose(arg);
      return null;
    }
    return args;
  }

  withCall(this: Pinned<Settler>, expression: ExprId, call: CallId, site: Call): ValuesValue | null {
    const hir = this.hir;
    const written = fileInWrittenArgs(hir, call);
    if (this.evals.calls.has(call)) {
      const args = this.withArguments(written);
      if (args === undefined) return null;
      if (args === null) return null;
      if (args.length === 0) return null;
      const x = args.room[0];
      if (x.kind !== ValuesValueKind.String) return null;
      const text = x.value;
      const others = subarray(args.room, 1, args.length);
      this.found.push([call, Rc.another(text.it)]);
      for (const other of others) this.lose(other);
      return { kind: ValuesValueKind.Unknown };
    }
    if (site.chain !== Chain.No) return this.skipExpression(expression);
    const callee = fileInSkipTypeAssertions(hir, site.callee);
    const kind = hir.exprs[callee].kind;
    let receiver: ValuesValue | null;
    let name: Pinned<Rc<Bytes, Bytes>> | null;
    if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
      const { obj, name: name2 } = kind;
      const name3 = Rc.of<Bytes, Bytes>(kept(this.atoms.bytes(name2)));
      const object2 = this.expression(obj);
      if (object2 === null) return null;
      receiver = object2;
      name = name3;
    } else if (kind.kind === ExprKindTag.Index && kind.chain === Chain.No) {
      const { obj, index } = kind;
      const object2 = this.expression(obj);
      if (object2 === null) return null;
      const index2 = this.expression(index);
      if (index2 === null) return null;
      receiver = object2;
      name = this.toKey(index2);
    } else {
      receiver = null;
      name = null;
    }
    if (receiver !== null) {
      const args = this.withArguments(written);
      if (args === undefined) return null;
      if (name !== null && args !== null) {
        const value = this.callMethod(receiver, name.it.value, args.all());
        if (value === undefined) return null;
        if (value !== null) return value;
      }
      this.lose(receiver);
      const all: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
      for (const part of all) {
        for (const arg of part.all()) this.lose(arg);
      }
      return { kind: ValuesValueKind.Unknown };
    }
    const callee2 = this.expression(callee);
    if (callee2 === null) return null;
    const args = this.withArguments(written);
    if (args === undefined) return null;
    if (callee2.kind === ValuesValueKind.Function && args !== null) {
      const { first: function_, second: environment } = callee2;
      const value = this.callFunction(function_, environment, args.all());
      if (value === undefined) return null;
      if (value !== null) return value;
    } else if (callee2.kind === ValuesValueKind.Global && callee2.value === Global.String && args !== null) {
      const text: Pinned<Rc<Bytes, Bytes>> | null = args.length > 0 ? valueToText(args.room[0]) : null;
      if (text !== null) return { kind: ValuesValueKind.String, value: text };
    } else if (callee2.kind === ValuesValueKind.Global && callee2.value === Global.RegExp && args !== null) {
      for (const arg of args.all()) this.lose(arg);
      return createPattern(args.all());
    }
    const all: Lasting<Pinned<Vec<ValuesValue>>[]> = args !== null ? [args] : [];
    for (const part of all) {
      for (const arg of part.all()) this.lose(arg);
    }
    return { kind: ValuesValueKind.Unknown };
  }

  callFunction(
    this: Pinned<Settler>,
    function_: FnId,
    environment: EnvironmentId,
    args: Lasting<ValuesValue[]>,
  ): ValuesValue | null | undefined {
    const hir = this.hir;
    const func = hir.fns[function_];
    const flags = this.bound.functionFlags(function_);
    const findsVariables = environment === 0 || this.activations.all().some(x => x.environment === environment);
    const isRecursive = this.activations.all().some(x => x.function_ === function_);
    let isFollowed2: boolean =
      findsVariables &&
      !isRecursive &&
      (func.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0 &&
      (flags & (FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL)) === 0;
    if (isFollowed2) {
      const from = func.params.start;
      const end = (func.params.start + func.params.len) >>> 0;
      isFollowed2 = allFrom(from, end, i => {
        const param = paramIdFrom(i);
        const param2 = hir.params[param];
        return hir.pats[param2.pat].kind.kind === PatKindTag.Ident && exprIdIsNone(param2.default_) && (param2.flags & FLAGS_REST) === 0;
      });
    }
    if (!isFollowed2) return null;
    this.called.insert(function_);
    if (this.pay(4) === null) return undefined;
    this.depth = (this.depth + 4) >>> 0;
    if (this.depth >= MAX_DEPTH) return undefined;
    this.activate(function_);
    const loops = this.loops;
    this.loops = 0;
    const from = func.params.start;
    const end = (func.params.start + func.params.len) >>> 0;
    const count = end - from;
    for (let index = 0; index < count; index++) {
      const param = paramIdFrom(from + index);
      const value: ValuesValue = index < args.length ? cloneValuesValue(args[index]) : { kind: ValuesValueKind.Undefined };
      if (this.withBind(hir.params[param].pat, value) === null) return undefined;
    }
    const body = func.body;
    let result: ValuesValue;
    switch (body.kind) {
      case FnBodyKind.None:
        return undefined;
      case FnBodyKind.Expr: {
        const expression = body.value;
        const expression2 = this.expression(expression);
        if (expression2 === null) return undefined;
        result = expression2;
        break;
      }
      case FnBodyKind.Block: {
        const body2 = body.value;
        const statements = this.statements(body2);
        if (statements === null) return undefined;
        switch (statements.kind) {
          case FlowKind.Return:
            result = statements.value;
            break;
          case FlowKind.Next:
            result = { kind: ValuesValueKind.Undefined };
            break;
          case FlowKind.Break:
          case FlowKind.Continue:
            return undefined;
        }
        break;
      }
    }
    this.loops = loops;
    if (this.activations.length > 0) this.activations.pop();
    this.depth = (this.depth - 4) >>> 0;
    return result;
  }

  callMethod(this: Pinned<Settler>, receiver: ValuesValue, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue | null | undefined {
    const holder = receiver.kind === ValuesValueKind.String ? BuiltinId.StringPrototype : BuiltinId.ArrayPrototype;
    const builtinName = findName(name);
    const method = builtinName !== null ? ownMember(holder, builtinName) : null;
    if (!(method !== null && isLocked(method))) return null;
    if (receiver.kind === ValuesValueKind.String) {
      const text = receiver.value;
      let value: ValuesValue | null;
      if (isText(name, "replace") || isText(name, "replaceAll")) {
        const replace = this.replace(text, isText(name, "replaceAll"), args);
        if (replace === undefined) return undefined;
        value = replace;
      } else {
        value = callMethod(text, name, args);
      }
      if (value !== null && value.kind === ValuesValueKind.String && this.pay(Math.trunc(value.value.it.value.length / 16) + 1) === null)
        return undefined;
      return value;
    }
    if (receiver.kind === ValuesValueKind.Object) {
      const id = receiver.value;
      if (this.objects.room[id].isArray && !this.objects.room[id].isOpen) return this.callArrayMethod(id, name, args);
    }
    return null;
  }

  replace(
    this: Pinned<Settler>,
    text: Pinned<Rc<Bytes, Bytes>>,
    replacesAll: boolean,
    args: Lasting<ValuesValue[]>,
  ): ValuesValue | null | undefined {
    const item = args.length === 2 ? args[0] : null;
    let literal: Pinned<Rc<Bytes, Bytes>>;
    let isGlobal: boolean;
    if (args.length === 2 && item !== null && item.kind === ValuesValueKind.String && item.value.it.value.length !== 0) {
      const literal2 = item.value;
      literal = Rc.another(literal2.it);
      isGlobal = replacesAll;
    } else {
      const item = args.length === 2 ? args[0] : null;
      if (
        args.length === 2 &&
        item !== null &&
        item.kind === ValuesValueKind.Pattern &&
        (item.value.it.value.value.isGlobal || !replacesAll)
      ) {
        const pattern = item.value;
        literal = Rc.another(pattern.it.value.value.literal.it);
        isGlobal = pattern.it.value.value.isGlobal;
      } else {
        return null;
      }
    }
    const replacement = valueToText(args[1]);
    if (replacement === null) return null;
    const buf = expandReplacement(replacement.it.value, literal.it.value);
    if (buf === null) return null;
    if (this.pay(Math.trunc(text.it.value.length / 16) + 1) === null) return undefined;
    const replaced = pinned(new Buf(text.it.value.length));
    let from: usize = 0;
    for (const at of findMatches(text.it.value, literal.it.value, isGlobal).all()) {
      replaced.add(text.it.value.subarray(from, at));
      replaced.add(buf.bytes());
      from = at + literal.it.value.length;
    }
    replaced.add(text.it.value.subarray(from));
    const string2 = this.string(replaced);
    if (string2 === null) return undefined;
    return string2;
  }

  callArrayMethod(this: Pinned<Settler>, id: ObjectId, name: Bytes, args: Lasting<ValuesValue[]>): ValuesValue | null | undefined {
    const elements = pinned(vecOf(this.objects.room[id].elements.all().map(x => cloneValuesValue(x))));
    if (this.pay(elements.length + 1) === null) return undefined;
    if (isText(name, "push")) {
      const array = this.objects.room[id];
      for (const arg of args) array.elements.push(withoutPattern(cloneValuesValue(arg)));
      return { kind: ValuesValueKind.Number, value: array.elements.length };
    }
    if (isText(name, "join")) {
      const separator = args.length === 0 ? Rc.of<Bytes, Bytes>(letters(",")) : valueToText(args[0]);
      const all = elements.all();
      const vec = pinned(new Vec<Pinned<Rc<Bytes, Bytes>>>());
      const found = all.every(item => {
        const text = valueToText(item);
        if (text !== null) vec.push(text);
        return text !== null;
      });
      const texts = found ? vec : null;
      const hasNullish = elements.all().some(x => x.kind === ValuesValueKind.Undefined || x.kind === ValuesValueKind.Null);
      if (separator !== null && texts !== null && !hasNullish) {
        const buf = pinned(new Buf());
        let isFirst = true;
        for (const text of texts.all()) {
          if (!isFirst) buf.add(separator.it.value);
          isFirst = false;
          buf.add(text.it.value);
        }
        const string2 = this.string(buf);
        if (string2 === null) return undefined;
        return string2;
      }
      return null;
    }
    if (isText(name, "slice") && args.length === 0) {
      const create = this.create(ValuesObject.array(elements));
      if (create === null) return undefined;
      return create;
    }
    if (isText(name, "forEach") || isText(name, "map")) {
      const item = args.length === 1 ? args[0] : null;
      if (!(args.length === 1 && item !== null && item.kind === ValuesValueKind.Function)) return null;
      const { first: function_, second: environment } = item;
      const results = pinned(roomy<ValuesValue>(elements.length));
      const all = elements.all();
      for (let index = 0; index < all.length; index++) {
        const element = all[index];
        const args = cloneValuesValue(element);
        const args2: ValuesValue = { kind: ValuesValueKind.Number, value: index as number };
        const args3: ValuesValue = { kind: ValuesValueKind.Object, value: id };
        const result = this.callFunction(function_, environment, [args, args2, args3]);
        if (result === undefined) return undefined;
        if (result === null) return null;
        results.push(withoutPattern(result));
        if (
          this.objects.room[id].isOpen ||
          !isSameList(this.objects.room[id].elements.all(), elements.all(), (x, y) => equalsValuesValue(x, y))
        )
          return undefined;
      }
      if (isText(name, "map")) {
        const create = this.create(ValuesObject.array(results));
        if (create === null) return undefined;
        return create;
      }
      return { kind: ValuesValueKind.Undefined };
    }
    return null;
  }
}

function rangeOf<T>(sorted: Lasting<[u32, T, Owner][]>, start: u32, end: u32): Lasting<[u32, T, Owner][]> {
  const first = partitionPoint(sorted, 0, sorted.length, it => it[0] < start);
  const count = partitionPoint(sorted, first, sorted.length, it => it[0] < end);
  return subarray(sorted, first, first + count);
}

function collectIdentifiers(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, atoms: Pinned<Interner>): Identifiers {
  const end = hir.fns.length;
  const all = hir.members;
  const ranges = pinned(new Vec<[u32, u32, Owner]>());
  for (let item = 0; item < end; item++) {
    const f = (it: FnId): [u32, u32, Owner] | null => {
      const end = endOfBody(hir, it);
      if (end === null) return null;
      return [startOfCode(hir, it), end, { kind: OwnerKind.Function, value: it }];
    };
    const owner = f(item);
    if (owner === null) continue;
    ranges.push(owner);
  }
  for (const item of all) {
    if (!exprIdIsSome(item.init)) continue;
    ranges.push([hir.exprs[item.init].pos, hir.exprs[item.init].end, { kind: OwnerKind.FieldValue }]);
  }
  sortPart(ranges.room, 0, ranges.length, (x, y) => {
    const x2 = x[0];
    const [x3, x4] = y;
    const x5 = x[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const assignOwners = (sorted: Pulled<[u32, Aim<Owner>]>): void => {
    let next: usize = 0;
    const open = pinned(new Vec<[u32, Owner]>());
    while (!!sorted.has()) {
      const [pos, owner] = sorted.take();
      while (next < ranges.length && ranges.room[next][0] <= pos) {
        open.retain(it => it[0] > ranges.room[next][0]);
        open.push([ranges.room[next][1], ranges.room[next][2]]);
        next++;
      }
      open.retain(it => it[0] > pos);
      aim<Owner>(owner, open.length > 0 ? open.room[open.length - 1][1] : { kind: OwnerKind.File });
    }
  };
  const end2 = hir.exprs.length;
  const identifiers = pinned(new Vec<[u32, u32, Owner]>());
  for (let item = 0; item < end2; item++) {
    if (hir.exprs[item].kind.kind !== ExprKindTag.Ident) continue;
    identifiers.push([hir.exprs[item].pos, item, { kind: OwnerKind.File }]);
  }
  sortPart(identifiers.room, 0, identifiers.length, (x, y) => {
    return orderOf(x[0], y[0]) || exprIdCmp(x[1], y[1]);
  });
  const owners = identifiers.all();
  assignOwners(
    new Pulled<[u32, Aim<Owner>]>(
      [],
      (function* (): Generator<[u32, Aim<Owner>]> {
        for (let i = 0; i < owners.length; i++) {
          yield [
            owners[i][0],
            new ToPlace<Owner>(
              () => owners[i][2],
              owner => {
                owners[i] = [owners[i][0], owners[i][1], owner];
              },
            ),
          ];
        }
      })(),
    ),
  );
  const end3 = hir.pats.length;
  const names = pinned(new Vec<[u32, u32]>());
  for (let item = 0; item < end3; item++) {
    if (hir.pats[item].kind.kind !== PatKindTag.Ident) continue;
    names.push([hir.pats[item].pos, item]);
  }
  sortPart(names.room, 0, names.length, (x, y) => {
    return orderOf(x[0], y[0]) || patIdCmp(x[1], y[1]);
  });
  const end4 = hir.stmts.length;
  const jumps = pinned(new Vec<[u32, u32, Owner]>());
  for (let item = 0; item < end4; item++) {
    const kind = hir.stmts[item].kind;
    if (!(kind.kind === StmtKindTag.Break || kind.kind === StmtKindTag.Continue || kind.kind === StmtKindTag.Return)) continue;
    jumps.push([hir.stmts[item].loc.pos, item, { kind: OwnerKind.File }]);
  }
  sortPart(jumps.room, 0, jumps.length, (x, y) => {
    return orderOf(x[0], y[0]) || stmtIdCmp(x[1], y[1]);
  });
  const jumpsOwners = jumps.all();
  assignOwners(
    new Pulled<[u32, Aim<Owner>]>(
      [],
      (function* (): Generator<[u32, Aim<Owner>]> {
        for (let i = 0; i < jumpsOwners.length; i++) {
          yield [
            jumpsOwners[i][0],
            new ToPlace<Owner>(
              () => jumpsOwners[i][2],
              owner => {
                jumpsOwners[i] = [jumpsOwners[i][0], jumpsOwners[i][1], owner];
              },
            ),
          ];
        }
      })(),
    ),
  );
  const possibleCallbacks = findCallbacks(hir, bound, atoms);
  const callbacks = pinned(HashSet.default2<[u32, FnId, FnId], typeof OfU32AndFnIdAndFnId>(OfU32AndFnIdAndFnId));
  const captured = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  const storedElsewhere = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  const identifiersOwners = identifiers.all();
  for (const [, identifier, owner] of identifiersOwners) {
    const binding = bound.binding(identifier);
    if (binding.kind !== BindingTag.Symbol) continue;
    const symbol = binding.value;
    const codeUnit = bound.codeUnit(bound.symbolScope(symbol));
    if (codeUnit.kind !== CodeUnitKind.Function) continue;
    const declaring = codeUnit.value;
    if (equalsOwner(owner, { kind: OwnerKind.Function, value: declaring })) continue;
    if (bound.isStoreTarget(identifier)) storedElsewhere.insert(symbol);
    if (owner.kind !== OwnerKind.Function) {
      captured.insert(symbol);
      continue;
    }
    let inner: FnId = owner.value;
    const chain = pinned(new Vec<u32>(64));
    while (inner !== declaring && fnIdIsSome(inner)) {
      if (!possibleCallbacks.has(inner)) break;
      chain.push(inner);
      inner = bound.fns[inner].enclosing;
    }
    if (inner === declaring) {
      for (const item of chain.all()) callbacks.insert([hir.fns[item].start, item, declaring]);
    } else {
      captured.insert(symbol);
    }
  }
  reversePart(callbacks.all.room, 0, callbacks.all.length);
  const iterator: Pinned<SetIntoIter<[u32, FnId, FnId]>> = new SetIntoIter<[u32, FnId, FnId]>(callbacks.all.moved());
  const callbacks2 = pinned(new Vec<[u32, u32, u32]>());
  while (iterator.reversed.length > 0) {
    const next = iterator.reversed.pop();
    callbacks2.push(next);
  }
  sortPart(callbacks2.room, 0, callbacks2.length, (x, y) => {
    return orderOf(x[0], y[0]) || fnIdCmp(x[1], y[1]) || fnIdCmp(x[2], y[2]);
  });
  const exprs = hir.exprs;
  const map = pinned(HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32));
  for (const expr of exprs) {
    const kind = expr.kind;
    const x: [u32, u32] | null =
      kind.kind === ExprKindTag.Class && hir.classes[kind.value].start < expr.pos ? [expr.pos, hir.classes[kind.value].start] : null;
    if (x === null) continue;
    const [k, v] = x;
    map.insert(k, v);
  }
  return new Identifiers(identifiers, names, jumps, captured, storedElsewhere, callbacks2, /* decoratedClasses */ map);
}

function findCallbacks(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
): Pinned<HashSet<FnId, typeof OfFnId>> {
  const callbacks = pinned(HashSet.default2<FnId, typeof OfFnId>(OfFnId));
  for (const expression of hir.exprs) {
    const kind = expression.kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const kind2 = hir.exprs[callee].kind;
    if (kind2.kind !== ExprKindTag.Dot) continue;
    const bytes = atoms.bytes(kind2.name);
    const isMethod = isText(bytes, "forEach") || isText(bytes, "map");
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(ids[i]);
      if (!isMethod) continue;
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, argument)].kind;
      if (kind.kind === ExprKindTag.Fn) {
        const function_ = kind.value;
        if (!bound.findsItself(hir, function_)) callbacks.insert(function_);
      }
    }
  }
  return callbacks;
}

export function findSettledEvals(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, atoms: Pinned<Interner>): Vec<CallId> {
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length !== 0) return new Vec<u32>();
  const identifiers = collectIdentifiers(hir, bound, atoms);
  const byFunction = pinned(HashMap.default2<Owner, Pinned<Evals>, typeof OfSettledOwner>(OfSettledOwner));
  const all = bound.runtime.evalScopes();
  for (const [expression, evalScope] of all) {
    const kind = hir.exprs[expression].kind;
    if (kind.kind !== ExprKindTag.Call) return new Vec<u32>();
    const call = kind.value;
    const codeUnit = bound.codeUnit(evalScope.scope);
    let owner: Owner;
    switch (codeUnit.kind) {
      case CodeUnitKind.File:
        owner = { kind: OwnerKind.File };
        break;
      case CodeUnitKind.Function: {
        const function_ = codeUnit.value;
        owner = { kind: OwnerKind.Function, value: function_ };
        break;
      }
      case CodeUnitKind.FieldInitializer:
        owner = { kind: OwnerKind.FieldValue };
        break;
    }
    const evals = byFunction.getOrInsertWith(owner, () => Evals.default());
    evals.calls.insert(call);
    evals.positions.push(hir.exprs[hir.calls[call].callee].pos);
  }
  let steps: u32 = MAX_STEPS;
  let settled: Pinned<Vec<SettledFunction>> = new Vec<SettledFunction>();
  let unsettled: Pinned<Vec<[Owner, Pinned<Evals>]>> = new Vec<[Owner, Pinned<Evals>]>();
  const iterator = pinned(byFunction.intoIter());
  const byFunction2 = pinned(new Vec<[Owner, Pinned<Evals>]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) byFunction2.push(next);
  sortPart(byFunction2.room, 0, byFunction2.length, (x, y) => {
    const all = x[1].positions.all();
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
    const all2 = y[1].positions.all();
    let best2: u32 | null = null;
    let top2: u32 | null = null;
    for (const item of all2) {
      if (top2 === null || orderOf(item, top2) < 0) {
        best2 = item;
        top2 = item;
      }
    }
    return orderOfOptions(best, best2, (x, y) => orderOf(x, y));
  });
  const owners = byFunction2.all();
  for (const [owner, evals] of owners) {
    sortPart(evals.positions.room, 0, evals.positions.length, (x, y) => orderOf(x, y));
    if (owner.kind !== OwnerKind.Function) {
      unsettled.push([owner, evals]);
      continue;
    }
    const function_ = owner.value;
    const settler = pinned(
      new Settler(
        hir,
        bound,
        atoms,
        identifiers,
        function_,
        evals,
        /* activations */ new Vec<Pinned<Activation>>(),
        /* objects */ new Vec<Pinned<ValuesObject>>(),
        /* found */ new Vec<[u32, Pinned<Rc<Bytes, Bytes>>]>(),
        /* called */ HashSet.default2(OfFnId),
        /* named */ HashSet.default2(AtomOfU32),
        /* environments */ 0,
        /* hasLostCallback */ false,
        steps,
        /* depth */ 0,
        /* loops */ 0,
      ),
    );
    const isSettled = settler.settles();
    steps = settler.steps;
    const { called, named } = settler;
    if (isSettled) settled.push(new SettledFunction(function_, evals, called, named));
    else unsettled.push([owner, evals]);
  }
  const isWithin2 = (inner: FnId, outer: FnId): boolean => {
    while (fnIdIsSome(inner) && inner !== outer) inner = bound.fns[inner].enclosing;
    return inner === outer;
  };
  const mayChange = ([owner, evals]: [Owner, Pinned<Evals>], settled: SettledFunction): boolean => {
    if (owner.kind !== OwnerKind.Function) return true;
    const other = owner.value;
    if (isWithin2(other, settled.function_) || isWithin2(settled.function_, other)) return true;
    const iterator = pinned(new Iter<FnId>(settled.called.all.all(), 0));
    let found: boolean = false;
    for (let next: FnId | null = iterator.next(); next !== null; next = iterator.next()) {
      if (isWithin2(other, next)) {
        found = true;
        break;
      }
    }
    if (found) return true;
    const iterator2 = pinned(new Iter<SemaAtom>(settled.named.all.all(), 0));
    let found2: boolean = false;
    for (let next: SemaAtom | null = iterator2.next(); next !== null; next = iterator2.next()) {
      if (evals.mayStore(hir, atoms, next)) {
        found2 = true;
        break;
      }
    }
    return found2;
  };
  for (;;) {
    const settledFunctions = settled.all();
    const yes = pinned(new Vec<SettledFunction>());
    const no = pinned(new Vec<SettledFunction>());
    for (const settledFunction of settledFunctions) {
      if (!unsettled.all().some(x => mayChange(x, settledFunction))) yes.push(settledFunction);
      else no.push(settledFunction);
    }
    settled = yes;
    if (no.length === 0) break;
    const noSettledFunctions = no.all();
    unsettled = mappedList<SettledFunction, [Owner, Pinned<Evals>]>(noSettledFunctions, item => [
      { kind: OwnerKind.Function, value: item.function_ },
      item.evals,
    ]);
  }
  const settledFunctions = settled.all();
  const calls = pinned(new Vec<u32>());
  for (const part of settledFunctions) {
    const self = pinned(part.evals.calls.moved());
    reversePart(self.all.room, 0, self.all.length);
    const iterator: Pinned<SetIntoIter<CallId>> = new SetIntoIter<CallId>(self.all.moved());
    while (iterator.reversed.length > 0) {
      const next = iterator.reversed.pop();
      calls.push(next);
    }
  }
  sortPart(calls.room, 0, calls.length, (x, y) => callIdCmp(x, y));
  return calls.moved();
}

function withoutPattern(value: ValuesValue): ValuesValue {
  "use inline";
  if (value.kind === ValuesValueKind.Pattern) return { kind: ValuesValueKind.Unknown };
  return value;
}

function createPattern(args: Lasting<ValuesValue[]>): ValuesValue {
  const source = args.length > 0 ? valueAsString(args[0]) : null;
  if (source === null) return { kind: ValuesValueKind.Unknown };
  const value: ValuesValue | null = 1 < args.length ? args[1] : null;
  let flags: Bytes;
  if (value === null || (value !== null && value.kind === ValuesValueKind.Undefined)) flags = NOTHING;
  else if (value !== null && value.kind === ValuesValueKind.String) flags = value.value.it.value;
  else return { kind: ValuesValueKind.Unknown };
  const pattern = parsePattern(source.it.value, flags);
  return pattern !== null
    ? { kind: ValuesValueKind.Pattern, value: Rc.of<Pattern, Gc<Ref<Pattern>>>(boxed(pattern)) }
    : { kind: ValuesValueKind.Unknown };
}

class OfSettledOwner {
  static hashOne(self: Owner): u64 {
    "use inline";
    return partsHashOne<Owner>(self, ownerHash_22);
  }

  static eq(self: Owner, other: Owner): boolean {
    "use inline";
    return ownerEq(self, other);
  }
}
