"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { saturatingAddUsize } from "../../../../rust/formatting.ts";
import { saturatingMulUsize } from "../../../../rust/rare.ts";
import { Records } from "../../../../rust/records.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { contains, containsChar, split } from "../../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceEnd } from "../../../bun-core/string/immutable/whitespace.ts";
import { utf8DecodedLenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { zBoxAsZstr, zBoxFromBytes } from "../../../bun-core/util.ts";
import { sortSliceByKey2 } from "../../../collections/index-sort.ts";
import { usizeCmp } from "../../../common/answers.ts";
import { Severity } from "../../context.ts";
import { type Meta, link as driverFormatLink, linked } from "./index.ts";
import { Source } from "./info.ts";
import { isError as oxlintIsError } from "./oxlint.ts";
import { realPath } from "../fs.ts";
import { Counts, type FileResult } from "../results.ts";
import { MAX_STRING_LENGTH } from "../../fix.ts";
import { type LintMessage, ruleIdToVec } from "../../linter/message.ts";
import { resolve, toNative } from "../../paths.ts";
import { Regex } from "../../regex/index.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { getenvZ } from "../../../model/core/util.ts";
import { LazyLock } from "../../../model/std/sync/lazy-lock.ts";

/** `util.styleText(format, text)` */
class Style implements Value {
  constructor(
    readonly open: Bytes,
    readonly close: Bytes,
  ) {}
}

const UNDERLINE: Style = new Style(letters("\u001b[4m"), letters("\u001b[24m"));
const RED: Style = new Style(letters("\u001b[31m"), letters("\u001b[39m"));
const YELLOW: Style = new Style(letters("\u001b[33m"), letters("\u001b[39m"));
const DIM: Style = new Style(letters("\u001b[2m"), letters("\u001b[22m"));
const BOLD: Style = new Style(letters("\u001b[1m"), letters("\u001b[22m"));
const RESET: Style = new Style(letters("\u001b[0m"), letters("\u001b[0m"));

function styled(out: Pinned<Buf>, color: boolean, style: Style, text: Bytes): void {
  "use inline";
  if (color) out.add(style.open);
  out.add(text);
  if (color) out.add(style.close);
}

/** Matches what `util.stripVTControlCharacters` removes. */
const CONTROL_SEQUENCE: Pinned<LazyLock<Pinned<Regex>, Pinned<Regex> | null, Pinned<Regex>>> = new LazyLock<
  Pinned<Regex>,
  Pinned<Regex> | null,
  Pinned<Regex>
>(null, () =>
  pinned(
    Regex.literal(
      "/[\\u001B\\u009B][[\\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]+)*|[a-zA-Z\\d]+(?:;[-a-zA-Z\\d\\/\\#&.:=?%@~_]*)*)?(?:\\u0007|\\u001B\\|\\u009C))|(?:(?:\\d{1,4}(?:;\\d{0,4})*)?[\\dA-PR-TZcf-nq-uy=><~]))/g",
    ),
  ),
);

/** `stringLength` */
function visibleLen(text: Bytes): usize {
  if (containsChar(text, 27) || contains(text, letters("\xc2\x9b")))
    return utf8DecodedLenUtf16(cowDeref_U8s(CONTROL_SEQUENCE.deref().replace(text, NOTHING)));
  return utf8DecodedLenUtf16(text);
}

/** `line.replace(/(\d+)\s+(\d+)/u, (m, p1, p2) => styleText("dim", `${p1}:${p2}`))` */
function writeLineWithPosition(out: Pinned<Buf>, color: boolean, line: Bytes): void {
  let from: usize = 0;
  while (from < line.length) {
    let count = 0;
    for (let i = from; i < line.length; i++) {
      if (!isAsciiDigit(line[i])) break;
      count++;
    }
    if (count === 0) {
      from++;
      continue;
    }
    let second: usize = from + count;
    for (;;) {
      const n = jsWhitespaceLen(cut(line, second));
      if (n < 1) break;
      second += n;
    }
    let count2 = 0;
    for (let i = second; i < line.length; i++) {
      if (!isAsciiDigit(line[i])) break;
      count2++;
    }
    if (second === from + count || count2 === 0) {
      from += count;
      continue;
    }
    out.add(cut(line, 0, from));
    const position = pinned(concat(cut(line, from, from + count), letters(":"), cut(line, second, second + count2)));
    styled(out, color, DIM, position.bytes());
    out.add(cut(line, second + count2));
    return;
  }
  out.add(line);
}

class Row implements Value {
  constructor(
    readonly line: Inline<Pinned<Buf>>,
    readonly column: Inline<Pinned<Buf>>,
    public isError: boolean,
    readonly message: Inline<Pinned<Buf>>,
    public messageLen: usize,
    readonly rule: Inline<Pinned<Buf>>,
    /** `link` */
    public link: Pinned<Buf> | null,
  ) {}

  moved(): Row {
    return new Row(
      this.line.moved(),
      this.column.moved(),
      this.isError,
      this.message.moved(),
      this.messageLen,
      this.rule.moved(),
      this.link,
    );
  }

  become(this: Pinned<Row>, other: Row): void {
    this.line.become(other.line);
    this.column.become(other.column);
    this.isError = other.isError;
    this.message.become(other.message);
    this.messageLen = other.messageLen;
    this.rule.become(other.rule);
    this.link = other.link;
  }
}

/** Formats a line or column of a [`LintMessage`](bun_lint::linter::LintMessage). */
function stylishNumber(n: u32): Buf {
  "use inline";
  const out = pinned(new Buf(4));
  out.addText(String(n | 0));
  return out.moved();
}

function pad(out: Pinned<Buf>, count: usize): void {
  "use inline";
  out.resize(out.length + count, ch(" "));
}

export function plural(count: usize): string {
  "use inline";
  if (count === 1) return "";
  return "s";
}

export function write(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  const color = meta.color;
  const counts = pinned(Counts.default());
  let hasErrors: boolean = false;
  let padded: usize = 0;
  const start = out.length;
  if (color) out.add(RESET.open);
  out.push(10);
  for (const result of results) {
    if (result.messages.length === 0) continue;
    counts.add(result.counts.copy());
    styled(out, color, UNDERLINE, result.path.bytes());
    out.push(10);
    const all = result.messages.all();
    const rows = pinned(new Records<Row>());
    rows.reserve(all.length);
    for (const item of all) {
      let text: Bytes;
      done: {
        if (item.message.length >= 2 && item.message.room[item.message.length - 1] === ch(".")) {
          const before = item.message.room[item.message.length - 2];
          if (before !== ch(" ")) {
            text = cut(item.message.room, 0, item.message.length - 1);
            break done;
          }
        }
        const text2 = item.message.bytes();
        text = text2;
      }
      const ruleId2 = item.ruleId;
      const rule: Pinned<Buf> | null = ruleId2 !== null ? ruleIdToVec(ruleId2) : null;
      const rule2 = rule ?? pinned(new Buf());
      const line = pinned(stylishNumber(item.line));
      const column = pinned(stylishNumber(item.column));
      const isError = item.isFatal || item.severity === Severity.Error;
      const message = pinned(Buf.of(text));
      const messageLen = visibleLen(text);
      const link = driverFormatLink(rule2.bytes(), item, meta);
      rows.push(new Row(line.moved(), column.moved(), isError, message.moved(), messageLen, rule2.moved(), link));
    }
    const kindLen = (row: Pinned<Row>): usize => {
      if (row.isError) return 5;
      return 7;
    };
    const len = (row: Pinned<Row>): usize => row.line.length;
    const rows2 = rows.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of rows2) {
      const len2 = len(item);
      if (top === null || orderOf(len2, top) >= 0) {
        best = len2;
        top = len2;
      }
    }
    const lines = best ?? 0;
    const len2 = (row: Pinned<Row>): usize => row.column.length;
    const rows3 = rows.all();
    let best2: usize | null = null;
    let top2: usize | null = null;
    for (const item of rows3) {
      const len22 = len2(item);
      if (top2 === null || orderOf(len22, top2) >= 0) {
        best2 = len22;
        top2 = len22;
      }
    }
    const columns = best2 ?? 0;
    const rows4 = rows.all();
    let best3: usize | null = null;
    let top3: usize | null = null;
    for (const item of rows4) {
      const len = kindLen(item);
      if (top3 === null || orderOf(len, top3) >= 0) {
        best3 = len;
        top3 = len;
      }
    }
    const kinds = best3 ?? 0;
    const len3 = (row: Pinned<Row>): usize => row.messageLen;
    const rows5 = rows.all();
    let best4: usize | null = null;
    let top4: usize | null = null;
    for (const item of rows5) {
      const len32 = len3(item);
      if (top4 === null || orderOf(len32, top4) >= 0) {
        best4 = len32;
        top4 = len32;
      }
    }
    const messages = best4 ?? 0;
    const len4 = (row: Pinned<Row>): usize => visibleLen(row.rule.bytes());
    const rows6 = rows.all();
    let best5: usize | null = null;
    let top5: usize | null = null;
    for (const item of rows6) {
      const len42 = len4(item);
      if (top5 === null || orderOf(len42, top5) >= 0) {
        best5 = len42;
        top5 = len42;
      }
    }
    const rules = best5 ?? 0;
    // Every row is padded to the widest one. If that would exceed what ESLint can print ("Invalid string length"),
    // no row is padded.
    padded = saturatingAddUsize(padded, saturatingMulUsize(rows.length, messages));
    const isPadded = u64(padded) <= MAX_STRING_LENGTH;
    const text = pinned(new Buf());
    const rows7 = rows.all();
    for (let i = 0; i < rows7.length; i++) {
      const row = rows7[i];
      hasErrors ||= row.isError;
      text.length = 0;
      text.addShort(0x2020n, 2);
      pad(text, lines - row.line.length);
      text.add(row.line.bytes());
      text.addShort(0x2020n, 2);
      text.add(row.column.bytes());
      pad(text, columns - row.column.length + 2);
      if (row.isError) styled(text, color, RED, letters("error"));
      else styled(text, color, YELLOW, letters("warning"));
      pad(text, kinds - kindLen(row) + 2);
      text.add(row.message.bytes());
      const gap = isPadded ? messages - row.messageLen : 0;
      pad(text, gap + 2);
      if (row.rule.length !== 0) styled(text, color, DIM, (row.link ?? row.rule).bytes());
      pad(text, rules - visibleLen(row.rule.bytes()));
      text.truncate(trimJsWhitespaceEnd(text.bytes()).length);
      if (i > 0) out.push(10);
      const iterator = split(text.bytes(), letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i2 = count++;
        if (i2 > 0) out.push(10);
        writeLineWithPosition(out, color, line);
      }
    }
    out.addShort(0xa0an, 2);
  }
  const total = counts.errors + counts.warnings;
  if (total === 0) {
    out.truncate(start);
    return;
  }
  const summary = hasErrors ? RED : YELLOW;
  const text = pinned(new Buf());
  text.addShort(0x20969ce2n, 4);
  text.addDigits(total);
  text.addShort(0x6d656c626f727020n, 8);
  text.addText(plural(total));
  text.addShort(0x2820n, 2);
  text.addDigits(counts.errors);
  text.addShort(0x726f72726520n, 6);
  text.addText(plural(counts.errors));
  text.addShort(0x202cn, 2);
  text.addDigits(counts.warnings);
  text.addShort(0x676e696e72617720n, 8);
  text.addText(plural(counts.warnings));
  text.push(41);
  const text2 = text.bytes();
  const bold = pinned(new Buf(text2.length + 16));
  styled(bold, color, BOLD, text2);
  styled(out, color, summary, bold.bytes());
  out.push(10);
  if (counts.fixableErrors > 0 || counts.fixableWarnings > 0) {
    text.length = 0;
    text.addShort(0x2020n, 2);
    text.addDigits(counts.fixableErrors);
    text.addShort(0x726f72726520n, 6);
    text.addText(plural(counts.fixableErrors));
    text.addShort(0x20646e6120n, 5);
    text.addDigits(counts.fixableWarnings);
    text.addShort(0x676e696e72617720n, 8);
    text.addText(plural(counts.fixableWarnings));
    text.addText(" potentially fixable with the `--fix` option.");
    const text2 = text.bytes();
    const bold = pinned(new Buf(text2.length + 16));
    styled(bold, color, BOLD, text2);
    styled(out, color, summary, bold.bytes());
    out.push(10);
  }
  if (color) out.add(RESET.close);
}

