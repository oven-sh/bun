"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  endsWith,
  endsWithText,
  isAsciiDigit,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, shownFloat64 } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { type Aim, Ptr, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, letters } from "dough";
import { trim } from "../../bun-alloc/index.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import {
  type SplitIterator,
  contains,
  containsChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  rsplitOnce,
  rsplitOnceChar,
  split,
  splitOnce,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { elementLengthUtf8IntoUtf16 } from "../../bun-core/string/immutable/unicode.ts";
import { sortSlice_UsizeAndU8sAndU8s } from "../../collections/index-sort.ts";
import { boxU8sCmp, strCmpOrd, vecU8CmpOrd } from "../../common/answers.ts";
import { ThrownInvalidOption, ThrownUsizeAndUsize } from "../../common/records.ts";
import { type Bundle, Count, Failure, type Flags, ThrownFormatConformanceFailure, showCursor, writeLine } from "./index.ts";
import {
  ArrowParentheses,
  AttributePosition,
  DebugComments,
  EmbeddedLanguageFormatting,
  Expand,
  Flavor,
  FormatOptions,
  HtmlWhitespaceSensitivity,
  InHtml,
  IndentStyle,
  LineEnding,
  OperatorPosition,
  ProseWrap,
  QuoteProperties,
  QuoteStyle,
  Semicolons,
  SvelteOptions,
  TrailingCommas,
  bracketSpacingDefault,
  indentWidthDefault,
  lineWidthDefault,
} from "../options.ts";
import { BTreeMap, Entry, IntoIter, IntoValues, type Iter, Keys, mapAfter, placeOf } from "../../model/alloc/collections/btree/map.ts";

const JS_JSX_TYPESCRIPT: Bytes = letters(
  "js,jsx,typescript,flow,json,css,less,scss,graphql,yaml,markdown,mdx,handlebars,html,vue,angular,lwc,mjml,misc",
);

const SECTIONS_TABLE: Lasting<Bytes[]> = [letters("options"), letters("input"), letters("output"), NOTHING];

class ToCrOfTally extends Ptr<Count> {
  constructor(private readonly it: Pinned<Tally>) {
    super();
  }

  get(): Count {
    return this.it.cr;
  }

  set(x: Count): void {
    this.it.cr = x;
  }
}

class ToCrlfOfTally extends Ptr<Count> {
  constructor(private readonly it: Pinned<Tally>) {
    super();
  }

  get(): Count {
    return this.it.crlf;
  }

  set(x: Count): void {
    this.it.crlf = x;
  }
}

const PROPOSAL: string = "syntax of a proposal at stage 2 or below, which only Babel parses";
const BABEL_TS: string = "an input that Prettier's `typescript` parser rejects: the snapshot is made with `babel-ts`";

const ONLY_BABEL_TS_REJECTS: string =
  "an input that only `babel-ts` rejects: Prettier's `typescript` parser accepts it, and the output is the same";

const HTML_LIKE_COMMENT: string =
  "`babel` rejects HTML-like comments, but the snapshots of js/comments/html-like and of jsx/jsx-test-suite, made with `acorn`, have them formatted";

const PLUGIN: string = "formatted by a plugin of Prettier";
const CHANGES_A_VALUE: string = "Prettier's output is another value: it drops the blanks at the end of a block scalar (prettier#19764)";

/** Skipped cases and why. A case is skipped if its path contains the text. */
const EXCLUDED: Lasting<[string, string][]> = [
  ["js/arrows-bind", PROPOSAL],
  ["js/async-do-expressions", PROPOSAL],
  ["js/bind-expressions", PROPOSAL],
  ["js/comments-pipeline-own-line", PROPOSAL],
  ["js/discard-binding", PROPOSAL],
  ["js/do/", PROPOSAL],
  ["jsx/do/", PROPOSAL],
  ["js/export-default/export-default-from", PROPOSAL],
  ["js/export-default/escaped", PROPOSAL],
  ["js/module-blocks", PROPOSAL],
  ["valid-module-block-top-level", PROPOSAL],
  ["js/no-semi-babylon-extensions", PROPOSAL],
  ["js/objects/expression.js", PROPOSAL],
  ["js/partial-application", PROPOSAL],
  ["js/pipeline-operator", PROPOSAL],
  ["js/throw_expressions", PROPOSAL],
  ["js/v8_intrinsic", PROPOSAL],
  ["js/babel-plugins/async-do-expressions", PROPOSAL],
  ["js/babel-plugins/discard-binding", PROPOSAL],
  ["js/babel-plugins/do-expressions", PROPOSAL],
  ["js/babel-plugins/export-default-from", PROPOSAL],
  ["js/babel-plugins/function-bind", PROPOSAL],
  ["js/babel-plugins/function-sent", PROPOSAL],
  ["js/babel-plugins/module-blocks", PROPOSAL],
  ["js/babel-plugins/partial-application", PROPOSAL],
  ["js/babel-plugins/pipeline-operator", PROPOSAL],
  ["js/babel-plugins/throw-expressions", PROPOSAL],
  ["js/babel-plugins/v8intrinsic", PROPOSAL],
  ["typescript/definite/definite.ts", BABEL_TS],
  ["typescript/definite/without-annotation.ts", BABEL_TS],
  ["misc/front-matter/with-plugins", PLUGIN],
  ["handlebars/front-matter/toml", PLUGIN],
  ["misc/plugins/embed-async-printer", PLUGIN],
  ["vue/with-plugins", PLUGIN],
  ["js/_errors_/html-like-comments.js", HTML_LIKE_COMMENT],
  ["jsx/jsx-test-suite/rejected-snippets/0/0006-e58e.jsx", HTML_LIKE_COMMENT],
  ["jsx/jsx-test-suite/rejected-snippets/1/0006-e58e.jsx", HTML_LIKE_COMMENT],
  ["typescript/_errors_/babel-ts2/multiline-declaration-abstract-class.ts", ONLY_BABEL_TS_REJECTS],
  ["typescript/_errors_/babel-ts2/multiline-declaration-interface.ts", ONLY_BABEL_TS_REJECTS],
  ["typescript/_errors_/babel-ts2/multiline-declaration-module.ts", ONLY_BABEL_TS_REJECTS],
  ["typescript/_errors_/babel-ts2/parenthesized-decorators-tagged-template.ts", ONLY_BABEL_TS_REJECTS],
  ["yaml/block-folded/block-folded-strip.yml", CHANGES_A_VALUE],
];

