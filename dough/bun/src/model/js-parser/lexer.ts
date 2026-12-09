"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unescaped } from "../../../rust/units.ts";
import { pinned, roomy } from "../../../rust/vec.ts";
import { StringLiteralRawKind } from "../../ahead.ts";
import { EString } from "../../ast/e.ts";
import { firstNonAscii16 } from "../../bun-core/string/immutable.ts";
import type { Lexer } from "../../js-parser/lexer.ts";
import { initUtf16 } from "../ast/e.ts";

export function toEString(it: Pinned<Lexer>): EString {
  const stringLiteralRaw = it.stringLiteralRaw;
  let raw: Bytes;
  switch (stringLiteralRaw.kind) {
    case StringLiteralRawKind.Ascii: {
      const raw = stringLiteralRaw.value;
      return EString.init(raw);
    }
    case StringLiteralRawKind.Utf16: {
      const utf16 = stringLiteralRaw.value;
      return initUtf16(utf16);
    }
    case StringLiteralRawKind.NeedsDecode:
      raw = stringLiteralRaw.value;
      break;
  }
  const text = unescaped(raw);
  if (text !== null) return EString.init(text);
  const units = pinned(roomy<u16>(raw.length));
  it.decodeEscapeSequences(it.stringLiteralStart + 1, raw, units);
  if (firstNonAscii16(units.all()) !== null) return initUtf16(units.all());
  const all = units.all();
  const buf = pinned(new Buf());
  buf.reserve(all.length);
  for (const item of all) buf.push(item & 255);
  return EString.init(buf.bytes());
}
