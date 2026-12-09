"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripSuffix } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { lastPositionFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimLeft, trimRight } from "../bun-alloc/index.ts";
import { jsArrayIndex } from "../bun-core/fmt.ts";
import { contains, containsChar, indexOf, indexOfAny, indexOfCharUsize, split } from "../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../bun-core/string/immutable/wtf8-text.ts";
import { sortSliceByKey } from "../collections/index-sort.ts";
import { i32AndU32CmpOrd2 } from "../common/answers.ts";
import type { FormatOptions } from "./options.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";

/** The decision made for a file before it's parsed. */
export const enum BeforeParsingKind {
  /** Skip it. The file must not be formatted. */
  LeaveUnchanged,
  /** Parse and format this text. */
  Format,
}
export type BeforeParsing =
  | { readonly kind: BeforeParsingKind.LeaveUnchanged }
  | { readonly kind: BeforeParsingKind.Format; readonly value: Cow<Bytes, Pinned<Buf>> };

/** Applies the pragma options to `text`, which is JavaScript or TypeScript. */
export function beforeParsing(text: Bytes, options: Pinned<FormatOptions>): BeforeParsing {
  "use inline";
  const isWholeFile = (options.rangeStart ?? 0) === 0 && (options.rangeEnd === null || options.rangeEnd >= wtf8LenUtf16(text));
  return beforeParsingCss(text, 0, isWholeFile, options);
}

/**
 * Same as `beforeParsing`, but for CSS, SCSS and Less, where the comment can follow front matter.
 * Mirrors Prettier's `language-css/pragma.js`. `frontMatterLen` is the length of the front
 * matter at the start of `text`, through its closing `---`. `isWholeFile` is true if
 * `rangeStart` and `rangeEnd` cover the whole file. Both are offsets into the text before its line
 * breaks were normalized to `\n`.
 */
export function beforeParsingCss(text: Bytes, frontMatterLen: usize, isWholeFile: boolean, options: Pinned<FormatOptions>): BeforeParsing {
  const at = Math.min(frontMatterLen, text.length);
  const frontMatter = cut(text, 0, at);
  const content = cut(text, at);
  if ((options.requirePragma && !hasPragma(content)) || (options.checkIgnorePragma && hasIgnorePragma(content))) {
    return { kind: BeforeParsingKind.LeaveUnchanged };
  }
  // Range formatting never inserts the pragma.
  if (options.insertPragma && !options.requirePragma && isWholeFile && !hasPragma(content)) {
    const out = pinned(new Buf(text.length + 32));
    if (frontMatter.length !== 0) {
      out.add(frontMatter);
      out.addShort(0xa0an, 2);
    }
    insertPragma(content, out);
    return { kind: BeforeParsingKind.Format, value: { kind: CowKind.Owned, value: out } };
  }
  return { kind: BeforeParsingKind.Format, value: { kind: CowKind.Borrowed, value: text } };
}

/** True if `text`'s first comment has `@format` or `@prettier`. */
export function hasPragma(text: Bytes): boolean {
  "use inline";
  return hasAnyPragma(text, [letters("format"), letters("prettier")]);
}

/** True if `text`'s first comment has `@noformat` or `@noprettier`. */
export function hasIgnorePragma(text: Bytes): boolean {
  "use inline";
  return hasAnyPragma(text, [letters("noformat"), letters("noprettier")]);
}

function hasAnyPragma(text: Bytes, names: [Bytes, Bytes]): boolean {
  const parts = Parts.of(text);
  // Fast path: nearly every file returns here.
  if (!containsChar(parts.docBlock, ch("@"))) return false;
  const docBlock = DocBlock.parse(parts.docBlock);
  return docBlock.pragmas.all().some(([name]) => {
    const wanted = name.bytes();
    return isSame(wanted, names[0]) || isSame(wanted, names[1]);
  });
}

/**
 * Prettier's `insertPragma`. Appends `text` to `out` with `@format` in its first comment, adding
 * the comment if there isn't one.
 */
export function insertPragma(text: Bytes, out: Pinned<Buf>): void {
  const parts = Parts.of(text);
  const docBlock = DocBlock.parse(parts.docBlock);
  // Prettier normalizes every line break to `\n` and restores the file's style when it prints.
  // The inserted lines use the file's own line break so that line-ending detection still gets the
  // same answer.
  const at = indexOfCharUsize(text, 13);
  let lineBreak: Bytes;
  done: {
    if (at !== null) {
      const at2 = at + 1;
      if (at2 < text.length && text[at2] === 10) {
        lineBreak = letters("\r\n");
        break done;
      }
    }
    if (at !== null) lineBreak = letters("\r");
    else lineBreak = letters("\n");
  }
  out.add(parts.byteOrderMark);
  if (parts.shebang.length !== 0) {
    out.add(parts.shebang);
    out.add(lineBreak);
  }
  const iterator = split(docBlock.printWithFormatPragma().bytes(), letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i > 0) out.add(lineBreak);
    out.add(line);
  }
  const rest = parts.rest;
  if (lineBreak.length === 1 && lineBreak[0] === 13 && rest.length >= 1 && rest[0] === 10) {
    // This `\r` and the `\n` after it would merge into one line break.
    out.push(10);
  } else if (rest.length >= 1 && (rest[0] === 10 || rest[0] === 13)) {
    out.add(lineBreak);
  } else {
    const buffer = pinned(concat(lineBreak, lineBreak));
    out.add(buffer.bytes());
  }
  out.add(parts.rest);
}

