"use on demand";
"use among threads";
import { Buf, concat } from "../../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../../rust/bytes.ts";
import { Formatter, formatted } from "../../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type GaveUp, gaveUpFmt } from "../answers.ts";
import type { TypeIdentity } from "../type-identity.ts";
import {
  PRIMITIVE_KINDS_BIGINT,
  PRIMITIVE_KINDS_BOOLEAN,
  PRIMITIVE_KINDS_NUMBER,
  PRIMITIVE_KINDS_STRING,
  PRIMITIVE_KINDS_SYMBOL,
  type PrimitiveKinds,
} from "../type-shape.ts";

export function stringLiteralText(text: Bytes): Buf {
  "use inline";
  return concat(letters('"'), text, letters('"'));
}

export function wrapped(name: string, inner: Bytes): Buf {
  "use inline";
  return concat(bytesNear(name), letters("("), inner, letters(")"));
}

export function gaveUpText(reason: GaveUp): Buf {
  return Buf.ofText(`gave up: ${formatted(f => gaveUpFmt(reason, f))}`);
}

export function boolText(value: boolean): Buf {
  return Buf.ofText(String(value));
}

export function identityText(identity: TypeIdentity): Buf {
  const [high, low] = identity;
  const how = Formatter.with(1761607712, 16, null);
  const how2 = Formatter.with(1761607712, 16, null);
  return Buf.ofText(`${how.number(high.toString(16), "0x")}${how2.number(low.toString(16), "0x")}`);
}

export function primitivesText(kinds: PrimitiveKinds): Buf {
  const names: [
    [PrimitiveKinds, Bytes],
    [PrimitiveKinds, Bytes],
    [PrimitiveKinds, Bytes],
    [PrimitiveKinds, Bytes],
    [PrimitiveKinds, Bytes],
  ] = [
    [PRIMITIVE_KINDS_STRING, letters("string")],
    [PRIMITIVE_KINDS_NUMBER, letters("number")],
    [PRIMITIVE_KINDS_BOOLEAN, letters("boolean")],
    [PRIMITIVE_KINDS_BIGINT, letters("bigint")],
    [PRIMITIVE_KINDS_SYMBOL, letters("symbol")],
  ];
  const set2 = pinned(new Vec<Bytes>());
  for (const item of [names[0], names[1], names[2], names[3], names[4]] as const) {
    const kind = item[0];
    if ((kinds & kind) !== kind) continue;
    const name = item[1];
    set2.push(name);
  }
  if (set2.length === 0) return Buf.ofText("none");
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of set2.all()) {
    if (!isFirst) buf.push(ch(" "));
    isFirst = false;
    buf.add(item);
  }
  return buf.moved();
}
