"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { FnBodyKind, Param } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, getInnerExpression, isMethodCall, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, referenceList } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["findIndex", "findLastIndex"];
const ON_TABLE_16: Lasting<string[]> = [METHODS[0], METHODS[1]];
const ON_TABLE_16_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_16);

/**
 * Enforces using `indexOf` or `lastIndexOf` instead of `findIndex` or `findLastIndex` when the callback is a simple
 * strict equality comparison.
 */
export class PreferArrayIndexOf implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-array-index-of", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return PREFER_ARRAY_INDEX_OF_ON;
  }

  static new(given: Lasting<Json[]>): PreferArrayIndexOf {
    return new PreferArrayIndexOf();
  }

  narrow(file: File): On {
    if (ON_TABLE_16_BITS.some(x => mentionsBit(file, x))) return PREFER_ARRAY_INDEX_OF_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArrayIndexOf>>): void {
    const call = e.asCall();
    if (call !== null && isMethodCall(call, null, ON_TABLE_16, 1, 1)) {
      const args = call.args().first(Expr);
      if (args !== null && isSimpleCompareCallbackFunction(args)) {
        const member = asMemberExpression(call.callee());
        const property = member !== null ? staticPropertyInfo(member) : null;
        cx.report(property !== null ? property[0] : e.span(), PREFER_ARRAY_INDEX_OF).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_ARRAY_INDEX_OF: Message = Message.new("", "Prefer `indexOf` over `findIndex` for simple equality checks");

/** `x => x === a` or `function (x) { return a === x }`, where that's the only use of `x`. */
function isSimpleCompareCallbackFunction(e: Expr): boolean {
  const it = getInnerExpression(e).asFn();
  if (!(it !== null && !it.isAsync() && !it.isGenerator())) return false;
  const left = pinned(it.params().iter());
  let param: Param | null = null;
  for (let next = left.next(Param); next !== null; next = left.next(Param)) {
    if (next.isRest()) continue;
    param = next;
    break;
  }
  let param2: Param | null = null;
  for (let next = left.next(Param); next !== null; next = left.next(Param)) {
    if (next.isRest()) continue;
    param2 = next;
    break;
  }
  if (!(param !== null && param2 === null)) return false;
  const body = it.body();
  let query: Expr | null;
  if (body.kind === FnBodyKind.Expr) {
    query = body.value;
  } else {
    const bodyStatements = it.bodyStatements();
    const stmt = bodyStatements !== null ? bodyStatements.find(Stmt, stmt => stmt.directive() === null) : null;
    if (stmt !== null) {
      const kind = stmt.kind();
      const expr = kind.kind === StmtKindTag.Return ? kind.value : null;
      query = expr;
    } else {
      query = null;
    }
  }
  const expr = query !== null && !query.isParenthesized() ? query : null;
  const exprKind = expr !== null ? expr.kind() : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Binary && exprKind.op === BinOp.EqEqEq)) return false;
  const { left: left2, right } = exprKind;
  const paramSymbol = param.pat().symbol();
  if (!(paramSymbol !== null && param.pat().tag() === PatTag.Ident)) return false;
  // Excludes the write reference that the parameter's default value creates.
  const symbol2 = getInnerExpression(left2).symbol();
  if (!(symbol2 !== null && symbol2.eq(paramSymbol))) {
    const symbol3 = getInnerExpression(right).symbol();
    if (!(symbol3 !== null && symbol3.eq(paramSymbol))) return false;
  }
  const all = referenceList(paramSymbol.file).ofVariable(paramSymbol.index);
  const list = referenceList(paramSymbol.file).all.all();
  let count = 0;
  let count2 = 0;
  for (const item of all) {
    if (count2 >= 2) break;
    const it = new Reference(paramSymbol.file, list[item]);
    if (it.node().kind === NodeKind.Pat) continue;
    count2++;
    count++;
  }
  return count === 1;
}

const PREFER_ARRAY_INDEX_OF_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_16);
