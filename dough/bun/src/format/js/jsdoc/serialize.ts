"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, endsWithText, isText } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespace, trimUnicodeWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { LineBuffer } from "./line-buffer.ts";
import { JsdocFormatter } from "./tag-formatters.ts";
import { type FormatOptions, type JsdocOptions, QuoteStyle } from "../../options.ts";
import type { Stack } from "../../stack.ts";
import type { JSDoc } from "../../../lint/ast/jsdoc.ts";
import type { File } from "../../../lint/runner.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";

export const enum FormattedJsdocKind {
  /** The comment ends up empty. */
  Empty,
  /** The text between `/** ` and ` * /`. */
  SingleLine,
  /** The lines, without the ` * ` before each. */
  MultiLine,
}
export type FormattedJsdoc =
  | { readonly kind: FormattedJsdocKind.Empty }
  | { readonly kind: FormattedJsdocKind.SingleLine; readonly value: Pinned<Buf> }
  | { readonly kind: FormattedJsdocKind.MultiLine; readonly value: Pinned<Buf> };

/** ` * ` */
const LINE_PREFIX_LEN: usize = 3;

/** The indentation of a description's lines after the first. It doesn't depend on `useTabs`. */
export const JSDOC_FORMATTER_CONTINUATION_INDENT: Bytes = bytesOf("  ");

/** Tags whose descriptions aren't capitalized. */
export function shouldSkipCapitalize(kind: Bytes): boolean {
  if (
    isText(kind, "borrows") ||
    isText(kind, "default") ||
    isText(kind, "defaultValue") ||
    isText(kind, "deprecated") ||
    isText(kind, "import") ||
    isText(kind, "memberof") ||
    isText(kind, "module") ||
    isText(kind, "satisfies") ||
    isText(kind, "see") ||
    isText(kind, "type")
  )
    return true;
  return false;
}

/** Tags whose descriptions aren't formatted. */
export function shouldSkipDescriptionFormatting(kind: Bytes): boolean {
  return shouldPreserveDescriptionVerbatim(kind) || isText(kind, "deprecated") || isText(kind, "internal");
}

/** `TAGS_PEV_FORMATE_DESCRIPTION`: tags whose descriptions stay as they are. */
export function shouldPreserveDescriptionVerbatim(kind: Bytes): boolean {
  "use inline";
  if (
    isText(kind, "borrows") ||
    isText(kind, "default") ||
    isText(kind, "defaultValue") ||
    isText(kind, "import") ||
    isText(kind, "memberof") ||
    isText(kind, "module") ||
    isText(kind, "see")
  )
    return true;
  return false;
}

/** `@tag {type} name description` */
export function isTypeNameCommentTag(kind: Bytes): boolean {
  "use inline";
  if (isText(kind, "param") || isText(kind, "property") || isText(kind, "typedef") || isText(kind, "template") || isText(kind, "fires"))
    return true;
  return false;
}

/** `@tag {type} description` */
export function isTypeCommentTag(kind: Bytes): boolean {
  "use inline";
  if (
    isText(kind, "returns") ||
    isText(kind, "yields") ||
    isText(kind, "throws") ||
    isText(kind, "type") ||
    isText(kind, "satisfies") ||
    isText(kind, "this") ||
    isText(kind, "extends")
  )
    return true;
  return false;
}

const UNKNOWN_TAG_PRIORITY: u32 = 88;

