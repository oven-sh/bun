"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSame, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { reachesUnknownModuleLoader } from "../../builtins/runtime-uses.ts";
import type { Platforms } from "../../builtins/table/entries.ts";
import {
  type Candidate,
  InnerModuleKind,
  SiteTimeKind,
  ThisOfBody,
  finderCanBeBody,
  finderFindPlainParameter,
  finderIsExportsOf,
} from "../wrapped.ts";
import { Bootstrap, type Finder, type MemberMention, type StoredMember } from "./bootstrap.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId } from "../../../codegen/aot-builtin-table.ts";
import { OfBuf } from "../../../common/manuals.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { type SemaAtom, exports as atomExports, length } from "../../../sema/atom.ts";
import { DeclKind, ParentKind, SYMBOL_ID_NONE, type SymbolId, symbolIdSome } from "../../../sema/bind/index.ts";
import { BindingTag, CodeUnitKind, CommonJsVariable, equalsBinding } from "../../../sema/bind/runtime.ts";
import { ConstantKind, FoldedValueKind } from "../../../sema/fold.ts";
import {
  BinOp,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  FnKind,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  exprIdFrom,
  exprIdIsNone,
  exprIdSome,
  fileInBranches,
  paramIdFrom,
  paramIdIsNone,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../../sema/hir/expr-flags.ts";
import { isProtoSetter } from "../../../sema/hir/runtime-syntax.ts";
import { ImportSiteKindTag } from "../../../sema/import-sites.ts";
import { NodeDataKind } from "../../../sema/node.ts";
import { filesAnalysis } from "../../../sema/program/code-graph.ts";

class Loader implements Value {
  constructor(
    readonly load: SymbolId,
    readonly modules: SymbolId,
    readonly cache: SymbolId,
    readonly id: SymbolId,
  ) {}
}

export function finderFindMentionsOfRequire(self: Pinned<Finder>, platform: Platforms): Pinned<Vec<ExprId>> | null {
  const { hir, bound } = self;
  const ownValues = canonicalId(BuiltinId.ModuleRequire);
  const ownValues2 = canonicalId(BuiltinId.ModuleObject);
  const all = self.builtins.mentioned;
  const others = pinned(new Vec<BuiltinId>());
  for (const item of all) {
    const canonicalId2 = canonicalId(item);
    if (!!(canonicalId2 === ownValues || canonicalId2 === ownValues2)) continue;
    others.push(item);
  }
  if (reachesUnknownModuleLoader(others.all(), others.all(), others.all(), platform)) return null;
  const importSites = filesAnalysis(self.files, self.file).importSites;
  const mentions = pinned(new Vec<u32>());
  const found = importSites.every(item => {
    const kind = item.kind;
    const exprId = kind.kind === ImportSiteKindTag.Require ? kind.value : null;
    if (exprId !== null) mentions.push(exprId);
    return exprId !== null;
  });
  if (!found) return null;
  const end = hir.exprs.length;
  for (let expression = 0; expression < end; expression++) {
    if (
      hir.exprs[expression].kind.kind !== ExprKindTag.Ident ||
      !bound.isEvaluatedIdent(expression) ||
      self.decisions.isDeadExpr(expression)
    )
      continue;
    if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expression }) !== null) return null;
    const binding = bound.binding(expression);
    switch (binding.kind) {
      case BindingTag.CommonJs:
        if (binding.value === CommonJsVariable.Require) {
          mentions.push(expression);
          continue;
        }
        if (binding.value === CommonJsVariable.Module && !finderIsExportsOf(self, expression) && !finderIsOperandOfTypeof(self, expression))
          return null;
        break;
      case BindingTag.Arguments:
        if (binding.value.kind === CodeUnitKind.File) return null;
        break;
    }
  }
  return mentions;
}

function finderIsOperandOfTypeof(self: Pinned<Finder>, expression: ExprId): boolean {
  const parentOfExpr = self.bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const kind = self.hir.exprs[parent].kind;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) return true;
  return false;
}

function finderStatementsOf(self: Pinned<Finder>, function_: FnId): Vec<StmtId> {
  const body = self.hir.fns[function_].body;
  if (body.kind === FnBodyKind.Block) {
    const statements = body.value;
    const range = statements.range();
    const all = self.hir.ids;
    const [from, to] = range;
    const vec = pinned(new Vec<u32>(64));
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(stmtIdFrom(all[i]));
    return vec.moved();
  }
  return new Vec<u32>(64);
}