/** Not idempotent in Prettier either: `unstableTests` in `tests/config/format-test/failed-format-tests.js`. */
const UNSTABLE: Lasting<string[]> = [
  "flow/hook/declare-hook.js",
  "flow/hook/hook-type-annotation.js",
  "flow/comments/type_annotations.js",
  "js/ignore/semi/class-expression-decorator.js",
  "js/ignore/semi/head-ignored.js",
  "js/comments/return-statement.js",
  "js/comments/tagged-template-literal.js",
  "js/multiparser-markdown/codeblock.js",
  "typescript/prettier-ignore/mapped-types.ts",
  "typescript/prettier-ignore/issue-14238.ts",
  "js/for-of/comments.js",
  "js/sequence-expression/parenthesized.js",
  "typescript/satisfies-operators/comments-unstable.ts",
  "jsx/comments/in-attributes.js",
  "typescript/import-type/long-module-name/long-module-name4.ts",
  "typescript/method-chain/object/issue-17239.ts",
  "typescript/call/callee-comments.ts",
  "js/arrows/arrow-chain-with-trailing-comments.js",
  "typescript/as/comments/18160.ts",
  "js/sequence-expression/parenthesized-trailing-comment-unstable.js",
  "typescript/union/consistent-with-flow/single-type.ts",
];

const CURSOR: Bytes = bytesOf("<|>");
const RANGE_START: Bytes = bytesOf("<<<PRETTIER_RANGE_START>>>");
const RANGE_END: Bytes = bytesOf("<<<PRETTIER_RANGE_END>>>");
const BOM: Bytes = bytesOf("\xef\xbb\xbf");
const SNAPSHOT: Bytes = bytesOf("/__snapshots__/format.test.js.snap");

const enum ExpectedKind {
  Output,
  /** The parsers that reject the input. Empty if the test has only one parser. */
  Error,
}
type Expected =
  | { readonly kind: ExpectedKind.Output; readonly value: Pinned<Buf> }
  | { readonly kind: ExpectedKind.Error; readonly value: Pinned<Vec<Pinned<Buf>>> };

/** One fixture with one set of options. */
export class Case implements Value {
  constructor(
    /** `arrow.js`, `snippet: #0` */
    readonly name: Inline<Pinned<Buf>>,
    /** `name: value` pairs, without `parsers`. */
    readonly options: Inline<Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>>,
    /** The snapshot is made with the first one. */
    readonly parsers: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly input: Inline<Pinned<Buf>>,
    public expected: Expected,
    /** Parsers that reject the input even though the snapshot has an output for it. */
    readonly rejectedBy: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): Case {
    return new Case(
      this.name.moved(),
      this.options.moved(),
      this.parsers.moved(),
      this.input.moved(),
      this.expected,
      this.rejectedBy.moved(),
    );
  }
}

/** Unescapes the contents of a template literal in a snapshot file. */
function unescape(text: Bytes): Buf {
  const out = pinned(new Buf(text.length));
  let bytes = text;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = left.subarray(1);
    if (left.length === 0) break;
    const byte = left[0];
    if (byte === ch("\\")) {
      const left = bytes;
      if (left.length > 0) bytes = left.subarray(1);
      if (left.length > 0) out.push(left[0]);
    } else {
      out.push(byte);
    }
  }
  return out.moved();
}

/** Matches `====title====`, 80 columns wide. */
function isSeparator(line: Bytes, title: Bytes): boolean {
  "use inline";
  return line.length === 80 && startsWithText(line, "=") && endsWithText(line, "=") && isSame(trim(line, letters("=")), title);
}

/** Extracts the source text from a code frame: `> 1 | text` lines, with `^` marker lines in between. */
function textOfCodeFrame(frame: Lasting<Bytes[]>): Buf {
  const all = pinned(new Vec<Bytes>());
  for (const item of frame) {
    const f = (line: Bytes): Bytes | null => {
      const parts = splitOnceChar(line, ch("|"));
      if (parts === null) return null;
      const [gutter, text] = parts;
      return gutter.some(x => isAsciiDigit(x)) ? (stripPrefix(text, " ") ?? text) : null;
    };
    const f2 = f(item);
    if (f2 === null) continue;
    all.push(f2);
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) buf.push(ch("\n"));
    isFirst = false;
    buf.add(item);
  }
  return buf.moved();
}