/** `TAGS_ORDER`, times two. */
export function tagSortPriority(kind: Bytes): u32 {
  if (isText(kind, "import")) return 0;
  if (isText(kind, "remarks")) return 2;
  if (isText(kind, "privateRemarks")) return 4;
  if (isText(kind, "providesModule")) return 6;
  if (isText(kind, "module")) return 8;
  if (isText(kind, "license")) return 10;
  if (isText(kind, "flow")) return 12;
  if (isText(kind, "async")) return 14;
  if (isText(kind, "private")) return 16;
  if (isText(kind, "ignore")) return 18;
  if (isText(kind, "memberof")) return 20;
  if (isText(kind, "version")) return 22;
  if (isText(kind, "file")) return 24;
  if (isText(kind, "author")) return 26;
  if (isText(kind, "deprecated")) return 28;
  if (isText(kind, "since")) return 30;
  if (isText(kind, "category")) return 32;
  if (isText(kind, "description")) return 34;
  if (isText(kind, "example")) return 36;
  if (isText(kind, "abstract")) return 38;
  if (isText(kind, "augments")) return 40;
  if (isText(kind, "constant")) return 42;
  if (isText(kind, "default")) return 44;
  if (isText(kind, "defaultValue")) return 46;
  if (isText(kind, "external")) return 48;
  if (isText(kind, "overload")) return 50;
  if (isText(kind, "fires")) return 52;
  if (isText(kind, "template")) return 54;
  if (isText(kind, "typeParam")) return 56;
  if (isText(kind, "function")) return 58;
  if (isText(kind, "namespace")) return 60;
  if (isText(kind, "borrows")) return 62;
  if (isText(kind, "class")) return 64;
  if (isText(kind, "extends")) return 66;
  if (isText(kind, "member")) return 68;
  if (isText(kind, "typedef")) return 70;
  if (isText(kind, "type")) return 72;
  if (isText(kind, "satisfies")) return 74;
  if (isText(kind, "property")) return 76;
  if (isText(kind, "callback")) return 78;
  if (isText(kind, "this")) return 79;
  if (isText(kind, "param")) return 80;
  if (isText(kind, "yields")) return 82;
  if (isText(kind, "returns")) return 84;
  if (isText(kind, "throws")) return 86;
  if (isText(kind, "see")) return 90;
  if (isText(kind, "todo")) return 92;
  return UNKNOWN_TAG_PRIORITY;
}

export function isKnownTag(kind: Bytes): boolean {
  return tagSortPriority(kind) !== UNKNOWN_TAG_PRIORITY;
}

/** `TAGS_GROUP_HEAD` */
export function isTagsGroupHead(kind: Bytes): boolean {
  "use inline";
  if (isText(kind, "callback") || isText(kind, "typedef")) return true;
  return false;
}

/** `TAGS_GROUP_CONDITION` */
export function isTagsGroupCondition(kind: Bytes): boolean {
  if (
    isText(kind, "callback") ||
    isText(kind, "typedef") ||
    isText(kind, "type") ||
    isText(kind, "property") ||
    isText(kind, "param") ||
    isText(kind, "returns") ||
    isText(kind, "this") ||
    isText(kind, "yields") ||
    isText(kind, "throws")
  )
    return true;
  return false;
}

/** Tags without a type whose first word is a name, which isn't capitalized. */
export function isNamedGenericTag(kind: Bytes): boolean {
  if (
    isText(kind, "abstract") ||
    isText(kind, "async") ||
    isText(kind, "augments") ||
    isText(kind, "author") ||
    isText(kind, "callback") ||
    isText(kind, "categoryDescription") ||
    isText(kind, "class") ||
    isText(kind, "constant") ||
    isText(kind, "external") ||
    isText(kind, "flow") ||
    isText(kind, "function") ||
    isText(kind, "groupDescription") ||
    isText(kind, "ignore") ||
    isText(kind, "member") ||
    isText(kind, "memberof") ||
    isText(kind, "private") ||
    isText(kind, "see") ||
    isText(kind, "version") ||
    isText(kind, "typeParam")
  )
    return true;
  return false;
}

/** `TAGS_DESCRIPTION_NEEDED`: tags that are removed if nothing follows them. */
export function shouldRemoveEmptyTag(kind: Bytes): boolean {
  if (
    isText(kind, "borrows") ||
    isText(kind, "category") ||
    isText(kind, "description") ||
    isText(kind, "example") ||
    isText(kind, "import") ||
    isText(kind, "privateRemarks") ||
    isText(kind, "remarks") ||
    isText(kind, "since") ||
    isText(kind, "todo")
  )
    return true;
  return false;
}

/** True if an odd number of backslashes comes before `pos`. */
function isEscaped(bytes: Bytes, pos: usize): boolean {
  "use inline";
  let count = 0;
  for (let i = pos - 1; i >= 0; i--) {
    if (bytes[i] !== ch("\\")) break;
    count++;
  }
  return count % 2 !== 0;
}

