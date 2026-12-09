"use on demand";
import type { Bytes } from "../../../../rust/bytes.ts";
import { ch, letters } from "dough";

/** HTML entity for one byte. `'` → `&#x27;` (numeric — `&apos;` is not in HTML4). */
export function htmlEscapeEntity(c: u8): Bytes | null {
  "use inline";
  switch (c) {
    case ch("&"):
      return letters("&amp;");
    case ch("<"):
      return letters("&lt;");
    case ch(">"):
      return letters("&gt;");
    case ch('"'):
      return letters("&quot;");
    case ch("'"):
      return letters("&#x27;");
    default:
      return null;
  }
}

/** XML entity for one byte. Differs from `htmlEscapeEntity` only in `'` → `&apos;`. */
export function xmlEscapeEntity(c: u8): Bytes | null {
  "use inline";
  if (c === ch("'")) return letters("&apos;");
  return htmlEscapeEntity(c);
}
