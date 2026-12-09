"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { asMemberExpression, getMemberExpr } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { isPrototypeProperty } from "../unicorn.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `Array#reduce()` and `Array#reduceRight()`. */
export class NoArrayReduce implements Value {
  constructor(readonly allowSimpleOperations: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-reduce", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["reduce", "reduceRight", "call", "apply"]);
  }

  static new(options: Lasting<Json[]>): NoArrayReduce {
    "use inline";
    return new NoArrayReduce(objectBoolOr(optionsObject(options, 0), "allowSimpleOperations", true));
  }

  start(file: File): [Name, Name, Name, Name] | null {
    return findName(file, "reduce") !== null || findName(file, "reduceRight") !== null
      ? [fileNameOf(file, "reduce"), fileNameOf(file, "reduceRight"), fileNameOf(file, "call"), fileNameOf(file, "apply")]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayReduce, [Name, Name, Name, Name]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = getMemberExpr(call.callee());
    if (member === null) return;
    const dot = member.asDot();
    if (dot === null) return;
    const dotName = dot[1].name;
    const expr2 = dotName.eq2(cx.state[0]) || dotName.eq2(cx.state[1]) || dotName.eq2(cx.state[2]) || dotName.eq2(cx.state[3]) ? dot : null;
    if (expr2 === null) return;
    const [obj, name] = expr2;
    if (call.isOptional()) return;
    const bytes = name.bytes();
    let isReported: boolean;
    if (isText(bytes, "reduce") || isText(bytes, "reduceRight")) {
      const len = call.args().getLen(Expr);
      isReported =
        (len === 1 || len === 2) &&
        isSomeAnd(
          call.args().first(Expr),
          callback => callback.tag() !== ExprTag.Spread && !(this.allowSimpleOperations && isSimpleOperation(callback)),
        );
    } else if (isText(bytes, "call") || isText(bytes, "apply")) {
      // `[].reduce.call(array, callback)`, `Array.prototype.reduce.apply(array, [callback])`
      const holds =
        !member.isOptional() &&
        isSomeAnd(
          asMemberExpression(obj),
          it => it.tag() === ExprTag.Dot && (isPrototypeProperty(it, "reduce", "Array") || isPrototypeProperty(it, "reduceRight", "Array")),
        );
      isReported = holds;
    } else {
      isReported = false;
    }
    if (isReported) cx.report(name, NO_ARRAY_REDUCE).drop();
  }
}

const NO_ARRAY_REDUCE: Message = Message.new("", "Don't use `Array#reduce()` and `Array#reduceRight()`, use `for` loops instead.");

/** `a + b` or `a < b`, but not `a && b` and not parenthesized. */
function isBinaryExpression(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Binary) {
    const { op, left } = kind;
    if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) && left.tag() !== ExprTag.PrivateIdentifier) {
      return true;
    }
  }
  return false;
}

function returnsBinaryExpression(stmt: Stmt): boolean {
  "use inline";
  const kind = stmt.kind();
  if (kind.kind === StmtKindTag.Return && kind.value !== null) {
    const argument = kind.value;
    if (isBinaryExpression(argument)) return true;
  }
  return false;
}

/** `(accumulator, element) => accumulator + element` */
function isSimpleOperation(callback: Expr): boolean {
  const callback2 = callback.asFn();
  if (!(callback2 !== null && !callback.isParenthesized())) return false;
  const body = callback2.body();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    return isBinaryExpression(body2);
  }
  const bodyStatements = callback2.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  const vec: Pinned<Vec<Stmt>> = new Vec<Stmt>();
  for (const part of all) {
    for (const stmt of part.each(Stmt)) vec.push(stmt);
  }
  let left = vec.all();
  let statement: Stmt | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.directive() !== null) continue;
    statement = item;
    break;
  }
  let stmt: Stmt | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (item.directive() !== null) continue;
    stmt = item;
    break;
  }
  const stmt2 = stmt;
  if (!(statement !== null && stmt2 === null)) return false;
  const kind = statement.kind();
  if (kind.kind === StmtKindTag.Expr) return isBinaryExpression(kind.value);
  if (kind.kind === StmtKindTag.Block) {
    const body = kind.value;
    if (body.getLen(Stmt) !== 1) return false;
    const stmt = body.first(Stmt);
    return stmt !== null && returnsBinaryExpression(stmt);
  }
  return returnsBinaryExpression(statement);
}
