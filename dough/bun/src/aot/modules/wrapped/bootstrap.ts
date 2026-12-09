"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { bytesOf, isAsciiDigit, isText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { u64OfFloat } from "../../../../rust/integers.ts";
import { allFrom, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy, sortPart } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import type { ResolvedBuiltins } from "../../builtins/resolve.ts";
import type { KnownHelpers } from "../../known-helpers.ts";
import { type KnownFunction, KnownReferenceKind } from "../../known-helpers/find.ts";
import { Helper, shapeHelper } from "../../known-helpers/published.ts";
import { findOutermostTypeAssertion } from "../namespace-members.ts";
import {
  Candidate,
  InnerModule,
  InnerModuleKind,
  ModuleObject,
  type Role,
  type SiteTime,
  ThisOfBody,
  findFunctionsAround,
  finderCanBeBody,
  finderFindPlainParameter,
  finderFindReassignedParameter,
  finderFindSiteTime,
  finderReadsOwnThis,
  finderReadsThisOfCall,
} from "../wrapped.ts";
import { finderFindCandidateOfBody } from "./browserify.ts";
import { BuiltinId, builtinIdFromWire } from "../../../codegen/aot-builtin-ids.ts";
import { findName, ownMember } from "../../../codegen/aot-builtin-table.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../../model/std/collections/hash/set.ts";
import { type SemaAtom, exports } from "../../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  type OfSymbolId,
  type Parent,
  ParentKind,
  SYMBOL_ID_NONE,
  type SymbolId,
  symbolIdCmp,
  symbolIdSome,
} from "../../../sema/bind/index.ts";
import {
  BindingInitializerKind,
  BindingKind,
  BindingTag,
  type CodeUnit,
  CodeUnitKind,
  equalsBinding,
  equalsCodeUnit,
} from "../../../sema/bind/runtime.ts";
import { type Constant, ConstantKind, DecisionKind, type Decisions, FoldedValueKind, equalsConstant } from "../../../sema/fold.ts";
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
  STMT_ID_NONE,
  type StmtId,
  StmtKindTag,
  UnOp,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInIdAt,
  fnIdSome,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsSome,
  varDeclIdFrom,
} from "../../../sema/hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../../sema/hir/expr-flags.ts";
import { isProtoSetter } from "../../../sema/hir/runtime-syntax.ts";
import type { ThisPositions } from "../../../sema/module-format/this-of-file.ts";
import type { FileInInArena } from "../../../sema/node.ts";
import type { FileId, Files } from "../../../sema/program.ts";

export class Bootstrap implements Value {
  constructor(
    readonly function_: FnId,
    readonly require: SymbolId,
    readonly modules: SymbolId,
    readonly cache: SymbolId,
    readonly moduleObject: ModuleObject | null,
    readonly call: ExprId,
    readonly enclosing: FnId | null,
    readonly firstCandidate: u32,
    readonly candidates: Inline<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>,
    readonly namesOfBodies: Inline<Pinned<Vec<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>>>,
    readonly bodies: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly members: Inline<Pinned<Vec<[SemaAtom, StoredMember | null]>>>,
    readonly memberMentions: Inline<Pinned<Vec<MemberMention>>>,
  ) {}

  isBrowserify(this: Pinned<Bootstrap>): boolean {
    return exprIdSome(this.call) !== null;
  }

  isInBody(this: Pinned<Bootstrap>, position: u32): boolean {
    "use inline";
    const behind = partitionPoint(this.bodies.room, 0, this.bodies.length, body => body[0] <= position);
    return behind > 0 && position < this.bodies.room[behind - 1][1];
  }
}

const enum MemberUse {
  Read,
  Called,
  Stored,
  StoredUnknown,
}

export class MemberMention implements Value {
  constructor(
    readonly key: SemaAtom,
    readonly useOfMember: MemberUse,
  ) {}
}

export class StoredMember implements Value {
  constructor(
    readonly function_: FnId,
    readonly storedAt: u32,
  ) {}
}

class Parts implements Value {
  constructor(
    public require: SymbolId,
    readonly modules: SymbolId,
    readonly cache: SymbolId,
    readonly this_: ThisOfBody,
    readonly moduleObject: ModuleObject | null,
  ) {}
}

class Evaluation implements Value {
  constructor(
    readonly modules: SymbolId,
    readonly require: SymbolId,
    readonly this_: ThisOfBody,
  ) {}
}

export class Finder implements Value {
  constructor(
    readonly files: Files,
    readonly helpers: Pinned<KnownHelpers>,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly decisions: Pinned<Decisions>,
    readonly builtins: Pinned<ResolvedBuiltins>,
    readonly exportedSymbols: Inline<Pinned<HashSet<SymbolId, typeof OfSymbolId>>>,
    readonly candidates: Inline<Pinned<Vec<Pinned<Candidate>>>>,
    readonly byCallback: Inline<Pinned<Vec<[FnId, u32]>>>,
    readonly bySymbol: Inline<Pinned<Vec<[SymbolId, Role, u32]>>>,
    public namesSuper: boolean,
    public thisPositions: ThisPositions | null,
    public bootstrap: Pinned<Bootstrap> | null,
    readonly everyObjectHas: (a: SemaAtom) => boolean,
    readonly replacedBuiltins: Lasting<u32[]>,
  ) {}

  keeps(this: Pinned<Finder>, builtin: BuiltinId): boolean {
    "use inline";
    return !this.replacedBuiltins.some(x => builtinIdFromWire(x) === builtin);
  }