function finderIsPlainFunction(self: Pinned<Finder>, function_: FnId): boolean {
  "use inline";
  const record = self.hir.fns[function_];
  return (record.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0 && paramIdIsNone(record.thisParam);
}

function finderStatementsIn(self: Pinned<Finder>, statement: StmtId): Vec<StmtId> {
  const kind = self.hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Block) {
    const statements = kind.value;
    const range = statements.range();
    const all = self.hir.ids;
    const [from, to] = range;
    const vec = pinned(new Vec<u32>(64));
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(stmtIdFrom(all[i]));
    return vec.moved();
  }
  return vecOf<u32>([statement]);
}

function finderIsNumber(self: Pinned<Finder>, expression: ExprId, expected: number): boolean {
  const constant = self.decisions.constant(self.hir, expression);
  if (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.Number) {
    const number = constant.value.value;
    if (number === expected) return true;
  }
  return false;
}

function finderReadIndex(self: Pinned<Finder>, expression: ExprId): [ExprId, ExprId] | null {
  const exprId = exprIdSome(expression);
  if (exprId === null) return null;
  const kind = self.hir.exprs[exprId].kind;
  if (kind.kind === ExprKindTag.Index && kind.chain === Chain.No) return [kind.obj, kind.index];
  return null;
}

function finderIsElement(self: Pinned<Finder>, expression: ExprId, object: SymbolId, key: SymbolId): boolean {
  "use inline";
  const read = finderReadIndex(self, expression);
  return read !== null && self.names(read[0], object) && self.names(read[1], key);
}

function finderIsPartOfElement(self: Pinned<Finder>, expression: ExprId, object: SymbolId, key: SymbolId, position: number): boolean {
  const read = finderReadIndex(self, expression);
  return read !== null && finderIsElement(self, read[0], object, key) && finderIsNumber(self, read[1], position);
}

function finderReadNot(self: Pinned<Finder>, test: ExprId): ExprId | null {
  "use inline";
  const kind = self.hir.exprs[test].kind;
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) return kind.operand;
  return null;
}

function finderReadCall(self: Pinned<Finder>, expression: ExprId): [ExprId, Pinned<Vec<ExprId>>] | null {
  const exprId = exprIdSome(expression);
  if (exprId === null) return null;
  const kind = self.hir.exprs[exprId].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const call2 = self.hir.calls[call];
  const range = call2.args.range();
  const all = self.hir.ids;
  const [from, to] = range;
  const arguments_ = pinned(new Vec<u32>(64));
  arguments_.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) arguments_.push(exprIdFrom(all[i]));
  return call2.chain === Chain.No ? [call2.callee, arguments_] : null;
}

function finderFunctionOf(self: Pinned<Finder>, expression: ExprId): FnId | null {
  const kind = self.hir.exprs[fileInSkipTypeAssertions(self.hir, expression)].kind;
  if (kind.kind === ExprKindTag.Fn) return kind.value;
  return null;
}

function finderIsLookAtRequire(self: Pinned<Finder>, value: ExprId): boolean {
  const kind = self.hir.exprs[value].kind;
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.And)) return false;
  const { left, right } = kind;
  const kind2 = self.hir.exprs[left].kind;
  if (!(kind2.kind === ExprKindTag.Binary && (kind2.op === BinOp.EqEq || kind2.op === BinOp.EqEqEq))) return false;
  const { left: one, right: other } = kind2;
  const looksAtName = (side: ExprId): boolean => {
    const kind = self.hir.exprs[side].kind;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) return finderIsSameName(self, kind.operand, right);
    return false;
  };
  const isText = (side: ExprId): boolean => {
    if (self.hir.exprs[side].kind.kind === ExprKindTag.String) return true;
    return false;
  };
  return (looksAtName(one) && isText(other)) || (looksAtName(other) && isText(one));
}

function finderIsSameName(self: Pinned<Finder>, lookedAt: ExprId, read: ExprId): boolean {
  const kind = self.hir.exprs[lookedAt].kind;
  const kind2 = self.hir.exprs[read].kind;
  if (!(kind.kind === ExprKindTag.Ident && kind2.kind === ExprKindTag.Ident)) return false;
  const name = kind.value;
  const readName = kind2.value;
  const binding = self.bound.binding(read);
  const neverThrows = binding.kind !== BindingTag.Symbol || self.hasNoDeadZone(binding.value);
  return name === readName && equalsBinding(self.bound.binding(lookedAt), binding) && neverThrows;
}