/** Styles text like oxlint: whatever the style opens with, it closes with a reset. */
function styledUntilReset(out: Pinned<Buf>, color: boolean, style: Style, text: Bytes): void {
  "use inline";
  const style2 = new Style(style.open, RESET.close);
  styled(out, color, style2, text);
}

/** One row of oxlint's output. */
class OxlintRow implements Value {
  constructor(
    public line: usize,
    /** `line:column` */
    readonly position: Inline<Pinned<Buf>>,
    public message: Pinned<LintMessage>,
    readonly code: Inline<Pinned<Buf>>,
  ) {}

  moved(): OxlintRow {
    return new OxlintRow(this.line, this.position.moved(), this.message, this.code.moved());
  }

  become(this: Pinned<OxlintRow>, other: OxlintRow): void {
    this.line = other.line;
    this.position.become(other.position);
    this.message = other.message;
    this.code.become(other.code);
  }
}

/**
 * `filename` is oxlint's name for the file. It's empty for problems without a location, which oxlint lists under the
 * working directory.
 */
function writeFileAsOxlint(out: Pinned<Buf>, given: [boolean, Pinned<Meta>], filename: Bytes, rows: Lasting<OxlintRow[]>): void {
  const [color, meta] = given;
  const cwd = meta.cwd;
  if (rows.length === 0) return;
  sortSliceByKey2(rows, (it: Pinned<OxlintRow>): usize => it.line, usizeCmp);
  const buf = realPath(resolve(cwd, filename).bytes());
  const path = buf !== null ? pinned(toNative(buf)) : pinned(Buf.of(filename));
  out.push(10);
  styledUntilReset(out, color, UNDERLINE, path.bytes());
  out.push(10);
  let best: usize | null = null;
  let top: usize | null = null;
  for (const row of rows) {
    const item = row.position.length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const width = best ?? 0;
  for (const row of rows) {
    row.position.resize(width, ch(" "));
    out.addShort(0x2020n, 2);
    styledUntilReset(out, color, DIM, row.position.bytes());
    out.addShort(0x2020n, 2);
    if (oxlintIsError(row.message)) styledUntilReset(out, color, RED, letters("error"));
    else styledUntilReset(out, color, YELLOW, letters("warning"));
    out.addShort(0x2020n, 2);
    out.add(row.message.message.bytes());
    out.addShort(0x2020n, 2);
    styledUntilReset(out, color, DIM, cowDeref_U8s(linked(row.code.bytes(), row.message, meta)));
    out.push(10);
  }
}

/** Includes the final newline. */
export function writeAsOxlint(out: Pinned<Buf>, results: Lasting<FileResult[]>, meta: Pinned<Meta>): void {
  // oxlint checks nothing else: not whether it writes to a terminal, and not `FORCE_COLOR`.
  const hasNoColor = getenvZ(zBoxAsZstr(zBoxFromBytes(letters("NO_COLOR")))) !== null;
  const color = meta.colorOption ?? !hasNoColor;
  let total: usize = 0;
  let errors: usize = 0;
  const withoutLocation = pinned(new Records<OxlintRow>());
  for (const result of results) {
    if (result.messages.length === 0) continue;
    const source = Source.new(result, meta);
    const rows = pinned(new Records<OxlintRow>());
    for (const message of result.messages.all()) {
      total++;
      errors += bitOf(oxlintIsError(message));
      const info = pinned(source.info(message));
      const group = info.filename.length === 0 ? withoutLocation : rows;
      group.push(
        new OxlintRow(
          info.start.line,
          /* position */ Buf.ofText(`${info.start.line}:${info.start.column}`),
          message,
          (info.code ?? pinned(new Buf())).moved(),
        ),
      );
    }
    writeFileAsOxlint(out, [color, meta], source.name.bytes(), rows.all());
  }
  writeFileAsOxlint(out, [color, meta], NOTHING, withoutLocation.all());
  if (total === 0) return;
  const text = pinned(new Buf());
  text.addShort(0x20969ce2n, 4);
  text.addDigits(total);
  text.addShort(0x6d656c626f727020n, 8);
  text.addText(plural(total));
  text.addShort(0x2820n, 2);
  text.addDigits(errors);
  text.addShort(0x726f72726520n, 6);
  text.addText(plural(errors));
  text.addShort(0x202cn, 2);
  text.addDigits(total - errors);
  text.addShort(0x676e696e72617720n, 8);
  text.addText(plural(total - errors));
  text.push(41);
  out.push(10);
  styledUntilReset(out, color, errors > 0 ? RED : YELLOW, text.bytes());
  out.push(10);
}
