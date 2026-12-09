"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiAlphanumeric, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trimUnicodeWhitespace, trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace, fixerReplace2 } from "../../fix.ts";
import { asMemberExpression, plain } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import type { Span } from "../../span.ts";
import { isVisiblyDomNode } from "../../utils/visible.ts";
import { Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string] = ["getElementById", "getElementsByClassName", "getElementsByTagName", "getElementsByName"];
const ON_TABLE_21: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3]];

/**
 * Prefer `.querySelector()` over `.getElementById()`, and `.querySelectorAll()` over `.getElementsByClassName()` and
 * `.getElementsByTagName()`.
 */
export class PreferQuerySelector implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-query-selector", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(ON_TABLE_21);
  }

  static new(given: Lasting<Json[]>): PreferQuerySelector {
    return new PreferQuerySelector();
  }

  start(file: File): [Name, Name, Name, Name] | null {
    return ON_TABLE_21.some(x => findName(file, x) !== null)
      ? [fileNameOf(file, METHODS[0]), fileNameOf(file, METHODS[1]), fileNameOf(file, METHODS[2]), fileNameOf(file, METHODS[3])]
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferQuerySelector, [Name, Name, Name, Name]>>): void {
    unicornPreferQuerySelectorCheck(this, e, cx);
  }
}

const PREFER_QUERY_SELECTOR: Message = Message.new("", "Prefer `.{{good_method}}()` over `.{{bad_method}}()`.");

function unicornPreferQuerySelectorCheck(
  given: PreferQuerySelector,
  e: Expr,
  cx: Pinned<Cx<PreferQuerySelector, [Name, Name, Name, Name]>>,
): void {
  const callExpr = e.asCall();
  if (callExpr === null) return;
  const memberName = callExpr.callee().memberName();
  const holds =
    memberName !== null &&
    holdsFor(memberName.name, name => name.eq2(cx.state[0]) || name.eq2(cx.state[1]) || name.eq2(cx.state[2]) || name.eq2(cx.state[3]));
  if (!holds || callExpr.args().getLen(Expr) !== 1 || callExpr.isOptional()) return;
  const memberExpression = asMemberExpression(callExpr.callee());
  const exprKind = memberExpression !== null ? memberExpression.kind() : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Dot)) return;
  const { obj, name: property, chain } = exprKind;
  const propertyName = property.bytes();
  if (!property.name.isAny(ON_TABLE_21) || chain === Chain.Start || isNodeValueNotDomNode(obj)) return;
  const argumentExpr = callExpr.args().first(Expr);
  if (!(argumentExpr !== null && argumentExpr.tag() !== ExprTag.Spread)) return;
  const preferredSelector = isText(propertyName, "getElementById") ? "querySelector" : "querySelectorAll";
  const report = pinned(
    cx.report(property, PREFER_QUERY_SELECTOR).data("good_method", preferredSelector).data<Bytes>("bad_method", propertyName),
  );
  let reportLives = true;
  try {
    const expr = plain(argumentExpr);
    const exprKind = expr !== null ? expr.kind() : null;
    let literalValue: Bytes | null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Null) {
      literalValue = NOTHING;
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
      literalValue = trimUnicodeWhitespace(exprKind.value.bytes());
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
      const literal = exprKind.value;
      const literalStatic = literal.asStatic();
      literalValue = literalStatic !== null ? trimUnicodeWhitespace(literalStatic.bytes()) : null;
    } else {
      if (exprKind !== null && exprKind.kind === ExprKindTag.Ident && isText(propertyName, "getElementById")) {
        // `getElementById(id)` becomes `` querySelector(`#${id}`) ``. An id like `user.name` or `1st` makes a different
        // selector or an invalid one.
        reportLives = false;
        const gone = pinned(
          report.fixDangerously((fixer: File): Pinned<Fix> => {
            const replacement = pinned(concat(bytesNear(preferredSelector), letters("(`#${"), argumentExpr.text(), letters("}`")));
            return fixerReplace<Span, Pinned<Buf>>(fixer, property.span().to(argumentExpr.span()), replacement);
          }),
        );
        gone.drop();
        return;
      }
      literalValue = null;
    }
    if (literalValue === null) return;
    const literalValue2 = literalValue;
    // `getElementsBy..` returns a live list that tracks the document. `querySelectorAll` returns a static one.
    const isSafe = (): boolean => {
      const isName =
        literalValue2.length >= 1 &&
        ((literalValue2[0] >= ch("A") && literalValue2[0] <= ch("Z")) ||
          (literalValue2[0] >= ch("a") && literalValue2[0] <= ch("z")) ||
          literalValue2[0] === ch("_")) &&
        cut(literalValue2, 1).every(x => isAsciiAlphanumeric(x) || x === 95 || x === 45);
      // Nothing was trimmed.
      const isWhole = argumentExpr.span().len() === literalValue2.length + 2;
      return isText(propertyName, "getElementById") && isName && isWhole && isVisiblyDomNode(obj);
    };
    reportLives = false;
    const gone = pinned(
      report.fixWhereSafe(isSafe, (fixer: File): Pinned<Fix> => {
        if (literalValue2.length === 0) return pinned(fixerReplace2(fixer, property, preferredSelector));
        const all = argumentExpr.text();
        const quotesSymbol: Bytes = 1 <= all.length ? cut(all, 0, 1) : NOTHING;
        let argument: Pinned<Buf>;
        if (isText(propertyName, "getElementById")) {
          argument = concat(letters("#"), literalValue2);
        } else if (isText(propertyName, "getElementsByClassName")) {
          // All the classes.
          let rest = literalValue2;
          const next = (): Bytes | null => {
            rest = trimUnicodeWhitespaceStart(rest);
            const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
            const from = ref.value[0];
            const end = ref.value[1];
            let found: usize | null = null;
            for (let item = from; item < end; item++) {
              if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
                found = item;
                break;
              }
            }
            const len = found ?? rest.length;
            const word = cut(rest, 0, len);
            const after = cut(rest, len);
            rest = after;
            return word.length !== 0 ? word : null;
          };
          let sum: Pinned<Buf> = new Buf();
          for (let class_ = next(); class_ !== null; class_ = next()) {
            sum.push(ch("."));
            sum.add(class_);
            sum = sum;
          }
          argument = sum;
        } else if (isText(propertyName, "getElementsByName")) {
          const innerQuote = isText(quotesSymbol, "'") ? letters('"') : letters("'");
          argument = concat(letters("[name="), innerQuote, literalValue2, innerQuote, letters("]"));
        } else {
          argument = Buf.of(literalValue2);
        }
        const replacement = pinned(concat(bytesNear(preferredSelector), letters("("), quotesSymbol, argument.bytes(), quotesSymbol));
        return fixerReplace<Span, Pinned<Buf>>(fixer, property.span().to(argumentExpr.span()), replacement);
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/** An array, a function, a class, an object, a template, a string. */
function isNodeValueNotDomNode(expr: Expr): boolean {
  let isParenthesized = !expr.isParenthesized();
  if (isParenthesized) {
    switch (expr.tag()) {
      case ExprTag.Array:
      case ExprTag.Fn:
      case ExprTag.Class:
      case ExprTag.Object:
      case ExprTag.Template:
      case ExprTag.String:
        isParenthesized = true;
        break;
      default:
        isParenthesized = false;
    }
  }
  return isParenthesized;
}