/**
 * A file split into parts. Together they cover everything except the whitespace before the first
 * comment and the line break after the shebang.
 */
class Parts implements Value {
  constructor(
    readonly byteOrderMark: Bytes,
    /** `#!/usr/bin/env bun`, without its line break */
    readonly shebang: Bytes,
    /** The file's leading comment, or empty. */
    readonly docBlock: Bytes,
    /** Everything after the comment, or after the shebang if there's no comment. */
    readonly rest: Bytes,
  ) {}

  /** Prettier's `parseDocBlock`, `extract` and `strip`. */
  static of(text: Bytes): Parts {
    const rest = stripPrefix(text, "\xef\xbb\xbf");
    let byteOrderMark: Bytes;
    let text2: Bytes;
    if (rest !== null) {
      byteOrderMark = cut(text, 0, 3);
      text2 = rest;
    } else {
      byteOrderMark = cut(text, 0, 0);
      text2 = text;
    }
    const starts = startsWithText(text2, "#!");
    const end = indexOfAny(text2, letters("\n\r"));
    let shebang: Bytes;
    let text3: Bytes;
    if (!starts) {
      shebang = cut(text2, 0, 0);
      text3 = text2;
    } else if (starts && end === null) {
      shebang = text2;
      text3 = cut(text2, text2.length);
    } else {
      if (!(starts && end !== null)) unreachable();
      const after = startsWithText(cut(text2, end), "\r\n") ? end + 2 : end + 1;
      shebang = cut(text2, 0, end);
      text3 = cut(text2, after);
    }
    const len = docBlockLen(trimJsWhitespaceStart(text3));
    if (len !== null) {
      const all = trimJsWhitespaceStart(text3);
      const docBlock = cut(all, 0, len);
      const rest = cut(all, len);
      return new Parts(byteOrderMark, shebang, docBlock, rest);
    }
    return new Parts(byteOrderMark, shebang, /* docBlock */ cut(text3, 0, 0), /* rest */ text3);
  }
}

/**
 * Length of the comment at the start of `text`: `/^\/\*\*?(.|\r?\n)*?\*\//`.
 *
 * For `/** /` the expression only stops at the next comment's `* /`, so it treats the code in
 * between as part of the comment, and `insertPragma` then deletes that code. This port doesn't
 * copy that.
 */
function docBlockLen(text: Bytes): usize | null {
  const content = stripPrefix(text, "/*");
  if (content === null) return null;
  const len = indexOf(content, letters("*/"));
  if (len === null) return null;
  // `.` doesn't match U+2028 or U+2029.
  let rest = cut(content, 0, len);
  for (;;) {
    const at = indexOf(rest, letters("\xe2\x80"));
    if (at === null) break;
    const at2 = at + 2;
    if (at2 < rest.length && (rest[at2] === 168 || rest[at2] === 169)) return null;
    rest = cut(rest, at + 2);
  }
  return len + 4;
}

/** The result of `jest-docblock`'s `parseWithComments`. */
class DocBlock implements Value {
  constructor(
    /**
     * The name and value of each `@name value`, in `Object.keys` order. Repeats of a name come
     * right after its first occurrence.
     */
    readonly pragmas: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>,
    /** All other lines. */
    readonly comments: Pinned<Buf>,
  ) {}

