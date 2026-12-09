"use on demand";
"use among threads";
import { Buf, oneByte, orderOfBytes, stripPrefixBytes, stripSuffix, stripSuffixBytes } from "../../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isSame, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../../rust/core.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, int, letters } from "dough";
import {
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  lastIndexOf,
  split,
} from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespace, trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { mergeSortSliceBy, mergeSortSliceBy2 } from "../../../collections/index-sort.ts";
import { LineBuffer } from "./line-buffer.ts";
import { trimEndMatches } from "./text.ts";
import { QuoteStyle } from "../../options.ts";
import type { JSDocTag } from "../../../lint/ast/jsdoc.ts";

class ImportInfo implements Value {
  constructor(
    public defaultImport: Pinned<Buf> | null,
    readonly namedImports: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly modulePath: Inline<Pinned<Buf>>,
  ) {}

  moved(): ImportInfo {
    return new ImportInfo(this.defaultImport, this.namedImports.moved(), this.modulePath.moved());
  }

  become(this: Pinned<ImportInfo>, other: ImportInfo): void {
    this.defaultImport = other.defaultImport;
    this.namedImports.become(other.namedImports);
    this.modulePath.become(other.modulePath);
  }
}

/** `Default, {Named1, Named2} from "module"` */
function parseImportTag(commentText: Bytes): Pinned<ImportInfo> | null {
  const hasLastLineBreak = endsWithText(commentText, "\n");
  const count = commentText.length === 0 ? 0 : immutableCountChar(commentText, 10) + bitOf(!hasLastLineBreak);
  const iterator = split(commentText, letters("\n"));
  const result = pinned(new Buf());
  let count2 = 0;
  let count3 = 0;
  let count4 = 0;
  while (count4 < count) {
    const line = iterator.iteratorNext();
    if (line === null) break;
    count4++;
    const i = count3++;
    const x = i + 1 < count || hasLastLineBreak;
    const i2 = count2++;
    const part = trimUnicodeWhitespace(x ? (stripSuffix(line, "\r") ?? line) : line);
    if (i2 > 0) result.push(ch(" "));
    result.add(part);
  }
  const text = trimUnicodeWhitespace(result.bytes());
  const fromIndex = lastIndexOf(text, letters(" from "));
  if (fromIndex === null) return null;
  const specifier = trimUnicodeWhitespace(cut(text, 0, fromIndex));
  const modulePart = trimUnicodeWhitespace(cut(text, fromIndex + 6));
  if (modulePart.length === 0) return null;
  const byte = modulePart[0];
  const quote = byte === 34 || byte === 39 ? modulePart[0] : null;
  if (quote === null) return null;
  const rest = stripPrefixBytes(modulePart, oneByte(quote));
  if (rest === null) return null;
  const modulePath = stripSuffixBytes(rest, oneByte(quote));
  if (modulePath === null) return null;
  if (modulePath.length === 0) return null;
  const braceStart = indexOfCharUsize(specifier, ch("{"));
  let defaultImport: Pinned<Buf> | null;
  let namedImports: Pinned<Vec<Pinned<Buf>>>;
  if (braceStart !== null) {
    const braceEnd = immutableLastIndexOfChar(specifier, ch("}"));
    if (braceEnd === null) return null;
    const defaultPart = trimUnicodeWhitespace(trimEndMatches(trimUnicodeWhitespace(cut(specifier, 0, braceStart)), c => c === ch(",")));
    const from = braceStart + 1;
    if (!(from <= braceEnd && braceEnd <= specifier.length)) return null;
    const namedPart = cut(specifier, from, braceEnd);
    const iterator = split(namedPart, letters(","));
    const named = pinned(new Vec<Pinned<Buf>>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      let rest = next;
      const next2 = (): Bytes | null => {
        rest = trimUnicodeWhitespaceStart(rest);
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        let found: usize | null = null;
        for (let item = refFrom; item < end; item++) {
          if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
            found = item;
            break;
          }
        }
        const len = found ?? rest.length;
        const word = cut(rest, 0, len);
        const after = cut(rest, len);
        rest = after;
        return word.length !== 0 ? word : null;
      };
      const buf = pinned(new Buf());
      let count = 0;
      for (let index = next2(); index !== null; index = next2()) {
        const i = count++;
        if (i > 0) buf.push(ch(" "));
        buf.add(index);
      }
      if (buf.length === 0) continue;
      named.push(buf);
    }
    defaultImport = defaultPart.length !== 0 ? Buf.of(defaultPart) : null;
    namedImports = named;
  } else {
    let rest = specifier;
    const next = (): Bytes | null => {
      rest = trimUnicodeWhitespaceStart(rest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest.length;
      const word = cut(rest, 0, len);
      const after = cut(rest, len);
      rest = after;
      return word.length !== 0 ? word : null;
    };
    const buf = pinned(new Buf());
    let count = 0;
    for (let index = next(); index !== null; index = next()) {
      const i = count++;
      if (i > 0) buf.push(ch(" "));
      buf.add(index);
    }
    defaultImport = buf;
    namedImports = new Vec<Pinned<Buf>>();
  }
  return new ImportInfo(defaultImport, namedImports.moved(), Buf.of(modulePath));
}

