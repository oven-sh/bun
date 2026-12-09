"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { elementLengthUtf8IntoUtf16 } from "../../ahead.ts";
import { EString } from "../../ast/e.ts";
import { dataStoreDupeStr } from "../../ast/index.ts";
import { storeRefGet } from "../../ast/nodes.ts";
import { astAllocVecFromSlice, astAllocVecWithCapacity } from "../../bun-alloc/index.ts";
import { convertUtf8ToUtf16InBuffer, firstNonAscii } from "../../bun-core/string/immutable.ts";
import { initUtf16 } from "../../model/ast/e.ts";
import { append } from "../../model/ast/expr/data.ts";

/**
 * Arena-allocate an `EString` from WTF-8 input. ASCII stays 8-bit;
 * non-ASCII is widened to UTF-16 to match the parser's `EString`
 * encoding convention (so `eqlString`/`hash` agree across sources).
 */
export function jsStringFromWtf8Bytes(bytes: Bytes): Pinned<EString> {
  let s: Pinned<EString>;
  if (firstNonAscii(bytes) === null) {
    s = EString.init(dataStoreDupeStr(bytes));
  } else {
    const buf = pinned(astAllocVecWithCapacity<u16>(bytes.length));
    const count = bytes.length;
    for (let i = 0; i < count; i++) buf.push(0);
    const n = convertUtf8ToUtf16InBuffer(buf.all(), bytes).length;
    buf.truncate(n);
    s = initUtf16(buf.all());
  }
  return append<Pinned<EString>>(s);
}

/** Arena-allocate an `EString` from UTF-16 code units. */
export function jsStringFromCodeUnits(units: Lasting<u16[]>): Pinned<EString> {
  return append<Pinned<EString>>(initUtf16(astAllocVecFromSlice(units).all()));
}

export function jsStringEstring(self: Pinned<EString>): Pinned<EString> {
  return storeRefGet<Pinned<EString>>(self);
}

/** WTF-8 bytes when stored 8-bit; `null` for UTF-16. */
export function jsStringAsBytes(self: Pinned<EString>): Bytes | null {
  "use inline";
  const s = storeRefGet(self);
  return !s.isUtf16 ? s.slice8() : null;
}

export function jsStringIsEmpty(self: Pinned<EString>): boolean {
  return storeRefGet<Pinned<EString>>(self).data.length === 0;
}

/** JS `String.prototype.length` (UTF-16 code-unit count). */
export function jsStringLenUtf16(self: Pinned<EString>): usize {
  "use inline";
  const s = storeRefGet(self);
  const n = s.javascriptLength();
  if (n !== null) return n;
  // 8-bit non-ASCII WTF-8
  return elementLengthUtf8IntoUtf16(s.slice8());
}

export function jsStringEq(self: Pinned<EString>, other: Pinned<EString>): boolean {
  "use inline";
  return storeRefGet<Pinned<EString>>(self).eqlString(storeRefGet(other));
}