/** Splits a snapshot into its options, input and output sections. */
function sections(body: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Buf>, Pinned<Buf>] | null {
  // With a range, the input is a code frame, and every other line is shifted right to line up with it: `    : text`.
  const first = split(body, letters("\n")).next();
  if (first === null) return null;
  const starts = startsWithText(trimAsciiStart(first), ":");
  let offset: usize;
  if (starts) {
    const index = indexOfCharUsize(first, ch(":"));
    if (index === null) return null;
    offset = index + 1;
  } else {
    offset = 0;
  }
  const offset2 = offset;
  const withoutOffset = (line: Bytes): Pinned<Buf> | null => {
    if (offset2 === 0) return Buf.of(line);
    let rest: Bytes | null;
    if (offset2 <= line.length) {
      line.subarray(offset2);
      rest = offset2 <= line.length && isText(trimAsciiStart(line.subarray(0, offset2)), ":") ? line.subarray(offset2) : null;
    } else {
      rest = null;
    }
    if (rest === null) return null;
    return Buf.of(stripPrefix(rest, " ") ?? rest);
  };
  const options = pinned(new Vec<Pinned<Buf>>());
  const input = pinned(new Vec<Bytes>());
  const output = pinned(new Vec<Pinned<Buf>>());
  let section: usize = 0;
  const iterator = split(body, letters("\n"));
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const plain = withoutOffset(line);
    if (section >= 4) return null;
    const title = SECTIONS_TABLE[section];
    if (plain !== null && isSeparator(plain.bytes(), title)) {
      section++;
      if (section === 4) break;
      continue;
    }
    switch (section) {
      case 1:
        if (plain === null) return null;
        options.push(plain);
        break;
      case 2:
        input.push(line);
        break;
      case 3:
        if (plain === null) return null;
        output.push(plain);
        break;
      default:
        return null;
    }
  }
  if (section !== 4) return null;
  let input2: Pinned<Buf>;
  if (offset2 === 0) {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const item of input.all()) {
      if (!isFirst) all.push(ch("\n"));
      isFirst = false;
      all.add(item);
    }
    input2 = all;
  } else {
    input2 = textOfCodeFrame(input.all());
  }
  const all = pinned(new Buf());
  let isFirst = true;
  for (const item of output.all()) {
    if (!isFirst) all.push(ch("\n"));
    isFirst = false;
    all.add(item.bytes());
  }
  return [options, input2, all];
}

function parseSnapshots(text: Bytes): Vec<Pinned<Case>> {
  // Keyed by the title up to the end of the options, plus the number.
  const cases: Gc<Ref<Pinned<BTreeMap<Pinned<Buf>, Pinned<Case>>>>> = new Ref<Pinned<BTreeMap<Pinned<Buf>, Pinned<Case>>>>(
    new BTreeMap<Pinned<Buf>, Pinned<Case>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Case>>>>(), 0),
  );
  const iterator: Pinned<SplitIterator> = split(text, letters("\nexports[`"));
  let count = 0;
  for (let entry: Bytes | null = iterator.iteratorNext(); entry !== null; entry = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    const parts: [Bytes, Bytes] | null = splitOnce(entry, letters("`] = `\n"));
    if (parts === null) continue;
    const title: Bytes = parts[0];
    const body: Bytes = parts[1];
    const once = rsplitOnce(body, letters("\n`;"));
    if (once === null) continue;
    const onceBody = once[0];
    // The number distinguishes entries with the same title: the same options with other parsers.
    const onceChar = rsplitOnceChar(title, ch(" "));
    if (onceChar === null) continue;
    const [onceCharTitle, number] = onceChar;
    // `format`, or `format[acorn]` for a parser that rejects input the first parser accepts.
    const onceCharTitleRsplitOnceChar = rsplitOnceChar(onceCharTitle, ch(" "));
    if (onceCharTitleRsplitOnceChar === null) continue;
    const [title2, kind] = onceCharTitleRsplitOnceChar;
    const parser = stripPrefix(kind, "format");
    if (parser === null) continue;
    const key = pinned(concat(title2, letters(" "), number));
    const parser2 = trim(parser, letters("[]"));
    const splitOnce2 = splitOnce(title2, letters(" - {"));
    const name = pinned(unescape(splitOnce2 !== null ? splitOnce2[0] : title2));
    const body2 = pinned(unescape(onceBody));
    const bufs = sections(body2.bytes());
    if (bufs === null) {
      const result = placeOf<Pinned<Buf>>(cases.value.keys.all(), key, vecU8CmpOrd);
      const case_ = new Entry<Pinned<Buf>, Pinned<Case>>(cases.value, result, key).orInsertWith(
        () =>
          new Case(
            name.moved(),
            /* options */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
            /* parsers */ new Vec<Pinned<Buf>>(),
            /* input */ new Buf(),
            { kind: ExpectedKind.Error, value: new Vec<Pinned<Buf>>() },
            /* rejectedBy */ new Vec<Pinned<Buf>>(),
          ),
      );
      const expected = case_.expected;
      if (parser2.length !== 0) {
        if (expected.kind === ExpectedKind.Error) expected.value.push(Buf.of(parser2));
        else case_.rejectedBy.push(Buf.of(parser2));
      }
      continue;
    }
    const [optionLines, input, output] = bufs;
    const expected: Expected = { kind: ExpectedKind.Output, value: output };
    const removeEntry = cases.value.removeEntry(key);
    const case2: Pinned<Case> | null = removeEntry !== null ? removeEntry[1] : null;
    const bufs2: Pinned<Vec<Pinned<Buf>>> =
      case2 !== null && case2.expected.kind === ExpectedKind.Error ? case2.expected.value : new Vec<Pinned<Buf>>();
    const case_ = pinned(
      new Case(
        name.moved(),
        /* options */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
        /* parsers */ new Vec<Pinned<Buf>>(),
        input.moved(),
        expected,
        /* rejectedBy */ bufs2.moved(),
      ),
    );
    for (const line of optionLines.all()) {
      const parts = splitOnce(trim(line.bytes(), letters(" |")), letters(": "));
      if (parts === null) continue;
      const [name, value] = parts;
      if (isText(name, "parsers")) {
        // `[]` means the parser is inferred from the file name.
        const iterator = split(trim(value, letters("[]")), letters(", "));
        const all = pinned(new Vec<Pinned<Buf>>());
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
          if (next.length === 0) continue;
          all.push(Buf.of(trim(next, letters('"'))));
        }
        case_.parsers.become(all);
      } else {
        const value2 = stripSuffix(value, " (default)") ?? value;
        case_.options.push([Buf.of(name), Buf.of(trim(value2, letters('"')))]);
      }
    }
    cases.value.insert(key, case_, vecU8CmpOrd);
  }
  const all = cases.value.keys.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of all) {
    for (const item of part.all()) vec.push(item);
  }
  reversePart(vec.room, 0, vec.length);
  const cases2 = cases.value.values.all();
  const all2 = pinned(new Vec<Pinned<Case>>());
  for (const part of cases2) {
    for (const item of part.all()) all2.push(item);
  }
  reversePart(all2.room, 0, all2.length);
  const intoValues: Pinned<IntoValues> = new IntoValues(new IntoIter<Pinned<Buf>, Pinned<Case>>(vec.moved(), all2.moved()));
  const vec2 = pinned(new Vec<Pinned<Case>>());
  for (let next = intoValues.next(); next !== null; next = intoValues.next()) vec2.push(next);
  return vec2.moved();
}

