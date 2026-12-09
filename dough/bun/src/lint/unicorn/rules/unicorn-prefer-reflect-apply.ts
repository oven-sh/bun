"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { asMemberExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows the use of `Function.prototype.apply()` and suggests using `Reflect.apply()` instead. */
export class PreferReflectApply implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-reflect-apply", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["apply", "call"]);
  }

  static new(given: Lasting<Json[]>): PreferReflectApply {
    return new PreferReflectApply();
  }

  start(file: File): [Name, Name] | null {
    const name = findName(file, "apply");
    if (name === null) return null;
    return [name, fileNameOf(file, "call")];
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferReflectApply, [Name, Name]>>): void {
    const call = e.asCall();
    if (call === null) return;
    const memberName = call.callee().memberName();
    const holds = memberName !== null && holdsFor(memberName.name, name => !(name.eq2(cx.state[0]) || name.eq2(cx.state[1])));
    if (holds || holdsFor(call.args().getLen(Expr), len => !(len === 2 || len === 3)) || call.isOptional()) return;
    const callee = call.callee();
    const args = call.args();
    const first = args.first(Expr);
    const second = args.get(1, Expr);
    if (!(first !== null && second !== null)) return;
    // The function, its `this` value and its arguments.
    let function_: Expr;
    const third = args.get(2, Expr);
    let thisArgument: Expr;
    let arguments_: Expr;
    if (third === null) {
      const function2 = objectOfMember(callee, "apply");
      if (function2 !== null && !isLiteralOrArrayOrObject(function2)) {
        function_ = function2;
        thisArgument = first;
        arguments_ = second;
      } else {
        return;
      }
    } else {
      const calleeObjectOfMember = objectOfMember(callee, "call");
      const prototype = calleeObjectOfMember !== null ? objectOfMember(calleeObjectOfMember, "apply") : null;
      const it = prototype !== null ? objectOfMember(prototype, "prototype") : null;
      if (it !== null && it.isIdent("Function") && !it.isParenthesized()) {
        function_ = first;
        thisArgument = second;
        arguments_ = third;
      } else {
        return;
      }
    }
    const function2 = function_;
    const thisArgument2 = thisArgument;
    const arguments2 = arguments_;
    if (!isApplySignature(thisArgument2, arguments2)) return;
    const gone = pinned(
      cx.report(e, PREFER_REFLECT_APPLY).suggest(LESS_VERBOSE, (fixer: File): Pinned<Fix> => {
        const arguments_ = pinned(new Buf());
        let isFirst = true;
        const bytess: Lasting<Bytes[]> = [
          slice(fixer, function2.outerSpan()),
          slice(fixer, thisArgument2.outerSpan()),
          slice(fixer, arguments2.outerSpan()),
        ];
        for (const item of bytess) {
          if (!isFirst) arguments_.addShort(0x202cn, 2);
          isFirst = false;
          arguments_.add(item);
        }
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("Reflect.apply("), arguments_.bytes(), letters(")")));
      }),
    );
    gone.drop();
  }
}

const PREFER_REFLECT_APPLY: Message = Message.new("", "Prefer `Reflect.apply()` over `Function#apply()`.");
const LESS_VERBOSE: Message = Message.new("", "`Reflect.apply()` is less verbose and easier to understand.");

/** `(this, [..])`, `(null, arguments)` */
function isApplySignature(first: Expr, second: Expr): boolean {
  const tag = first.tag();
  return (
    (tag === ExprTag.This || tag === ExprTag.Null) &&
    (second.tag() === ExprTag.Array || second.isIdent("arguments")) &&
    !first.isParenthesized() &&
    !second.isParenthesized()
  );
}

/** The `a` in `a.name`. */
function objectOfMember(e: Expr, name: string): Expr | null {
  const it = asMemberExpression(e);
  const expr = it !== null ? (staticPropertyName(it)?.is(name) === true ? it : null) : null;
  if (expr === null) return null;
  return expr.object();
}

function isLiteralOrArrayOrObject(e: Expr): boolean {
  let isParenthesized = !e.isParenthesized();
  if (isParenthesized) {
    switch (e.tag()) {
      case ExprTag.Array:
      case ExprTag.Object:
      case ExprTag.True:
      case ExprTag.False:
      case ExprTag.Null:
      case ExprTag.Number:
      case ExprTag.BigInt:
      case ExprTag.Regex:
      case ExprTag.String:
        isParenthesized = true;
        break;
      default:
        isParenthesized = false;
    }
  }
  return isParenthesized;
}