function finderRequiresByNamesOfBody(self: Pinned<Finder>, function_: FnId, loader: Loader): boolean {
  const hir = self.hir;
  const name = finderFindPlainParameter(self, function_, 0);
  if (name === null) return false;
  if (hir.fns[function_].params.len !== 1 || !finderIsPlainFunction(self, function_)) return false;
  const isFound = (expression: ExprId): boolean => {
    const read = finderReadIndex(self, expression);
    return read !== null && self.names(read[1], name) && finderIsPartOfElement(self, read[0], loader.modules, loader.id, 1);
  };
  const body = hir.fns[function_].body;
  let answer: u32;
  let variable: u32 | null;
  switch (body.kind) {
    case FnBodyKind.Expr:
      answer = body.value;
      variable = null;
      break;
    case FnBodyKind.None:
      return false;
    case FnBodyKind.Block: {
      const list = pinned(finderStatementsOf(self, function_));
      if (list.length === 1) {
        const listAnswer = list.room[0];
        answer = finderReadReturned(self, listAnswer);
        variable = null;
      } else if (list.length === 2) {
        const declaration = list.room[0];
        const listAnswer = list.room[1];
        const onlyDeclaration = self.readOnlyDeclaration(declaration);
        done3: {
          if (onlyDeclaration !== null) {
            const symbol = onlyDeclaration[0];
            if (isFound(onlyDeclaration[1])) {
              answer = finderReadReturned(self, listAnswer);
              variable = symbol;
              break done3;
            }
          }
          return false;
        }
      } else {
        return false;
      }
      break;
    }
  }
  const variable2 = variable;
  const call = finderReadCall(self, answer);
  if (call === null) return false;
  const [callee, arguments_] = call;
  if (arguments_.length !== 1) return false;
  const asked = arguments_.room[0];
  const namesFound = (expression: ExprId): boolean => {
    if (variable2 !== null) return self.names(expression, variable2);
    return isFound(expression);
  };
  const kind = hir.exprs[asked].kind;
  let asksForFound: boolean;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or) {
    const { left, right } = kind;
    asksForFound = namesFound(left) && self.names(right, name);
  } else if (kind.kind === ExprKindTag.Cond) {
    const test = kind.test;
    const branches2 = fileInBranches(hir, kind.branches);
    asksForFound = variable2 !== null && namesFound(test) && namesFound(branches2.yes) && self.names(branches2.no, name);
  } else {
    asksForFound = false;
  }
  return self.names(callee, loader.load) && asksForFound;
}

function finderReadReturned(self: Pinned<Finder>, statement: StmtId): ExprId {
  "use inline";
  const kind = self.hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Return) return kind.value;
  return EXPR_ID_NONE;
}

function finderIsEvaluationOfBody(self: Pinned<Finder>, call: ExprId, module: SymbolId, loader: Loader): boolean {
  const exprIds = finderReadCall(self, call);
  if (exprIds === null) return false;
  const [callee, arguments_] = exprIds;
  const key = fileInMemberKey(self.hir, callee);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
  const body = key[0];
  const name = getValueOfMemberKey(key[1]);
  if (arguments_.length < 4) return false;
  const this_ = arguments_.room[0];
  const require = arguments_.room[1];
  const given = arguments_.room[2];
  const exports = arguments_.room[3];
  const others = subarray(arguments_.room, 4, arguments_.length);
  const requires = finderFunctionOf(self, require);
  const all = self.files.atoms.bytes(name);
  return (
    isText(all, "call") &&
    finderIsPartOfElement(self, body, loader.modules, loader.id, 0) &&
    self.isExportsOfSymbol(this_, module) &&
    requires !== null &&
    finderRequiresByNamesOfBody(self, requires, loader) &&
    self.names(given, module) &&
    self.isExportsOfSymbol(exports, module) &&
    others.every(x => self.symbolOf(x) !== null)
  );
}

