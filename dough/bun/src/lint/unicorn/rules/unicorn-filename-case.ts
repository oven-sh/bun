"use on demand";
"use among threads";
import { Buf, charIn, chars, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isAsciiDigit, isAsciiLower, isAsciiUpper, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { allFrom, anyFrom } from "../../../../rust/lists.ts";
import { inCase, isCharBoundary, toLowercaseChar, toUppercaseChar, withoutLeading, withoutTrailing } from "../../../../rust/texts.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1 } from "dough";
import { immutableLastIndexOfChar, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { isLaterScript } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectObject, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { optionRegex } from "../../oxlint/regex-flags.ts";
import { fileName } from "../../paths.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { splitAtChecked } from "../../../model/core/str.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce a consistent case style for filenames. */
export class FilenameCase implements Value {
  constructor(
    /** The allowed cases, in the message's order. */
    readonly cases: Pinned<Vec<Case>>,
    readonly ignore: Pinned<Vec<Pinned<Regex>>>,
    readonly multipleFileExtensions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "filename-case", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /** Returns the file name and the part of it that must be in one of the cases, or `null` if the file isn't checked. */
  checkedPart(path: Bytes): [Bytes, string] | null {
    const rawFilename = fileName(path);
    if (rawFilename.length === 0 || startsWithText(rawFilename, ".") || this.ignore.all().some(x => x.test(rawFilename))) return null;
    const dot = this.multipleFileExtensions ? indexOfCharUsize(rawFilename, ch(".")) : immutableLastIndexOfChar(rawFilename, ch("."));
    const bytes2 = dot !== null ? (dot <= rawFilename.length ? cut(rawFilename, 0, dot) : null) : null;
    const bytes = bytes2 ?? rawFilename;
    if (!isUtf8(bytes)) return null;
    const filename = latin1(bytes);
    if (eqIgnoreAsciiCase(bytesOf(filename), bytesOf("index"))) return null;
    const utf8Of2 = utf8Of(ch("_"));
    return [rawFilename, withoutTrailing(withoutLeading(filename, utf8Of2), utf8Of2)];
  }

  /** The cases the file name should be in, as the message lists them. `null` if it's already in one. */
  expectedCases(path: Bytes): string | null {
    const checkedPart = this.checkedPart(path);
    if (checkedPart === null) return null;
    const trimmedFilename = checkedPart[1];
    if (this.cases.all().some(x => caseAccepts(x, trimmedFilename))) return null;
    let expected: string = "";
    const cases = this.cases.all();
    for (let i = 0; i < cases.length; i++) {
      const case_ = cases[i];
      expected += separator(i, this.cases.length);
      let found: [Case, string, string] | null = null;
      for (const item of CASES) {
        if (item[0] === case_) {
          found = item;
          break;
        }
      }
      expected += found !== null ? found[2] : "";
    }
    return expected;
  }

  /** The file name converted to each of the cases. */
  help(path: Bytes): string {
    const checkedPart = this.checkedPart(path);
    if (checkedPart === null) return "";
    const [rawFilename, trimmedFilename] = checkedPart;
    const iterator = split(rawFilename, bytesNear(trimmedFilename));
    const surroundingParts = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) surroundingParts.push(next);
    const help = pinned(Buf.ofText("Rename the file to "));
    const cases = this.cases.all();
    for (let i = 0; i < cases.length; i++) {
      const case_ = cases[i];
      help.addText(separator(i, this.cases.length));
      help.push(ch("'"));
      const buf = pinned(new Buf());
      const convert2 = caseConvert(case_, trimmedFilename);
      let isFirst = true;
      for (const surroundingPart of surroundingParts.all()) {
        if (!isFirst) buf.addText(convert2);
        isFirst = false;
        buf.add(surroundingPart);
      }
      help.add(buf.bytes());
      help.push(ch("'"));
    }
    return asUtf8(help.bytes());
  }

  static new(options: Lasting<Json[]>): FilenameCase {
    const options2 = optionsObject(options, 0);
    const cases = pinned(new Vec<Case>());
    for (const item of CASES) {
      const name = objectStr(options2, "case");
      const has2 = objectHas(options2, "cases");
      if (
        !(name !== null
          ? name === item[1]
          : name === null && has2
            ? objectBoolOr(objectObject(options2, "cases"), item[1], false)
            : item[0] === Case.Kebab)
      )
        continue;
      cases.push(item[0]);
    }
    const strings2 = objectStrings(options2, "ignore").all();
    const ignore = pinned(new Vec<Pinned<Regex>>());
    for (const item of strings2) {
      const regex = optionRegex(item);
      if (regex === null) continue;
      ignore.push(regex);
    }
    return new FilenameCase(cases, ignore, objectBoolOr(options2, "multipleFileExtensions", true));
  }

  start(file: File): string | null | undefined {
    "use inline";
    const expected = this.expectedCases(file.path);
    if (!(expected !== null && !isLaterScript(file))) return undefined;
    return expected;
  }

  finish(cx: Pinned<Cx<FilenameCase, string | null>>): void {
    const cases = cx.state;
    if (cases !== null) {
      cx.report(Span.empty(0), FILENAME_CASE)
        .data("cases", cases)
        .helpWith(() => this.help(cx.base.file.path))
        .drop();
    }
  }
}

const FILENAME_CASE: Message = Message.new("", "Filename should be in {{cases}}");

const enum Case {
  Camel,
  Kebab,
  Snake,
  Pascal,
  Lowercase,
  ScreamingSnake,
}

const CASES: Lasting<[Case, string, string][]> = [
  [Case.Camel, "camelCase", "camelCase"],
  [Case.Kebab, "kebabCase", "kebab-case"],
  [Case.Snake, "snakeCase", "snake_case"],
  [Case.Pascal, "pascalCase", "PascalCase"],
  [Case.Lowercase, "lowercase", "lowercase"],
  [Case.ScreamingSnake, "screamingSnakeCase", "SCREAMING_SNAKE_CASE"],
];

/**
 * True if `c` belongs to the letter before it. This isn't Unicode's full definition, only the combining marks that
 * decomposed names have.
 */
function extendsGrapheme(c: u32): boolean {
  if (
    (c >= 0x300 && c <= 879) ||
    (c >= 6832 && c <= 6911) ||
    (c >= 7616 && c <= 7679) ||
    (c >= 8400 && c <= 8447) ||
    (c >= 65024 && c <= 65039) ||
    (c >= 65056 && c <= 65071) ||
    c === 8205
  )
    return true;
  return false;
}

function isCased(grapheme: string): boolean {
  const all = pinned(new Vec<u32>());
  for (let next: usize = 0; next < grapheme.length;) {
    const found = charIn(grapheme, next);
    next = next + found[1];
    for (const item of toUppercaseChar(found[0])) all.push(item);
  }
  const vec = pinned(new Vec<u32>());
  for (let next: usize = 0; next < grapheme.length;) {
    const found = charIn(grapheme, next);
    next = next + found[1];
    for (const item of toLowercaseChar(found[0])) vec.push(item);
  }
  return !isSameList(all.all(), vec.all(), (x, y) => x === y);
}

function isUppercase(grapheme: string): boolean {
  if (grapheme.length === 1) {
    const ascii = grapheme.charCodeAt(0);
    return isAsciiUpper(ascii);
  }
  const all = pinned(new Vec<u32>());
  for (let next: usize = 0; next < grapheme.length;) {
    const found = charIn(grapheme, next);
    next = next + found[1];
    for (const item of toUppercaseChar(found[0])) all.push(item);
  }
  const list = pinned(vecOf(chars(grapheme)));
  return isSameList<u32>(all.all(), list.all(), (x, y) => x === y) && isCased(grapheme);
}

function isLowercase(grapheme: string): boolean {
  if (grapheme.length === 1) {
    const ascii = grapheme.charCodeAt(0);
    return isAsciiLower(ascii);
  }
  const all = pinned(new Vec<u32>());
  for (let next: usize = 0; next < grapheme.length;) {
    const found = charIn(grapheme, next);
    next = next + found[1];
    for (const item of toLowercaseChar(found[0])) all.push(item);
  }
  const list = pinned(vecOf(chars(grapheme)));
  return isSameList<u32>(all.all(), list.all(), (x, y) => x === y) && isCased(grapheme);
}

function unicornFilenameCaseIsDigit(grapheme: string): boolean {
  "use inline";
  return allFrom(0, grapheme.length, i => isAsciiDigit(grapheme.charCodeAt(i)));
}

/** True if `name` is in this case. */
function caseAccepts(self: Case, name: string): boolean {
  "use inline";
  const hasNoCapitals = self === Case.Kebab || self === Case.Snake || self === Case.Lowercase;
  return !(hasNoCapitals && anyFrom(0, name.length, i => isAsciiUpper(name.charCodeAt(i)))) && caseConvert(self, name) === name;
}

/**
 * Converts `name` to this case like the `convert_case` crate. Words end at `_`, `-`, a space, between `a` and `B`,
 * between `A` and `Bc`, and between a capital letter and a digit. A word can be empty.
 */
function caseConvert(self: Case, name: string): string {
  if (self === Case.Lowercase || name === "") return inCase(name, false);
  // The start of each grapheme, plus the end.
  const starts = pinned(new Vec<usize>(512));
  for (let next: usize = 0; next < name.length;) {
    const at = next;
    const found = charIn(name, at);
    next = at + found[1];
    const item = found[0];
    if (!(at === 0 || !extendsGrapheme(item))) continue;
    starts.push(at);
  }
  starts.push(name.length);
  let converted: string = "";
  let isFirst: boolean = true;
  const add = (word: string): void => {
    if (!isFirst) converted += self === Case.Kebab ? "-" : self === Case.Snake || self === Case.ScreamingSnake ? "_" : "";
    if (self === Case.ScreamingSnake) {
      converted += inCase(word, true);
    } else if ((self === Case.Pascal || self === Case.Camel) && ((self as Case) === Case.Pascal || !isFirst)) {
      let rest2: [usize, u32] | null = null;
      for (let next: usize = 0; next < word.length;) {
        const at = next;
        const char = charIn(word, at);
        next = at + char[1];
        const item = char[0];
        if (at !== 0 && !extendsGrapheme(item)) {
          rest2 = [at, item];
          break;
        }
      }
      const [first, rest]: [string, string] = splitAtChecked(word, rest2 !== null ? rest2[0] : word.length) ?? [word, ""];
      converted += inCase(first, true);
      converted += inCase(rest, false);
    } else {
      converted += inCase(word, false);
    }
    isFirst = false;
  };
  let wordStart: usize = 0;
  const end = Math.max(starts.length - 1, 0);
  for (let i = 0; i < end; i++) {
    const at = i + 1;
    if (!(i < starts.length && at < starts.length)) break;
    const start = starts.room[i];
    const startsEnd = starts.room[at];
    if (
      start <= startsEnd &&
      isCharBoundary(name, start) &&
      isCharBoundary(name, startsEnd) &&
      (name.slice(start, startsEnd) === "_" || name.slice(start, startsEnd) === "-" || name.slice(start, startsEnd) === " ")
    ) {
      add(wordStart <= start && isCharBoundary(name, wordStart) && isCharBoundary(name, start) ? name.slice(wordStart, start) : "");
      wordStart = startsEnd;
    } else {
      const f = (i2: usize): string | null => {
        if (i2 >= starts.length) return null;
        const at = i2 + 1;
        if (at >= starts.length) return null;
        const from = starts.room[i2];
        const to = starts.room[at];
        return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
      };
      const grapheme = f(i);
      let holds: boolean = grapheme !== null && isLowercase(grapheme);
      if (holds) {
        const f2 = (i2: usize): string | null => {
          if (i2 >= starts.length) return null;
          const at = i2 + 1;
          if (at >= starts.length) return null;
          const from = starts.room[i2];
          const to = starts.room[at];
          return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
        };
        const it = f2(i + 1);
        holds = it !== null && isUppercase(it);
      }
      let holds2 = holds;
      if (!holds2) {
        const f2 = (i2: usize): string | null => {
          if (i2 >= starts.length) return null;
          const at = i2 + 1;
          if (at >= starts.length) return null;
          const from = starts.room[i2];
          const to = starts.room[at];
          return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
        };
        const grapheme = f2(i);
        let holds: boolean = grapheme !== null && isUppercase(grapheme);
        if (holds) {
          const f3 = (i2: usize): string | null => {
            if (i2 >= starts.length) return null;
            const at = i2 + 1;
            if (at >= starts.length) return null;
            const from = starts.room[i2];
            const to = starts.room[at];
            return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
          };
          const it = f3(i + 1);
          holds = it !== null && isUppercase(it);
        }
        let holds3 = holds;
        if (holds3) {
          const f3 = (i2: usize): string | null => {
            if (i2 >= starts.length) return null;
            const at = i2 + 1;
            if (at >= starts.length) return null;
            const from = starts.room[i2];
            const to = starts.room[at];
            return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
          };
          const it = f3(i + 2);
          holds3 = it !== null && isLowercase(it);
        }
        holds2 = holds3;
      }
      let holds3 = holds2;
      if (!holds3) {
        let holds: boolean = (self as Case) !== Case.ScreamingSnake;
        if (holds) {
          const f2 = (i2: usize): string | null => {
            if (i2 >= starts.length) return null;
            const at = i2 + 1;
            if (at >= starts.length) return null;
            const from = starts.room[i2];
            const to = starts.room[at];
            return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
          };
          const grapheme = f2(i);
          let holds2: boolean = grapheme !== null && isUppercase(grapheme);
          if (holds2) {
            const f3 = (i2: usize): string | null => {
              if (i2 >= starts.length) return null;
              const at = i2 + 1;
              if (at >= starts.length) return null;
              const from = starts.room[i2];
              const to = starts.room[at];
              return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
            };
            const it = f3(i + 1);
            holds2 = it !== null && unicornFilenameCaseIsDigit(it);
          }
          let holds3 = holds2;
          if (!holds3) {
            const f3 = (i2: usize): string | null => {
              if (i2 >= starts.length) return null;
              const at = i2 + 1;
              if (at >= starts.length) return null;
              const from = starts.room[i2];
              const to = starts.room[at];
              return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
            };
            const grapheme = f3(i);
            let holds: boolean = grapheme !== null && unicornFilenameCaseIsDigit(grapheme);
            if (holds) {
              const f4 = (i2: usize): string | null => {
                if (i2 >= starts.length) return null;
                const at = i2 + 1;
                if (at >= starts.length) return null;
                const from = starts.room[i2];
                const to = starts.room[at];
                return from <= to && isCharBoundary(name, from) && isCharBoundary(name, to) ? name.slice(from, to) : null;
              };
              const it = f4(i + 1);
              holds = it !== null && isUppercase(it);
            }
            holds3 = holds;
          }
          holds = holds3;
        }
        holds3 = holds;
      }
      if (holds3) {
        add(
          wordStart <= startsEnd && isCharBoundary(name, wordStart) && isCharBoundary(name, startsEnd)
            ? name.slice(wordStart, startsEnd)
            : "",
        );
        wordStart = startsEnd;
      }
    }
  }
  const to = name.length;
  add(wordStart <= to && isCharBoundary(name, wordStart) && isCharBoundary(name, to) ? name.slice(wordStart, to) : "");
  return converted;
}

/** The separator before element `i` of a list of `len`. */
function separator(i: usize, len: usize): string {
  "use inline";
  if (i === 0) return "";
  if (i + 1 === len) return ", or ";
  return ", ";
}
