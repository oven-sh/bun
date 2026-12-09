"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, cut, lower, upper } from "../../../../rust/bytes.ts";
import { mappedBytes } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { NodeKind } from "../../../ahead.ts";
import { immutableIndexOfChar } from "../../../bun-core/string/immutable.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule enforces proper case for numeric literals. */
export class NumberLiteralCase implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "number-literal-case", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().numberLiterals();
  }

  static new(given: Lasting<Json[]>): NumberLiteralCase {
    return new NumberLiteralCase();
  }

  onNumberLiteral(number: Literal, cx: Pinned<Cx<NumberLiteralCase>>): void {
    const numberLiteral = number.text();
    const rawSpan = number.span;
    if (numberLiteral.length < 2) return;
    const prefix = Span.new((rawSpan.start + 1) >>> 0, (rawSpan.start + 2) >>> 0);
    let message: Message;
    let span: Span;
    let fixedLiteral: Pinned<Buf>;
    if (numberLiteral.length >= 2 && numberLiteral[0] === ch("0") && (numberLiteral[1] === ch("B") || numberLiteral[1] === ch("O"))) {
      message = UPPERCASE_PREFIX;
      span = prefix;
      fixedLiteral = mappedBytes(numberLiteral, lower);
    } else if (
      numberLiteral.length >= 2 &&
      numberLiteral[0] === ch("0") &&
      (numberLiteral[1] === ch("X") || numberLiteral[1] === ch("x"))
    ) {
      const x = numberLiteral[1];
      const digits = cut(numberLiteral, 2);
      let found: boolean = false;
      for (const digit of digits) {
        let holds: boolean;
        switch (digit) {
          case 97:
          case 98:
          case 99:
          case 100:
          case 101:
          case 102:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (holds) {
          found = true;
          break;
        }
      }
      const ch2 = x === ch("X");
      let message2: Message;
      let span2: Span;
      if (ch2 && found) {
        message2 = UPPERCASE_PREFIX_AND_LOWERCASE_HEXADECIMAL_DIGITS;
        span2 = rawSpan;
      } else if (ch2 && !found) {
        message2 = UPPERCASE_PREFIX;
        span2 = prefix;
      } else if (!ch2 && found) {
        message2 = LOWERCASE_HEXADECIMAL_DIGITS;
        span2 = rawSpan.shrink(2, 0);
      } else {
        // Keep the `n` of a `BigInt`.
        return;
      }
      const all = "0x";
      const buf = pinned(new Buf());
      for (let i = 0; i < 2; i++) buf.push(all.charCodeAt(i));
      for (const digit of digits) buf.push(digit === ch("n") ? ch("n") : upper(digit));
      message = message2;
      span = span2;
      fixedLiteral = buf;
    } else {
      const index = immutableIndexOfChar(numberLiteral, ch("E"));
      if (index !== null) {
        const charPosition = (rawSpan.start + index) >>> 0;
        const span2 = Span.new(charPosition, (charPosition + 1) >>> 0);
        message = UPPERCASE_EXPONENTIAL_NOTATION;
        span = span2;
        fixedLiteral = mappedBytes(numberLiteral, lower);
      } else {
        return;
      }
    }
    const lowercasePrefix = pinned(Buf.of(2 <= fixedLiteral.length ? cut(fixedLiteral.room, 0, 2) : NOTHING));
    const owner = number.owner;
    const report =
      owner.kind === NodeKind.Expr && owner.value.span().equals(rawSpan)
        ? pinned(cx.report(span, message).calledWith(owner.value))
        : pinned(cx.report(span, message));
    const report3 = pinned(report.data("prefix", lowercasePrefix));
    report3.fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, rawSpan, fixedLiteral)).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const UPPERCASE_PREFIX: Message = Message.new("", "Unexpected number literal prefix in uppercase.");
const UPPERCASE_EXPONENTIAL_NOTATION: Message = Message.new("", "Unexpected exponential notation in uppercase.");
const LOWERCASE_HEXADECIMAL_DIGITS: Message = Message.new("", "Unexpected hexadecimal digits in lowercase.");

const UPPERCASE_PREFIX_AND_LOWERCASE_HEXADECIMAL_DIGITS: Message = Message.new(
  "",
  "Unexpected number literal prefix in uppercase and hexadecimal digits in lowercase.",
);