/** Removes the placeholders from `original` and stores their offsets, in UTF-16 code units, in the options. */
function replacePlaceholders(original: Bytes, options: Pinned<FormatOptions>): Buf {
  const placeholders: [[Bytes, Bytes], [Bytes, Bytes], [Bytes, Bytes]] = [
    [letters("cursorOffset"), CURSOR],
    [letters("rangeStart"), RANGE_START],
    [letters("rangeEnd"), RANGE_END],
  ];
  const found = pinned(new Vec<[usize, Bytes, Bytes]>());
  for (const item of [placeholders[0], placeholders[1], placeholders[2]] as const) {
    const f = (it: [Bytes, Bytes]): [usize, Bytes, Bytes] | null => {
      const index = indexOf(original, it[1]);
      if (index === null) return null;
      return [index, it[0], it[1]];
    };
    const f2 = f(item);
    if (f2 === null) continue;
    found.push(f2);
  }
  sortSlice_UsizeAndU8sAndU8s(found.all());
  const text = pinned(new Buf(original.length));
  let endOfPrevious: usize = 0;
  const bytess = found.all();
  for (const [at, name, placeholder] of bytess) {
    text.add(original.subarray(endOfPrevious, at));
    endOfPrevious = at + placeholder.length;
    options.set(name, bytesOf(String(elementLengthUtf8IntoUtf16(text.bytes()))));
  }
  text.add(original.subarray(endOfPrevious));
  return text.moved();
}

/** Shows line endings as `<LF>`, `<CRLF>` and `<CR>`, like the snapshots. */
function visualizeEndOfLine(text: Bytes): Buf {
  const out = pinned(new Buf(text.length * 2));
  let rest = text;
  for (;;) {
    const at = indexOfAny(rest, letters("\r\n"));
    if (at === null) break;
    out.add(rest.subarray(0, at));
    const x = rest.subarray(at);
    let marker: Bytes;
    let len: usize;
    if (x.length >= 2 && x[0] === 13 && x[1] === 10) {
      marker = letters("<CRLF>\n");
      len = 2;
    } else if (x.length >= 1 && x[0] === 13) {
      marker = letters("<CR>\n");
      len = 1;
    } else {
      marker = letters("<LF>\n");
      len = 1;
    }
    out.add(marker);
    rest = rest.subarray(at + len);
  }
  out.add(rest);
  return out.moved();
}

class Tally implements Value {
  constructor(
    /** The output matches the snapshot. */
    public format: Count,
    /** How many of the mismatches are syntax errors from our parser. */
    public syntaxErrors: usize,
    /** The input is rejected as expected. */
    public errors: Count,
    public secondFormat: Count,
    public crlf: Count,
    public cr: Count,
    public bom: Count,
  ) {}

  static default(): Pinned<Tally> {
    "use inline";
    return new Tally(
      Count.default(),
      /* syntaxErrors */ 0,
      /* errors */ Count.default(),
      /* secondFormat */ Count.default(),
      /* crlf */ Count.default(),
      /* cr */ Count.default(),
      /* bom */ Count.default(),
    );
  }

  merge(this: Pinned<Tally>, other: Pinned<Tally>): void {
    this.format = this.format.merge(other.format);
    this.syntaxErrors += other.syntaxErrors;
    this.errors = this.errors.merge(other.errors);
    this.secondFormat = this.secondFormat.merge(other.secondFormat);
    this.crlf = this.crlf.merge(other.crlf);
    this.cr = this.cr.merge(other.cr);
    this.bom = this.bom.merge(other.bom);
  }

  all(this: Pinned<Tally>): Count {
    let all = Count.default();
    const counts: Lasting<Count[]> = [this.format, this.errors, this.secondFormat, this.crlf, this.cr, this.bom];
    for (const count of counts) all = all.merge(count);
    return all;
  }
}

/** Returns the Prettier parser inferred from the file name. */
function parserOf(name: Bytes, language: Bytes): Bytes {
  const parts = rsplitOnceChar(name, ch("."));
  const bytes = parts !== null ? parts[1] : NOTHING;
  if (isText(bytes, "ts") || isText(bytes, "tsx") || isText(bytes, "mts") || isText(bytes, "cts")) return letters("typescript");
  if (isText(bytes, "js") || isText(bytes, "jsx") || isText(bytes, "mjs") || isText(bytes, "cjs")) return letters("babel");
  if (isText(language, "typescript")) return letters("typescript");
  return letters("babel");
}

/** Returns the parser used for a whole directory, regardless of file names. */
function parserOfDirectory(language: Bytes): Bytes | null {
  if (isText(language, "html")) return letters("html");
  if (isText(language, "vue")) return letters("vue");
  if (isText(language, "angular")) return letters("angular");
  if (isText(language, "lwc")) return letters("lwc");
  if (isText(language, "mjml")) return letters("mjml");
  if (isText(language, "handlebars")) return letters("glimmer");
  if (isText(language, "flow")) return letters("flow");
  return null;
}