function finderLoadsEachBodyOnce(self: Pinned<Finder>, function_: FnId, loader: Loader): boolean {
  const hir = self.hir;
  const list = pinned(finderStatementsOf(self, function_));
  if (list.length !== 2) return false;
  const look = list.room[0];
  const answer = list.room[1];
  const kind = hir.stmts[look].kind;
  if (kind.kind !== StmtKindTag.If) return false;
  const { test, yes, no } = kind;
  const isAbsent = (test: ExprId, object: SymbolId): boolean => {
    const element = finderReadNot(self, test);
    return element !== null && finderIsElement(self, element, object, loader.id);
  };
  const key = fileInMemberKey(hir, finderReadReturned(self, answer));
  if (!(key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === atomExports)) return false;
  const cached = key[0];
  const list2 = pinned(finderStatementsIn(self, yes));
  if (list2.length !== 3) return false;
  const refusal = list2.room[0];
  const declaration = list2.room[1];
  const evaluation = list2.room[2];
  const kind2 = hir.stmts[refusal].kind;
  if (kind2.kind !== StmtKindTag.If) return false;
  const { test: isUnknown, no: otherwise } = kind2;
  const onlyDeclaration = self.readOnlyDeclaration(declaration);
  if (onlyDeclaration === null) return false;
  const [module, stored] = onlyDeclaration;
  const kind3 = hir.exprs[stored].kind;
  if (!(kind3.kind === ExprKindTag.Assign && kind3.op === 255)) return false;
  const { target, value } = kind3;
  const kind4 = hir.stmts[evaluation].kind;
  if (kind4.kind !== StmtKindTag.Expr) return false;
  const evaluation2 = kind4.value;
  return (
    stmtIdIsNone(no) &&
    stmtIdIsNone(otherwise) &&
    isAbsent(test, loader.cache) &&
    isAbsent(isUnknown, loader.modules) &&
    finderIsElement(self, target, loader.cache, loader.id) &&
    self.isNewModuleObject(value) &&
    finderIsEvaluationOfBody(self, evaluation2, module, loader) &&
    finderIsElement(self, cached, loader.cache, loader.id)
  );
}

function finderLoadsEveryEntry(self: Pinned<Finder>, statement: StmtId, entries: SymbolId, load: SymbolId): boolean {
  const hir = self.hir;
  const kind = hir.stmts[statement].kind;
  if (kind.kind !== StmtKindTag.For) return false;
  const { init, test, update, body } = kind;
  const init2 = stmtIdSome(init);
  const test2 = exprIdSome(test);
  const update2 = exprIdSome(update);
  if (!(init2 !== null && test2 !== null && update2 !== null)) return false;
  const kind2 = hir.stmts[init2].kind;
  if (kind2.kind !== StmtKindTag.Var) return false;
  const declarations = kind2.value;
  let counter: SymbolId | null = null;
  const from = declarations.start;
  const end = (declarations.start + declarations.len) >>> 0;
  for (let i = from; i < end; i++) {
    const declaration = varDeclIdFrom(i);
    const variable = self.readVariable(declaration);
    if (variable !== null) {
      const [symbol, expression] = variable;
      if (counter === null && finderIsNumber(self, expression, 0)) {
        counter = symbol;
        continue;
      }
    }
    if (variable === null || !finderIsLookAtRequire(self, variable[1])) return false;
  }
  if (counter === null) return false;
  const kind3 = hir.exprs[test2].kind;
  let isBelowLength: boolean;
  if (kind3.kind === ExprKindTag.Binary && kind3.op === BinOp.Lt) {
    const { left, right } = kind3;
    isBelowLength = self.names(left, counter);
    if (isBelowLength) {
      const key = fileInMemberKey(hir, right);
      isBelowLength =
        key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === length && self.names(key[0], entries);
    }
  } else {
    isBelowLength = false;
  }
  const kind4 = hir.exprs[update2].kind;
  const counts =
    kind4.kind === ExprKindTag.Unary && (kind4.op === UnOp.PostInc || kind4.op === UnOp.PreInc) && self.names(kind4.operand, counter);
  const list = pinned(finderStatementsIn(self, body));
  if (list.length !== 1) return false;
  const only = list.room[0];
  const kind5 = hir.stmts[only].kind;
  if (kind5.kind !== StmtKindTag.Expr) return false;
  const call = kind5.value;
  const exprIds = finderReadCall(self, call);
  if (exprIds === null) return false;
  const [callee, arguments_] = exprIds;
  let holds: boolean = isBelowLength && counts && self.names(callee, load);
  if (holds) {
    if (arguments_.length === 1 && finderIsElement(self, arguments_.room[0], entries, counter)) holds = true;
    else holds = false;
  }
  return holds;
}

