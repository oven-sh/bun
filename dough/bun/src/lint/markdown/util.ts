"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, startsWithText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { indexOf, indexOfAny } from "../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../bun-core/string/immutable/wtf8-text.ts";
import { OfBuf } from "../../common/manuals.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { identifierOf } from "../../format/markdown/index.ts";
import { objectHas, objectStr, objectStrings } from "../options.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import type { Meta } from "../rule.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../sema/json.ts";

/** `illegalShorthandTailPattern` */
export const ILLEGAL_SHORTHAND_TAIL: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () => pinned(Regex.literal("/\\]\\[\\s+\\]$/u")));

/** `value.replace(htmlCommentPattern, "").trim().length === 0` */
export function isOnlyComments(value: Bytes): boolean {
  let from: usize = 0;
  let from2: usize = 0;
  const next = (): [usize, usize] | null => {
    const x = from2;
    if (from2 > value.length) return null;
    const index = indexOf(cut(value, from2), letters("<!--"));
    if (index === null) return null;
    const start = x + index;
    const x2 = start + 4;
    const from3 = start + 4;
    if (from3 > value.length) return null;
    const indexOf2 = indexOf(cut(value, from3), letters("-->"));
    if (indexOf2 === null) return null;
    const end = x2 + indexOf2 + 3;
    from2 = end;
    return [start, end];
  };
  for (let i = next(); i !== null; i = next()) {
    const [start, end] = i;
    if (!isAllJsWhitespace(cut(value, from, start))) return false;
    from = end;
  }
  return isAllJsWhitespace(cut(value, from));
}

/**
 * `stripHtmlComments(value)`: replaces every UTF-16 code unit of a comment with a space, except line breaks. So UTF-16
 * indices into the result are also valid in `value`, but byte offsets aren't.
 */
export function stripHtmlComments(value: Bytes): Cow<Bytes, Pinned<Buf>> {
  const stripped = pinned(new Buf());
  let from: usize = 0;
  let from2: usize = 0;
  const next = (): [usize, usize] | null => {
    const x = from2;
    if (from2 > value.length) return null;
    const index = indexOf(cut(value, from2), letters("<!--"));
    if (index === null) return null;
    const start = x + index;
    const x2 = start + 4;
    const from3 = start + 4;
    if (from3 > value.length) return null;
    const indexOf2 = indexOf(cut(value, from3), letters("-->"));
    if (indexOf2 === null) return null;
    const end = x2 + indexOf2 + 3;
    from2 = end;
    return [start, end];
  };
  for (let i = next(); i !== null; i = next()) {
    const [start, end] = i;
    stripped.reserve(value.length);
    stripped.add(cut(value, from, start));
    pushAsSpaces(cut(value, start, end), true, stripped);
    from = end;
  }
  if (from === 0) return { kind: CowKind.Borrowed, value };
  stripped.add(cut(value, from));
  return { kind: CowKind.Owned, value: stripped };
}

/** The offsets of a tag and of its name. */
export class Tag implements Value {
  constructor(
    readonly start: usize,
    readonly name: [usize, usize],
    readonly end: usize,
  ) {}
}

/**
 * The length of the prefix of `text` that matches `[a-z0-9]+(?:-[a-z0-9]+)*`. With the flags `i` and `u`, U+017F
 * matches `s` and U+212A matches `k`.
 */
export function tagNameLen(text: Bytes): usize {
  const from = 0 as usize;
  let x: usize;
  block: {
    let at: usize = from;
    for (;;) {
      const bytes: Bytes = at <= text.length ? cut(text, at) : NOTHING;
      let part: usize;
      if (
        bytes.length >= 1 &&
        ((bytes[0] >= ch("a") && bytes[0] <= ch("z")) ||
          (bytes[0] >= ch("A") && bytes[0] <= ch("Z")) ||
          (bytes[0] >= ch("0") && bytes[0] <= ch("9")))
      ) {
        part = 1;
      } else if (bytes.length >= 2 && bytes[0] === 197 && bytes[1] === 191) {
        part = 2;
      } else if (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 132 && bytes[2] === 170) {
        part = 3;
      } else {
        x = at - from;
        break block;
      }
      at += part;
    }
  }
  let len: usize = x;
  while (len > 0) {
    const at = len;
    if (!(at < text.length && text[at] === ch("-"))) break;
    const from2 = len + 1;
    let part: usize;
    block2: {
      let at: usize = from2;
      for (;;) {
        const bytes: Bytes = at <= text.length ? cut(text, at) : NOTHING;
        let x: usize;
        if (
          bytes.length >= 1 &&
          ((bytes[0] >= ch("a") && bytes[0] <= ch("z")) ||
            (bytes[0] >= ch("A") && bytes[0] <= ch("Z")) ||
            (bytes[0] >= ch("0") && bytes[0] <= ch("9")))
        ) {
          x = 1;
        } else if (bytes.length >= 2 && bytes[0] === 197 && bytes[1] === 191) {
          x = 2;
        } else if (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 132 && bytes[2] === 170) {
          x = 3;
        } else {
          part = at - from2;
          break block2;
        }
        at += x;
      }
    }
    if (part === 0) break;
    len += 1 + part;
  }
  return len;
}

