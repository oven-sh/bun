"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { bestMatch } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce comparing `typeof` expressions against valid strings. */
export class ValidTypeof implements Value {
  constructor(readonly requireStringLiterals: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("valid-typeof", Kind.Problem).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.Typeof]);
  }

  static new(options: Lasting<Json[]>): ValidTypeof {
    "use inline";
    return new ValidTypeof(objectBoolOr(optionsObject(options, 0), "requireStringLiterals", false));
  }

  onUnary(e: Expr, cx: Pinned<Cx<ValidTypeof>>): void {
    if (!isTypeofExpression(e)) return;
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) return;
    const parent = parent2.value;
    const kind = parent.kind();
    if (!(
      kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.EqEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEq || kind.op === BinOp.NotEqEq)
    ))
      return;
    const { left, right } = kind;
    const sibling = left.eq2(e) ? right : left;
    const siblingKind = sibling.kind();
    switch (siblingKind.kind) {
      case ExprKindTag.String: {
        const value = siblingKind.value;
        if (!value.isAny(VALID_TYPES)) {
          reportInvalidValue(sibling, value.bytes(), cx);
          return;
        }
        return;
      }
      case ExprKindTag.Template: {
        const template = siblingKind.value;
        if (template.getExprs().isEmpty(Expr)) {
          if (template.asStatic()?.isAny(VALID_TYPES) !== true) {
            const templateStatic = template.asStatic();
            reportInvalidValue(sibling, templateStatic !== null ? templateStatic.bytes() : OF_TEXT_TABLE, cx);
            return;
          }
          return;
        }
        break;
      }
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Null:
      case ExprKindTag.Regex:
        if (!cx.base.file.language.isOxlint) {
          // oxlint treats them like any other expression.
          cx.report(sibling, INVALID_VALUE).hint("typeof always returns a string.").drop();
          return;
        }
        break;
      case ExprKindTag.Ident: {
        const name = siblingKind.value;
        if (name.is("undefined") && isGlobalReference(sibling)) {
          const message = this.requireStringLiterals ? NOT_STRING : INVALID_VALUE;
          const report = pinned(cx.report(sibling, message).hint('typeof returns the string "undefined".'));
          let reportLives = true;
          try {
            // ESLint's suggestion is a fix in oxlint.
            if (cx.base.file.language.isOxlint) {
              reportLives = false;
              report
                .helpString('Use `"undefined"` instead of `undefined`.')
                .fix(fixer => pinned(fixerReplace(fixer, sibling, '"undefined"')))
                .drop();
              return;
            }
            reportLives = false;
            report
              .suggestWith(SUGGEST_STRING, [["type", letters("undefined")]], fixer => pinned(fixerReplace(fixer, sibling, '"undefined"')))
              .drop();
            return;
          } finally {
            if (reportLives) report.drop();
          }
        }
        break;
      }
    }
    if (this.requireStringLiterals && !isTypeofExpression(sibling)) cx.report(sibling, NOT_STRING).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const INVALID_VALUE: Message = Message.new("invalidValue", "Invalid typeof comparison value.");
const NOT_STRING: Message = Message.new("notString", "Typeof comparisons should be to string literals.");
const SUGGEST_STRING: Message = Message.new("suggestString", 'Use `"{{type}}"` instead of `{{type}}`.');
const VALID_TYPES: Lasting<string[]> = ["symbol", "undefined", "object", "boolean", "number", "string", "function", "bigint"];

function isTypeofExpression(e: Expr): boolean {
  return e.unaryOp() === UnOp.Typeof;
}

/** oxlint's `help` suggests the valid type closest to `value`. */
function reportInvalidValue(at: Expr, value: Bytes, cx: Pinned<Cx<ValidTypeof>>): void {
  const report = pinned(
    cx.report(at, INVALID_VALUE).hintWith(() => {
      const suggestion = bestMatch(value, VALID_TYPES, 2);
      return suggestion !== null ? `Did you mean "${suggestion}"?` : "typeof never returns this string.";
    }),
  );
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      const gone = pinned(
        report.helpWith(() => {
          const suggestion = bestMatch(value, VALID_TYPES, 2);
          if (suggestion !== null) {
            return `Did you mean \`"${suggestion}"\`?`;
          }
          return "";
        }),
      );
      gone.drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
