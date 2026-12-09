"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiDigit, isAsciiHexDigit } from "../../../../rust/bytes.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { trimmedText } from "../../../../rust/texts.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Requires using BigInt literals (e.g. `123n`) instead of calling the `BigInt()` constructor with literal arguments
 * such as numbers or numeric strings.
 */
export class PreferBigintLiterals implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-bigint-literals", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["BigInt"]);
  }

  static new(given: Lasting<Json[]>): PreferBigintLiterals {
    return new PreferBigintLiterals();
  }

  start(file: File): true | null {
    return findName(file, "BigInt") !== null || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferBigintLiterals>>): void {
    const call = e.asCall();
    if (call === null) return;
    if (!getInnerExpression(call.callee()).isIdent("BigInt") || call.args().getLen(Expr) !== 1 || call.isOptional()) return;
    const argument = call.args().first(Expr);
    if (argument === null) return;
    const literal = getInnerExpression(argument);
    const kind = literal.kind();
    let replacement: Pinned<Buf> | null;
    if (kind.kind === ExprKindTag.String) {
      const replacement2 = bigintLiteralFromString(kind.value.bytes());
      if (replacement2 !== null) replacement = replacement2;
      else return;
    } else {
      done2: {
        if (kind.kind === ExprKindTag.Number) {
          const n = kind.value;
          if (numberFract(+n) === 0) {
            replacement = bigintLiteralFromNumeric(literal.text());
            break done2;
          }
        }
        return;
      }
    }
    const replacement2 = replacement;
    const gone = pinned(
      cx
        .report(argument.outerSpan(), PREFER_BIGINT_LITERALS)
        .fix((fixer: File): Pinned<Fix> | null => (replacement2 !== null ? fixerReplace(fixer, e, replacement2) : null)),
    );
    gone.drop();
  }
}

const PREFER_BIGINT_LITERALS: Message = Message.new("", "Prefer bigint literals over `BigInt(...)`.");

function trimLeadingZeros(raw: Bytes): Bytes {
  let count = 0;
  for (const item of raw) {
    if (item !== ch("0")) break;
    count++;
  }
  if (count <= raw.length) {
    const rest = cut(raw, count);
    if (rest.length !== 0) return rest;
  }
  return letters("0");
}

/** The literal for the string `value`, if that's an integer in JavaScript syntax. */
function bigintLiteralFromString(value: Bytes): Pinned<Buf> | null {
  if (!isUtf8(value)) return null;
  const trimmed = bytesNear(trimmedText(latin1(value)));
  let digits: Bytes;
  let isDigit: (a: u8) => boolean;
  if (trimmed.length >= 2 && trimmed[0] === ch("0") && (trimmed[1] === ch("b") || trimmed[1] === ch("B"))) {
    const digits2 = cut(trimmed, 2);
    digits = digits2;
    isDigit = (it: u8): boolean => {
      if (it === 48 || it === 49) return true;
      return false;
    };
  } else if (trimmed.length >= 2 && trimmed[0] === ch("0") && (trimmed[1] === ch("o") || trimmed[1] === ch("O"))) {
    const digits2 = cut(trimmed, 2);
    digits = digits2;
    isDigit = (it: u8): boolean => {
      switch (it) {
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
          return true;
        default:
          return false;
      }
    };
  } else if (trimmed.length >= 2 && trimmed[0] === ch("0") && (trimmed[1] === ch("x") || trimmed[1] === ch("X"))) {
    const digits2 = cut(trimmed, 2);
    digits = digits2;
    isDigit = (a: u8): boolean => {
      return isAsciiHexDigit(a);
    };
  } else if (trimmed.length >= 1 && trimmed[0] >= ch("0") && trimmed[0] <= ch("9")) {
    digits = trimmed;
    isDigit = (a: u8): boolean => {
      return isAsciiDigit(a);
    };
  } else {
    return null;
  }
  const isDecimal = digits.length === trimmed.length;
  return digits.every(x => isDigit(x)) ? concat(isDecimal ? trimLeadingZeros(trimmed) : trimmed, letters("n")) : null;
}

/** The literal for the number whose source text is `raw`. */
function bigintLiteralFromNumeric(raw: Bytes): Pinned<Buf> | null {
  // This also rejects `0xe`.
  if (indexOfAny(raw, letters("eE.")) !== null) return null;
  if (
    raw.length >= 2 &&
    raw[0] === ch("0") &&
    (raw[1] === ch("b") || raw[1] === ch("B") || raw[1] === ch("x") || raw[1] === ch("X") || raw[1] === ch("o") || raw[1] === ch("O"))
  ) {
    return concat(raw, letters("n"));
  }
  if (raw.length >= 1 && raw[0] === ch("0")) {
    const digits = cut(raw, 1);
    if (digits.length !== 0) {
      let found: boolean = true;
      for (const digit of digits) {
        let holds: boolean;
        switch (digit) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found) {
        // `0777n` isn't a valid literal.
        return concat(letters("0o"), trimLeadingZeros(raw), letters("n"));
      }
    }
  }
  return concat(trimLeadingZeros(raw), letters("n"));
}