/** Formats the value of `@default`. A value that looks like JSON gets normalized spacing and `quoteStyle` quotes. */
export function formatDefaultValue(value: Bytes, quoteStyle: QuoteStyle): Cow<Bytes, Pinned<Buf>> {
  const trimmed = trimUnicodeWhitespace(value);
  let targetQuote: u8;
  let otherQuote: u8;
  if (quoteStyle === QuoteStyle.Double) {
    targetQuote = ch('"');
    otherQuote = ch("'");
  } else {
    targetQuote = ch("'");
    otherQuote = ch('"');
  }
  const len = trimmed.length;
  if (!(trimmed.length > 0 && (trimmed[0] === ch("{") || trimmed[0] === ch("[")))) {
    if (trimmed.length > 0 && (trimmed[0] === ch('"') || trimmed[0] === ch("'"))) {
      const quote = trimmed[0];
      // A string, possibly followed by a description.
      let i: usize = 1;
      while (i < len && trimmed[i] !== quote) i += trimmed[i] === ch("\\") ? 2 : 1;
      if (i >= len || quote === targetQuote) return { kind: CowKind.Borrowed, value: trimmed };
      const result = pinned(new Buf(len));
      result.push(targetQuote);
      for (let i2 = 1; i2 < i; i2++) {
        const byte = trimmed[i2];
        if (byte === targetQuote) result.push(ch("\\"));
        result.push(byte);
      }
      result.push(targetQuote);
      result.add(cut(trimmed, i + 1));
      return { kind: CowKind.Owned, value: result };
    }
    return { kind: CowKind.Borrowed, value: trimmed };
  }
  const result = pinned(new Buf(len + 16));
  // The opening quote of the string we're inside, if any.
  let inQuote: u8 | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const byte = trimmed[i];
    const at = i + 1;
    const next = at < trimmed.length ? trimmed[at] : null;
    if (inQuote !== null) {
      if (byte === inQuote && !isEscaped(trimmed, i)) {
        result.push(targetQuote);
        inQuote = null;
      } else {
        result.push(byte);
      }
      continue;
    }
    if (byte === targetQuote || byte === otherQuote) {
      result.push(targetQuote);
      inQuote = byte as u8 | null;
      continue;
    }
    switch (byte) {
      case ch(":"):
      case ch(","):
        result.push(byte);
        if (next !== null && next !== ch(" ")) result.push(ch(" "));
        continue;
      case ch("{"):
        result.push(ch("{"));
        if (next !== null && next !== ch("}") && next !== ch(" ")) result.push(ch(" "));
        continue;
      case ch("}"):
        if (result.length > 0) {
          const last = result.room[result.length - 1];
          if (last !== ch("{") && last !== ch(" ")) result.push(ch(" "));
        }
        result.push(ch("}"));
        continue;
      case ch("["):
        result.push(ch("["));
        if (next === ch("]")) result.push(ch(" "));
        continue;
    }
    result.push(byte);
  }
  return { kind: CowKind.Owned, value: result };
}

/** Returns `desc` without the "Default is .." at its end, which is regenerated from `[name=value]`. */
export function stripDefaultIsSuffix(desc: Bytes): Bytes {
  const pos = indexOf(desc, letters("Default is "));
  if (pos !== null) {
    const before = trimUnicodeWhitespaceEnd(cut(desc, 0, pos));
    return trimUnicodeWhitespaceEnd(stripSuffix(before, ".") ?? before);
  }
  const trimmed = trimUnicodeWhitespaceEnd(desc);
  if (endsWithText(trimmed, "Default is")) {
    const before = trimUnicodeWhitespaceEnd(cut(desc, 0, trimmed.length - 10));
    return trimUnicodeWhitespaceEnd(stripSuffix(before, ".") ?? before);
  }
  let from: usize = 0;
  for (;;) {
    const at = indexOf(cut(desc, from), letters("Default"));
    if (at === null) break;
    const pos = from + at;
    const after = cut(desc, pos + 7);
    let count = 0;
    for (const item of after) {
      if (!(item === 32 || item === 10 || item === 13 || item === 9)) break;
      count++;
    }
    if (count > 0) {
      const rest = stripPrefix(cut(after, count), "is");
      if (rest !== null && rest.length > 0 && holdsFor(rest[0], byte => byte === 32 || byte === 10 || byte === 13 || byte === 9)) {
        const before = trimUnicodeWhitespaceEnd(cut(desc, 0, pos));
        return trimUnicodeWhitespaceEnd(stripSuffix(before, ".") ?? before);
      }
    }
    from = pos + 7;
  }
  return desc;
}

/**
 * Formats the comment `doc` of `file`. Returns `null` if it should stay as it is. `availableWidth` is the line width
 * minus the comment's indentation.
 */
export function formatJsdocComment(
  doc: JSDoc,
  file: File,
  options: JsdocOptions,
  formatOptions: Pinned<FormatOptions>,
  availableWidth: usize,
  stack: Pinned<Stack>,
): FormattedJsdoc | null {
  "use inline";
  return new JsdocFormatter(
    options,
    formatOptions,
    /* wrapWidth */ Math.max(availableWidth - LINE_PREFIX_LEN, 0),
    /* contentLines */ LineBuffer.new(),
    stack,
  ).format(doc, file);
}