/** The start and end of the first `</h{depth}>` in `html` at or after `from`. Whitespace is allowed before the `>`. */
export function closingHeadingTag(html: Bytes, from: usize, depth: u8): [usize, usize] | null {
  for (;;) {
    if (from > html.length) return null;
    const index = indexOf(cut(html, from), letters("</"));
    if (index === null) return null;
    const start = from + index;
    from = start + 2;
    const x2 = cut(html, from);
    if (x2.length >= 2 && (x2[0] === ch("h") || x2[0] === ch("H"))) {
      const digit = x2[1];
      const rest = cut(x2, 2);
      if (digit === depth) {
        const restTrimJsWhitespaceStart = trimJsWhitespaceStart(rest);
        if (restTrimJsWhitespaceStart.length >= 1 && restTrimJsWhitespaceStart[0] === ch(">")) {
          const blanks = rest.length - trimJsWhitespaceStart(rest).length;
          return [start, from + 2 + blanks + 1];
        }
      }
    }
  }
}

/** An `h1` to `h6` element in HTML. */
export class HtmlHeading implements Value {
  constructor(
    readonly start: usize,
    readonly end: usize,
    /** The content between the tags. */
    readonly children: [usize, usize],
  ) {}
}

/** Appends one space for each UTF-16 code unit of `text`. */
export function pushAsSpaces(text: Bytes, keepsLineBreaks: boolean, out: Pinned<Buf>): void {
  let iterator = wtf8Codepoints(text);
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const c = result[1];
    if ((c === 10 || c === 13) && keepsLineBreaks) out.push(c & 255);
    else if (c >= 0x10000) out.addShort(0x2020n, 2);
    else out.push(ch(" "));
  }
}

/** `pattern === "" ? null : new RegExp(pattern, flags)` */
export function patternOption(rule: Pinned<Meta>, pattern: string, flags: string): Pinned<Regex> | null {
  if (pattern === "") return null;
  try {
    return pinned(Regex.new(pattern, flags));
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    throw new ThrownVecU8(
      Buf.ofText(
        `SyntaxError: Error while loading rule 'markdown/${rule.name}': Invalid regular expression: /${pattern}/${flags}: ${e.error.getReason()}`,
      ),
    );
  }
}

/** The default of the `frontmatterTitle` option. */
const FRONT_MATTER_TITLE: string = "^(?!\\s*['\"]title[:=]['\"])\\s*\\{?\\s*['\"]?title['\"]?\\s*[:=]";

/** `frontmatterTitle === "" ? null : new RegExp(frontmatterTitle, "iu")` */
export function frontMatterTitle(rule: Pinned<Meta>, options: Lasting<[Pinned<Buf>, Json][]>): Pinned<Regex> | null {
  "use inline";
  const pattern = objectStr(options, "frontmatterTitle") ?? FRONT_MATTER_TITLE;
  return patternOption(rule, pattern, "iu");
}

/** `frontmatterHasTitle(value, pattern)` */
export function frontMatterHasTitle(value: Bytes, pattern: Pinned<Regex> | null): boolean {
  if (pattern === null) return false;
  let rest: Bytes | null = value;
  const next = (): Bytes | null => {
    const text = rest;
    if (text === null) return null;
    const at = indexOfAny(text, letters("\r\n"));
    if (at === null) {
      rest = null;
      return text;
    }
    const len = 1 + bitOf(startsWithText(cut(text, at), "\r\n"));
    rest = cut(text, at + len);
    return cut(text, 0, at);
  };
  let found: boolean = false;
  for (let item = next(); item !== null; item = next()) {
    if (pattern.test(item)) {
      found = true;
      break;
    }
  }
  return found;
}

/** `new Set(options[key].map(identifier => normalizeIdentifier(identifier).toLowerCase()))` */
export function identifiers(
  options: Lasting<[Pinned<Buf>, Json][]>,
  key: string,
  default_: Lasting<string[]>,
): HashSet<Pinned<Buf>, typeof OfBuf> {
  if (objectHas(options, key)) {
    const all = objectStrings(options, key).all();
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (const item of all) {
      const value = pinned(identifierOf(bytesNear(item)));
      set.insert(value);
    }
    return set.moved();
  }
  const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const item of default_) {
    const value = pinned(identifierOf(bytesNear(item)));
    set.insert(value);
  }
  return set.moved();
}