function finderFindStartFunction(self: Pinned<Finder>, callee: ExprId): FnId | null {
  const function_ = finderFunctionOf(self, callee);
  if (function_ !== null) return function_;
  const call = finderReadCall(self, fileInSkipTypeAssertions(self.hir, callee));
  if (call === null) return null;
  const [maker, arguments_] = call;
  const maker2 = finderFunctionOf(self, maker);
  if (maker2 === null) return null;
  const statements = pinned(finderStatementsOf(self, maker2));
  if (statements.length !== 2) return null;
  const declaration = statements.room[0];
  const answer = statements.room[1];
  const kind = self.hir.stmts[declaration].kind;
  if (kind.kind !== StmtKindTag.Fn) return null;
  const start = kind.value;
  const symbol2 = symbolIdSome(self.bound.declaredSymbol({ kind: DeclKind.Fn, value: start }));
  if (symbol2 === null) return null;
  let holds: boolean =
    arguments_.length === 0 &&
    finderIsPlainFunction(self, maker2) &&
    self.hir.fns[maker2].params.len === 0 &&
    self.bound.isStableBinding(symbol2);
  if (holds) {
    const exprId = exprIdSome(finderReadReturned(self, answer));
    if (exprId === null) return null;
    holds = self.names(exprId, symbol2);
  }
  return holds ? start : null;
}

function finderIsStartFunction(wrappedFinder: Pinned<Finder>, start: FnId): boolean {
  const { hir, bound } = wrappedFinder;
  if (hir.fns[start].params.len !== 3 || !finderIsPlainFunction(wrappedFinder, start)) return false;
  const parameter = (index: usize): SymbolId | null => finderFindPlainParameter(wrappedFinder, start, index);
  const modules = parameter(0);
  const cache = parameter(1);
  const entries = parameter(2);
  if (!(modules !== null && cache !== null && entries !== null)) return false;
  const statements = pinned(finderStatementsOf(wrappedFinder, start));
  if (statements.length < 3) return false;
  const declaration = statements.room[0];
  const turns = statements.room[statements.length - 2];
  const answer = statements.room[statements.length - 1];
  const others = subarray(statements.room, 1, statements.length - 2);
  const kind = hir.stmts[declaration].kind;
  if (kind.kind !== StmtKindTag.Fn) return false;
  const function_ = kind.value;
  const load = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }));
  if (load === null) return false;
  const id = finderFindPlainParameter(wrappedFinder, function_, 0);
  if (id === null) return false;
  const loader = new Loader(load, modules, cache, id);
  const looksAtRequire = (given: StmtId): boolean => {
    const declared = wrappedFinder.readOnlyDeclaration(given);
    return declared !== null && finderIsLookAtRequire(wrappedFinder, declared[1]);
  };
  const all: Lasting<u32[]> = [load, modules, cache, entries];
  const isStable = all.every(x => bound.isStableBinding(x));
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: boolean = true;
  for (let i = from; i < end; i++) {
    const it = paramIdFrom(i);
    if (!(exprIdIsNone(hir.params[it].default_) && hir.pats[hir.params[it].pat].kind.kind === PatKindTag.Ident)) {
      found = false;
      break;
    }
  }
  const holds =
    isStable &&
    found &&
    hir.fns[function_].kind === FnKind.Decl &&
    finderIsPlainFunction(wrappedFinder, function_) &&
    others.every(x => looksAtRequire(x)) &&
    finderLoadsEveryEntry(wrappedFinder, turns, entries, load) &&
    isSomeAnd(exprIdSome(finderReadReturned(wrappedFinder, answer)), some2 => wrappedFinder.names(some2, load));
  return holds && finderLoadsEachBodyOnce(wrappedFinder, function_, loader);
}

function finderReadId(self: Pinned<Finder>, value: ExprId): Pinned<Buf> | null {
  const constant = self.decisions.constant(self.hir, fileInSkipTypeAssertions(self.hir, value));
  if (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String) {
    const name = constant.value.value;
    const bytes = self.files.atoms.bytes(name);
    return bytes.length !== 0 ? Buf.of(bytes) : null;
  }
  if (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.Number) {
    const number = constant.value.value;
    if (number >= 1 && number < 4294967295 && numberFract(+number) === 0) return Buf.ofText(String(u64OfFloat(number)));
  }
  return null;
}

function finderReadNamedValue(self: Pinned<Finder>, property: PropId): [SemaAtom, ExprId] | null {
  const property2 = self.hir.props[property];
  const key = property2.key;
  if (key.kind === PropKeyKind.Name) {
    const name = key.value;
    if (property2.kind === PropKind.Init && !isProtoSetter(property2)) return [name, property2.value];
  }
  return null;
}