function cmpAsciiCaseInsensitive(a: Bytes, b: Bytes): int {
  const common = Math.min(a.length, b.length);
  const text = cut(a, 0, common);
  const all = pinned(new Buf());
  all.reserve(text.length);
  for (const item of text) all.push(lower(item));
  const text2 = cut(b, 0, common);
  const buf = pinned(new Buf());
  buf.reserve(text2.length);
  for (const item of text2) buf.push(lower(item));
  const order = orderOfBytes(all.bytes(), buf.bytes());
  return order !== 0 ? order : orderOf(a.length, b.length);
}

/** Returns a specifier's sort key: the `B1` of `B as B1`. */
function importSpecifierSortKey(specifier: Bytes): Bytes {
  const index = indexOf(specifier, letters(" as "));
  if (index !== null) return trimUnicodeWhitespace(cut(specifier, index + 4));
  return trimUnicodeWhitespace(specifier);
}

function mergeAndSortImports(imports: Pinned<Records<ImportInfo>>): Records<ImportInfo> {
  const groups = pinned(new Records<ImportInfo>());
  for (const import2 of imports.all()) {
    const existing = groups.all().find(item => isSame(item.modulePath.bytes(), import2.modulePath.bytes())) ?? null;
    if (existing === null) {
      groups.push(import2);
      continue;
    }
    if (import2.defaultImport !== null) existing.defaultImport = import2.defaultImport;
    for (const named of import2.namedImports.all()) {
      const key = importSpecifierSortKey(named.bytes());
      if (
        !existing.namedImports.all().some(x => {
          return isSame(importSpecifierSortKey(x.bytes()), key);
        })
      ) {
        existing.namedImports.push(named);
      }
    }
  }
  for (const group of groups.all()) {
    mergeSortSliceBy<Pinned<Buf>>(group.namedImports.all(), (a, b) =>
      cmpAsciiCaseInsensitive(importSpecifierSortKey(a.bytes()), importSpecifierSortKey(b.bytes())),
    );
  }
  // Packages come before relative paths.
  mergeSortSliceBy2(groups.all(), (a: Pinned<ImportInfo>, b: Pinned<ImportInfo>): int => {
    const starts = startsWithText(a.modulePath.bytes(), ".");
    const startsWithText2 = startsWithText(b.modulePath.bytes(), ".");
    const order = bitOf(starts) - bitOf(startsWithText2);
    return order !== 0 ? order : cmpAsciiCaseInsensitive(a.modulePath.bytes(), b.modulePath.bytes());
  });
  return groups.moved();
}

function formatImportLines(import_: Pinned<ImportInfo>, quote: u8, contentLines: Pinned<LineBuffer>): void {
  if (import_.defaultImport === null && import_.namedImports.length === 0) return;
  const out = contentLines.beginLine();
  out.addShort(0x2074726f706d6940n, 8);
  const default_ = import_.defaultImport;
  if (default_ !== null) {
    out.add(default_.bytes());
    if (import_.namedImports.length !== 0) out.addShort(0x202cn, 2);
  }
  if (import_.namedImports.length !== 0) {
    if (import_.namedImports.length === 1) {
      const only = import_.namedImports.room[0];
      out.push(ch("{"));
      out.add(only.bytes());
      out.push(ch("}"));
    } else {
      const namedImports = import_.namedImports.all();
      out.push(ch("{"));
      for (let index = 0; index < namedImports.length; index++) {
        const named = namedImports[index];
        out.addShort(0x20200an, 3);
        out.add(named.bytes());
        if (index + 1 < namedImports.length) out.push(ch(","));
      }
      out.addShort(0x7d0an, 2);
    }
  }
  out.addShort(0x206d6f726620n, 6);
  out.push(quote);
  out.add(import_.modulePath.bytes());
  out.push(quote);
}

/** Returns the lines for all the `@import` tags in `tags` that can be parsed, plus their indices in `tags`. */
export function processImportTags(
  tags: Lasting<[Pinned<JSDocTag>, Bytes][]>,
  quoteStyle: QuoteStyle,
): [Pinned<LineBuffer>, Pinned<Vec<usize>>] {
  const imports = pinned(new Records<ImportInfo>());
  const parsedIndices = pinned(new Vec<usize>(64));
  for (let index = 0; index < tags.length; index++) {
    const [tag, kind] = tags[index];
    if (isText(kind, "import")) {
      const info = parseImportTag(tag.comment().parsed().bytes());
      if (info !== null) {
        imports.push(info);
        parsedIndices.push(index);
      }
    }
  }
  const lines = pinned(LineBuffer.new());
  for (const item of mergeAndSortImports(imports).all()) {
    formatImportLines(item, quoteStyle === QuoteStyle.Single ? ch("'") : ch('"'), lines);
  }
  return [lines, parsedIndices];
}
