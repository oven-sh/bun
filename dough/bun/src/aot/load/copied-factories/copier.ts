"use on demand";
"use among threads";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../../rust/vec.ts";
import { ThrownNotCopied } from "../records.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import type { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ATOM_NONE, type SemaAtom } from "../../../sema/atom.ts";
import {
  type BinOp,
  Branches,
  Call,
  type CallId,
  Case,
  type CaseId,
  Class,
  type ClassId,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FAR,
  FAR_IN_BRACKETS,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FN_ID_NONE,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  INCOMPLETE_TEMPLATE,
  type IdList,
  Member,
  type MemberId,
  MemberKind,
  type OfExprId,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  PatElem,
  type PatId,
  type PatKind,
  PatKindTag,
  PatProp,
  Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  STMT_ID_NONE,
  type Span,
  Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  VAR_DECL_ID_NONE,
  VarDecl,
  type VarDeclId,
  atomFrom,
  caseIdFrom,
  exprIdFrom,
  exprIdSome,
  fileInAddCall,
  fileInAddCases,
  fileInAddClass,
  fileInAddFn,
  fileInAddMembers,
  fileInAddParams,
  fileInAddPatElems,
  fileInAddPatProps,
  fileInAddProps,
  fileInAddStmtNode,
  fileInAddVarDecl,
  fileInAddVarDecls,
  fileInBranches_Growable,
  fileInExpr,
  fileInList,
  fileInNamePos_Growable,
  fileInPat,
  fileInStoreBranches,
  fileInTemplateTexts,
  fnIdCmp,
  fnIdIsSome,
  fnIdSome,
  hasBody,
  memberIdFrom,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdSome,
  varDeclIdFrom,
  varDeclIdSome,
} from "../../../sema/hir.ts";
import { EXPR_FLAGS_PARENTHESIZED, fileInExprFlags_Growable, fileInTemplateParts_Growable } from "../../../sema/hir/expr-flags.ts";
import type { FileInGrowable } from "../../../sema/node.ts";

export class FunctionCopier implements Value {
  constructor(
    readonly file: FileInGrowable,
    public distance: u32,
    readonly literals: Pinned<HashMap<ExprId, ExprId, typeof OfExprId>>,
    readonly stack: StackCheck,
  ) {}

  moved(this: Pinned<FunctionCopier>, position: u32): u32 {
    return (position + this.distance) >>> 0;
  }

  movedIfRecorded(this: Pinned<FunctionCopier>, position: u32): u32 {
    "use inline";
    if (position === 0 || position === 0xffffffff) return position;
    return (position + this.distance) >>> 0;
  }

  movedRange(this: Pinned<FunctionCopier>, range: TextRange): TextRange {
    return new TextRange(this.moved(range.pos), this.movedIfRecorded(range.end));
  }

  push(this: Pinned<FunctionCopier>, written: ExprId, kind: ExprKind): ExprId {
    const expr2 = this.file.exprs.room[written];
    const { pos, end } = expr2;
    const pos2 = this.moved(pos);
    const end2 = this.moved(end);
    const flags = fileInExprFlags_Growable(this.file, written);
    const copy_ = fileInExpr(this.file, kind, pos2, end2);
    this.file.exprFlags.room[copy_] = flags;
    if ((flags & EXPR_FLAGS_PARENTHESIZED) === EXPR_FLAGS_PARENTHESIZED) {
      const first = partitionPoint(this.file.parens.room, 0, this.file.parens.length, it => it[0] < written);
      const count = partitionPoint(this.file.parens.room, first, this.file.parens.length, it => it[0] === written);
      const end = first + count;
      for (let index = first; index < end; index++) {
        const [, start, end2] = this.file.parens.room[index];
        const start2 = this.moved(start);
        const end3 = this.moved(end2);
        this.file.parens.push([copy_, start2, end3]);
      }
    }
    return copy_;
  }