function finderElementsOf(self: Pinned<Finder>, list: ExprId): Pinned<Vec<ExprId>> | null {
  const kind = self.hir.exprs[fileInSkipTypeAssertions(self.hir, list)].kind;
  if (kind.kind !== ExprKindTag.Array) return null;
  const elements = kind.value;
  const range = elements.range();
  const all = self.hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<u32>(64));
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) vec.push(exprIdFrom(all[i]));
  return vec;
}

function finderReadBodiesAndNames(
  self: Pinned<Finder>,
  literal: ExprId,
  first: u32,
):
  | [
      Pinned<Vec<Pinned<Candidate>>>,
      Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>,
      Pinned<Vec<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>>,
    ]
  | null {
  const kind = self.hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  const candidates = pinned(roomy<Pinned<Candidate>>(properties.len));
  const byId = pinned(HashMap.default2<Pinned<Buf>, u32, typeof OfBuf>(OfBuf));
  const namesWithIds = pinned(roomy<Pinned<HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>>>(properties.len));
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const property = propIdFrom(from + i);
    const index = first + i;
    const namedValue = finderReadNamedValue(self, property);
    if (namedValue === null) return null;
    const id = namedValue[0];
    const elements = finderElementsOf(self, namedValue[1]);
    if (elements === null) return null;
    if (elements.length !== 2) return null;
    const body = elements.room[0];
    const names = elements.room[1];
    const callback = finderFunctionOf(self, body);
    if (callback === null) return null;
    const kind = self.hir.exprs[fileInSkipTypeAssertions(self.hir, names)].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const names2 = kind.value;
    const isInEmptyCache = self.everyObjectHas(id);
    const bytes = pinned(Buf.of(self.files.atoms.bytes(id)));
    if (
      isInEmptyCache ||
      !finderCanBeBody(self, callback, InnerModuleKind.CommonJs, ThisOfBody.Unknown) ||
      byId.insert(bytes, index) !== null
    )
      return null;
    const candidate = self.readCandidate(callback, [1, 2, 0]);
    if (candidate === null) return null;
    if (candidate.exposesModuleObject) return null;
    candidates.push(candidate);
    const ids = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>(OfBuf));
    const fromStart = names2.start;
    const end = (names2.start + names2.len) >>> 0;
    for (let i2 = fromStart; i2 < end; i2++) {
      const property = propIdFrom(i2);
      const namedValue = finderReadNamedValue(self, property);
      if (namedValue === null) return null;
      const [name, value] = namedValue;
      const name2 = pinned(Buf.of(self.files.atoms.bytes(name)));
      if (ids.insert_2(name2, finderReadId(self, value)) !== undefined) return null;
    }
    namesWithIds.push(ids);
  }
  const all = namesWithIds.all();
  const namesOfBodies = pinned(new Vec<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>());
  namesOfBodies.reserve(all.length);
  for (const item of all) {
    const found = (id: Pinned<Buf> | null): u32 | null => {
      if (id === null) return null;
      return byId.get(id);
    };
    const iterator = pinned(item.intoIter());
    const map = pinned(HashMap.default2<Pinned<Buf>, u32, typeof OfBuf>(OfBuf));
    for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
      const f = ([name, id]: [Pinned<Buf>, Pinned<Buf> | null]): [Pinned<Buf>, u32] | null => {
        const idFound = found(id);
        if (idFound === null) return null;
        return [name, idFound];
      };
      const buf = f(next);
      if (buf === null) continue;
      const [k, v] = buf;
      map.insert(k, v);
    }
    namesOfBodies.push(map);
  }
  return [candidates, byId, namesOfBodies];
}

