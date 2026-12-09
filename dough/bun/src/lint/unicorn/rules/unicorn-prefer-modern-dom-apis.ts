"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { plain } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { isExpressionStatement } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string] = ["replaceChild", "insertBefore", "insertAdjacentText", "insertAdjacentElement"];
const START_TABLE_7: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];

/** Prefer modern DOM APIs like `replaceWith` and `before` over older methods like `replaceChild` and `insertBefore`. */
export class PreferModernDomApis implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-modern-dom-apis", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["replaceChild", "insertBefore", "insertAdjacentText", "insertAdjacentElement"]);
  }

  static new(given: Lasting<Json[]>): PreferModernDomApis {
    return new PreferModernDomApis();
  }

  start(file: File): [Name, Name, Name, Name] | null {
    return START_TABLE_7.some(x => findName(file, x) !== null)
      ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1]), fileNameOf(file, METHODS[2]), fileNameOf(file, METHODS[3])]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferModernDomApis, [Name, Name, Name, Name]>>): void {
    const callExpr = e.asCall();
    if (callExpr === null) return;
    const callee = callExpr.callee();
    const dot = callee.asDot();
    if (dot === null) return;
    const name = dot[1].name;
    const expr2 = name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2]) || name.eq2(cx.state[3]) ? dot : null;
    if (expr2 === null) return;
    const [obj, property] = expr2;
    if (callExpr.args().getLen(Expr) !== 2 || plain(callee) === null) return;
    const first = callExpr.args().first(Expr);
    const second = callExpr.args().get(1, Expr);
    if (!(first !== null && second !== null)) return;
    const method = property.bytes();
    // The receiver and the argument of the new method.
    let preferredMethod: string;
    let reference: Expr;
    let content: Expr;
    let canFix: boolean;
    if (isText(method, "replaceChild") || isText(method, "insertBefore")) {
      const objPlain = plain(obj);
      if (objPlain === null || objPlain.tag() !== ExprTag.Ident || callExpr.isOptional()) return;
      // Reordering complex arguments could change what they do.
      const preferredMethod2 = isText(method, "replaceChild") ? "replaceWith" : "before";
      const firstPlain = plain(first);
      const name = firstPlain !== null ? firstPlain.asIdent() : null;
      let holds: boolean = name !== null && !name.is("undefined");
      if (holds) {
        const secondPlain = plain(second);
        const name = secondPlain !== null ? secondPlain.asIdent() : null;
        holds = name !== null && !name.is("undefined");
      }
      preferredMethod = preferredMethod2;
      reference = second;
      content = first;
      canFix = holds && isExpressionStatement(e);
    } else if (isText(method, "insertAdjacentText") || isText(method, "insertAdjacentElement")) {
      const firstPlain = plain(first);
      const name = firstPlain !== null ? firstPlain.asString() : null;
      const bytes = name !== null ? name.bytes() : null;
      if (bytes !== null && isText(bytes, "beforebegin")) preferredMethod = "before";
      else if (bytes !== null && isText(bytes, "afterbegin")) preferredMethod = "prepend";
      else if (bytes !== null && isText(bytes, "beforeend")) preferredMethod = "append";
      else if (bytes !== null && isText(bytes, "afterend")) preferredMethod = "after";
      else return;
      reference = obj;
      content = second;
      canFix = isText(method, "insertAdjacentText") || isExpressionStatement(e);
    } else {
      return;
    }
    const report = pinned(
      cx.report(property, PREFER_MODERN_DOM_APIS).data("good_method", preferredMethod).data<Bytes>("bad_method", method),
    );
    let reportLives = true;
    try {
      if (canFix) {
        const data: [[string, Bytes], [string, Bytes]] = [
          ["good_method", bytesNear(preferredMethod)],
          ["bad_method", method],
        ];
        reportLives = false;
        const gone = pinned(
          report.suggestWith(PREFER_MODERN_DOM_APIS, [data[0], data[1]], (fixer: File): Pinned<Fix> =>
            fixerReplace<Expr, Pinned<Buf>>(
              fixer,
              e,
              concat(
                slice(fixer, reference.outerSpan()),
                letters("."),
                bytesNear(preferredMethod),
                letters("("),
                slice(fixer, content.outerSpan()),
                letters(")"),
              ),
            ),
          ),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const PREFER_MODERN_DOM_APIS: Message = Message.new("", "Prefer using `{{good_method}}` over `{{bad_method}}`.");