  /** `comment` is `/* .. * /` or empty. */
  static parse(comment: Bytes): DocBlock {
    // `/^\/\*\*?/` and `/\*\/$/`
    const content = stripPrefix(comment, "/**") ?? stripPrefix(comment, "/*") ?? comment;
    const content2 = stripSuffix(content, "*/") ?? content;
    // Strip each line's leading `*`: `/(\r?\n|^) *\* ?/g`. Line breaks become `\n`.
    let text: Pinned<Buf> = new Buf(content2.length);
    let rest = content2;
    for (;;) {
      const afterSpaces = trimLeft(rest, letters(" "));
      const afterStar = stripPrefix(afterSpaces, "*");
      if (afterStar !== null) rest = stripPrefix(afterStar, " ") ?? afterStar;
      const end = indexOfAny(rest, letters("\n\r"));
      if (end === null) {
        text.add(rest);
        break;
      }
      text.add(cut(rest, 0, end));
      text.push(10);
      rest = cut(rest, startsWithText(cut(rest, end), "\r\n") ? end + 2 : end + 1);
    }
    for (;;) {
      const joined = joinContinuationLines(text.bytes());
      if (joined === null) break;
      text = joined;
    }
    const text2 = trimJsWhitespaceEnd(trimLeft(text.bytes(), letters("\n")));
    const pragmas = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    const comments = pinned(new Buf());
    const iterator = split(text2, letters("\n"));
    let count = 0;
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      const i = count++;
      const property = Property.fromLine(line);
      if (property === null) {
        if (i > 0) comments.push(10);
        comments.add(line);
        continue;
      }
      const entry = pinned(Buf.of(property.name));
      const entry2 = pinned(Buf.of(property.valueWithoutLineComment()));
      const all = pragmas.all();
      const last = lastPositionFrom(0, all.length, i2 => {
        const name = all[i2][0];
        return isSame(name.bytes(), property.name);
      });
      if (last !== null) pragmas.insert(last + 1, [entry, entry2]);
      else pragmas.push([entry, entry2]);
    }
    sortSliceByKey(
      pragmas.all(),
      ([name]: [Pinned<Buf>, Pinned<Buf>]): [i32, u32] => {
        const arrayIndex = jsArrayIndex(name.bytes());
        return arrayIndex !== null ? [0, arrayIndex] : [1, 0];
      },
      i32AndU32CmpOrd2,
    );
    const comments2 = pinned(Buf.of(trimJsWhitespaceEnd(trimLeft(comments.bytes(), letters("\n")))));
    return new DocBlock(pragmas, comments2);
  }

  /** `jest-docblock`'s `print`, with `{ format: "", ...pragmas }` and `comments.trimStart()`. */
  printWithFormatPragma(): Buf {
    const comments = trimJsWhitespaceStart(this.comments.bytes());
    const all = this.pragmas.all();
    let count = 0;
    for (const [name] of all) {
      if (jsArrayIndex(name.bytes()) === null) break;
      count++;
    }
    const before: Lasting<[Pinned<Buf>, Pinned<Buf>][]> = subarray(this.pragmas.room, 0, count);
    const after = subarray(this.pragmas.room, count, this.pragmas.length);
    const added: [[Pinned<Buf>, Pinned<Buf>]] = [[pinned(Buf.ofText("format")), pinned(new Buf())]];
    const format: Lasting<[Pinned<Buf>, Pinned<Buf>][]> = after.some(([name]) => {
      return isText(name.bytes(), "format");
    })
      ? []
      : [added[0]];
    if (comments.length === 0 && this.pragmas.length + format.length === 1) {
      const out = pinned(Buf.ofText("/** "));
      for (const [name, value] of before) {
        // `` `@${key} ${value}`.trim() ``
        out.push(ch("@"));
        out.add(name.bytes());
        if (trimJsWhitespaceEnd(value.bytes()).length !== 0) {
          out.push(ch(" "));
          out.add(trimJsWhitespaceEnd(value.bytes()));
        }
      }
      for (const [name, value] of format) {
        out.push(ch("@"));
        out.add(name.bytes());
        if (trimJsWhitespaceEnd(value.bytes()).length !== 0) {
          out.push(ch(" "));
          out.add(trimJsWhitespaceEnd(value.bytes()));
        }
      }
      for (const item of after) {
        const name = item[0];
        if (!isText(name.bytes(), "format")) continue;
        const [name2, value] = item;
        out.push(ch("@"));
        out.add(name2.bytes());
        if (trimJsWhitespaceEnd(value.bytes()).length !== 0) {
          out.push(ch(" "));
          out.add(trimJsWhitespaceEnd(value.bytes()));
        }
      }
      for (const item of after) {
        const name = item[0];
        if (!!isText(name.bytes(), "format")) continue;
        const [name2, value] = item;
        out.push(ch("@"));
        out.add(name2.bytes());
        if (trimJsWhitespaceEnd(value.bytes()).length !== 0) {
          out.push(ch(" "));
          out.add(trimJsWhitespaceEnd(value.bytes()));
        }
      }
      out.addShort(0x2f2a20n, 3);
      return out.moved();
    }
    const out = pinned(Buf.ofText("/**\n"));
    if (comments.length !== 0) {
      const iterator = split(comments, letters("\n"));
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        out.addShort(0x202a20n, 3);
        out.add(line);
        out.push(10);
      }
      out.addShort(0xa2a20n, 3);
    }
    const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
    for (const item of before) vec.push(item);
    for (const item of format) vec.push(item);
    for (const item of after) {
      const name = item[0];
      if (!isText(name.bytes(), "format")) continue;
      vec.push(item);
    }
    for (const item of after) {
      const name = item[0];
      if (!!isText(name.bytes(), "format")) continue;
      vec.push(item);
    }
    for (const pragma of vec.all()) {
      out.addShort(0x202a20n, 3);
      const [name, value] = pragma;
      out.push(ch("@"));
      out.add(name.bytes());
      if (trimJsWhitespaceEnd(value.bytes()).length !== 0) {
        out.push(ch(" "));
        out.add(trimJsWhitespaceEnd(value.bytes()));
      }
      out.push(10);
    }
    out.addShort(0x2f2a20n, 3);
    return out.moved();
  }
}

