"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Func, Param } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { unicornConcat } from "../unicorn.ts";
import { BinOp, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer default parameters over reassignment. */
export class PreferDefaultParameters implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-default-parameters", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]).withBinaries([BinOp.Or, BinOp.Nullish]);
  }

  static new(given: Lasting<Json[]>): PreferDefaultParameters {
    return new PreferDefaultParameters();
  }

  /** `param ||= literal;` */
  onExpr(e: Expr, cx: Pinned<Cx<PreferDefaultParameters>>): void {
    const assign = e.asAssign();
    if (assign !== null && assign[0] !== null && (assign[0] === BinOp.Or || assign[0] === BinOp.Nullish)) {
      const [, target, defaultValue] = assign;
      const leftName = target.asIdent();
      if (leftName !== null && isLiteral(defaultValue)) {
        const statement = statementOf(e);
        if (statement !== null) {
          checkParameterDefault(statement, leftName, leftName, defaultValue, target, { kind: ReassignmentKind.Logical, value: e }, cx);
        }
      }
    }
  }

  /** `param = param || literal;`, `const left_name = param || literal;` */
  onBinary(right: Expr, cx: Pinned<Cx<PreferDefaultParameters>>): void {
    const rightBinary = right.asBinary();
    if (rightBinary === null) return;
    const [, paramIdent, defaultValue] = rightBinary;
    if (paramIdent.tag() !== ExprTag.Ident || !isLiteral(defaultValue)) return;
    const parent = right.parent();
    if (parent.kind === NodeKind.Expr) {
      const e = parent.value;
      const assign = e.asAssign();
      if (assign !== null && assign[0] === null) {
        const target = assign[1];
        if (assign[2].eq2(right)) {
          const leftName = target.asIdent();
          if (leftName !== null) {
            const statement = statementOf(e);
            if (statement !== null) {
              checkExpression(statement, leftName, right, e, cx);
              return;
            }
          }
        }
      }
      return;
    }
    if (parent.kind === NodeKind.VarDecl) {
      const declarator = parent.value;
      const declaratorParent = declarator.parent();
      if (declaratorParent.kind === NodeKind.Stmt) {
        const statement = declaratorParent.value;
        const statementVar = statement.asVar();
        if (statementVar !== null && statementVar.getLen(VarDecl) === 1) {
          if (declarator.init()?.eq2(right) === true) {
            const leftName = declarator.pat().asIdent();
            if (leftName !== null) checkExpression(statement, leftName, right, null, cx);
          }
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_DEFAULT_PARAMETERS: Message = Message.new("", "Prefer default parameters over reassignment for '{{name}}'.");

const USE_DEFAULT_PARAMETER: Message = Message.new("", "Prefer default parameters over reassignment.");

/** The statement `e;`. */
function statementOf(e: Expr): Stmt | null {
  const parent = e.parent();
  if (parent.kind === NodeKind.Stmt) {
    const statement = parent.value;
    if (statement.tag() === StmtTag.Expr && !e.isParenthesized()) return statement;
  }
  return null;
}

/** The kind of statement. */
const enum ReassignmentKind {
  /** `const left_name = param || literal` */
  Declaration,
  /** `param = param || literal` */
  Assignment,
  /** `param ||= literal`, `param ??= literal` */
  Logical,
}
type Reassignment =
  | { readonly kind: ReassignmentKind.Declaration }
  | { readonly kind: ReassignmentKind.Assignment; readonly value: Expr }
  | { readonly kind: ReassignmentKind.Logical; readonly value: Expr };

function isLiteral(e: Expr): boolean {
  switch (getInnerExpression(e).tag()) {
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.Regex:
    case ExprTag.String:
      return true;
    default:
      return false;
  }
}

/** `assignment` is the `left_name = right` in `statement`. If it's `null`, `statement` declares `leftName`. */
function checkExpression(
  statement: Stmt,
  leftName: Name,
  right: Expr,
  assignment: Expr | null,
  cx: Pinned<Cx<PreferDefaultParameters>>,
): void {
  const kind = right.kind();
  if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) return;
  const { left: paramIdent, right: defaultValue } = kind;
  const paramName = paramIdent.asIdent();
  if (paramName === null) return;
  if (!isLiteral(defaultValue) || (assignment !== null && !leftName.eq2(paramName))) return;
  const reassignment: Reassignment =
    assignment !== null ? { kind: ReassignmentKind.Assignment, value: assignment } : { kind: ReassignmentKind.Declaration };
  checkParameterDefault(statement, paramName, leftName, defaultValue, paramIdent, reassignment, cx);
}

/** `paramIdent` is where `statement` reads the parameter. */
function checkParameterDefault(
  statement: Stmt,
  paramName: Name,
  leftName: Name,
  defaultValue: Expr,
  paramIdent: Expr,
  reassignment: Reassignment,
  cx: Pinned<Cx<PreferDefaultParameters>>,
): void {
  const parent = statement.parent();
  if (parent.kind !== NodeKind.Func) return;
  const func = parent.value;
  const kind = func.kind();
  if (kind === FnKind.Setter || kind === FnKind.StaticBlock) return;
  // It must be the last parameter, the first with that name, and have no default.
  const it = func.params().last(Param);
  if (!(it !== null && !it.isRest() && it.default() === null)) return;
  const found = func.params().find(Param, param => {
    const ident = param.pat().asIdent();
    return ident !== null && ident.eq2(paramName);
  });
  const result = found;
  if (!(result !== null && result.eq(it))) return;
  const symbol = it.pat().symbol();
  if (symbol === null) return;
  let hasNoExtraReferences: boolean;
  switch (reassignment.kind) {
    case ReassignmentKind.Logical: {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      referenceList(symbol.file).all.all();
      const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
      const rawReferences = referenceList(symbol.file).all.all();
      let reference: Reference | null = null;
      for (const item of ofVariable) {
        const it = new Reference(symbol.file, rawReferences[item]);
        const node = it.node();
        if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate) continue;
        reference = it;
        break;
      }
      hasNoExtraReferences = reference !== null && reference.spannedSpan().equals(paramIdent.span());
      break;
    }
    case ReassignmentKind.Assignment: {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let count = 0;
      for (const item of all) {
        const it = new Reference(symbol.file, list[item]);
        const node = it.node();
        if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate) continue;
        if (!it.isWrite()) continue;
        count++;
      }
      let holds = count === 1;
      if (holds) {
        const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        const found = ofVariable.some(item => {
          const it = new Reference(symbol.file, list[item]);
          const node = it.node();
          if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate) return false;
          return !it.isWrite() && it.spannedSpan().equals(paramIdent.span());
        });
        holds = found;
      }
      hasNoExtraReferences = holds;
      break;
    }
    case ReassignmentKind.Declaration: {
      const all = referenceList(symbol.file).ofVariable(symbol.index);
      const list = referenceList(symbol.file).all.all();
      let count = 0;
      for (const item of all) {
        const it = new Reference(symbol.file, list[item]);
        const node = it.node();
        if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate) continue;
        count++;
      }
      let holds = count === 1;
      if (holds) {
        const ofVariable = referenceList(symbol.file).ofVariable(symbol.index);
        const list = referenceList(symbol.file).all.all();
        const found = ofVariable.every(item => {
          const it = new Reference(symbol.file, list[item]);
          const node = it.node();
          if (node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate) return true;
          return it.spannedSpan().equals(paramIdent.span());
        });
        holds = found;
      }
      hasNoExtraReferences = holds;
      break;
    }
  }
  if (!hasNoExtraReferences || !hasNoSideEffectsBefore(func, statement, paramName)) return;
  const reportSpan = reassignment.kind === ReassignmentKind.Declaration ? statement.span() : reassignment.value.span();
  const gone = pinned(
    cx
      .report(reportSpan, PREFER_DEFAULT_PARAMETERS)
      .data("name", paramName)
      .suggest(USE_DEFAULT_PARAMETER, (fixer: File): [Pinned<Fix>, Pinned<Fix>] | null => {
        const binding = it.pat().span();
        const ty = it.ty();
        let annotation: Bytes;
        let replaceSpan: Span;
        if (ty !== null) {
          annotation = slice(fixer, ty.annotationSpan());
          replaceSpan = Span.new(binding.start, ty.annotationSpan().end);
        } else if (ty === null && it.isOptional()) {
          annotation = NOTHING;
          replaceSpan = Span.new(binding.start, it.span().end);
        } else {
          annotation = NOTHING;
          replaceSpan = binding;
        }
        let replaceSpan2 = replaceSpan;
        let newParamText: Pinned<Buf> = unicornConcat([
          leftName.bytes(),
          annotation,
          letters(" = "),
          slice(fixer, defaultValue.outerSpan()),
        ]);
        // `const foo = bar => {}`
        if (func.isArrow() && func.closeParen() === null) {
          newParamText = unicornConcat([letters("("), newParamText.bytes(), letters(")")]);
          const paramsSpan = func.paramsSpan();
          if (paramsSpan === null) return null;
          replaceSpan2 = paramsSpan;
        }
        return [
          fixerReplace(fixer, replaceSpan2, newParamText),
          pinned(fixerRemove(fixer, expandStatementDeleteSpan(fixer.hir.text, statement.span()))),
        ];
      }),
  );
  gone.drop();
}