  symbolOf(this: Pinned<Finder>, name: ExprId): SymbolId | null {
    const name2 = fileInSkipTypeAssertions(this.hir, name);
    const kind = this.hir.exprs[name2].kind;
    const binding = this.bound.binding(name2);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) return binding.value;
    return null;
  }

  names(this: Pinned<Finder>, expression: ExprId, symbol: SymbolId): boolean {
    return this.symbolOf(expression) === symbol;
  }

  readElement(this: Pinned<Finder>, expression: ExprId): [SymbolId, SymbolId] | null {
    const exprId = exprIdSome(expression);
    if (exprId === null) return null;
    const kind = this.hir.exprs[exprId].kind;
    if (!(kind.kind === ExprKindTag.Index && kind.chain === Chain.No)) return null;
    const { obj, index } = kind;
    const symbolOf = this.symbolOf(obj);
    if (symbolOf === null) return null;
    const symbolOf2 = this.symbolOf(index);
    if (symbolOf2 === null) return null;
    return [symbolOf, symbolOf2];
  }

  isExportsOfSymbol(this: Pinned<Finder>, expression: ExprId, symbol: SymbolId): boolean {
    const key = fileInMemberKey(this.hir, expression);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    return name === exports && this.names(object, symbol);
  }

  readOnlyDeclaration(this: Pinned<Finder>, statement: StmtId): [SymbolId, ExprId] | null {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind !== StmtKindTag.Var) return null;
    const declarations = kind.value;
    if (declarations.len !== 1) return null;
    return this.readVariable(declarations.at(0));
  }

  readVariable(this: Pinned<Finder>, declaration: VarDeclId): [SymbolId, ExprId] | null {
    const record = this.hir.varDecls[declaration];
    const kind = record.kind;
    const isDisposed = kind === VarKind.Using || kind === VarKind.AwaitUsing;
    if (isDisposed || this.hir.pats[record.pat].kind.kind !== PatKindTag.Ident) return null;
    const symbol2 = symbolIdSome(this.bound.declaredSymbol({ kind: DeclKind.Var, value: record.pat }));
    if (symbol2 === null) return null;
    const exprId = exprIdSome(record.init);
    if (exprId === null) return null;
    return [symbol2, exprId];
  }

  hasNoDeadZone(this: Pinned<Finder>, symbol: SymbolId): boolean {
    switch (this.bound.bindingKind(symbol)) {
      case BindingKind.Var:
      case BindingKind.Function:
      case BindingKind.FunctionName:
      case BindingKind.Parameter:
      case BindingKind.SimpleCatchParameter:
        return true;
      default:
        return false;
    }
  }

  isUndefined(this: Pinned<Finder>, expression: ExprId): boolean {
    const expression2 = fileInSkipTypeAssertions(this.hir, expression);
    const constant = this.decisions.constant(this.hir, expression2);
    if (constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.Undefined) return true;
    return false;
  }

  testsForValue(this: Pinned<Finder>, test: ExprId, symbol: SymbolId): boolean {
    const kind = this.hir.exprs[test].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.NotEqEq)) return false;
    const { left, right } = kind;
    return (this.names(left, symbol) && this.isUndefined(right)) || (this.names(right, symbol) && this.isUndefined(left));
  }

  readOnlyStatement(this: Pinned<Finder>, statement: StmtId): StmtId | null {
    const kind = this.hir.stmts[statement].kind;
    if (kind.kind === StmtKindTag.Block) {
      const statements = kind.value;
      if (statements.len === 1) return fileInIdAt(this.hir, statements, 0);
    }
    if (kind.kind === StmtKindTag.Block) return null;
    return statement;
  }

  isNewModuleObject(this: Pinned<Finder>, value: ExprId): boolean {
    const kind = this.hir.exprs[value].kind;
    if (kind.kind !== ExprKindTag.Object) return false;
    const properties = kind.value;
    let hasExports: boolean = false;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    return (
      allFrom(from, end, i => {
        const f = (property: PropId): boolean => {
          const property2 = this.hir.props[property];
          const key = property2.key;
          if (key.kind !== PropKeyKind.Name) return false;
          const name = key.value;
          const { value, kind: x } = property2;
          if (x === PropKind.Init && name === exports) {
            hasExports = true;
            const kind = this.hir.exprs[value].kind;
            if (kind.kind === ExprKindTag.Object) {
              const inner = kind.value;
              if (inner.isEmpty()) return true;
            }
            return false;
          }
          if (x === PropKind.Init) {
            if (!!isProtoSetter(property2)) return false;
            const symbolOf = this.symbolOf(value);
            return (
              (symbolOf !== null && this.hasNoDeadZone(symbolOf)) ||
              this.decisions.constant(this.hir, value).kind === FoldedValueKind.Constant
            );
          }
          return false;
        };
        return f(propIdFrom(i));
      }) && hasExports
    );
  }

  readEvaluation(this: Pinned<Finder>, call: ExprId, key: SymbolId, module: SymbolId): Evaluation | null {
    const hir = this.hir;
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call2 = kind.value;
    const call3 = hir.calls[call2];
    if (call3.chain !== Chain.No) return null;
    const range = call3.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const arguments_ = pinned(new Vec<u32>(64));
    arguments_.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) arguments_.push(exprIdFrom(all[i]));
    const exprId = fileInMemberKey(hir, call3.callee);
    let callee: u32;
    let this_: ThisOfBody;
    done: {
      if (exprId !== null && exprId[1].kind === MemberKeyKind.Name) {
        const exprIdCallee = exprId[0];
        const name = getValueOfMemberKey(exprId[1]);
        if (isText(this.files.atoms.bytes(name), "call") && this.keeps(BuiltinId.FunctionPrototypeCall) && arguments_.length === 4) {
          if (!this.isExportsOfSymbol(arguments_.remove(0), module)) return null;
          callee = exprIdCallee;
          this_ = ThisOfBody.Exports;
          break done;
        }
      }
      callee = call3.callee;
      this_ = ThisOfBody.Unknown;
    }
    const element = this.readElement(callee);
    if (element === null) return null;
    const [modules, index] = element;
    if (arguments_.length !== 3) return null;
    const moduleArgument = arguments_.room[0];
    const exports = arguments_.room[1];
    const require = arguments_.room[2];
    const isEvaluation = index === key && this.names(moduleArgument, module) && this.isExportsOfSymbol(exports, module);
    const require2 = this.symbolOf(require);
    if (require2 === null) return null;
    return isEvaluation ? new Evaluation(modules, require2, this_) : null;
  }

  readMark(this: Pinned<Finder>, expression: ExprId, module: SymbolId): SemaAtom | null {
    const kind = this.hir.exprs[expression].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
    const { target, value } = kind;
    const key = fileInMemberKey(this.hir, target);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    let isMark: boolean = name !== exports && this.names(object, module);
    if (isMark) {
      const constant = this.decisions.constant(this.hir, value);
      isMark = constant.kind === FoldedValueKind.Constant && constant.value.kind === ConstantKind.Boolean && constant.value.value;
    }
    return isMark ? name : null;
  }

  readModuleObject(this: Pinned<Finder>, function_: FnId, literal: ExprId, key: SymbolId, marks: Lasting<SemaAtom[]>): ModuleObject | null {
    const kind = this.hir.exprs[literal].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const names = pinned(new Vec<u32>(64));
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const property2 = this.hir.props[property];
      const key2 = property2.key;
      if (key2.kind !== PropKeyKind.Name) return null;
      const name = key2.value;
      const isIndex = this.files.atoms.bytes(name).every(x => isAsciiDigit(x));
      const symbolOf = this.symbolOf(property2.value);
      const namesOtherVariable = symbolOf !== null && symbolOf !== key;
      if (isIndex || namesOtherVariable || names.all().includes(name)) return null;
      names.push(name);
    }
    const x = marks.length <= 1 && this.bound.isStableBinding(key);
    const mark = marks.length > 0 ? marks[0] : null;
    this.bound.isStrictScope(this.bound.fns[function_].scope);
    return x ? new ModuleObject(mark) : null;
  }

  canExposeModuleObject(this: Pinned<Finder>, candidate: usize): boolean {
    const callback = this.candidates.room[candidate].module.callback;
    const owner = this.bootstrap;
    const owner2 = owner !== null && candidate >= owner.firstCandidate ? owner : null;
    const moduleObject = owner2 !== null ? owner2.moduleObject : null;
    if (moduleObject === null) return false;
    const range = this.bound.fns[callback].returns.range();
    const all = this.bound.ids;
    const [from, to] = range;
    return moduleObject.mark === null || allFrom(from, to, i => this.decisions.isDeadStmt(stmtIdFrom(all[i])));
  }

  findIdsOfModules(this: Pinned<Finder>): void {
    const end = this.candidates.length;
    for (let index = 0; index < end; index++) {
      const candidate = this.candidates.room[index];
      if (!candidate.exposesModuleObject) continue;
      const all = candidate.calls.all();
      const candidateAll = candidate.requests.all();
      const vec: Pinned<Vec<[ExprId, usize]>> = new Vec<[u32, usize]>();
      for (const item of all) vec.push([item, 0]);
      for (const item of candidateAll) vec.push([item, 1]);
      let left = vec.all();
      let found: Constant | null | undefined = undefined;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        found = this.readArgument(item[0], item[1]);
        break;
      }
      const first = found !== undefined ? found : null;
      let holds: boolean = true;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        const id = this.readArgument(item[0], item[1]);
        if (!(id === null || first === null ? id === null && first === null : equalsConstant(id, first))) {
          holds = false;
          break;
        }
      }
      const candidate2 = this.candidates.room[index];
      candidate2.isRefused ||= !holds;
    }
  }

  readArgument(this: Pinned<Finder>, call: ExprId, at: usize): Constant | null {
    const kind = this.hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const range = this.hir.calls[site].args.range();
    const ids = this.hir.ids;
    const [rangeFrom, to] = range;
    const from2 = rangeFrom + at;
    if (from2 >= to) return null;
    const argument = exprIdFrom(ids[from2]);
    const constant = this.decisions.constant(this.hir, fileInSkipTypeAssertions(this.hir, argument));
    if (constant.kind === FoldedValueKind.Constant) {
      const constant2 = constant.value;
      return constant2;
    }
    return null;
  }

  pushOperands(this: Pinned<Finder>, expression: ExprId, operands: Pinned<Vec<ExprId>>): void {
    const kind = this.hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
      const { left, right } = kind;
      this.pushOperands(left, operands);
      this.pushOperands(right, operands);
      return;
    }
    operands.push(expression);
  }

  readRequireFunction(this: Pinned<Finder>, function_: FnId): Pinned<Parts> | null {
    const { hir, bound } = this;
    const record = hir.fns[function_];
    const recordBody = record.body;
    if (recordBody.kind !== FnBodyKind.Block) return null;
    const body = recordBody.value;
    const runsAtItsCall = (record.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0;
    if (record.kind !== FnKind.Decl || record.params.len !== 1 || body.len < 4 || body.len > 6 || !runsAtItsCall) return null;
    const range = body.range();
    const all = hir.ids;
    const [from, to] = range;
    const statements = pinned(new Vec<u32>(64));
    statements.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) statements.push(stmtIdFrom(all[i]));
    const onlyDeclaration = this.readOnlyDeclaration(statements.room[0]);
    if (onlyDeclaration === null) return null;
    const [cached, cacheRead] = onlyDeclaration;
    const element = this.readElement(cacheRead);
    if (element === null) return null;
    const [cache, key] = element;
    if (finderFindPlainParameter(this, function_, 0) !== key) return null;
    const kind = hir.stmts[statements.room[1]].kind;
    if (kind.kind !== StmtKindTag.If) return null;
    const { test, yes, no } = kind;
    const answer2 = this.readOnlyStatement(yes);
    if (answer2 === null) return null;
    const kind2 = hir.stmts[answer2].kind;
    if (kind2.kind !== StmtKindTag.Return) return null;
    const answer = kind2.value;
    if (stmtIdIsSome(no) || !this.testsForValue(test, cached)) return null;
    const exprId = exprIdSome(answer);
    if (exprId === null) return null;
    if (!this.isExportsOfSymbol(exprId, cached)) return null;
    const onlyDeclaration2 = this.readOnlyDeclaration(statements.room[2]);
    if (onlyDeclaration2 === null) return null;
    const [module, stored] = onlyDeclaration2;
    const kind3 = hir.exprs[stored].kind;
    if (!(kind3.kind === ExprKindTag.Assign && kind3.op === 255)) return null;
    const { target, value } = kind3;
    const element2 = this.readElement(target);
    if (!(element2 !== null && element2[0] === cache && element2[1] === key) || !this.isNewModuleObject(value)) return null;
    const operands = pinned(new Vec<u32>(64));
    const count = statements.length - 3;
    for (let i = 0; i < count; i++) {
      const at = 4 + i;
      const statement = statements.room[3 + i];
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Expr && at < statements.length) {
        const expression = kind.value;
        this.pushOperands(expression, operands);
      } else if (kind.kind === StmtKindTag.Return && at === statements.length) {
        const expression = kind.value;
        const exprId = exprIdSome(expression);
        if (exprId === null) return null;
        this.pushOperands(exprId, operands);
      } else {
        return null;
      }
    }
    if (operands.length === 0) return null;
    const operandsTo = operands.length - 1;
    const operandsAnswer = operands.room[operands.length - 1];
    const effects = subarray(operands.room, 0, operandsTo);
    if (effects.length === 0) return null;
    const evaluation = effects[0];
    const marks = subarray(effects, 1);
    const evaluation2 = this.readEvaluation(evaluation, key, module);
    if (evaluation2 === null) return null;
    const { modules, require, this_ } = evaluation2;
    if (!this.isExportsOfSymbol(operandsAnswer, module)) return null;
    const marks2 = pinned(new Vec<u32>(64));
    const found = marks.every(item => {
      const mark = this.readMark(item, module);
      if (mark !== null) marks2.push(mark);
      return mark !== null;
    });
    if (!found) return null;
    const moduleObject = this.readModuleObject(function_, value, key, marks2.all());
    const isOwnName = symbolIdSome(bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ })) === require;
    const all2: Lasting<u32[]> = [require, modules, cache];
    const isStable = all2.every(x => bound.isStableBinding(x) && !bound.isVisibleToEval(x));
    return isOwnName && isStable && modules !== cache ? new Parts(require, modules, cache, this_, moduleObject) : null;
  }

  isEvaluatedOnceAtTop(this: Pinned<Finder>, function_: FnId): boolean {
    let function2: FnId = function_;
    for (;;) {
      const bodyThatEvaluates = this.findBodyThatEvaluates(function2);
      if (bodyThatEvaluates !== null && bodyThatEvaluates.kind === ParentKind.File) return true;
      if (bodyThatEvaluates !== null && bodyThatEvaluates.kind === ParentKind.FnBody) function2 = bodyThatEvaluates.value;
      else return false;
    }
  }

  findOnlyCall(this: Pinned<Finder>, function_: FnId, written: ExprId): ExprId | null {
    const { hir, bound } = this;
    const kind = hir.fns[function_].kind;
    if (!(kind === FnKind.Expr || kind === FnKind.Arrow) || bound.findsItself(hir, function_)) return null;
    const userOf = (expression: ExprId): [ExprId, ExprId] | null => {
      const outermost = findOutermostTypeAssertion(hir, bound, expression);
      const parentOfExpr = bound.parentOfExpr(outermost);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const user = parentOfExpr.value;
        if (exprIdIsSome(user)) return [outermost, user];
      }
      return null;
    };
    const exprId = userOf(written);
    if (exprId === null) return null;
    let callee: ExprId = exprId[0];
    let user: ExprId = exprId[1];
    const key = fileInMemberKey(hir, user);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      const isCall = object === callee && isText(this.files.atoms.bytes(name), "call") && this.keeps(BuiltinId.FunctionPrototypeCall);
      if (!isCall) return null;
      const exprId = userOf(user);
      if (exprId === null) return null;
      const [lhs, exprIdLhs] = exprId;
      callee = lhs;
      user = exprIdLhs;
    }
    const kind2 = hir.exprs[user].kind;
    if (kind2.kind !== ExprKindTag.Call) return null;
    const call = kind2.value;
    return hir.calls[call].callee === callee && hir.calls[call].chain === Chain.No ? user : null;
  }

  findBodyThatEvaluates(this: Pinned<Finder>, function_: FnId): Parent | null {
    const hir = this.hir;
    const owner = this.bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return null;
    const written = owner.value;
    if ((hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return null;
    const call = this.findOnlyCall(function_, written);
    if (call !== null) return this.findBodyAround(call);
    return this.findBodyThatPasses(function_, written);
  }

  findBodyAround(this: Pinned<Finder>, expression: ExprId): Parent | null {
    const { hir, bound } = this;
    let expression2: ExprId = expression;
    let stmtId: StmtId;
    outer: for (;;) {
      const parentOfExpr = bound.parentOfExpr(expression2);
      switch (parentOfExpr.kind) {
        case ParentKind.Expr: {
          const parentOfExprOuter = parentOfExpr.value;
          if (exprIdIsSome(parentOfExprOuter)) {
            expression2 = parentOfExprOuter;
            continue;
          }
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parentOfExpr.value;
          stmtId = bound.varStmt[declaration];
          break outer;
        }
        case ParentKind.Stmt:
          stmtId = parentOfExpr.value;
          break outer;
        case ParentKind.FnBody: {
          const function_ = parentOfExpr.value;
          return { kind: ParentKind.FnBody, value: function_ };
        }
      }
      return null;
    }
    let statement: StmtId = stmtId;
    const kind = hir.stmts[statement].kind;
    const runsOnce =
      kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.Return || kind.kind === StmtKindTag.Var || kind.kind === StmtKindTag.If;
    if (!runsOnce) return null;
    for (;;) {
      const around = bound.parentOfStmt(statement);
      if (around.kind === ParentKind.File || around.kind === ParentKind.FnBody) return around;
      if (around.kind === ParentKind.Stmt) {
        const aroundOuter = around.value;
        const kind = hir.stmts[aroundOuter].kind;
        if (kind.kind === StmtKindTag.Block || kind.kind === StmtKindTag.If) {
          statement = aroundOuter;
          continue;
        }
      }
      return null;
    }
  }

  findBodyThatPasses(this: Pinned<Finder>, function_: FnId, written: ExprId): Parent | null {
    const { hir, bound } = this;
    const argument = findOutermostTypeAssertion(hir, bound, written);
    const parentOfExpr = bound.parentOfExpr(argument);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const call = parentOfExpr.value;
    const exprId = exprIdSome(call);
    if (exprId === null) return null;
    const kind = hir.exprs[exprId].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const range = hir.calls[site].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const arguments_ = pinned(new Vec<u32>(64));
    arguments_.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) arguments_.push(exprIdFrom(all[i]));
    const isSpread = (it: ExprId): boolean => {
      if (hir.exprs[it].kind.kind === ExprKindTag.Spread) return true;
      return false;
    };
    const all2 = arguments_.all();
    const position = positionFrom(0, all2.length, i => all2[i] === argument);
    if (position === null) return null;
    let place: usize = position;
    const kind2 = hir.fns[function_].kind;
    if (!(kind2 === FnKind.Expr || kind2 === FnKind.Arrow) || bound.findsItself(hir, function_) || arguments_.all().some(x => isSpread(x)))
      return null;
    let callee: ExprId = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    const key = fileInMemberKey(hir, callee);
    if (key !== null) {
      const object = key[0];
      callee = fileInSkipTypeAssertions(hir, object);
      if (place < 1) return null;
      place -= 1;
    }
    const kind3 = hir.exprs[callee].kind;
    if (kind3.kind !== ExprKindTag.Fn) return null;
    const taker = kind3.value;
    if (this.findOnlyCall(taker, callee) !== call) return null;
    const parameter = finderFindPlainParameter(this, taker, place);
    if (parameter === null) return null;
    if (bound.isVisibleToEval(parameter)) return null;
    let exprId2: ExprId | null = null;
    const end = hir.exprs.length;
    for (let name = 0; name < end; name++) {
      if (
        !bound.isEvaluatedIdent(name) ||
        !equalsBinding(bound.binding(name), { kind: BindingTag.Symbol, value: parameter }) ||
        this.decisions.isDeadExpr(name)
      )
        continue;
      const named = findOutermostTypeAssertion(hir, bound, name);
      const parentOfExpr = bound.parentOfExpr(named);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const user = parentOfExpr.value;
      const exprId = exprIdSome(user);
      if (exprId === null) return null;
      const kind = hir.exprs[exprId].kind;
      if (kind.kind !== ExprKindTag.Call) return null;
      const site = kind.value;
      const isCall = hir.calls[site].callee === named && hir.calls[site].chain === Chain.No;
      if (!isCall) return null;
      const old = exprId2;
      exprId2 = user;
      if (old !== null) return null;
    }
    if (exprId2 === null) return null;
    const bodyAround = this.findBodyAround(exprId2);
    if (bodyAround === null) return null;
    if (bodyAround.kind === ParentKind.FnBody) {
      const around = bodyAround.value;
      if (around === taker) return this.findBodyThatEvaluates(taker);
    }
    return null;
  }

  isFilledFirst(this: Pinned<Finder>, enclosing: FnId | null, parts: Pinned<Parts>): boolean {
    const hir = this.hir;
    let statements: Pinned<Vec<StmtId>>;
    if (enclosing === null) {
      const range = hir.body.range();
      const all = hir.ids;
      const [from, to] = range;
      const count = Math.min(to - from, 64);
      const vec = pinned(new Vec<u32>(64));
      vec.reserve(count);
      for (let i = 0; i < count; i++) vec.push(stmtIdFrom(all[from + i]));
      statements = vec;
    } else {
      const body = hir.fns[enclosing].body;
      if (body.kind === FnBodyKind.Block) {
        const bodyStatements = body.value;
        const range = bodyStatements.range();
        const all = hir.ids;
        const [from, to] = range;
        const count = Math.min(to - from, 64);
        const vec = pinned(new Vec<u32>(64));
        vec.reserve(count);
        for (let i = 0; i < count; i++) vec.push(stmtIdFrom(all[from + i]));
        statements = vec;
      } else {
        return false;
      }
    }
    let missing: [boolean, boolean] = [true, true];
    for (const statement of statements.all()) {
      const kind = hir.stmts[statement].kind;
      if (!(kind.kind === StmtKindTag.Directive || kind.kind === StmtKindTag.Empty || kind.kind === StmtKindTag.Fn)) {
        if (kind.kind === StmtKindTag.Var) {
          const declarations = kind.value;
          const from = declarations.start;
          const end = (declarations.start + declarations.len) >>> 0;
          for (let i = from; i < end; i++) {
            const declaration = varDeclIdFrom(i);
            if (exprIdIsNone(hir.varDecls[declaration].init)) continue;
            const variable = this.readVariable(declaration);
            if (variable !== null) {
              const symbol = variable[0];
              if (symbol === parts.modules) {
                missing = [false, missing[1]];
                continue;
              }
            }
            if (variable === null || variable[0] !== parts.cache) return false;
            missing = [missing[0], false];
          }
        } else {
          return false;
        }
      }
      if (missing[0] === false && missing[1] === false) return true;
    }
    return false;
  }

  readBody(this: Pinned<Finder>, property: PropId, this_: ThisOfBody): [SemaAtom, FnId] | null {
    const hir = this.hir;
    const property2 = hir.props[property];
    const key = property2.key;
    if (key.kind !== PropKeyKind.Name) return null;
    const name = key.value;
    const kind = property2.kind;
    const isPlain2 = (kind === PropKind.Init || kind === PropKind.Method) && !isProtoSetter(property2);
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, property2.value)].kind;
    if (kind2.kind !== ExprKindTag.Fn) return null;
    const callback = kind2.value;
    return isPlain2 && finderCanBeBody(this, callback, InnerModuleKind.CommonJs, this_) ? [name, callback] : null;
  }

  readCandidate(this: Pinned<Finder>, callback: FnId, positions: [usize, usize, usize]): Pinned<Candidate> | null {
    const [module, exports, require] = positions;
    const count = this.hir.fns[callback].params.len;
    const parameter = (index: usize): SymbolId | null | undefined => {
      if (index < count) return finderFindPlainParameter(this, callback, index) ?? undefined;
      return null;
    };
    if (count > 3) return null;
    const exportsVariable = finderFindReassignedParameter(this, callback, exports);
    const moduleVariable = finderFindReassignedParameter(this, callback, module);
    let moduleParameter: SymbolId | null;
    if (moduleVariable !== null) {
      moduleParameter = moduleVariable;
    } else {
      const symbolId = parameter(module);
      if (symbolId === undefined) return null;
      moduleParameter = symbolId;
    }
    let exportsParameter: SymbolId | null;
    if (exportsVariable !== null) {
      exportsParameter = null;
    } else {
      const symbolId = parameter(exports);
      if (symbolId === undefined) return null;
      exportsParameter = symbolId;
    }
    const requireParameter = parameter(require);
    if (requireParameter === undefined) return null;
    const readsThis = finderReadsThisOfCall(this, callback);
    return new Candidate(
      new InnerModule(
        callback,
        InnerModuleKind.CommonJs,
        /* holder */ SYMBOL_ID_NONE,
        /* statement */ STMT_ID_NONE,
        /* cachesEvaluationError */ false,
        exportsParameter,
        moduleParameter,
        requireParameter,
        readsThis,
        exportsVariable,
        /* moduleVariable */ null,
      ),
      /* definedAt */ 0,
      /* sites */ new Vec<SiteTime>(),
      /* calls */ new Vec<u32>(),
      /* requests */ new Vec<u32>(),
      /* isRefused */ false,
      /* exposesModuleObject */ moduleVariable !== null,
    );
  }

  readBodies(
    this: Pinned<Finder>,
    literal: ExprId,
    first: u32,
    this_: ThisOfBody,
  ): [Pinned<Vec<Pinned<Candidate>>>, Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>] | null {
    const kind = this.hir.exprs[literal].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const candidates = pinned(roomy<Pinned<Candidate>>(properties.len));
    const byName = pinned(HashMap.default2<Pinned<Buf>, u32, typeof OfBuf>(OfBuf));
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    const count = end - from;
    for (let i = 0; i < count; i++) {
      const property = propIdFrom(from + i);
      const index = first + i;
      const body = this.readBody(property, this_);
      if (body === null) return null;
      const [name, callback] = body;
      const bytes = pinned(Buf.of(this.files.atoms.bytes(name)));
      const isInEmptyCache = this.everyObjectHas(name);
      if (isInEmptyCache || byName.insert(bytes, index) !== null) return null;
      const candidate = this.readCandidate(callback, [0, 1, 2]);
      if (candidate === null) return null;
      candidates.push(candidate);
    }
    return [candidates, byName];
  }

  listPositionsOf(this: Pinned<Finder>, candidates: Lasting<Pinned<Candidate>[]>): Vec<[u32, u32]> {
    const { hir, bound } = this;
    const position = (candidate: Pinned<Candidate>): [u32, u32] => {
      const callback = candidate.module.callback;
      const owner = bound.fns[callback].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const written = owner.value;
        return [hir.exprs[written].pos, hir.exprs[written].end];
      }
      return [0, 0xffffffff];
    };
    const bodies = pinned(new Vec<[u32, u32]>());
    bodies.reserve(candidates.length);
    for (const candidate of candidates) bodies.push(position(candidate));
    sortPart(bodies.room, 0, bodies.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    return bodies.moved();
  }

  findBootstrap(this: Pinned<Finder>): void {
    const { hir, bound } = this;
    const end = hir.fns.length;
    for (let function_ = 0; function_ < end; function_++) {
      const parts = this.readRequireFunction(function_);
      if (parts === null) continue;
      const enclosing = fnIdSome(bound.fns[function_].enclosing);
      const initializer = (symbol: SymbolId): ExprId | null => {
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        if (bindingInitializer.kind === BindingInitializerKind.Expression) return fileInSkipTypeAssertions(hir, bindingInitializer.value);
        return null;
      };
      const literal = initializer(parts.modules);
      const cache = initializer(parts.cache);
      if (!(literal !== null && cache !== null)) continue;
      const all: Lasting<u32[]> = [parts.require, parts.modules, parts.cache];
      const isOwnScope = all.every(x =>
        equalsCodeUnit(
          bound.codeUnit(bound.symbolScope(x)),
          enclosing !== null ? { kind: CodeUnitKind.Function, value: enclosing } : { kind: CodeUnitKind.File },
        ),
      );
      const kind = hir.exprs[cache].kind;
      const isEmptyCache = kind.kind === ExprKindTag.Object && kind.value.isEmpty();
      if (
        !isOwnScope ||
        !isEmptyCache ||
        !(enclosing === null || this.isEvaluatedOnceAtTop(enclosing)) ||
        !this.isFilledFirst(enclosing, parts)
      )
        continue;
      const first = this.candidates.length;
      const bodies2 = this.readBodies(literal, first, parts.this_);
      if (bodies2 === null) continue;
      const [candidates, byName] = bodies2;
      const exposesUnknownObject = parts.moduleObject === null && candidates.all().some(x => x.exposesModuleObject);
      if (exposesUnknownObject) continue;
      const bodies = pinned(this.listPositionsOf(candidates.all()));
      this.candidates.add(candidates.all());
      this.bootstrap = new Bootstrap(
        function_,
        parts.require,
        parts.modules,
        parts.cache,
        parts.moduleObject,
        /* call */ EXPR_ID_NONE,
        enclosing,
        first,
        /* candidates */ byName.moved(),
        /* namesOfBodies */ new Vec<Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>>>(),
        bodies.moved(),
        /* members */ new Vec<[u32, StoredMember | null]>(),
        new Vec<MemberMention>(),
      );
      return;
    }
  }

  findCandidateNamed(this: Pinned<Finder>, argument: ExprId): usize | null {
    const hir = this.hir;
    const constant2 = this.decisions.constant(hir, fileInSkipTypeAssertions(hir, argument));
    if (constant2.kind !== FoldedValueKind.Constant) return null;
    const constant = constant2.value;
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return null;
    const candidates = bootstrap.candidates;
    let found: u32 | null;
    if (constant.kind === ConstantKind.String) {
      const name = constant.value;
      const k = this.files.atoms.bytes(name);
      found = candidates.getBytes(k);
    } else {
      done2: {
        if (constant.kind === ConstantKind.Number) {
          const number = constant.value;
          if (number >= 0 && number < 4294967295 && numberFract(+number) === 0) {
            const all = String(u64OfFloat(number));
            const state = fxBuildHasherBuildHasher();
            state.writeUsize(all.length);
            state.write(bytesOf(all));
            const candidatesIsText = candidates.rows.places.find(state.finish(), i => isText(candidates.rows.keys.room[i].bytes(), all));
            found = candidatesIsText !== null ? candidates.rows.values.room[candidatesIsText] : null;
            break done2;
          }
        }
        found = null;
      }
    }
    return found;
  }

  findRequiredCandidate(this: Pinned<Finder>, name: ExprId, body: usize): [ExprId, usize] | null {
    const { hir, bound } = this;
    const callee = findOutermostTypeAssertion(hir, bound, name);
    const parentOfExpr = bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const call = parentOfExpr.value;
    const exprId = exprIdSome(call);
    if (exprId === null) return null;
    const kind = hir.exprs[exprId].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const site2 = hir.calls[site];
    if (site2.callee !== callee || site2.chain !== Chain.No || site2.args.len !== 1) return null;
    const argument = fileInIdAt(hir, site2.args, 0);
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return null;
    const isBrowserify = bootstrap.isBrowserify();
    let candidate: usize;
    if (isBrowserify) {
      const candidateOfBody = finderFindCandidateOfBody(this, argument, body);
      if (candidateOfBody === null) return null;
      candidate = candidateOfBody;
    } else {
      const candidateNamed = this.findCandidateNamed(argument);
      if (candidateNamed === null) return null;
      candidate = candidateNamed;
    }
    return [call, candidate];
  }

  findRequestedCandidate(this: Pinned<Finder>, name: ExprId): [ExprId, usize] | null {
    const { hir, bound } = this;
    const argument = findOutermostTypeAssertion(hir, bound, name);
    const parentOfExpr = bound.parentOfExpr(argument);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const call = parentOfExpr.value;
    const exprId = exprIdSome(call);
    if (exprId === null) return null;
    const kind = hir.exprs[exprId].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const site2 = hir.calls[site];
    if (site2.chain !== Chain.No || site2.args.len !== 2 || fileInIdAt(hir, site2.args, 0) !== argument) return null;
    const key = fileInMemberKey(hir, site2.callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const object = key[0];
    const method = getValueOfMemberKey(key[1]);
    let isBound: boolean = isText(this.files.atoms.bytes(method), "bind") && this.keeps(BuiltinId.FunctionPrototypeBind);
    if (isBound) {
      const symbolOf = this.symbolOf(name);
      if (symbolOf === null) return null;
      isBound = this.names(object, symbolOf);
    }
    if (!isBound) return null;
    const candidate = this.findCandidateNamed(fileInIdAt(hir, site2.args, 1));
    if (candidate === null) return null;
    const boundParentOfExpr = bound.parentOfExpr(call);
    if (boundParentOfExpr.kind !== ParentKind.Expr) return null;
    const user = boundParentOfExpr.value;
    const userSome = exprIdSome(user);
    if (userSome === null) return null;
    const kind2 = hir.exprs[userSome].kind;
    if (kind2.kind !== ExprKindTag.Call) return null;
    const user2 = kind2.value;
    const user3 = hir.calls[user2];
    const memberKey2 = fileInMemberKey(hir, user3.callee);
    if (memberKey2 === null) return null;
    if (memberKey2[1].kind !== MemberKeyKind.Name) return null;
    const method2 = getValueOfMemberKey(memberKey2[1]);
    const isHandedToPromise =
      user3.args.len === 1 && fileInIdAt(hir, user3.args, 0) === call && isText(this.files.atoms.bytes(method2), "then");
    return isHandedToPromise ? [call, candidate] : null;
  }

  readMemberMention(this: Pinned<Finder>, name: ExprId): MemberMention | null {
    const { hir, bound } = this;
    const object = findOutermostTypeAssertion(hir, bound, name);
    const parentOfExpr = bound.parentOfExpr(object);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const member = parentOfExpr.value;
    const exprId = exprIdSome(member);
    if (exprId === null) return null;
    const exprIdMemberKey = fileInMemberKey(hir, exprId);
    if (exprIdMemberKey === null) return null;
    if (exprIdMemberKey[1].kind !== MemberKeyKind.Name) return null;
    const accessed = exprIdMemberKey[0];
    const key = getValueOfMemberKey(exprIdMemberKey[1]);
    if (accessed !== object) return null;
    const mention = (useOfMember: MemberUse): MemberMention | null => new MemberMention(key, useOfMember);
    if (bound.getAssignmentTarget(hir, member) !== null) {
      const parentOfExpr = bound.parentOfExpr(member);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const user = parentOfExpr.value;
      const exprId = exprIdSome(user);
      if (exprId === null) return null;
      const kind = hir.exprs[exprId].kind;
      if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
      const { target, value } = kind;
      if (target === member) {
        const f = (given: true): MemberMention | null => {
          const classifyStoredMember = this.classifyStoredMember(value);
          if (classifyStoredMember === null) return null;
          return mention(classifyStoredMember);
        };
        return f(true);
      }
      return null;
    }
    const outer = findOutermostTypeAssertion(hir, bound, member);
    const boundParentOfExpr = bound.parentOfExpr(outer);
    if (boundParentOfExpr.kind !== ParentKind.Expr) return mention(MemberUse.Read);
    const user = boundParentOfExpr.value;
    const userSome = exprIdSome(user);
    const exprKind = userSome !== null ? hir.exprs[userSome].kind : null;
    if (exprKind !== null && (exprKind.kind === ExprKindTag.Call || exprKind.kind === ExprKindTag.TaggedTemplate)) {
      const call = exprKind.value;
      if (hir.calls[call].callee === outer) return mention(MemberUse.Called);
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.Unary && exprKind.op === UnOp.Delete) return null;
    return mention(MemberUse.Read);
  }

  isReceiverOfRequest(this: Pinned<Finder>, name: ExprId): boolean {
    const { hir, bound } = this;
    const object = findOutermostTypeAssertion(hir, bound, name);
    const parentOfExpr = bound.parentOfExpr(object);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const member = parentOfExpr.value;
    const exprId = exprIdSome(member);
    const parent = exprId !== null ? bound.parentOfExpr(exprId) : null;
    if (!(parent !== null && parent.kind === ParentKind.Expr)) return false;
    const call = parent.value;
    const callSome = exprIdSome(call);
    const exprKind = callSome !== null ? hir.exprs[callSome].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Call)) return false;
    const site = exprKind.value;
    const site2 = hir.calls[site];
    if (!(site2.callee === member && site2.args.len === 2)) return false;
    const key = fileInMemberKey(hir, member);
    if (!(key !== null && key[0] === object)) return false;
    const requestedCandidate = this.findRequestedCandidate(fileInSkipTypeAssertions(hir, fileInIdAt(hir, site2.args, 0)));
    return requestedCandidate !== null && requestedCandidate[0] === call;
  }

  everyFunctionHas(this: Pinned<Finder>, name: SemaAtom): boolean {
    const bytes = this.files.atoms.bytes(name);
    const isOwn =
      isText(bytes, "name") ||
      isText(bytes, "length") ||
      isText(bytes, "prototype") ||
      isText(bytes, "arguments") ||
      isText(bytes, "caller");
    if (isOwn || this.everyObjectHas(name)) return true;
    const builtinName = findName(bytes);
    return builtinName !== null && ownMember(BuiltinId.FunctionPrototype, builtinName) !== null;
  }

  readsOnlyStoredMembers(this: Pinned<Finder>, mentions: Lasting<MemberMention[]>): boolean {
    let found: boolean = true;
    for (const mention of mentions) {
      const mentionsFound = mentions.some(item => {
        if (item.key !== mention.key) return false;
        const useOfMember = item.useOfMember;
        return useOfMember === MemberUse.Stored || useOfMember === MemberUse.StoredUnknown;
      });
      let isSafe = mention.useOfMember !== MemberUse.StoredUnknown;
      if (!isSafe) {
        const found = mentions.some(item => {
          if (item.key !== mention.key) return false;
          return item.useOfMember === MemberUse.Called;
        });
        isSafe = !found;
      }
      if (!(mentionsFound && isSafe && !this.everyFunctionHas(mention.key))) {
        found = false;
        break;
      }
    }
    return found;
  }

  findStatementOf(this: Pinned<Finder>, expression: ExprId): StmtId | null {
    let expression2: ExprId = expression;
    for (;;) {
      const parentOfExpr = this.bound.parentOfExpr(expression2);
      if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
        const outer = parentOfExpr.value;
        const kind = this.hir.exprs[outer].kind;
        const isList = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma;
        if (!isList && fileInTypeAssertionOperand(this.hir, outer) !== expression2) return null;
        expression2 = outer;
      } else {
        if (parentOfExpr.kind === ParentKind.Stmt) return parentOfExpr.value;
        return null;
      }
    }
  }

  isEvaluatedInScopeOfBootstrap(this: Pinned<Finder>, expression: ExprId): boolean {
    const { hir, bound, bootstrap } = this;
    if (bootstrap === null) return false;
    const isInScope = (statement: StmtId): boolean => {
      const parentOfStmt = bound.parentOfStmt(statement);
      if (parentOfStmt.kind === ParentKind.File) return bootstrap.enclosing === null;
      if (parentOfStmt.kind === ParentKind.FnBody) {
        const function_ = parentOfStmt.value;
        return bootstrap.enclosing === function_;
      }
      return false;
    };
    const statement = this.findStatementOf(expression);
    if (statement === null) return false;
    if (isInScope(statement)) return true;
    const parentOfStmt = bound.parentOfStmt(statement);
    if (parentOfStmt.kind !== ParentKind.FnBody) return false;
    const function_ = parentOfStmt.value;
    const body = hir.fns[function_].body;
    if (body.kind !== FnBodyKind.Block) return false;
    const statements = body.value;
    const range = statements.range();
    const all = hir.ids;
    const [from, to] = range;
    let first: u32 | null = null;
    for (let i = from; i < to; i++) {
      const it = stmtIdFrom(all[i]);
      if (hir.stmts[it].kind.kind !== StmtKindTag.Directive) {
        first = it;
        break;
      }
    }
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return false;
    const written = owner.value;
    const parentOfExpr = bound.parentOfExpr(findOutermostTypeAssertion(hir, bound, written));
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const call = parentOfExpr.value;
    const holds =
      first === statement &&
      exprIdIsSome(call) &&
      holdsFor(hir.exprs[call].kind, kind => kind.kind === ExprKindTag.Call && hir.calls[kind.value].chain === Chain.No);
    if (!(holds && bound.isCalledOnlyWhereWritten(hir, function_) && (hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) === 0))
      return false;
    const statementOf = this.findStatementOf(call);
    return statementOf !== null && isInScope(statementOf);
  }

  findEarliestTime(this: Pinned<Finder>, call: ExprId): u32 {
    const { hir, bound } = this;
    const bootstrap = this.bootstrap;
    const enclosing = bootstrap !== null ? bootstrap.enclosing : null;
    const functions = findFunctionsAround(hir, bound, call);
    const isCreatedInPlace = functions !== null && functions.all().every(x => enclosing === x || hir.fns[x].kind !== FnKind.Decl);
    if (isCreatedInPlace) return hir.exprs[call].pos;
    return 0;
  }

  readStoredMember(this: Pinned<Finder>, name: ExprId): [SemaAtom, StoredMember | null] | null {
    const { hir, bound } = this;
    const object = findOutermostTypeAssertion(hir, bound, name);
    const parentOfExpr = bound.parentOfExpr(object);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const member = parentOfExpr.value;
    const exprId = exprIdSome(member);
    if (exprId === null) return null;
    const exprIdMemberKey = fileInMemberKey(hir, exprId);
    if (exprIdMemberKey === null) return null;
    if (exprIdMemberKey[1].kind !== MemberKeyKind.Name) return null;
    const key = getValueOfMemberKey(exprIdMemberKey[1]);
    if (bound.getAssignmentTarget(hir, member) === null) return null;
    const stored = (): StoredMember | null => {
      const parentOfExpr = bound.parentOfExpr(member);
      if (parentOfExpr.kind !== ParentKind.Expr) return null;
      const user = parentOfExpr.value;
      const exprId = exprIdSome(user);
      if (exprId === null) return null;
      const kind = hir.exprs[exprId].kind;
      if (kind.kind !== ExprKindTag.Assign) return null;
      const value = kind.value;
      const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
      if (kind2.kind !== ExprKindTag.Fn) return null;
      const function_ = kind2.value;
      return this.isEvaluatedInScopeOfBootstrap(user) ? new StoredMember(function_, hir.exprs[user].end) : null;
    };
    return [key, stored()];
  }

  namesOfRequire(this: Pinned<Finder>): Lasting<SymbolId[]> {
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return [];
    const from = bootstrap.firstCandidate;
    const all: Lasting<u32[]> = [bootstrap.require];
    const names = pinned(new Vec<u32>());
    for (let i = from; i < this.candidates.length; i++) {
      const requireParameter = this.candidates.room[i].module.requireParameter;
      if (requireParameter === null) continue;
      names.push(requireParameter);
    }
    names.add(all);
    sortPart(names.room, 0, names.length, (x, y) => symbolIdCmp(x, y));
    return names.all();
  }

  helpersOfBootstrap(this: Pinned<Finder>): Lasting<[SemaAtom, Pinned<KnownFunction>][]> {
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return [];
    const all = this.candidates.all();
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const part of all) {
      const partAll = part.calls.all();
      const all2 = part.requests.all();
      for (const item of partAll) {
        if (bootstrap.isInBody(this.hir.exprs[item].pos)) continue;
        const earliestTime = this.findEarliestTime(item);
        if (top === null || orderOf(earliestTime, top) < 0) {
          best = earliestTime;
          top = earliestTime;
        }
      }
      for (const item of all2) {
        if (bootstrap.isInBody(this.hir.exprs[item].pos)) continue;
        const earliestTime = this.findEarliestTime(item);
        if (top === null || orderOf(earliestTime, top) < 0) {
          best = earliestTime;
          top = earliestTime;
        }
      }
    }
    const vec = pinned(new Vec<[u32, Pinned<KnownFunction>]>());
    const storedMembers = bootstrap.members.all();
    for (const [name, stored] of storedMembers) {
      if (stored === null) continue;
      let left = bootstrap.members.all();
      let storedMember: [u32, StoredMember | null] | null = null;
      let count = 0;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (item[0] !== name) continue;
        if (!(count++ >= 1)) continue;
        storedMember = item;
        break;
      }
      if (storedMember !== null || (best !== null && best < stored.storedAt)) continue;
      const known = this.helpers.function(this.file, stored.function_);
      if (known === null) continue;
      if (
        known.references.every(item => item.kind === KnownReferenceKind.Holder && item.symbol === bootstrap.require) &&
        known.reliesOnFacts
      )
        vec.push([name, known.clone()]);
    }
    const readsOwnNames = vec.all().some(([name, known]) => {
      return isText(this.files.atoms.bytes(name), "o") && shapeHelper(known.shape) === Helper.HasOwn;
    });
    vec.retain(([, known]) => {
      return shapeHelper(known.shape) !== Helper.Export || readsOwnNames;
    });
    return vec.all();
  }

  classifyStoredMember(this: Pinned<Finder>, value: ExprId): MemberUse | null {
    const value2 = fileInSkipTypeAssertions(this.hir, value);
    const kind = this.hir.exprs[value2].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        const ignoresReceiver = this.hir.fns[function_].kind === FnKind.Arrow || !finderReadsOwnThis(this, function_);
        return ignoresReceiver ? MemberUse.Stored : null;
      }
      case ExprKindTag.Object:
      case ExprKindTag.Array:
        return MemberUse.Stored;
      case ExprKindTag.Call:
        return MemberUse.StoredUnknown;
      default:
        return this.decisions.constant(this.hir, value2).kind === FoldedValueKind.Constant ? MemberUse.Stored : null;
    }
  }

  isInRequireFunction(this: Pinned<Finder>, name: ExprId): boolean {
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return false;
    const owner = this.bound.fns[bootstrap.function_].owner;
    if (owner.kind !== FnOwnerKind.Stmt) return false;
    const declaration = owner.value;
    const declaration2 = this.hir.stmts[declaration];
    const position = this.hir.exprs[name].pos;
    return declaration2.start <= position && position < declaration2.loc.end;
  }

  refuseBootstrap(this: Pinned<Finder>): void {
    const bootstrap = this.bootstrap;
    if (bootstrap !== null) {
      const first = bootstrap.firstCandidate;
      for (let i = first; i < this.candidates.length; i++) {
        const candidate = this.candidates.room[i];
        candidate.isRefused = true;
      }
    }
  }

  readMentionOfRequire(this: Pinned<Finder>, name: ExprId, endOfHead: u32, body: usize): void {
    const requiredCandidate = this.findRequiredCandidate(name, body);
    if (requiredCandidate !== null) {
      const [call, candidate] = requiredCandidate;
      const time = finderFindSiteTime(this, call, endOfHead);
      if (time !== null) {
        this.candidates.room[candidate].sites.push(time);
        this.candidates.room[candidate].calls.push(call);
        return;
      }
    }
    const requestedCandidate = this.findRequestedCandidate(name);
    if (requestedCandidate !== null) {
      const [call, candidate] = requestedCandidate;
      const time = finderFindSiteTime(this, call, endOfHead);
      if (time !== null) {
        this.candidates.room[candidate].sites.push(time);
        this.candidates.room[candidate].requests.push(call);
        return;
      }
    }
    const bootstrap = this.bootstrap;
    if (bootstrap !== null && bootstrap.isBrowserify()) {
      this.refuseBootstrap();
      return;
    }
    const mention = this.readMemberMention(name);
    if (mention !== null && !this.isReceiverOfRequest(name)) {
      const stored = this.readStoredMember(name);
      const bootstrap = this.bootstrap;
      if (bootstrap !== null) {
        bootstrap.memberMentions.push(mention);
        if (stored !== null) bootstrap.members.push(stored);
        return;
      }
      return;
    }
    if (!this.isInRequireFunction(name) && !this.isReceiverOfRequest(name)) this.refuseBootstrap();
  }

  refuseBodiesNamingOuterScope(this: Pinned<Finder>): void {
    const { hir, bound, bootstrap } = this;
    if (bootstrap === null) return;
    const enclosing = bootstrap.enclosing;
    if (enclosing === null) return;
    const scopesAround = pinned(new Vec<CodeUnit>(64));
    let next: FnId | null = enclosing;
    for (;;) {
      if (next === null) break;
      scopesAround.push({ kind: CodeUnitKind.Function, value: next });
      next = fnIdSome(bound.fns[next].enclosing);
    }
    const end = hir.exprs.length;
    const namesScopeAround = anyFrom(0, end, i => {
      const f = (name: ExprId): boolean => {
        const kind = hir.exprs[name].kind;
        const holds =
          kind.kind !== ExprKindTag.Ident ||
          !bound.isEvaluatedIdent(name) ||
          !bootstrap.isInBody(hir.exprs[name].pos) ||
          this.decisions.decision(name).kind === DecisionKind.Constant;
        if (holds) return false;
        const binding = bound.binding(name);
        if (binding.kind === BindingTag.Symbol) {
          const symbol = binding.value;
          const codeUnit = bound.codeUnit(bound.symbolScope(symbol));
          return scopesAround.all().some(other => equalsCodeUnit(other, codeUnit));
        }
        return false;
      };
      return f(i);
    });
    if (namesScopeAround) this.refuseBootstrap();
  }

  settleBootstrap(this: Pinned<Finder>): void {
    const bootstrap = this.bootstrap;
    if (bootstrap === null) return;
    if (!this.readsOnlyStoredMembers(bootstrap.memberMentions.all())) this.refuseBootstrap();
    const bootstrap2 = this.bootstrap;
    if (bootstrap2 === null) return;
    const first = bootstrap2.firstCandidate;
    if (anyFrom(first, this.candidates.length, i => this.candidates.room[i].isRefused)) {
      this.refuseBootstrap();
      this.bootstrap = null;
    }
  }
}