function isJavascriptParser(name: Bytes): boolean {
  if (
    isText(name, "babel") ||
    isText(name, "typescript") ||
    isText(name, "flow") ||
    isText(name, "babel-ts") ||
    isText(name, "babel-flow") ||
    isText(name, "acorn") ||
    isText(name, "espree") ||
    isText(name, "meriyah") ||
    isText(name, "oxc") ||
    isText(name, "oxc-ts")
  )
    return true;
  return false;
}

/**
 * Prints `FAIL <check> <case> <options>` for each failed check, then the pass count per kind of check and the number
 * of skipped cases per reason.
 */
export function run(
  bundle: Pinned<Bundle>,
  flags: Pinned<Flags>,
  format: (a: Bytes, b: Bytes, c: Pinned<FormatOptions>) => [Pinned<Buf>, u32 | null],
): void {
  const languages = flags.languages ?? JS_JSX_TYPESCRIPT;
  const byDirectory: Gc<Ref<Pinned<BTreeMap<Pinned<Buf>, Pinned<Tally>>>>> = new Ref<Pinned<BTreeMap<Pinned<Buf>, Pinned<Tally>>>>(
    new BTreeMap<Pinned<Buf>, Pinned<Tally>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Tally>>>>(), 0),
  );
  const excluded: Gc<Ref<Pinned<BTreeMap<string, usize>>>> = new Ref<Pinned<BTreeMap<string, usize>>>(
    new BTreeMap<string, usize>(new Vec<Pinned<Vec<string>>>(), new Vec<Pinned<Vec<usize>>>(), 0),
  );
  const fail = (kind: string, id: Bytes, described: Bytes): void => {
    writeLine(`FAIL ${kind} ${asUtf8(id)}${asUtf8(described)}`);
  };
  let index: usize = 0;
  const iterator = split(languages, letters(","));
  for (let language = iterator.iteratorNext(); language !== null; language = iterator.iteratorNext()) {
    const prefix = pinned(concat(language, letters("/")));
    const keys: Pinned<Keys<Bytes, Bytes>> = new Keys<Bytes, Bytes>(bundle.files.iter());
    for (;;) {
      const x = keys.inner.range.from[0];
      const keysX = keys.inner.range.to[0];
      const x2 = keys.inner.range.from[1];
      const x3 = keys.inner.range.to[1];
      if (!((orderOf(x, keysX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = keys.inner.range.from;
      keys.inner.range.from = mapAfter(keys.inner.range.keys, keys.inner.range.from);
      const bytes: [Bytes, Bytes] | null = [keys.inner.range.keys[part].room[at], keys.inner.range.values[part].room[at]];
      if (bytes === null) break;
      const it = bytes[0];
      if (!(startsWith(it, prefix.bytes()) && endsWith(it, SNAPSHOT))) continue;
      const relative = it.subarray(0, it.length - SNAPSHOT.length);
      // `js/arrows`, for any depth below it.
      const iterator = split(relative, letters("/"));
      const all = pinned(new Vec<Bytes>());
      let count = 0;
      while (count < 2) {
        const next = iterator.iteratorNext();
        if (next === null) break;
        count++;
        all.push(next);
      }
      const group = pinned(new Buf());
      let isFirst = true;
      for (const item of all.all()) {
        if (!isFirst) group.push(ch("/"));
        isFirst = false;
        group.add(item);
      }
      const filenames = bundle.read(concat(relative, letters("/snippet-filenames.txt")).bytes()) ?? NOTHING;
      for (const case_ of parseSnapshots(bundle.read(it) ?? NOTHING).all()) {
        const id = pinned(concat(relative, letters("/"), case_.name.bytes()));
        if (!flags.matchesFilter(id.bytes())) continue;
        // For these parsers (JSON, style sheets, markup) the test's parser is used instead of one inferred from
        // the file name.
        const isExplicitParser = (it: Bytes): boolean =>
          startsWithText(it, "json") ||
          isText(it, "css") ||
          isText(it, "less") ||
          isText(it, "scss") ||
          isText(it, "graphql") ||
          isText(it, "yaml") ||
          isText(it, "markdown") ||
          isText(it, "mdx") ||
          isText(it, "glimmer") ||
          isText(it, "html") ||
          isText(it, "vue") ||
          isText(it, "angular") ||
          isText(it, "lwc") ||
          isText(it, "mjml") ||
          isText(it, "__ng_interpolation");
        const firstParser = case_.parsers.length > 0 ? case_.parsers.room[0].bytes() : null;
        // A rejected case's title mentions the rejecting parser, if any.
        const expected2 = case_.expected;
        let rejectingParser: Bytes | null;
        if (expected2.kind === ExpectedKind.Error) {
          const parsers = expected2.value;
          const bufs = parsers.all();
          let found: Bytes | null = null;
          for (const buf of bufs) {
            if (isExplicitParser(buf.bytes())) {
              found = buf.bytes();
              break;
            }
          }
          rejectingParser = found ?? parserOfDirectory(language);
        } else {
          rejectingParser = null;
        }
        const bytes = firstParser !== null && isExplicitParser(firstParser) ? firstParser : null;
        const explicitParser = bytes ?? rejectingParser;
        const ours = explicitParser ?? parserOf(case_.name.bytes(), language);
        if (case_.parsers.length !== 0 && explicitParser === null && !case_.parsers.all().some(x => isJavascriptParser(x.bytes()))) {
          const result = placeOf(excluded.value.keys.all(), PLUGIN, strCmpOrd);
          const self = new Entry<string, usize>(excluded.value, result, PLUGIN);
          const place = self.place;
          let part: usize;
          let at: usize;
          if (!(place instanceof ThrownUsizeAndUsize)) {
            part = place[0];
            at = place[1];
          } else {
            const place2 = place.error;
            const add = self.map.add(place2, self.key, 0);
            part = add[0];
            at = add[1];
          }
          self.map.values.room[part].room[at]++;
          continue;
        }
        // With `embeddedLanguageFormatting: off`, a plugin for embedded code never runs, so the case isn't
        // skipped.
        const isEmbeddedFormattingOff = case_.options
          .all()
          .some(x => isText(x[0].bytes(), "embeddedLanguageFormatting") && isText(x[1].bytes(), "off"));
        let found: [string, string] | null = null;
        for (const item of EXCLUDED) {
          if (!(item[1] !== PLUGIN || !isEmbeddedFormattingOff)) continue;
          if (contains(id.bytes(), bytesOf(item[0]))) {
            found = item;
            break;
          }
        }
        const result = found;
        if (result !== null) {
          const reason = result[1];
          const placeOf2 = placeOf(excluded.value.keys.all(), reason, strCmpOrd);
          const self = new Entry<string, usize>(excluded.value, placeOf2, reason);
          const place = self.place;
          let part: usize;
          let at: usize;
          if (!(place instanceof ThrownUsizeAndUsize)) {
            part = place[0];
            at = place[1];
          } else {
            const place2 = place.error;
            const add = self.map.add(place2, self.key, 0);
            part = add[0];
            at = add[1];
          }
          self.map.values.room[part].room[at]++;
          continue;
        }
        index++;
        if ((index - 1) % flags.every !== flags.first % flags.every) continue;
        const key = pinned(group.clone());
        const place = placeOf<Pinned<Buf>>(byDirectory.value.keys.all(), key, vecU8CmpOrd);
        const tally = new Entry<Pinned<Buf>, Pinned<Tally>>(byDirectory.value, place, key).orInsertWith(() => {
          return Tally.default();
        });
        // `bun fmt` doesn't format HTML in templates and code blocks by default yet, but these tests expect it.
        const options = pinned(
          new FormatOptions(
            IndentStyle.Space,
            indentWidthDefault(),
            LineEnding.Lf,
            lineWidthDefault(),
            QuoteStyle.Double,
            QuoteStyle.Double,
            QuoteProperties.AsNeeded,
            TrailingCommas.All,
            Semicolons.Always,
            ArrowParentheses.Always,
            bracketSpacingDefault(),
            /* bracketSameLine */ false,
            AttributePosition.Auto,
            Expand.Auto,
            OperatorPosition.End,
            /* experimentalTernaries */ false,
            EmbeddedLanguageFormatting.Auto,
            ProseWrap.Preserve,
            HtmlWhitespaceSensitivity.Css,
            /* vueIndentScriptAndStyle */ false,
            SvelteOptions.default(),
            /* filepath */ null,
            /* parser */ null,
            /* rangeStart */ null,
            /* rangeEnd */ null,
            /* cursorOffset */ null,
            /* insertPragma */ false,
            /* requirePragma */ false,
            /* checkIgnorePragma */ false,
            /* isInMarkdown */ false,
            /* isMdxJsx */ false,
            /* isMdxEsSyntax */ false,
            /* embeddedHtml */ true,
            /* htmlTemplateDepth */ 0,
            /* isInHtmlFile */ false,
            /* formatJavascript */ null,
            /* parseJavascript */ null,
            /* parseParts */ null,
            InHtml.default(),
            Flavor.Prettier,
            /* sortPackageJson */ null,
            /* sortImports */ null,
            /* jsdoc */ null,
            /* tailwind */ null,
            /* toml */ false,
            DebugComments.Off,
            /* isReduced */ false,
          ),
        );
        if (explicitParser !== null) {
          options.set(letters("parser"), explicitParser);
        } else {
          if (
            case_.parsers.length !== 0 &&
            (case_.rejectedBy.all().some(x => isSame(x.bytes(), ours)) || !case_.parsers.all().some(x => isSame(x.bytes(), ours)))
          ) {
            // The output comes from another parser, which accepts what `babel` doesn't: types in a `.js` file.
            const other =
              case_.parsers.all().find(item => !case_.rejectedBy.all().some(other => isSame(other.bytes(), item.bytes()))) ?? null;
            if (other !== null) options.set(letters("parser"), other.bytes());
          }
        }
        const described = pinned(new Buf());
        for (const option of case_.options.all()) {
          if (!(!isText(option[0].bytes(), "printWidth") || !isText(option[1].bytes(), "80"))) continue;
          const [name, value] = option;
          described.add(concat(letters(" "), name.bytes(), letters("="), value.bytes()).bytes());
        }
        if (case_.options.all().some(([name, value]) => options.set(name.bytes(), value.bytes()) instanceof ThrownInvalidOption)) {
          const ref = new Ref<Count>(tally.format);
          ref.value = ref.value.add(false);
          tally.format = ref.value;
          fail("unknown-option", id.bytes(), described.bytes());
          continue;
        }
        // Prefer the file to the snapshot's input, which can't show line endings or a byte order mark.
        const read = bundle.read(id.bytes());
        const onDisk = read !== null && isUtf8(read) ? read : null;
        let path: Pinned<Buf>;
        let original: Bytes;
        if (onDisk !== null) {
          path = id.clone();
          original = onDisk;
        } else {
          // The file name that the test passes with the text, recorded by `sync.ts`, or the one in
          // `snippet: test.cjs`. The test's parser, if it has one, still decides how it's parsed.
          const title = stripPrefix(case_.name.bytes(), "snippet: ");
          const iterator = split(filenames, letters("\n"));
          let recordedName: Bytes | null = null;
          for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
            const parts = splitOnce(next, letters("\t"));
            if (parts === null) continue;
            if (!(title !== null && isSame(title, parts[0]))) continue;
            recordedName = parts[1];
            break;
          }
          const name: Bytes | null = recordedName ?? (title !== null && containsChar(title, ch(".")) ? title : null);
          options.set(letters("filepath"), name ?? NOTHING);
          // Prettier gets no file name here, and only a file named `.html` has its doctype
          // normalized.
          const extension =
            explicitParser !== null && startsWithText(explicitParser, "json")
              ? letters("json")
              : explicitParser !== null && isText(explicitParser, "glimmer")
                ? letters("hbs")
                : explicitParser !== null &&
                    (isText(explicitParser, "html") || isText(explicitParser, "angular") || isText(explicitParser, "lwc"))
                  ? letters("text")
                  : explicitParser !== null && isText(explicitParser, "flow")
                    ? letters("js")
                    : (explicitParser ??
                      (explicitParser === null && isText(language, "typescript")
                        ? letters("ts")
                        : explicitParser === null && isText(language, "jsx")
                          ? letters("jsx")
                          : firstParser !== null && (isText(firstParser, "typescript") || isText(firstParser, "babel-ts"))
                            ? letters("ts")
                            : letters("js")));
          path = concat(letters("snippet."), extension);
          original = case_.input.bytes();
        }
        const path2 = path;
        // For a snippet with a range, the snapshot's input doesn't have the placeholders.
        const hasPlaceholders =
          (options.rangeStart === null && options.rangeEnd === null) || contains(original, RANGE_START) || contains(original, RANGE_END);
        const room = pinned(options.clone());
        const input = pinned(replacePlaceholders(original, room));
        const format2 = (original: Bytes): Pinned<Buf> => {
          const options2 = pinned(options.clone());
          const input = pinned(replacePlaceholders(original, options2));
          const [text, cursor] = format(path2.bytes(), input.bytes(), options2);
          showCursor(text, cursor);
          return text;
        };
        const expected3 = case_.expected;
        if (expected3.kind !== ExpectedKind.Output) {
          const parsers = expected3.value;
          // A rejected snippet's text isn't in the snapshot, so `sync.ts` writes it to
          // `rejected-snippets`.
          if ((parsers.length === 0 || parsers.all().some(x => isSame(x.bytes(), ours))) && onDisk !== null) {
            let isRejected: boolean;
            try {
              format2(original);
              isRejected = false;
            } catch (e) {
              if (!(e instanceof ThrownFormatConformanceFailure)) throw e;
              isRejected = e.error === Failure.SyntaxError;
            }
            const ref = new Ref<Count>(tally.errors);
            ref.value = ref.value.add(isRejected);
            tally.errors = ref.value;
            if (!isRejected) fail("rejected", id.bytes(), described.bytes());
          }
          continue;
        }
        const expected = expected3.value;
        const isVisualized = case_.options.all().some(x => isText(x[0].bytes(), "endOfLine"));
        let output2: Pinned<Buf> | ThrownFormatConformanceFailure;
        try {
          output2 = format2(original);
        } catch (e) {
          if (!(e instanceof ThrownFormatConformanceFailure)) throw e;
          output2 = e;
        }
        let actual: Pinned<Buf>;
        if (!(output2 instanceof ThrownFormatConformanceFailure) && isVisualized) {
          actual = visualizeEndOfLine(output2.bytes());
        } else if (!(output2 instanceof ThrownFormatConformanceFailure)) {
          actual = output2.clone();
        } else if (output2 instanceof ThrownFormatConformanceFailure && output2.error === Failure.SyntaxError) {
          actual = Buf.ofText("<SyntaxError>");
        } else {
          actual = Buf.ofText("<the formatter failed>");
        }
        const ref = new Ref<Count>(tally.format);
        ref.value = ref.value.add(isSame(actual.bytes(), expected.bytes()));
        tally.format = ref.value;
        let buf: Pinned<Buf> | null;
        try {
          if (output2 instanceof ThrownFormatConformanceFailure) throw output2;
          buf = output2;
        } catch (e) {
          if (!(e instanceof ThrownFormatConformanceFailure)) throw e;
          buf = null;
        }
        if (!(buf !== null && isSame(actual.bytes(), expected.bytes()))) {
          tally.syntaxErrors += bitOf(isText(actual.bytes(), "<SyntaxError>"));
          fail("format", id.bytes(), described.bytes());
          flags.writeReport(concat(id.bytes(), described.bytes()).bytes(), expected.bytes(), actual.bytes(), input.bytes());
          continue;
        }
        const output = buf;
        const hasPosition = options.rangeStart !== null || options.rangeEnd !== null || options.cursorOffset !== null;
        if (!hasPosition && !isSame(output.bytes(), input.bytes()) && !UNSTABLE.some(x => isText(id.bytes(), x))) {
          const result = caught(() => format2(output.bytes()), ThrownFormatConformanceFailure);
          const isStable = !(result instanceof ThrownFormatConformanceFailure) && isSame(result.bytes(), output.bytes());
          const ref = new Ref<Count>(tally.secondFormat);
          ref.value = ref.value.add(isStable);
          tally.secondFormat = ref.value;
          if (!isStable) fail("second-format", id.bytes(), described.bytes());
        }
        if (!hasPlaceholders) continue;
        const isReturnedUnchanged =
          options.requirePragma ||
          options.checkIgnorePragma ||
          (options.rangeStart !== null && options.rangeEnd !== null && options.rangeStart >= options.rangeEnd);
        const skipsEndOfLine = trimAscii(input.bytes()).length === 0 || containsChar(input.bytes(), 13) || isReturnedUnchanged;
        const endsOfLine: [[Bytes, Aim<Count>, string], [Bytes, Aim<Count>, string]] = [
          [letters("\r\n"), new ToCrlfOfTally(tally), "CRLF"],
          [letters("\r"), new ToCrOfTally(tally), "CR"],
        ];
        const bytess: Lasting<[Bytes, Aim<Count>, string][]> = [endsOfLine[0], endsOfLine[1]];
        for (const item of bytess) {
          if (skipsEndOfLine) continue;
          const [endOfLine, count, kind] = item;
          const expected =
            options.lineEnding === LineEnding.Auto
              ? pinned(replaceOwned(output.bytes(), letters("\n"), endOfLine))
              : pinned(output.clone());
          let buf: Pinned<Buf> | ThrownFormatConformanceFailure;
          try {
            buf = format2(replaceOwned(original, letters("\n"), endOfLine).bytes());
          } catch (e) {
            if (!(e instanceof ThrownFormatConformanceFailure)) throw e;
            buf = e;
          }
          const isSame2 = !(buf instanceof ThrownFormatConformanceFailure) && isSame(buf.bytes(), expected.bytes());
          const ref = new Ref<Count>(aimed(count));
          ref.value = ref.value.add(isSame2);
          aim<Count>(count, ref.value);
          if (!isSame2) fail(kind, id.bytes(), described.bytes());
        }
        if (!startsWith(input.bytes(), BOM)) {
          let buf: Pinned<Buf> | ThrownFormatConformanceFailure;
          try {
            buf = format2(concat(BOM, original).bytes());
          } catch (e) {
            if (!(e instanceof ThrownFormatConformanceFailure)) throw e;
            buf = e;
          }
          const isSame2 =
            !(buf instanceof ThrownFormatConformanceFailure) &&
            isSomeAnd(stripPrefixBytes(buf.bytes(), BOM), stripPrefixBytes2 => isSame(stripPrefixBytes2, output.bytes()));
          const ref = new Ref<Count>(tally.bom);
          ref.value = ref.value.add(isSame2);
          tally.bom = ref.value;
          if (!isSame2) fail("BOM", id.bytes(), described.bytes());
        }
      }
    }
  }
  const show = (name: Bytes, it: Pinned<Tally>): void => {
    writeLine(
      `${asUtf8(name)}: format ${displayed(it.format)} (${it.syntaxErrors} syntax errors), rejected ${displayed(it.errors)}, second format ${displayed(it.secondFormat)}, CRLF ${displayed(it.crlf)}, CR ${displayed(it.cr)}, BOM ${displayed(it.bom)}`,
    );
  };
  const byLanguage: Gc<Ref<Pinned<BTreeMap<Bytes, Pinned<Tally>>>>> = new Ref<Pinned<BTreeMap<Bytes, Pinned<Tally>>>>(
    new BTreeMap<Bytes, Pinned<Tally>>(new Vec<Pinned<Vec<Bytes>>>(), new Vec<Pinned<Vec<Pinned<Tally>>>>(), 0),
  );
  const byDirectoryIterator: Pinned<Iter<Pinned<Buf>, Pinned<Tally>>> = byDirectory.value.iter();
  for (;;) {
    const x = byDirectoryIterator.range.from[0];
    const byDirectoryIteratorX = byDirectoryIterator.range.to[0];
    const x2 = byDirectoryIterator.range.from[1];
    const x3 = byDirectoryIterator.range.to[1];
    if (!((orderOf(x, byDirectoryIteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = byDirectoryIterator.range.from;
    byDirectoryIterator.range.from = mapAfter(byDirectoryIterator.range.keys, byDirectoryIterator.range.from);
    const buf: [Pinned<Buf>, Pinned<Tally>] | null = [
      byDirectoryIterator.range.keys[part].room[at],
      byDirectoryIterator.range.values[part].room[at],
    ];
    if (buf === null) break;
    const [directory, tally] = buf;
    const key = split(directory.bytes(), letters("/")).next() ?? NOTHING;
    const result = placeOf<Bytes>(byLanguage.value.keys.all(), key, boxU8sCmp);
    new Entry<Bytes, Pinned<Tally>>(byLanguage.value, result, key)
      .orInsertWith(() => {
        return Tally.default();
      })
      .merge(tally);
    if (flags.table) show(directory.bytes(), tally);
  }
  const everything = Tally.default();
  const byLanguageIterator: Pinned<Iter<Bytes, Pinned<Tally>>> = byLanguage.value.iter();
  for (;;) {
    const x = byLanguageIterator.range.from[0];
    const byLanguageIteratorX = byLanguageIterator.range.to[0];
    const x2 = byLanguageIterator.range.from[1];
    const x3 = byLanguageIterator.range.to[1];
    if (!((orderOf(x, byLanguageIteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = byLanguageIterator.range.from;
    byLanguageIterator.range.from = mapAfter(byLanguageIterator.range.keys, byLanguageIterator.range.from);
    const bytes: [Bytes, Pinned<Tally>] | null = [
      byLanguageIterator.range.keys[part].room[at],
      byLanguageIterator.range.values[part].room[at],
    ];
    if (bytes === null) break;
    const [language, tally] = bytes;
    everything.merge(tally);
    show(language, tally);
  }
  const percent = (it: Count): number => (100 * (it.passed as number)) / (Math.max(it.total, 1) as number);
  const formatter = new Formatter();
  everything.format.fmt(formatter);
  const how = Formatter.with(1879048224, null, 2);
  writeLine(`format: ${formatter.text} (${how.number(shownFloat64(percent(everything.format), how.precision))}%)`);
  const formatter2 = new Formatter();
  everything.all().fmt(formatter2);
  const how2 = Formatter.with(1879048224, null, 2);
  writeLine(`all checks: ${formatter2.text} (${how2.number(shownFloat64(percent(everything.all()), how2.precision))}%)`);
  const excludedIterator: Pinned<Iter<string, usize>> = excluded.value.iter();
  for (;;) {
    const x = excludedIterator.range.from[0];
    const excludedIteratorX = excludedIterator.range.to[0];
    const x2 = excludedIterator.range.from[1];
    const x3 = excludedIterator.range.to[1];
    if (!((orderOf(x, excludedIteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = excludedIterator.range.from;
    excludedIterator.range.from = mapAfter(excludedIterator.range.keys, excludedIterator.range.from);
    const x4: [string, usize] | null = [excludedIterator.range.keys[part].room[at], excludedIterator.range.values[part].room[at]];
    if (x4 === null) break;
    const [reason, count] = x4;
    writeLine(`not run: ${count}: ${reason}`);
  }
}
