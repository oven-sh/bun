"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Formatter, numberAbs, numberIsFinite, numberIsSignNegative } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters, rawEquals } from "dough";
import { wtf8ToUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { QUOTE_TABLE } from "../../../common/tables.ts";
import { numberToString } from "../../../sema/atom.ts";

export function printNumber(number: number, isFollowedByDot: boolean): Buf {
  if (!rawEquals(number, number)) return Buf.ofText("(0/0)");
  const digits = numberIsFinite(+number) ? pinned(numberToString(numberAbs(+number))) : pinned(Buf.ofText("1/0"));
  const numberIsSignNegative2 = numberIsSignNegative(+number);
  const numberIsFinite2 = numberIsFinite(+number);
  if (numberIsSignNegative2) return concat(letters("(-"), digits.bytes(), letters(")"));
  if (!numberIsSignNegative2 && !numberIsFinite2) return concat(letters("("), digits.bytes(), letters(")"));
  if (!numberIsSignNegative2 && numberIsFinite2 && isFollowedByDot) return concat(digits.bytes(), letters(" "));
  return digits.moved();
}

export function printString(text: Bytes): Buf {
  const printed = pinned(Buf.of(QUOTE_TABLE));
  for (const unit of wtf8ToUtf16(text).all()) {
    if (unit === 34 || unit === 92) {
      printed.pushAll(ch("\\"), unit & 255);
    } else if (unit >= 32 && unit <= 126) {
      printed.push(unit & 255);
    } else {
      const how = Formatter.with(1761607712, 4, null);
      const text = `\\u${how.number(unit.toString(16).toUpperCase(), "0x")}`;
      for (let i = 0; i < text.length; i++) printed.push(text.charCodeAt(i));
    }
  }
  printed.push(ch('"'));
  return printed.moved();
}