/** A line that starts with `@name`: `/(?:^|\r?\n) *@(\S+) *([^\n\r]*)/`. */
class Property implements Value {
  constructor(
    readonly name: Bytes,
    readonly value: Bytes,
  ) {}

  static fromLine(line: Bytes): Property | null {
    const afterAt = stripPrefix(trimLeft(line, letters(" ")), "@");
    if (afterAt === null) return null;
    let nameLen: usize = 0;
    while (nameLen < afterAt.length && jsWhitespaceLen(cut(afterAt, nameLen)) === 0) nameLen++;
    const name = cut(afterAt, 0, nameLen);
    const rest = cut(afterAt, nameLen);
    return name.length !== 0 ? new Property(name, trimLeft(rest, letters(" "))) : null;
  }

  /** The value with `// ..` stripped: `/(^|\s+)\/\/([^\n\r]*)/g`. */
  valueWithoutLineComment(): Bytes {
    const value = this.value;
    let from: usize = 0;
    for (;;) {
      const index = indexOf(cut(value, from), letters("//"));
      if (index === null) break;
      const at = from + index;
      const before = trimJsWhitespaceEnd(cut(value, 0, at));
      if (at === 0 || before.length < at) return before;
      from = at + 1;
    }
    return value;
  }
}

/**
 * One `replaceAll` of
 * `/(?:^|\r?\n) *(@[^\n\r]*?) *\r?\n *(?![^\n\r@]*\/\/[^]*)([^\s@][^\n\r@]+?) *\r?\n/g` with
 * `"\n$1 $2\n"`. It joins a line that continues the value onto the `@name value` line before it.
 * Returns `null` if nothing matches.
 */
function joinContinuationLines(text: Bytes): Pinned<Buf> | null {
  let out: Pinned<Buf> | null = null;
  // `text[..copied]` is already in `out`.
  let copied: usize = 0;
  // A line can start a match only if the previous match didn't consume the line break before it.
  let lineStart: usize = 0;
  for (;;) {
    const index = indexOfCharUsize(cut(text, lineStart), 10);
    if (index === null) break;
    const firstEnd = lineStart + index;
    const f = (): [Bytes, Bytes, usize] | null => {
      const first = cut(text, lineStart, firstEnd);
      const firstTrimRight = trimRight(trimLeft(first, letters(" ")), letters(" "));
      if (!startsWithText(firstTrimRight, "@")) return null;
      const secondStart = firstEnd + 1;
      const index = indexOfCharUsize(cut(text, secondStart), 10);
      if (index === null) return null;
      const secondEnd = secondStart + index;
      const second = cut(text, secondStart, secondEnd);
      const second2 = trimLeft(second, letters(" "));
      if (second2.length < 2 || jsWhitespaceLen(second2) !== 0 || containsChar(second2, ch("@")) || contains(second2, letters("//")))
        return null;
      // The lazy `+?` matches at least one character, even a space.
      const second3 = cut(second2, 0, Math.max(trimRight(second2, letters(" ")).length, 2));
      return [firstTrimRight, second3, secondEnd + 1];
    };
    const matched = f();
    if (matched !== null) {
      const [first, second, end] = matched;
      if (out === null) out = new Buf(text.length);
      // The line break before the first line is part of the match.
      out.add(cut(text, copied, Math.max(Math.max(lineStart - 1, 0), copied)));
      out.push(10);
      out.add(first);
      out.push(ch(" "));
      out.add(second);
      out.push(10);
      copied = end;
      // The match consumed the line break before `end`, so the line there can't start
      // another match.
      const at = indexOfCharUsize(cut(text, end), 10);
      if (at !== null) lineStart = end + at + 1;
      else break;
    } else {
      lineStart = firstEnd + 1;
    }
    if (lineStart >= text.length) break;
  }
  if (out === null) return null;
  out.add(cut(text, copied));
  return out;
}

// From src/format/pragma.rs:
// This is a port of `language-js/pragma.js` and the `jest-docblock` functions it calls, which are
// built from regular expressions. Each function here quotes the expression it implements.