/** Also covers the indentation before the statement if it starts its line, a space after it, and the line break. */
function expandStatementDeleteSpan(sourceText: Bytes, statementSpan: Span): Span {
  const { start, end } = statementSpan;
  let start2: usize = start;
  let end2: usize = end;
  const before: Bytes = start2 <= sourceText.length ? cut(sourceText, 0, start2) : NOTHING;
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const it = before[i];
    if (!(it === 32 || it === 9)) break;
    count++;
  }
  const to = start2 - count;
  const x: u8 | null = to <= before.length ? (to > 0 ? before[to - 1] : null) : null;
  if (x !== null && (x === 10 || x === 13)) start2 -= count;
  if (end2 < sourceText.length && sourceText[end2] === ch(" ")) end2++;
  const bytes: Bytes = end2 <= sourceText.length ? cut(sourceText, end2) : NOTHING;
  if (bytes.length >= 2 && bytes[0] === 13 && bytes[1] === 10) end2 += 2;
  else if (bytes.length >= 1 && (bytes[0] === 13 || bytes[0] === 10)) end2++;
  return Span.new(start2 >>> 0, end2 >>> 0);
}

function hasNoSideEffectsBefore(func: Func, statement: Stmt, paramName: Name): boolean {
  const bodyStatements = func.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  let found: boolean = true;
  outer: for (const part of all) {
    for (const it of part.each(Stmt)) {
      if (it.eq(statement)) break outer;
      const kind = it.kind();
      let holds: boolean;
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarations = kind.value;
          const found = declarations.every(VarDecl, declaration => {
            const expr = declaration.init();
            if (expr === null) return true;
            return !!isSideEffectFreeExpression(expr, paramName);
          });
          holds = found;
          break;
        }
        case StmtKindTag.Expr:
          holds = isSideEffectFreeExpression(kind.value, paramName);
          break;
        case StmtKindTag.Fn:
          holds = kind.value.hasBody();
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break outer;
      }
    }
  }
  return found;
}

function isSideEffectFreeExpression(expr: Expr, paramName: Name): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(expr);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Template:
      case ExprKindTag.Fn:
        continue;
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (!name.eq2(paramName)) continue;
        break;
      }
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        const ident = target.asIdent();
        if (ident !== null && !ident.eq2(paramName)) {
          pending.push(value);
          continue;
        }
        break;
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        if (
          !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) &&
          left.tag() !== ExprTag.PrivateIdentifier
        ) {
          pending.pushAll(left, right);
          continue;
        }
        break;
      }
      case ExprKindTag.Unary:
        switch (kind.op) {
          case UnOp.Plus:
          case UnOp.Minus:
          case UnOp.BitNot:
          case UnOp.Not:
          case UnOp.Typeof:
          case UnOp.Void: {
            const operand = kind.operand;
            pending.push(operand);
            continue;
          }
        }
        break;
    }
    return false;
  }
  return true;
}
