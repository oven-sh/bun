"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string] = ["fromCharCode", "charCodeAt"];
const START_TABLE_5: Lasting<string[]> = [METHODS[0], METHODS[1]];

/** Prefer `String#codePointAt` over `String#charCodeAt` and `String.fromCodePoint` over `String.fromCharCode`. */
export class PreferCodePoint implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-code-point", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["fromCharCode", "charCodeAt"]);
  }

  static new(given: Lasting<Json[]>): PreferCodePoint {
    return new PreferCodePoint();
  }

  start(file: File): [Name, Name] | null {
    return START_TABLE_5.some(x => findName(file, x) !== null) ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1])] : null;
  }

  onExpr(memberExpr: Expr, cx: Pinned<Cx<PreferCodePoint, [Name, Name]>>): void {
    const dot = memberExpr.asDot();
    if (dot === null) return;
    const dotName = dot[1].name;
    const expr2 = dotName.eq2(cx.state[0]) || dotName.eq2(cx.state[1]) ? dot : null;
    if (expr2 === null) return;
    const [obj, name] = expr2;
    const bytes = name.bytes();
    let replacement: string;
    if (isText(bytes, "fromCharCode") && getInnerExpression(obj).isIdent("String")) replacement = "fromCodePoint";
    else if (isText(bytes, "charCodeAt") && isInCallOfCharCodeAt(memberExpr)) replacement = "codePointAt";
    else return;
    const replacement2 = replacement;
    if (!memberExpr.isJsxTagName() && !memberExpr.isInTypeQuery()) {
      const gone = pinned(
        cx
          .report(name, PREFER_CODE_POINT)
          .data("good_method", replacement2)
          .data("bad_method", name)
          .fixDangerously(fixer => pinned(fixerReplace2(fixer, name, replacement2))),
      );
      gone.drop();
    }
  }
}

const PREFER_CODE_POINT: Message = Message.new("", "Prefer `{{good_method}}` over `{{bad_method}}`");

/** True if it's the callee or an argument of a `charCodeAt` call. */
function isInCallOfCharCodeAt(memberExpr: Expr): boolean {
  const expr = nodeAsExpr(memberExpr.parent());
  const callExpr = expr !== null ? expr.asCall() : null;
  if (callExpr === null) return false;
  const callee = callExpr.callee();
  return (
    !memberExpr.isParenthesized() &&
    !memberExpr.isChainRoot() &&
    !callExpr.isOptional() &&
    !callee.isParenthesized() &&
    staticPropertyName(callee)?.is("charCodeAt") === true
  );
}
