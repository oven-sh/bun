"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear } from "../../../../rust/bytes.ts";
import { isDigit } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { PARSE_INT_BIT } from "./tables.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { commentsIn, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import {
  TokenOrTextKind,
  canTokensBeAdjacent2,
  canTokensBeAdjacent3,
  isGlobalReference,
  isSpecificMemberAccess,
} from "../../utils/ast-utils.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `parseInt()` and `Number.parseInt()` in favor of binary, octal, and hexadecimal literals. */
export class PreferNumericLiterals implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-numeric-literals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().callsNamed(["parseInt"]);
  }

  static new(given: Lasting<Json[]>): PreferNumericLiterals {
    return new PreferNumericLiterals();
  }

  start(file: File): true | null {
    return mentionsBit(file, PARSE_INT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNumericLiterals>>): void {
    const call = e.asCall();
    if (call === null) return;
    const args = call.args();
    const string_ = args.first(Expr);
    const radix = args.get(1, Expr);
    const argsExpr = args.get(2, Expr);
    if (!(string_ !== null && radix !== null && argsExpr === null)) return;
    const radix2 = radix.asNumber();
    if (radix2 === null) return;
    let radix3: u32;
    let system: string;
    let literalPrefix: string;
    if (radix2 === 2) {
      radix3 = 2;
      system = "binary";
      literalPrefix = "0b";
    } else if (radix2 === 8) {
      radix3 = 8;
      system = "octal";
      literalPrefix = "0o";
    } else if (radix2 === 16) {
      radix3 = 16;
      system = "hexadecimal";
      literalPrefix = "0x";
    } else {
      return;
    }
    const radix32 = radix3;
    const literalPrefix2 = literalPrefix;
    const kind = string_.kind();
    let value: Name;
    if (kind.kind === ExprKindTag.String) {
      value = kind.value;
    } else if (kind.kind === ExprKindTag.Template) {
      const template = kind.value;
      const templateValue = template.asStatic();
      if (templateValue !== null) value = templateValue;
      else return;
    } else {
      return;
    }
    const value2 = value;
    if (!isParseInt(call.callee())) return;
    const gone = pinned(
      cx
        .report(e, USE_LITERAL)
        .data("system", system)
        .data("functionName", call.callee().text())
        .fix((fixer: File): Pinned<Fix> | null => {
          const span = e.span();
          // oxlint doesn't check for comments.
          const hasComments = !fixer.language.isOxlint && commentsIn(fixer, e).next() !== null;
          if (hasComments || !isSameAsLiteral(value2.bytes(), radix32)) return null;
          const replacement = pinned(concat(bytesNear(literalPrefix2), value2.bytes()));
          const before = tokenBefore(fixer, e);
          const needsSpaceBefore =
            before !== null &&
            before.raw.end === span.start &&
            !canTokensBeAdjacent2({ kind: TokenOrTextKind.Token, first: before.raw.kind, second: before.text() }, replacement);
          const after = tokenAfter(fixer, e);
          const needsSpaceAfter =
            after !== null &&
            span.end === after.raw.start &&
            !canTokensBeAdjacent3(replacement, { kind: TokenOrTextKind.Token, first: after.raw.kind, second: after.text() });
          return fixerReplace<Expr, Pinned<Buf>>(
            fixer,
            e,
            concat(needsSpaceBefore ? letters(" ") : NOTHING, replacement.bytes(), needsSpaceAfter ? letters(" ") : NOTHING),
          );
        }),
    );
    gone.drop();
  }
}

const USE_LITERAL: Message = Message.new("useLiteral", "Use {{system}} literals instead of {{functionName}}().");

/** ESLint's `isParseInt`. */
function isParseInt(callee: Expr): boolean {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return name.is("parseInt") && isGlobalReference(callee);
  }
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    return isSpecificMemberAccess(callee, "Number", "parseInt") && isGlobalReference(obj);
  }
  return false;
}

/**
 * `+(literalPrefix + text) === parseInt(text, radix)`, for a radix of 2, 8 or 16. The left side is only a number if
 * `text` is digits of that radix followed by optional whitespace, and in that case the two sides are equal.
 */
function isSameAsLiteral(text: Bytes, radix: u32): boolean {
  "use inline";
  const digits = trimJsWhitespaceEnd(text);
  return digits.length !== 0 && digits.every(x => isDigit(x, radix));
}
