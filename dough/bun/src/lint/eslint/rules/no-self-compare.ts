"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isAsciiHexDigit, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { canHaveEqualTokens as rulesNoDupeElseIfCanHaveEqualTokens } from "./no-dupe-else-if.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { equalTokens } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow comparisons where both sides are exactly the same. */
export class NoSelfCompare implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-self-compare", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.EqEqEq, BinOp.EqEq, BinOp.NotEqEq, BinOp.NotEq, BinOp.Gt, BinOp.Lt, BinOp.Ge, BinOp.Le]);
  }

  static new(given: Lasting<Json[]>): NoSelfCompare {
    return new NoSelfCompare();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoSelfCompare>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [, left, right] = binary2;
    // Equal tokens imply the same kind of expression.
    if (left.tag() !== right.tag()) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = left.tag();
    let isSame: boolean;
    if (tag === ExprTag.String && isOxlint) {
      // oxlint compares the values of literals: `"a" === 'a'`, `1.0 === 1`.
      const leftString = left.asString();
      const rightString = right.asString();
      isSame = leftString === null || rightString === null ? leftString === null && rightString === null : leftString.eq2(rightString);
    } else if (tag === ExprTag.Number && isOxlint) {
      const leftNumber = left.asNumber();
      const rightNumber = right.asNumber();
      isSame = leftNumber === null || rightNumber === null ? leftNumber === null && rightNumber === null : leftNumber === rightNumber;
    } else {
      isSame =
        canHaveEqualTokens(left.text(), right.text()) &&
        rulesNoDupeElseIfCanHaveEqualTokens(left, right) &&
        equalTokens(cx.base.file, left, right);
    }
    if (isSame) {
      // oxlint points at the left side.
      const gone = pinned(
        cx.report(isOxlint ? left.outerSpan() : e.span(), COMPARING_TO_SELF).labelsWith(labels => {
          labels.push(right.outerSpan(), "");
        }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const COMPARING_TO_SELF: Message = Message.new("comparingToSelf", "Comparing to itself is potentially pointless.");

/** True if `text` ends with an escape that's valid in an identifier: `\u0061`, `\u{61}`. */
function endsWithEscape(text: Bytes): boolean {
  if (text.length >= 1 && text[text.length - 1] === ch("}")) {
    const rest = cut(text, 0, text.length - 1);
    let count = 0;
    for (let i = rest.length - 1; i >= 0; i--) {
      if (!isAsciiHexDigit(rest[i])) break;
      count++;
    }
    const to = rest.length - count;
    return to <= rest.length && endsWithText(cut(rest, 0, to), "\\u{");
  }
  let bytes: Bytes | null;
  if (text.length >= 6) {
    const from = text.length - 6;
    bytes = from <= text.length ? cut(text, from) : null;
  } else {
    bytes = null;
  }
  return bytes !== null && startsWithText(bytes, "\\u");
}

/**
 * Fast check, without tokenizing: true if the two texts may have equal first tokens and equal last tokens. An
 * identifier with an escape equals the same identifier written without it.
 */
function canHaveEqualTokens(left: Bytes, right: Bytes): boolean {
  return (
    ((left.length > 0 ? left[0] : null) === (right.length > 0 ? right[0] : null) ||
      (left.length > 0 && left[0] === ch("\\")) ||
      (right.length > 0 && right[0] === ch("\\"))) &&
    ((left.length > 0 ? left[left.length - 1] : null) === (right.length > 0 ? right[right.length - 1] : null) ||
      endsWithEscape(left) ||
      endsWithEscape(right))
  );
}