function finderFindRequestOfEntry(self: Pinned<Finder>, call: ExprId, entry: ExprId): [ExprId, FnId | null] | null {
  const hir = self.hir;
  const parentOfExpr = self.bound.parentOfExpr(call);
  let request: ExprId;
  if (parentOfExpr.kind === ParentKind.Stmt && hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Expr) {
    request = call;
  } else if (parentOfExpr.kind === ParentKind.Expr) {
    const user = parentOfExpr.value;
    const exprIds = finderReadCall(self, user);
    if (exprIds === null) return null;
    const [callee, arguments_] = exprIds;
    if (arguments_.length !== 1) return null;
    const id = arguments_.room[0];
    let isRequest = callee === call;
    if (isRequest) {
      const buf = finderReadId(self, id);
      if (buf === null) return null;
      const entryId = finderReadId(self, entry);
      if (entryId === null) return null;
      isRequest = isSame(buf.bytes(), entryId.bytes());
    }
    if (!isRequest) return null;
    request = user;
  } else {
    return null;
  }
  if (self.decisions.isDeadExpr(request)) return null;
  const bodyAround = self.findBodyAround(request);
  if (bodyAround === null) return null;
  if (bodyAround.kind === ParentKind.File) return [request, null];
  if (bodyAround.kind === ParentKind.FnBody) {
    const around = bodyAround.value;
    if (self.isEvaluatedOnceAtTop(around)) return [request, around];
  }
  return null;
}

export function finderFindBundle(self: Pinned<Finder>): void {
  const hir = self.hir;
  const end = hir.exprs.length;
  for (let call = 0; call < end; call++) {
    const kind = hir.exprs[call].kind;
    const hasThreeArguments = kind.kind === ExprKindTag.Call && hir.calls[kind.value].args.len === 3;
    if (!hasThreeArguments) continue;
    const exprIds = finderReadCall(self, call);
    if (exprIds === null) continue;
    const [callee, arguments_] = exprIds;
    if (arguments_.length !== 3) continue;
    const literal = arguments_.room[0];
    const cache = arguments_.room[1];
    const entries = arguments_.room[2];
    const kind2 = hir.exprs[cache].kind;
    const isEmptyCache = kind2.kind === ExprKindTag.Object && kind2.value.isEmpty();
    if (!isEmptyCache) continue;
    const start = finderFindStartFunction(self, callee);
    if (start === null) continue;
    const elements = finderElementsOf(self, entries);
    if (!(elements !== null && elements.length === 1)) continue;
    const entry = elements.room[0];
    if (!finderIsStartFunction(self, start)) continue;
    const requestOfEntry = finderFindRequestOfEntry(self, call, entry);
    if (requestOfEntry === null) continue;
    const [request, enclosing] = requestOfEntry;
    const first = self.candidates.length;
    const bodiesAndNames:
      | [
          Pinned<Vec<Pinned<Candidate>>>,
          Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>,
          Pinned<Vec<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>>,
        ]
      | null = finderReadBodiesAndNames(self, literal, first);
    if (bodiesAndNames === null) continue;
    const [candidates, byId, namesOfBodies] = bodiesAndNames;
    const id = finderReadId(self, entry);
    if (id === null) continue;
    const entry2 = byId.get(id);
    if (entry2 === null) continue;
    const at = (entry2 - first) >>> 0;
    const candidatesEntry = candidates.room[at];
    candidatesEntry.sites.push({ kind: SiteTimeKind.At, value: hir.exprs[request].pos });
    candidatesEntry.calls.push(request);
    const bodies = enclosing !== null ? pinned(self.listPositionsOf(candidates.all())) : pinned(new Vec<[u32, u32]>());
    self.candidates.add(candidates.all());
    self.bootstrap = new Bootstrap(
      /* function_ */ start,
      /* require */ SYMBOL_ID_NONE,
      /* modules */ SYMBOL_ID_NONE,
      /* cache */ SYMBOL_ID_NONE,
      /* moduleObject */ null,
      /* call */ request,
      enclosing,
      first,
      /* candidates */ byId.moved(),
      namesOfBodies.moved(),
      bodies.moved(),
      /* members */ new Vec<[u32, StoredMember | null]>(),
      new Vec<MemberMention>(),
    );
    return;
  }
}

export function finderFindCandidateOfBody(self: Pinned<Finder>, argument: ExprId, body: usize): usize | null {
  const bundle = self.bootstrap;
  if (bundle === null) return null;
  if (body < bundle.firstCandidate) return null;
  const at = body - bundle.firstCandidate;
  if (at >= bundle.namesOfBodies.length) return null;
  const names = bundle.namesOfBodies.room[at];
  const argument2 = fileInSkipTypeAssertions(self.hir, argument);
  const constant = self.decisions.constant(self.hir, argument2);
  if (!(constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.String)) return null;
  const name = constant.value.value;
  const k = self.files.atoms.bytes(name);
  const namesIsSame = names.lookUpBytes(k);
  if (namesIsSame === undefined) return null;
  return namesIsSame;
}