  expressions(this: Pinned<FunctionCopier>, list: IdList<ExprId>): Vec<ExprId> {
    const [from, to]: [usize, usize] = list.range();
    const written = pinned(new Vec<u32>());
    written.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) written.push(exprIdFrom(this.file.ids.room[i]));
    const copies = pinned(roomy<u32>(written.length));
    for (const expression of written.all()) copies.push(this.expression(expression));
    return copies.moved();
  }

  expressionList(this: Pinned<FunctionCopier>, list: IdList<ExprId>): IdList<ExprId> {
    const copies = pinned(this.expressions(list));
    return fileInList<ExprId>(this.file, copies.all());
  }

  expressionOrNone(this: Pinned<FunctionCopier>, written: ExprId): ExprId {
    "use inline";
    const written2 = exprIdSome(written);
    if (written2 !== null) return this.expression(written2);
    return EXPR_ID_NONE;
  }

  literal(this: Pinned<FunctionCopier>, written: ExprId, literal: ExprId): ExprId {
    const kind2 = this.file.exprs.room[literal].kind;
    let kind: ExprKind;
    if (kind2.kind === ExprKindTag.Unary) {
      const { op, operand } = kind2;
      const expr2 = this.file.exprs.room[written];
      const { pos, end } = expr2;
      const pos2 = this.moved(pos);
      const end2 = this.moved(end);
      const kind3 = this.file.exprs.room[operand].kind;
      const operand2 = fileInExpr(this.file, kind3, pos2, end2);
      kind = { kind: ExprKindTag.Unary, op, operand: operand2 };
    } else {
      kind = kind2;
    }
    return this.push(written, kind);
  }

  expression(this: Pinned<FunctionCopier>, written: ExprId): ExprId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownNotCopied(true);
    const literal = this.literals.lookUp(written);
    if (literal !== undefined) {
      return this.literal(written, literal);
    }
    const kind2 = this.file.exprs.room[written].kind;
    let kind: ExprKind;
    switch (kind2.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.Ident:
      case ExprKindTag.PrivateIdentifier:
      case ExprKindTag.This:
      case ExprKindTag.Super:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.NewTarget:
        kind = kind2;
        break;
      case ExprKindTag.Template:
        return this.template(written, kind2.exprs);
      case ExprKindTag.Array:
        kind = { kind: ExprKindTag.Array, value: this.expressionList(kind2.value) };
        break;
      case ExprKindTag.Object: {
        const properties = kind2.value;
        kind = { kind: ExprKindTag.Object, value: this.properties(properties) };
        break;
      }
      case ExprKindTag.Fn: {
        const function_ = kind2.value;
        kind = { kind: ExprKindTag.Fn, value: this.function(function_) };
        break;
      }
      case ExprKindTag.Class: {
        const class_ = kind2.value;
        kind = { kind: ExprKindTag.Class, value: this.class(class_) };
        break;
      }
      case ExprKindTag.Dot: {
        const { obj, name, chain, nameBeforeEnd } = kind2;
        const obj2 = this.expression(obj);
        if (nameBeforeEnd === FAR_IN_BRACKETS) this.expression((written - 1) >>> 0);
        if (nameBeforeEnd === FAR || nameBeforeEnd === FAR_IN_BRACKETS) {
          const namePos = this.moved(fileInNamePos_Growable(this.file, written));
          const next = this.file.exprs.length;
          this.file.farNames.push([next, namePos]);
        }
        kind = { kind: ExprKindTag.Dot, obj: obj2, name, chain, nameBeforeEnd };
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index, chain } = kind2;
        const obj2 = this.expression(obj);
        const index2 = this.expression(index);
        kind = { kind: ExprKindTag.Index, obj: obj2, index: index2, chain };
        break;
      }
      case ExprKindTag.Call: {
        const call = kind2.value;
        kind = { kind: ExprKindTag.Call, value: this.withCall(call) };
        break;
      }
      case ExprKindTag.New: {
        const call = kind2.value;
        kind = { kind: ExprKindTag.New, value: this.withCall(call) };
        break;
      }
      case ExprKindTag.Unary: {
        const op = kind2.op;
        const operand = this.expression(kind2.operand);
        kind = { kind: ExprKindTag.Unary, op, operand };
        break;
      }
      case ExprKindTag.Binary: {
        const op = kind2.op;
        const { left, right } = kind2;
        const left2 = this.expression(left);
        const right2 = this.expression(right);
        kind = { kind: ExprKindTag.Binary, op, left: left2, right: right2 };
        break;
      }
      case ExprKindTag.Assign: {
        const op = kind2.op !== 255 ? (kind2.op as BinOp) : null;
        const { target, value } = kind2;
        const target2 = this.expression(target);
        const value2 = this.expression(value);
        kind = { kind: ExprKindTag.Assign, op: op ?? 255, target: target2, value: value2 };
        break;
      }
      case ExprKindTag.Cond: {
        const { test, branches } = kind2;
        const branches2 = fileInBranches_Growable(this.file, branches);
        const { yes, no } = branches2;
        const test2 = this.expression(test);
        const yes2 = this.expression(yes);
        const no2 = this.expression(no);
        const branches3 = fileInStoreBranches(this.file, new Branches(yes2, no2));
        kind = { kind: ExprKindTag.Cond, test: test2, branches: branches3 };
        break;
      }
      case ExprKindTag.Spread: {
        const operand = kind2.value;
        kind = { kind: ExprKindTag.Spread, value: this.expression(operand) };
        break;
      }
      case ExprKindTag.Await: {
        const operand = kind2.value;
        kind = { kind: ExprKindTag.Await, value: this.expression(operand) };
        break;
      }
      case ExprKindTag.Yield: {
        const { value, star } = kind2;
        kind = { kind: ExprKindTag.Yield, value: this.expressionOrNone(value), star };
        break;
      }
      case ExprKindTag.As:
        return this.expression(kind2.expr);
      case ExprKindTag.Satisfies:
        return this.expression(kind2.expr);
      case ExprKindTag.AsConst: {
        const expr = kind2.value;
        return this.expression(expr);
      }
      case ExprKindTag.NonNull: {
        const expr = kind2.value;
        return this.expression(expr);
      }
      case ExprKindTag.Instantiation:
        return this.expression(kind2.expr);
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.Jsx:
      case ExprKindTag.JsxText:
      case ExprKindTag.ImportCall:
      case ExprKindTag.ImportMeta:
        throw new ThrownNotCopied(true);
    }
    return this.push(written, kind);
  }

  template(this: Pinned<FunctionCopier>, written: ExprId, exprs: IdList<ExprId>): ExprId {
    const texts = fileInTemplateTexts(this.file, exprs);
    const [from, to]: [usize, usize] = texts.range();
    const texts2 = pinned(new Vec<u32>());
    texts2.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) texts2.push(atomFrom(this.file.ids.room[i]));
    const parts = pinned(vecOf(fileInTemplateParts_Growable(this.file, written).slice()));
    const copies = pinned(this.expressions(exprs));
    const exprs2 = fileInList(this.file, copies.all());
    fileInList(this.file, texts2.all());
    const copy_ = this.push(written, { kind: ExprKindTag.Template, exprs: exprs2 });
    if (parts.length !== 0) {
      const first = this.file.templateParts.length;
      this.file.templatePartStarts.push([copy_, first]);
      this.file.templateParts.add(parts.all());
    }
    return copy_;
  }

  withCall(this: Pinned<FunctionCopier>, written: CallId): CallId {
    const call2 = this.file.calls.room[written];
    const { callee, args, closePos, chain, isPure } = call2;
    const callee2 = this.expression(callee);
    const args2 = this.expressionList(args);
    const closePos2 = closePos === 0xffffffff || closePos === INCOMPLETE_TEMPLATE ? closePos : this.moved(closePos);
    return fileInAddCall(this.file, new Call(callee2, args2, /* typeArgs */ 0xffffffff, closePos2, chain, isPure));
  }

  key(this: Pinned<FunctionCopier>, key: PropKey): PropKey {
    "use inline";
    const propKey: PropKey = key.kind === PropKeyKind.Computed ? { kind: PropKeyKind.Computed, value: this.expression(key.value) } : key;
    return propKey;
  }

  properties(this: Pinned<FunctionCopier>, properties: Span<PropId>): Span<PropId> {
    const copies = pinned(roomy<Prop>(properties.len));
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const written = this.file.props.room[property];
      const key = this.key(written.key);
      const value = this.expressionOrNone(written.value);
      copies.push(
        new Prop(
          written.kind,
          key,
          written.nameKind,
          value,
          this.moved(written.pos),
          this.moved(written.start),
          this.movedIfRecorded(written.end),
          this.movedIfRecorded(written.postfixToken),
        ),
      );
    }
    return fileInAddProps(this.file, copies.all());
  }

  pattern(this: Pinned<FunctionCopier>, written: PatId): PatId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownNotCopied(true);
    const pat2 = this.file.pats.room[written];
    const { kind, pos, end } = pat2;
    let kind2: PatKind;
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        kind2 = kind;
        break;
      case PatKindTag.Object: {
        const properties = kind.value;
        const copies = pinned(roomy<PatProp>(properties.len));
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          const written = this.file.patProps.room[property];
          const key = this.key(written.key);
          const value = this.pattern(written.value);
          const default_ = this.expressionOrNone(written.default_);
          copies.push(
            new PatProp(
              key,
              written.nameKind,
              value,
              default_,
              written.isRest,
              this.moved(written.pos),
              this.moved(written.keyPos),
              this.moved(written.end),
            ),
          );
        }
        kind2 = { kind: PatKindTag.Object, value: fileInAddPatProps(this.file, copies.all()) };
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const copies = pinned(roomy<PatElem>(elements.len));
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const element = patElemIdFrom(i);
          const written = this.file.patElems.room[element];
          const pat = this.pattern(written.pat);
          const default_ = this.expressionOrNone(written.default_);
          copies.push(new PatElem(pat, default_, written.isRest, this.moved(written.start), this.moved(written.end)));
        }
        kind2 = { kind: PatKindTag.Array, value: fileInAddPatElems(this.file, copies.all()) };
        break;
      }
    }
    return fileInPat(this.file, kind2, this.moved(pos), this.moved(end));
  }

  declaration(this: Pinned<FunctionCopier>, written: VarDeclId): VarDecl {
    const written2 = this.file.varDecls.room[written];
    const pat = this.pattern(written2.pat);
    const init = this.expressionOrNone(written2.init);
    return new VarDecl(pat, TYPE_NODE_ID_NONE, init, written2.kind, written2.flags, this.movedRange(written2.loc));
  }

  statements(this: Pinned<FunctionCopier>, list: IdList<StmtId>): IdList<StmtId> {
    const [from, to]: [usize, usize] = list.range();
    const written = pinned(new Vec<u32>());
    written.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) written.push(stmtIdFrom(this.file.ids.room[i]));
    const copies = pinned(roomy<u32>(written.length));
    for (const statement of written.all()) copies.push(this.statement(statement));
    return fileInList<StmtId>(this.file, copies.all());
  }

  statementOrNone(this: Pinned<FunctionCopier>, written: StmtId): StmtId {
    "use inline";
    const written2 = stmtIdSome(written);
    if (written2 !== null) return this.statement(written2);
    return STMT_ID_NONE;
  }

  statement(this: Pinned<FunctionCopier>, written: StmtId): StmtId {
    if (!isSafeToRecurse(this.stack)) throw new ThrownNotCopied(true);
    const stmt = this.file.stmts.room[written];
    const { kind, start, loc } = stmt;
    let kind2: StmtKind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
        kind2 = kind;
        break;
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
        kind2 = { kind: StmtKindTag.Empty };
        break;
      case StmtKindTag.Expr: {
        const expression = kind.value;
        kind2 = { kind: StmtKindTag.Expr, value: this.expression(expression) };
        break;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const copies = pinned(roomy<VarDecl>(declarations.len));
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          copies.push(this.declaration(declaration));
        }
        kind2 = { kind: StmtKindTag.Var, value: fileInAddVarDecls(this.file, copies.all()) };
        break;
      }
      case StmtKindTag.Fn: {
        const function_ = kind.value;
        if (!hasBody(this.file.fns.room[function_])) {
          kind2 = { kind: StmtKindTag.Empty };
          break;
        }
        const function2 = kind.value;
        kind2 = { kind: StmtKindTag.Fn, value: this.function(function2) };
        break;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        kind2 = { kind: StmtKindTag.Class, value: this.class(class_) };
        break;
      }
      case StmtKindTag.Return:
        kind2 = { kind: StmtKindTag.Return, value: this.expressionOrNone(kind.value) };
        break;
      case StmtKindTag.If: {
        const { test, yes, no } = kind;
        kind2 = { kind: StmtKindTag.If, test: this.expression(test), yes: this.statement(yes), no: this.statementOrNone(no) };
        break;
      }
      case StmtKindTag.For: {
        const { init, test, update, body } = kind;
        kind2 = {
          kind: StmtKindTag.For,
          init: this.statementOrNone(init),
          test: this.expressionOrNone(test),
          update: this.expressionOrNone(update),
          body: this.statement(body),
        };
        break;
      }
      case StmtKindTag.ForIn: {
        const { left, expr, body } = kind;
        kind2 = { kind: StmtKindTag.ForIn, left: this.statement(left), expr: this.expression(expr), body: this.statement(body) };
        break;
      }
      case StmtKindTag.ForOf: {
        const { left, expr, body, isAwait } = kind;
        kind2 = { kind: StmtKindTag.ForOf, left: this.statement(left), expr: this.expression(expr), body: this.statement(body), isAwait };
        break;
      }
      case StmtKindTag.While: {
        const { test, body } = kind;
        kind2 = { kind: StmtKindTag.While, test: this.expression(test), body: this.statement(body) };
        break;
      }
      case StmtKindTag.DoWhile: {
        const { body, test } = kind;
        kind2 = { kind: StmtKindTag.DoWhile, body: this.statement(body), test: this.expression(test) };
        break;
      }
      case StmtKindTag.Block:
        kind2 = { kind: StmtKindTag.Block, value: this.statements(kind.value) };
        break;
      case StmtKindTag.Switch: {
        const { expr, cases } = kind;
        const expr2 = this.expression(expr);
        kind2 = { kind: StmtKindTag.Switch, expr: expr2, cases: this.cases(cases) };
        break;
      }
      case StmtKindTag.Try: {
        const { block, param, handler, finalizer } = kind;
        const block2 = this.statement(block);
        const param2 = varDeclIdSome(param);
        let param3: VarDeclId;
        if (param2 !== null) {
          const copy_ = this.declaration(param2);
          param3 = fileInAddVarDecl(this.file, copy_);
        } else {
          param3 = VAR_DECL_ID_NONE;
        }
        kind2 = {
          kind: StmtKindTag.Try,
          block: block2,
          param: param3,
          handler: this.statementOrNone(handler),
          finalizer: this.statementOrNone(finalizer),
        };
        break;
      }
      case StmtKindTag.Throw:
        kind2 = { kind: StmtKindTag.Throw, value: this.expression(kind.value) };
        break;
      case StmtKindTag.Labeled:
        kind2 = { kind: StmtKindTag.Labeled, label: kind.label, body: this.statement(kind.body) };
        break;
      case StmtKindTag.Directive: {
        const { expr, raw } = kind;
        kind2 = { kind: StmtKindTag.Directive, expr: this.expression(expr), raw };
        break;
      }
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
      case StmtKindTag.Import:
      case StmtKindTag.ImportEquals:
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
      case StmtKindTag.ExportDefault:
      case StmtKindTag.ExportAssign:
      case StmtKindTag.ExportAsNamespace:
      case StmtKindTag.With:
        throw new ThrownNotCopied(true);
    }
    return fileInAddStmtNode(this.file, new Stmt(kind2, this.moved(start), this.movedRange(loc)));
  }

  cases(this: Pinned<FunctionCopier>, cases: Span<CaseId>): Span<CaseId> {
    const copies = pinned(roomy<Case>(cases.len));
    const from = cases.start;
    const end = (cases.start + cases.len) >>> 0;
    for (let i = from; i < end; i++) {
      const case_ = caseIdFrom(i);
      const written = this.file.cases.room[case_];
      const test = this.expressionOrNone(written.test);
      const body = this.statements(written.body);
      copies.push(new Case(test, body, this.moved(written.pos), this.moved(written.end)));
    }
    return fileInAddCases(this.file, copies.all());
  }

  parameters(this: Pinned<FunctionCopier>, parameters: Span<ParamId>): Span<ParamId> {
    const copies = pinned(roomy<Param>(parameters.len));
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    for (let i = from; i < end; i++) {
      const parameter = paramIdFrom(i);
      const written = this.file.params.room[parameter];
      const pat = this.pattern(written.pat);
      const default_ = this.expressionOrNone(written.default_);
      copies.push(new Param(pat, TYPE_NODE_ID_NONE, default_, written.flags, this.moved(written.pos), this.movedRange(written.loc)));
    }
    return fileInAddParams(this.file, copies.all());
  }

  function(this: Pinned<FunctionCopier>, written: FnId): FnId {
    const kind = this.file.fns.room[written].kind;
    const name = this.file.fns.room[written].name;
    const flags = this.file.fns.room[written].flags;
    return this.functionAs(written, kind, flags, name);
  }

  functionExpression(this: Pinned<FunctionCopier>, written: FnId): FnId {
    const kind2 = this.file.fns.room[written].kind;
    let kind: FnKind;
    if (kind2 === FnKind.Arrow) kind = FnKind.Arrow;
    else if (kind2 === FnKind.Decl || kind2 === FnKind.Expr || kind2 === FnKind.Method) kind = FnKind.Expr;
    else throw new ThrownNotCopied(true);
    const flags = (this.file.fns.room[written].flags & (~(FLAGS_EXPORT | FLAGS_DEFAULT) & 0x1fbfffff)) >>> 0;
    return this.functionAs(written, kind, flags, ATOM_NONE);
  }

  functionAs(this: Pinned<FunctionCopier>, function_: FnId, kind: FnKind, flags: Flags, name: SemaAtom): FnId {
    const written = this.file.fns.room[function_];
    const params = this.parameters(written.params);
    const writtenBody = written.body;
    let body: FnBody;
    switch (writtenBody.kind) {
      case FnBodyKind.None:
        body = { kind: FnBodyKind.None };
        break;
      case FnBodyKind.Block:
        body = { kind: FnBodyKind.Block, value: this.statements(writtenBody.value) };
        break;
      case FnBodyKind.Expr:
        body = { kind: FnBodyKind.Expr, value: this.expression(writtenBody.value) };
        break;
    }
    const copy_ = fileInAddFn(
      this.file,
      new Func(
        kind,
        flags,
        name,
        this.movedIfRecorded(written.namePos),
        /* typeParams */ EMPTY_SPAN,
        params,
        /* thisParam */ PARAM_ID_NONE,
        /* ret */ TYPE_NODE_ID_NONE,
        body,
        this.moved(written.anchor),
        this.moved(written.start),
        this.moved(written.textStart),
        written.isStrict,
        written.isStrictBySyntax,
      ),
    );
    const starts = this.file.bodyStarts;
    const at = searchBy(starts.all(), x => fnIdCmp(x[0], function_));
    if (!(at instanceof ThrownUsize)) {
      const start = this.moved(starts.room[at][1]);
      this.file.bodyStarts.push([copy_, start]);
    }
    return copy_;
  }

  class(this: Pinned<FunctionCopier>, class_: ClassId): ClassId {
    const written = pinned(this.file.classes.room[class_].copy());
    const extends_ = this.expressionOrNone(written.extends_);
    const members = pinned(roomy<Member>(written.members.len));
    const from = written.members.start;
    const end = (written.members.start + written.members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const member = memberIdFrom(i);
      const copy_ = this.member(member);
      if (copy_ !== null) members.push(copy_);
    }
    const members2 = fileInAddMembers(this.file, members.all());
    return fileInAddClass(
      this.file,
      new Class(
        written.name,
        this.movedIfRecorded(written.namePos),
        written.flags,
        /* typeParams */ EMPTY_SPAN,
        extends_,
        /* extendsArgs */ EMPTY_ID_LIST,
        /* otherExtends */ EMPTY_ID_LIST,
        /* implements_ */ EMPTY_ID_LIST,
        /* otherImplements */ EMPTY_ID_LIST,
        members2,
        this.moved(written.start),
        this.moved(written.textStart),
        /* modifiers */ EMPTY_SPAN,
      ),
    );
  }

  member(this: Pinned<FunctionCopier>, member: MemberId): Member | null {
    const written = this.file.members.room[member];
    switch (written.kind) {
      case MemberKind.Property:
        if ((written.flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0) return null;
        break;
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter:
      case MemberKind.Constructor:
      case MemberKind.StaticBlock:
        if (!(fnIdIsSome(written.func) && hasBody(this.file.fns.room[written.func]))) return null;
        break;
      default:
        return null;
    }
    const key = this.key(written.key);
    const init = this.expressionOrNone(written.init);
    const function_ = fnIdSome(written.func);
    const func = function_ !== null ? this.function(function_) : FN_ID_NONE;
    return new Member(
      written.kind,
      key,
      written.flags,
      TYPE_NODE_ID_NONE,
      init,
      func,
      this.moved(written.namePos),
      this.moved(written.start),
      this.movedRange(written.loc),
      /* modifiers */ EMPTY_SPAN,
    );
  }
}
