"use on demand";
"use among threads";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Param } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, getInnerExpression, getMemberExpr, isImportSymbol, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { EFFECT_BIT } from "./tables.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IGNORED_OBJECTS: [string, string, string] = ["Children", "r", "pIteration"];
const EXPR_TABLE: Lasting<string[]> = [IGNORED_OBJECTS[0], IGNORED_OBJECTS[1], IGNORED_OBJECTS[2]];

/** Forbids the use of `Array#forEach` in favor of a for loop. */
export class NoArrayForEach implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-array-for-each", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["forEach"]);
  }

  static new(given: Lasting<Json[]>): NoArrayForEach {
    return new NoArrayForEach();
  }

  start(file: File): Name | null {
    return findName(file, "forEach");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoArrayForEach, Name>>): void {
    const callee = e.callee();
    const expr2 = callee !== null ? getMemberExpr(callee) : null;
    const expr3 = expr2 !== null ? expr2.asDot() : null;
    if (expr3 === null) return;
    const [obj, name] = expr3;
    if (!name.name.eq2(cx.state)) return;
    const objName = obj.asIdent();
    let objectName: Name | null;
    if (objName !== null) {
      objectName = !obj.isParenthesized() ? objName : null;
    } else {
      const member = asMemberExpression(obj);
      objectName = member !== null ? staticPropertyName(member) : null;
    }
    const holds =
      (objectName !== null && objectName.isAny(EXPR_TABLE)) ||
      (mentionsBit(cx.base.file, EFFECT_BIT) &&
        isSomeAnd(leftmostIdentifierReference(obj), leftmostIdentifierReference2 =>
          isImportSymbol(leftmostIdentifierReference2, "effect", "Effect"),
        ));
    if (holds) return;
    // The help text depends on the callback's parameters.
    const call = e.asCall();
    const first = call !== null ? call.args().first(Expr) : null;
    const expr4 = first !== null ? getInnerExpression(first) : null;
    const func = expr4 !== null ? expr4.asFn() : null;
    const params = func !== null ? func.params() : null;
    const report = pinned(cx.report(name, NO_ARRAY_FOR_EACH));
    let x: string;
    if (params !== null && (params.getLen(Param) >= 3 || params.some(Param, param => param.isRest()))) {
      x = EXTRA_ARGUMENTS;
    } else {
      if (params !== null && params.getLen(Param) === 2) x = INDEX;
      else x = ELEMENT_ONLY;
    }
    report.helpString(x).drop();
  }
}

const NO_ARRAY_FOR_EACH: Message = Message.new("", "Do not use `Array#forEach`");

const ELEMENT_ONLY: string =
  "Replace it with a `for\xe2\x80\xa6of` loop. It is faster, more readable, and allows early exits with `break` or `return`.";

const INDEX: string =
  "For arrays that need the index, replace it with a `for\xe2\x80\xa6of` loop over `.entries()`, such as `for (const [index, element] of array.entries())`. Otherwise, use the appropriate `for\xe2\x80\xa6of` loop. Array `.entries()` keeps indexes numeric and loops allow early exits with `break` or `return`.";

const EXTRA_ARGUMENTS: string =
  "Replace it with a `for\xe2\x80\xa6of` loop that preserves the extra callback arguments you use. For arrays, `.entries()` provides the numeric index, and the original array can be referenced directly if needed.";

/** The `a` in `a.b[c].d`. */
function leftmostIdentifierReference(e: Expr): Expr | null {
  let at = e;
  for (;;) {
    const member = asMemberExpression(at);
    if (member === null) break;
    const memberObject = member.object();
    if (memberObject === null) return null;
    at = memberObject;
  }
  return at.tag() === ExprTag.Ident && !at.isParenthesized() ? at : null;
}
