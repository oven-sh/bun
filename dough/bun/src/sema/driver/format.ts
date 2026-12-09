"use on demand";
"use among threads";
import { Buf, oneByte, orderOfBytes, trimAscii, trimAsciiEnd, trimAsciiStart, utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, orderOf } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, shownFloat64, tinted } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8, indexAtWidth, widthOfUtf8 } from "../../../rust/highway.ts";
import { saturatingAddU64 } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64, wrapU64 } from "dough";
import { Data, Kind0, Location, type Metadata, MetadataKind, Msg, allocPrint } from "../../ast/index.ts";
import { GITHUB_WORKSPACE } from "../../bun-core/env-var.ts";
import { githubActionProperty, usizeDigitCount } from "../../bun-core/fmt.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { Elapsed } from "../../bun-core/output.ts";
import { xmlEscapeEntity } from "../../bun-core/string/immutable/escape-html.ts";
import { reverseUsizeCmp, usizeCmp } from "../../common/answers.ts";
import { OfBytes4, OfU32AndBytes } from "../../common/manuals.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { bStringDisplayFmt, bStringFromBuf, bStringFromBytes, bStringFromString } from "../../model/bstr/bstring.ts";
import { lines as extSliceLines } from "../../model/bstr/ext-slice.ts";
import "../../model/bstr/ext-vec.ts";
import type { Duration } from "../../model/core/time.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { fromNative, toNative } from "./host.ts";
import { type Diagnostic, MAX_SHOWN_LINE, type Progress, type Report, TaskOutput } from "./index.ts";
import { Category, categoryName } from "../messages.ts";
import { getRelativePathFromDirectory, parentDirectory } from "../resolve.ts";
import { sharedSortBy, sharedSortByKey } from "../util.ts";

const SPINNER: Lasting<u32[]> = [10251, 10265, 10297, 10296, 10300, 10292, 10278, 10279, 10247, 10255];

const SPINNER_AT_HAND: Inline<Lasting<u32[]>, 10> = SPINNER.slice();

export const enum Layout {
  /** Source lines, underlines and a summary. */
  Pretty,
  /** `file(line,column): error TS1234: message`, as `tsc --pretty false` prints it. */
  Plain,
  /** One tag per error that contains the surrounding source, so the reader doesn't have to open the file. */
  Agent,
}

export class Style implements Value {
  constructor(
    readonly layout: Layout,
    readonly color: boolean,
    /** The directory that displayed paths are relative to, in the checker's path format. */
    readonly cwd: Bytes,
    /** `UseCaseSensitiveFileNames`: `Report.isCaseSensitive`. */
    readonly isCaseSensitive: boolean,
    /** Also print `::error` workflow commands, which GitHub Actions turns into annotations. */
    readonly githubAnnotations: boolean,
    /** The terminal width in columns. 0 if it's unknown or not a terminal. */
    readonly width: usize,
    /** `--all`: never group identical diagnostics. */
    readonly showAll: boolean,
  ) {}
}

/** Returns the path relative to the working directory, or the absolute path if that would need two or more `../`. */
function displayPath(path: Bytes, style: Style): Buf {
  const relative = pinned(relativePath(path, style.cwd, style));
  if (startsWithText(relative.bytes(), "../../")) return bStringFromBytes(toNative(path));
  return relative.moved();
}

/** `ConvertToRelativePath` */
function relativePath(path: Bytes, from: Bytes, style: Style): Buf {
  return bStringFromBuf(getRelativePathFromDirectory(from, path, style.isCaseSensitive));
}

/** Formats `1234` as `1,234`. */
function withCommas(n: usize): Buf {
  const print = allocPrint(`${n}`);
  const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
  const digits = pinned(bStringFromBuf(buf));
  const out = pinned(new Buf());
  for (let i = 0; i < digits.length; i++) {
    const c = digits.room[i];
    if (i > 0 && (digits.length - i) % 3 === 0) out.push(ch(","));
    out.push(c);
  }
  return out.moved();
}

export function plural(n: usize, one: Bytes, many: Bytes): Buf {
  const noun = n === 1 ? one : many;
  const print = allocPrint(`${formatted(f => bStringDisplayFmt(withCommas(n), f))} ${asUtf8(noun)}`);
  const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
  return bStringFromBuf(buf);
}

/**
 * The display width of `text` in terminal columns: two for most East Asian characters and for
 * emoji, zero for combining characters.
 */
function formatColumns(text: Bytes): usize {
  return widthOfUtf8(text);
}

/** The longest prefix of `text` that fits in `width` columns. */
function truncateToWidth(text: Bytes, width: usize): Bytes {
  "use inline";
  const end = indexAtWidth(text, width);
  return cut(text, 0, end);
}

/**
 * Converts `d` to input for `Msg.writeFormat`: the message, its location, and the last `max_lines` source
 * lines up to the line it starts on. Only an error includes its code.
 */
function toData(d: Pinned<Diagnostic>, style: Style, includesCode: boolean, maxLines: usize): Data {
  // Bun's own diagnostics have no code.
  const code = d.code;
  let text: Pinned<Buf>;
  if (code !== 0 && includesCode) {
    const print = allocPrint(`TS${code}: ${asUtf8(d.text.bytes())}`);
    const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
    text = bStringFromBuf(buf);
  } else {
    text = d.text.clone();
  }
  // Leading blank lines carry no information.
  const lines = subarray(d.source.room, 0, Math.min(d.source.length, ((d.line - d.sourceLine) >>> 0) + 1));
  const lines2 = subarray(lines, Math.max(lines.length - maxLines, 0));
  let count = 0;
  for (const item of lines2) {
    if (trimAscii(item).length !== 0) break;
    count++;
  }
  const lines3 = subarray(lines2, count);
  // An error on a blank line, for example at the end of the file, gets no source either, because the preceding line
  // would be mistaken for the error's line. Neither do lines that aren't hand-written, which would fill the screen.
  const isBlank = lines3.length === 0 || trimAscii(lines3[lines3.length - 1]).length === 0;
  const isHidden = isBlank || lines3.some(x => x.length > MAX_SHOWN_LINE);
  const lines4: Lasting<Bytes[]> = isHidden ? [] : lines3;
  let location: Location | null;
  if (d.path.length !== 0) {
    const buffer = pinned(displayPath(d.path.bytes(), style));
    const line = d.line | 0;
    const column = d.column | 0;
    const buffer2 = pinned(new Buf());
    let length = lines4.length;
    for (const it of lines4) length += it.length;
    buffer2.reserve(length);
    for (let i = 0; i < lines4.length; i++) {
      if (i > 0) buffer2.push(10);
      buffer2.add(lines4[i]);
    }
    const shown = buffer2.bytes();
    for (let i = 0; i < shown.length; i++) if (shown[i] === 9) shown[i] = 32;
    location = new Location(
      /* file */ buffer.bytes(),
      /* namespace */ letters("file"),
      /* lineText */ buffer2.bytes(),
      /* length */ 0,
      /* offset */ 0,
      line,
      column,
    );
  } else {
    location = null;
  }
  return new Data({ kind: CowKind.Owned, value: text }, location);
}

/** Bun's own diagnostics have no code. */
export function metadataOf(d: Pinned<Diagnostic>): Metadata {
  "use inline";
  if (d.code === 0) return { kind: MetadataKind.Build };
  return { kind: MetadataKind.TypeScript };
}

/** Converts `d` to a message of Bun's own log, with the related information as its notes. */
function toMsg(d: Pinned<Diagnostic>, style: Style): Msg {
  const all = d.related.all();
  const count = Math.min(all.length, MAX_RELATED);
  const category = d.category;
  let kind: Kind0;
  switch (category) {
    case Category.Error:
      kind = Kind0.Err;
      break;
    case Category.Warning:
      kind = Kind0.Warn;
      break;
    default:
      kind = Kind0.Note;
      break;
  }
  const data = toData(d, style, true, 3);
  const metadata = metadataOf(d);
  const vec = pinned(new Vec<Data>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) {
    const note = all[i];
    // A line that's already shown above isn't repeated.
    const isShown = isSame(note.path.bytes(), d.path.bytes()) && d.line >= note.line && d.line <= (note.line + 2) >>> 0;
    vec.push(toData(note, style, false, bitOf(!isShown)));
  }
  const notes = vec.all();
  return new Msg(kind, data, metadata, notes, /* redactSensitiveInformation */ false);
}

/** Formats `d` like Bun's own errors. `duplicates`: other diagnostics with the same code and message, when grouping. */
function writePretty(out: Pinned<Buf>, d: Pinned<Diagnostic>, duplicates: Lasting<Pinned<Diagnostic>[]>, style: Style): void {
  "use inline";
  const message = toMsg(d, style);
  style.color ? message.writeFormat_5(out, true) : message.writeFormat_5(out, false);
  out.push(10);
  if (duplicates.length !== 0) writeOccurrences(out, d, duplicates, style);
}

/** Writes `264 times in 6 files`, then the count for each file. The file list is never truncated. */
function writeOccurrences(out: Pinned<Buf>, first: Pinned<Diagnostic>, duplicates: Lasting<Pinned<Diagnostic>[]>, style: Style): void {
  const all: Lasting<Pinned<Diagnostic>[]> = [first];
  const index = pinned(HashMap.default2<[u32, Bytes], usize, typeof OfU32AndBytes>(OfU32AndBytes));
  const byFile = pinned(new Vec<[Pinned<Diagnostic>, usize]>());
  for (const d of all) {
    if (d.path.length === 0) continue;
    const at = index.getOrInsertWith([d.project, d.path.bytes()], () => {
      byFile.push([d, 0]);

      return byFile.length - 1;
    });
    byFile.room[at] = [byFile.room[at][0], byFile.room[at][1] + 1];
  }
  for (const d of duplicates) {
    if (d.path.length === 0) continue;
    const at = index.getOrInsertWith([d.project, d.path.bytes()], () => {
      byFile.push([d, 0]);

      return byFile.length - 1;
    });
    byFile.room[at] = [byFile.room[at][0], byFile.room[at][1] + 1];
  }
  sharedSortBy<[Pinned<Diagnostic>, usize]>(byFile.all(), (a, b) => orderOfBytes(a[0].path.bytes(), b[0].path.bytes()));
  const times = pinned(withCommas(duplicates.length + 1));
  let x: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(times, formatter);
    out.addText("    \u001b[1m\u001b[33m");
    out.addText(formatter.text);
    out.addText(" times\u001b[0m");
    x = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(times, formatter);
    out.addShort(0x20202020n, 4);
    out.addText(formatter.text);
    out.addShort(0x73656d697420n, 6);
    x = true;
  }
  // Errors without a file, e.g. when every project of a build is missing the `types` it lists.
  if (byFile.length === 0) {
    out.push(10);
    return;
  }
  if (byFile.length === 1 && first.path.length !== 0) {
    const lines = pinned(new Vec<u32>());
    for (const duplicate of duplicates) {
      if (duplicate.line === first.line) continue;
      lines.push(duplicate.line);
    }
    lines.dedup((x, y) => x === y);
    if (lines.length === 0) {
      out.addText(tinted(style.color, c => `${c.d} on this line${c.r}\n`));
      const x: true | null = true;
      return;
    }
    const more = lines.length > MAX_LINES_LISTED ? " \xe2\x80\xa6" : "";
    const noun = lines.length === 1 ? "line" : "lines";
    const all = lines.all();
    const count = Math.min(all.length, MAX_LINES_LISTED);
    const out2 = pinned(new Buf());
    for (let i = 0; i < count; i++) {
      const print = allocPrint(`${all[i]}`);
      const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
      const it = pinned(bStringFromBuf(buf));
      if (i > 0) out2.addShort(0x202cn, 2);
      out2.add(it.bytes());
    }
    let x: true | null;
    if (style.color) {
      out.addText("\u001b[2m in this file, next on ");
      out.addText(noun);
      out.addText(" \u001b[0m\u001b[33m");
      addAsUtf8(out, out2.bytes());
      out.addShort(0x6d325b1b6d305b1bn, 8);
      out.addText(more);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      out.addText(" in this file, next on ");
      out.addText(noun);
      out.push(32);
      addAsUtf8(out, out2.bytes());
      out.addText(more);
      out.push(10);
      x = true;
    }
    return;
  }
  const files = pinned(plural(byFile.length, letters("file"), letters("files")));
  let x2: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(files, formatter);
    out.addShort(0x206e69206d325b1bn, 8);
    out.addText(formatter.text);
    out.addShort(0xa6d305b1bn, 5);
    x2 = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(files, formatter);
    out.addShort(0x206e6920n, 4);
    out.addText(formatter.text);
    out.push(10);
    x2 = true;
  }
  sharedSortByKey<[Pinned<Diagnostic>, usize], usize>(
    byFile.all(),
    given => {
      const count = given[1];
      return count;
    },
    reverseUsizeCmp,
  );
  const width = pinned(withCommas(byFile.room[0][1])).length;
  const diagnostics = byFile.all();
  for (const [of, count] of diagnostics) {
    let x: true | null;
    if (style.color) {
      const how = Formatter.with(671088672, width, null);
      const formatter = new Formatter(how);
      bStringDisplayFmt(withCommas(count), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(displayPath(of.path.bytes(), style), formatter2);
      out.addShort(0x202020202020n, 6);
      out.addText(formatter.text);
      out.addShort(0x6d36335b1b2020n, 7);
      out.addText(formatter2.text);
      out.addText("\u001b[0m\u001b[2m:");
      out.addDigits(of.line);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const how = Formatter.with(671088672, width, null);
      const formatter = new Formatter(how);
      bStringDisplayFmt(withCommas(count), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(displayPath(of.path.bytes(), style), formatter2);
      out.addShort(0x202020202020n, 6);
      out.addText(formatter.text);
      out.addShort(0x2020n, 2);
      out.addText(formatter2.text);
      out.push(58);
      out.addDigits(of.line);
      out.push(10);
      x = true;
    }
  }
}

/** Line numbers listed for a group whose duplicates are all in one file. */
const MAX_LINES_LISTED: usize = 8;

/** Groups after the first `MAX_GROUPS` that still get a one-line entry. */
const MAX_COMPACT_GROUPS: usize = 15;

/** Related-information entries printed under a diagnostic. */
const MAX_RELATED: usize = 3;

/** Above this many diagnostics, identical ones are grouped instead of printed one by one. */
const GROUP_THRESHOLD: usize = 50;

/** Groups printed in full, with a source excerpt. */
const MAX_GROUPS: usize = 12;

/** `WriteFormatDiagnostic`. `path` is the file's `relativePath`. */
function writePlain(out: Pinned<Buf>, d: Pinned<Diagnostic>, path: Bytes): void {
  if (d.path.length !== 0) {
    addAsUtf8(out, path);
    out.push(40);
    out.addDigits(d.line);
    out.push(44);
    out.addDigits(d.column);
    out.addShort(0x203a29n, 3);
  }
  if (d.code === 0) {
    out.addText(categoryName(d.category));
    out.addShort(0x203an, 2);
    addAsUtf8(out, d.text.bytes());
    out.push(10);
    return;
  }
  const code = d.code;
  out.addText(categoryName(d.category));
  out.addShort(0x535420n, 3);
  out.addDigits(code);
  out.addShort(0x203an, 2);
  addAsUtf8(out, d.text.bytes());
  out.push(10);
}

/** Escapes an attribute value. Doesn't add the quotes. */
function attribute(text: Bytes): Buf {
  const out = pinned(new Buf());
  for (const c of text) out.add(xmlEscapeEntity(c) ?? oneByte(c));
  return out.moved();
}

/**
 * Writes the `<source>` element of a problem. `lines` isn't empty, and its first line has the number `first`. Carets
 * go below line number `at`, from column `from` up to column `to`, both 0-based. `to` is `null` for the end of the
 * line.
 */
export function writeAgentSource(out: Pinned<Buf>, first: u32, lines: Lasting<Bytes[]>, at: u32, given: [usize, usize | null]): void {
  const [from, to] = given;
  out.addText("<source>\n");
  const gutter = usizeDigitCount(first + lines.length - 1);
  const count = lines.length;
  for (let i = 0; i < count; i++) {
    const line = first + i;
    const text = lines[i];
    const text2 = pinned(replaceOwned(text, letters("\t"), letters(" ")));
    const how = Formatter.with(671088672, gutter, null);
    out.addText(how.number(String(line)));
    out.addShort(0x207c20n, 3);
    addAsUtf8(out, trimAsciiEnd(text2.bytes()));
    out.push(10);
    if (line === at) {
      const from2 = Math.min(from, text2.length);
      const to2 = Math.min(to ?? text2.length, text2.length);
      const carets = "^".repeat(Math.max(Math.max(to2 - from2, 0), 1));
      const how = Formatter.with(1744830496, gutter + 3 + from2, null);
      out.addText(how.padded(""));
      out.addText(carets);
      out.push(10);
    }
  }
  out.addText("</source>\n");
}

function writeAgent(out: Pinned<Buf>, d: Pinned<Diagnostic>, duplicates: Lasting<Pinned<Diagnostic>[]>, style: Style): void {
  out.push(60);
  out.addText(categoryName(d.category));
  if (d.path.length !== 0) {
    const formatter = new Formatter();
    bStringDisplayFmt(attribute(displayPath(d.path.bytes(), style).bytes()), formatter);
    out.addShort(0x223d656c696620n, 7);
    out.addText(formatter.text);
    out.addShort(0x223d656e696c2022n, 8);
    out.addDigits(d.line);
    out.addText('" column="');
    out.addDigits(d.column);
    out.push(34);
  }
  if (d.code !== 0) {
    out.addText(' code="TS');
    out.addDigits(d.code);
    out.push(34);
  }
  if (duplicates.length !== 0) {
    out.addShort(0x223d73656d697420n, 8);
    out.addDigits(duplicates.length + 1);
    out.push(34);
  }
  out.addShort(0xa3en, 2);
  out.add(d.text.bytes());
  out.push(10);
  const hasLongLine = d.source.all().some(x => x.length > MAX_SHOWN_LINE);
  if (d.source.length !== 0 && !hasLongLine) {
    // For an error that spans many lines, shows only its start. Leading and trailing blank lines carry no
    // information.
    const at = (d.line - d.sourceLine) >>> 0;
    const lines = d.source.all();
    let count = 0;
    while (count < at && trimAscii(lines[count]).length === 0) count++;
    let end = Math.min(lines.length, at + 3);
    while (end > at + 1 && trimAscii(lines[end - 1]).length === 0) end--;
    const to: usize | null = d.endLine === d.line ? d.endColumn - 1 : null;
    writeAgentSource(out, (d.sourceLine + (count >>> 0)) >>> 0, subarray(lines, count, Math.max(end, count)), d.line, [d.column - 1, to]);
  }
  for (const item of d.related.all()) {
    out.addShort(0x646574616c65723cn, 8);
    if (item.path.length !== 0) {
      const formatter = new Formatter();
      bStringDisplayFmt(attribute(displayPath(item.path.bytes(), style).bytes()), formatter);
      out.addShort(0x223d656c696620n, 7);
      out.addText(formatter.text);
      out.addShort(0x223d656e696c2022n, 8);
      out.addDigits(item.line);
      out.addText('" column="');
      out.addDigits(item.column);
      out.push(34);
    }
    out.push(62);
    addAsUtf8(out, item.text.bytes());
    out.addText("</related>\n");
  }
  const duplicates2 = pinned(new Vec<Pinned<Diagnostic>>());
  for (const duplicate of duplicates) {
    if (duplicate.path.length === 0) continue;
    duplicates2.push(duplicate);
  }
  if (duplicates2.length !== 0) {
    out.addShort(0x3e6f736c613cn, 6);
    const diagnostics = duplicates2.all();
    const count = Math.min(diagnostics.length, MAX_AGENT_LOCATIONS);
    for (let i = 0; i < count; i++) {
      const other = diagnostics[i];
      const formatter = new Formatter();
      bStringDisplayFmt(displayPath(other.path.bytes(), style), formatter);
      out.addText(i > 0 ? " " : "");
      out.addText(formatter.text);
      out.push(58);
      out.addDigits(other.line);
      out.push(58);
      out.addDigits(other.column);
    }
    if (duplicates2.length > MAX_AGENT_LOCATIONS) {
      out.addShort(0x20646e6120n, 5);
      out.addDigits(duplicates2.length - MAX_AGENT_LOCATIONS);
      out.addShort(0x65726f6d20n, 5);
    }
    out.addShort(0xa3e6f736c612f3cn, 8);
  }
  out.addShort(0x2f3cn, 2);
  out.addText(categoryName(d.category));
  out.addShort(0xa3en, 2);
}

const MAX_AGENT_LOCATIONS: usize = 10;

function writeGithubAnnotation(out: Pinned<Buf>, d: Pinned<Diagnostic>, style: Style): void {
  const category = d.category;
  let level: string;
  switch (category) {
    case Category.Error:
      level = "error";
      break;
    case Category.Warning:
      level = "warning";
      break;
    default:
      level = "notice";
      break;
  }
  out.addShort(0x3a3an, 2);
  out.addText(level);
  out.push(32);
  if (d.path.length !== 0) {
    // GitHub expects the path relative to the repository root, wherever the step runs.
    const path = GITHUB_WORKSPACE.get();
    const workspace: Pinned<Buf> | null = path !== null ? fromNative(path) : null;
    const from: Bytes = workspace !== null ? workspace.bytes() : style.cwd;
    const formatter = new Formatter();
    githubActionProperty(relativePath(d.path.bytes(), from, style).bytes()).fmt(formatter);
    out.addShort(0x3d656c6966n, 5);
    out.addText(formatter.text);
    out.addShort(0x3d656e696c2cn, 6);
    out.addDigits(d.line);
    out.addShort(0x3d6c6f632cn, 5);
    out.addDigits(d.column);
    out.addText(",endLine=");
    out.addDigits(d.endLine);
    out.addText(",endColumn=");
    out.addDigits(d.endColumn);
    out.push(44);
  }
  // (`github_action` leaves `%` unchanged.)
  const text = pinned(replaceOwned(replaceOwned(d.text.bytes(), letters("%"), letters("%25")).bytes(), letters("\r"), letters("%0D")));
  const text2 = pinned(replaceOwned(text.bytes(), letters("\n"), letters("%0A")));
  out.addShort(0x53543d656c746974n, 8);
  out.addDigits(d.code);
  out.addShort(0x3a3an, 2);
  addAsUtf8(out, text2.bytes());
  out.push(10);
}

/** Writes the diagnostics, in order. */
export function writeDiagnostics(out: Pinned<Buf>, report: Pinned<Report>, style: Style): void {
  // Groups span the whole report, not one task.
  const isGrouped = !report.isQuiet && shouldGroup(report, style);
  const tasks: Lasting<TaskOutput[]> = isGrouped ? [] : report.tasks.all();
  let trace = report.resolutionTrace.all();
  let diagnostics = report.diagnostics.all();
  let listedFiles = report.listedFiles.all();
  const x = trace.length;
  const count = (it: TaskOutput): usize => it.resolutionTrace;
  let sum: usize = 0;
  for (const task of tasks) sum += count(task);
  const resolutionTrace = x - Math.min(sum, trace.length);
  const diagnosticsX = diagnostics.length;
  const count2 = (it: TaskOutput): usize => it.diagnostics;
  let sum2: usize = 0;
  for (const task of tasks) sum2 += count2(task);
  const x2 = diagnosticsX - Math.min(sum2, diagnostics.length);
  const listedFilesX = listedFiles.length;
  const count3 = (it: TaskOutput): usize => it.listedFiles;
  let sum3: usize = 0;
  for (const task of tasks) sum3 += count3(task);
  const beforeTheTasks = new TaskOutput(resolutionTrace, x2, listedFilesX - Math.min(sum3, listedFiles.length));
  const all: Lasting<TaskOutput[]> = [beforeTheTasks];
  const count4 = 1 + tasks.length;
  for (let i = 0; i < count4; i++) {
    const task = i < 1 ? all[i] : tasks[i - 1];
    const ref = new Ref<Lasting<Pinned<Buf>[]>>(trace);
    const result = take_VecU8(ref, task.resolutionTrace);
    trace = ref.value;
    for (const line of result) {
      out.add(line.bytes());
      out.push(10);
    }
    const ref2 = new Ref<Lasting<Diagnostic[]>>(diagnostics);
    const diagnostics2 = take(ref2, task.diagnostics);
    diagnostics = ref2.value;
    // `QuietDiagnosticReporter`
    const reportDiagnostics: Lasting<Diagnostic[]> = report.isQuiet ? [] : diagnostics2;
    // Caches the previous diagnostic's file and its `relativePath`.
    let last: [Bytes, Pinned<Buf>] = [NOTHING, pinned(new Buf())];
    if (isGrouped) {
      writeGrouped(out, report, style);
    } else {
      const start = out.length;
      for (let at = 0; at < reportDiagnostics.length; at++) {
        const reportDiagnostic = reportDiagnostics[at];
        // The rest will take about as much each.
        if (at === 64)
          out.reserveExactly(Math.min(Math.trunc((out.length - start) / 56), 0x400) * Math.min(reportDiagnostics.length, 0x10000));
        switch (style.layout) {
          case Layout.Pretty:
            writePretty(out, reportDiagnostic, [], style);
            out.push(10);
            break;
          case Layout.Plain:
            if (!isSame(last[0], reportDiagnostic.path.bytes()))
              last = [reportDiagnostic.path.bytes(), relativePath(reportDiagnostic.path.bytes(), style.cwd, style)];
            writePlain(out, reportDiagnostic, last[1].bytes());
            break;
          default:
            writeAgent(out, reportDiagnostic, [], style);
            break;
        }
      }
    }
    if (style.githubAnnotations) {
      for (const reportDiagnostic of reportDiagnostics) writeGithubAnnotation(out, reportDiagnostic, style);
    }
    const ref3 = new Ref<Lasting<Pinned<Buf>[]>>(listedFiles);
    const result2 = take_VecU8(ref3, task.listedFiles);
    listedFiles = ref3.value;
    for (const line of result2) {
      out.add(line.bytes());
      out.push(10);
    }
  }
}

function take(rest: Ref<Lasting<Diagnostic[]>>, count: usize): Lasting<Diagnostic[]> {
  "use inline";
  const at = Math.min(count, rest.value.length);
  const taken = subarray(rest.value, 0, at);
  const after = subarray(rest.value, at);
  rest.value = after;
  return taken;
}

function take_VecU8(rest: Ref<Lasting<Pinned<Buf>[]>>, count: usize): Lasting<Pinned<Buf>[]> {
  const at = Math.min(count, rest.value.length);
  const taken = subarray(rest.value, 0, at);
  const after = subarray(rest.value, at);
  rest.value = after;
  return taken;
}

/** The first line of a message. For TS2769 that line is always the same, so use the first specific reason under it. */
function summaryLine(text: Bytes): Bytes {
  const lines = pinned(extSliceLines(text));
  const first = lines.next() ?? NOTHING;
  if (!isText(first, "No overload matches this call.")) return first;
  let found: Bytes | null = null;
  for (let next = lines.next(); next !== null; next = lines.next()) {
    const line = trimAsciiStart(next);
    if (!startsWithText(line, "Overload ") && !startsWithText(line, "The last overload gave")) {
      found = line;
      break;
    }
  }
  return found ?? first;
}

/** Plain output is never grouped, because tools parse it. */
function shouldGroup(report: Pinned<Report>, style: Style): boolean {
  "use inline";
  return style.layout !== Layout.Plain && !style.showAll && report.diagnostics.length > GROUP_THRESHOLD;
}

/**
 * Groups diagnostics by (code, message) and prints the largest groups first, each once with its number of occurrences
 * per file. A project with thousands of errors usually has a few root causes, and this puts them at the top.
 */
function writeGrouped(out: Pinned<Buf>, report: Pinned<Report>, style: Style): void {
  const index = pinned(HashMap.default2<[u32, Bytes], usize, typeof OfU32AndBytes>(OfU32AndBytes));
  const groups = pinned(new Vec<Pinned<Vec<Pinned<Diagnostic>>>>());
  for (const diagnostic of report.diagnostics.all()) {
    const at = index.getOrInsertWith([diagnostic.code, diagnostic.text.bytes()], () => {
      groups.push(new Vec<Pinned<Diagnostic>>());

      return groups.length - 1;
    });
    groups.room[at].push(diagnostic);
  }
  // The sort is stable, so ties stay in source order.
  sharedSortByKey<Pinned<Vec<Pinned<Diagnostic>>>, usize>(groups.all(), group => group.length, reverseUsizeCmp);
  const groupsShown = Math.min(groups.length, MAX_GROUPS);
  for (let i = 0; i < groupsShown; i++) {
    const group = groups.room[i];
    if (style.layout === Layout.Agent) {
      writeAgent(out, group.room[0], subarray(group.room, 1, group.length), style);
    } else {
      writePretty(out, group.room[0], subarray(group.room, 1, group.length), style);
      out.push(10);
    }
  }
  const compactCount = Math.min(groups.length - groupsShown, MAX_COMPACT_GROUPS);
  if (style.layout === Layout.Pretty && compactCount > 0) {
    const width = pinned(withCommas(groups.room[groupsShown].length)).length;
    const to = groupsShown + compactCount;
    for (let i = groupsShown; i < to; i++) {
      const group = groups.room[i];
      const first = group.room[0];
      let x: true | null;
      if (style.color) {
        const how = Formatter.with(671088672, width, null);
        const formatter = new Formatter(how);
        bStringDisplayFmt(withCommas(group.length), formatter);
        const how2 = Formatter.with(134217760, 6, null);
        out.addShort(0x2020n, 2);
        out.addText(formatter.text);
        out.addShort(0x53546d325b1b2020n, 8);
        out.addText(how2.number(String(first.code)));
        out.addShort(0x6d305b1bn, 4);
        x = true;
      } else {
        const how = Formatter.with(671088672, width, null);
        const formatter = new Formatter(how);
        bStringDisplayFmt(withCommas(group.length), formatter);
        const how2 = Formatter.with(134217760, 6, null);
        out.addShort(0x2020n, 2);
        out.addText(formatter.text);
        out.addShort(0x53542020n, 4);
        out.addText(how2.number(String(first.code)));
        x = true;
      }
      const reported = summaryLine(first.text.bytes());
      const print = allocPrint(`${formatted(f => bStringDisplayFmt(displayPath(first.path.bytes(), style), f))}:${first.line}`);
      const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
      const firstLocation = pinned(bStringFromBuf(buf));
      // Truncate the message to the terminal width. Append the first location only if it fits.
      let room: usize;
      if (style.width === 0) {
        room = USIZE_MAX;
      } else {
        const columns = style.width;
        room = Math.max(columns - (width + 12), 0);
      }
      const clipped = truncateToWidth(reported, room);
      out.add(clipped);
      if (clipped.length < reported.length) {
        out.addText(tinted(style.color, c => `${c.d}\xe2\x80\xa6${c.r}`));
        const x: true | null = true;
      } else if (first.path.length !== 0 && formatColumns(reported) + formatColumns(firstLocation.bytes()) + 2 <= room) {
        let x: true | null;
        if (style.color) {
          const formatter = new Formatter();
          bStringDisplayFmt(firstLocation, formatter);
          out.addShort(0x6d325b1b2020n, 6);
          out.addText(formatter.text);
          out.addShort(0x6d305b1bn, 4);
          x = true;
        } else {
          const formatter = new Formatter();
          bStringDisplayFmt(firstLocation, formatter);
          out.addShort(0x2020n, 2);
          out.addText(formatter.text);
          x = true;
        }
      }
      out.push(10);
    }
    out.push(10);
  }
  const groupsShown2 = style.layout === Layout.Pretty ? groupsShown + compactCount : groupsShown;
  let sum: usize = 0;
  for (let i = groupsShown2; i < groups.length; i++) sum += groups.room[i].length;
  if (sum === 0) return;
  const errors = pinned(plural(sum, letters("more error"), letters("more errors")));
  const more = pinned(plural(groups.length - groupsShown2, letters("other kind"), letters("other kinds")));
  if (style.layout === Layout.Agent) {
    const formatter = new Formatter();
    bStringDisplayFmt(errors, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(more, formatter2);
    out.addText("<not-shown>");
    out.addText(formatter.text);
    out.addShort(0x20666f20n, 4);
    out.addText(formatter2.text);
    out.addText(". Run `bun check --all` to list every error, or `bun check <path>` to check one file or directory.</not-shown>\n");
    return;
  }
  let x: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(errors, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(more, formatter2);
    out.addShort(0x6d315b1bn, 4);
    out.addText(formatter.text);
    out.addShort(0x20666f20n, 4);
    out.addText(formatter2.text);
    out.addText(
      "\u001b[0m\u001b[2m not shown\u001b[0m\n  \u001b[36mbun check --all \u001b[0m\u001b[2m  show every error\u001b[0m\n  \u001b[36mbun check <path>\u001b[0m\u001b[2m  check one file or directory\u001b[0m\n\n",
    );
    x = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(errors, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(more, formatter2);
    out.addText(formatter.text);
    out.addShort(0x20666f20n, 4);
    out.addText(formatter2.text);
    out.addText(" not shown\n  bun check --all   show every error\n  bun check <path>  check one file or directory\n\n");
    x = true;
  }
}

/** Writes the progress as a line that overwrites the previous one. `tick`: the number of times it has been drawn. */
export function writeProgress(out: Pinned<Buf>, progress: Pinned<Progress>, style: Style, tick: usize): void {
  out.add(ERASE_LINE);
  let x: true | null;
  if (style.color) {
    const at = tick % 10;
    out.addShort(0x6d36335b1bn, 5);
    out.addText(utf8Of(SPINNER_AT_HAND[at]));
    out.addShort(0x6d305b1bn, 4);
    x = true;
  } else {
    out.addText(utf8Of(SPINNER_AT_HAND[tick % 10]));
    x = true;
  }
  const total = progress.toCheckAt[0];
  const done = progress.checkedAt[0];
  if (total === 0) {
    out.addText(tinted(style.color, c => ` Loading${c.d}\xe2\x80\xa6${c.r}`));
    const x: true | null = true;
    return;
  }
  out.addText(" Checking ");
  // The bar is shown only if the terminal is wide enough.
  if (style.width === 0 || style.width >= 72) {
    const bytes = Math.max(progress.bytesToCheckAt[0], 1);
    const filled = Math.min(Math.trunc((progress.bytesCheckedAt[0] * BAR) / bytes), BAR);
    let x: true | null;
    if (style.color) {
      out.addShort(0x6d36335b1bn, 5);
      out.addText("\xe2\x94\x81".repeat(filled));
      out.addShort(0x6d325b1b6d305b1bn, 8);
      out.addText("\xe2\x94\x81".repeat(BAR - filled));
      out.addShort(0x206d305b1bn, 5);
      x = true;
    } else {
      out.addText("\xe2\x94\x81".repeat(filled));
      out.addText("\xe2\x94\x81".repeat(BAR - filled));
      out.push(32);
      x = true;
    }
  }
  let x2: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(withCommas(done), formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(withCommas(total), formatter2);
    out.addText(formatter.text);
    out.addShort(0x202f206d325b1bn, 7);
    out.addText(formatter2.text);
    out.addText(" files\u001b[0m");
    x2 = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(withCommas(done), formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(withCommas(total), formatter2);
    out.addText(formatter.text);
    out.addShort(0x202f20n, 3);
    out.addText(formatter2.text);
    out.addShort(0x73656c696620n, 6);
    x2 = true;
  }
  const errors = progress.errorsAt[0];
  if (errors === 0) return;
  let x3: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(plural(errors, letters("error"), letters("errors")), formatter);
    out.addText("\u001b[2m, \u001b[0m\u001b[31m");
    out.addText(formatter.text);
    out.addShort(0x6d305b1bn, 4);
    x3 = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(plural(errors, letters("error"), letters("errors")), formatter);
    out.addShort(0x202cn, 2);
    out.addText(formatter.text);
    x3 = true;
  }
}

const BAR: usize = 24;

/** Moves the cursor to the start of the line and erases the line. */
export const ERASE_LINE: Bytes = letters("\r\u001b[2K");

/** True if any diagnostic is about a global or module that `@types/bun` declares. */
function isMissingBunTypes(report: Pinned<Report>): boolean {
  "use inline";
  return report.diagnostics.all().some(x => isAboutBunTypes(x));
}

/** True if `d` is about a global or module that `@types/bun` declares. */
export function isAboutBunTypes(d: Pinned<Diagnostic>): boolean {
  switch (d.code) {
    case 2584:
      // `Cannot find name 'console'. Do you need to change your target library? ..` `document` gets the same code,
      // but it isn't Bun's.
      return startsWithText(d.text.bytes(), "Cannot find name 'console'.");
    case 2307:
      // `Cannot find module 'bun:test' or its corresponding type declarations.`
      return startsWithText(d.text.bytes(), "Cannot find module 'bun:") || startsWithText(d.text.bytes(), "Cannot find module 'bun'");
    case 2867:
    case 2868:
      // `Cannot find name 'Bun'. Do you need to install type definitions for Bun? ..`
      return true;
    case 2688:
      return startsWithText(d.text.bytes(), "Cannot find type definition file for 'bun'.");
    default:
      return false;
  }
}

/** `--timing`: the files that took longest to check, the longest first. */
export function writeSlowestFiles(out: Pinned<Buf>, report: Pinned<Report>, style: Style): void {
  const timeOf2 = pinned(HashMap.default2<Bytes, Duration, typeof OfBytes4>(OfBytes4));
  const all = report.timesOfFiles.all();
  for (const [path, time] of all) {
    const duration = timeOf2.findOrInsert(path.bytes(), 0n);
    timeOf2.rows.values.room[duration] = wrapU64(timeOf2.rows.values.room[duration] + time);
  }
  const iterator = pinned(timeOf2.intoIter());
  const slowest = pinned(new Vec<[Bytes, u64]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) slowest.push(next);
  sharedSortBy<[Bytes, Duration]>(slowest.all(), (a, b) => {
    const order = orderOf(b[1], a[1]);
    return order !== 0 ? order : orderOfBytes(a[0], b[0]);
  });
  slowest.truncate(SHOWN);
  if (slowest.length === 0) return;
  out.addText("  slowest files:\n");
  const bytess = slowest.all();
  const times = pinned(new Vec<Pinned<Buf>>());
  times.reserve(bytess.length);
  for (const [, time] of bytess) {
    const how = Formatter.with(1879048224, null, 1);
    const cow = allocPrint(`${how.number(shownFloat64((Number(time) / 1000000000) * 1000, how.precision))}ms`);
    const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
    times.push(bStringFromBuf(buf));
  }
  const width = times.room[0].length;
  const slowestBytess = slowest.all();
  const bufs = times.all();
  const count = Math.min(slowestBytess.length, bufs.length);
  for (let i = 0; i < count; i++) {
    const path = slowestBytess[i][0];
    const time = bufs[i];
    const path2 = pinned(relativePath(path, style.cwd, style));
    const how = Formatter.with(671088672, width, null);
    const formatter = new Formatter(how);
    bStringDisplayFmt(time, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(path2, formatter2);
    out.addShort(0x20202020n, 4);
    out.addText(formatter.text);
    out.addShort(0x2020n, 2);
    out.addText(formatter2.text);
    out.push(10);
  }
}

const SHOWN: usize = 10;

/** Warnings, notes, the error count, then a per-file error count for every file. */
export function writeSummary(out: Pinned<Buf>, report: Pinned<Report>, style: Style): void {
  const all = report.diagnostics.all();
  const index = pinned(HashMap.default2<[u32, Bytes], usize, typeof OfU32AndBytes>(OfU32AndBytes));
  const byFile = pinned(new Vec<[Pinned<Diagnostic>, usize]>());
  for (const item of all) {
    if (!(item.category === Category.Error && item.path.length !== 0)) continue;
    const at = index.getOrInsertWith([item.project, item.path.bytes()], () => {
      byFile.push([item, 0]);

      return byFile.length - 1;
    });
    byFile.room[at] = [byFile.room[at][0], byFile.room[at][1] + 1];
  }
  sharedSortBy<[Pinned<Diagnostic>, usize]>(byFile.all(), (a, b) => orderOfBytes(a[0].path.bytes(), b[0].path.bytes()));
  const filesWithErrors = byFile.length;
  for (const file of report.incomplete.all()) {
    let x: true | null;
    if (style.color) {
      out.addText("\u001b[31merror\u001b[0m\u001b[2m:\u001b[0m ");
      addAsUtf8(out, file.message(relativePath(file.path.bytes(), style.cwd, style).bytes()).bytes());
      out.push(10);
      x = true;
    } else {
      out.addShort(0x203a726f727265n, 7);
      addAsUtf8(out, file.message(relativePath(file.path.bytes(), style.cwd, style).bytes()).bytes());
      out.push(10);
      x = true;
    }
  }
  // A repository can have a hundred fixtures that nobody installs.
  const notInstalleds = report.notInstalled.all();
  const count = Math.min(notInstalleds.length, MAX_MANIFESTS_LISTED);
  for (let i = 0; i < count; i++) {
    const it = notInstalleds[i];
    const n = it.names.length;
    let verb: string;
    let bString: Pinned<Buf>;
    if (n === 1) {
      verb = "is";
      bString = bStringFromString("1 dependency");
    } else {
      const print = allocPrint(`${n} dependencies`);
      const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
      verb = "are";
      bString = bStringFromBuf(buf);
    }
    const manifest = pinned(relativePath(it.manifest.bytes(), style.cwd, style));
    let cwdFlag: Pinned<Buf>;
    if (it.isCwdManifest) {
      cwdFlag = new Buf();
    } else {
      const print = allocPrint(` --cwd=${asUtf8(parentDirectory(manifest.bytes()))}`);
      const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
      cwdFlag = bStringFromBuf(buf);
    }
    let x: true | null;
    if (style.color) {
      const formatter = new Formatter();
      bStringDisplayFmt(bString, formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(manifest, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(cwdFlag, formatter3);
      out.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
      out.addText(formatter.text);
      out.addShort(0x206e6920n, 4);
      out.addText(formatter2.text);
      out.push(32);
      out.addText(verb);
      out.addText(" not installed. Run: \u001b[36mbun install");
      out.addText(formatter3.text);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const formatter = new Formatter();
      bStringDisplayFmt(bString, formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(manifest, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(cwdFlag, formatter3);
      out.addShort(0x203a65746f6en, 6);
      out.addText(formatter.text);
      out.addShort(0x206e6920n, 4);
      out.addText(formatter2.text);
      out.push(32);
      out.addText(verb);
      out.addText(" not installed. Run: bun install");
      out.addText(formatter3.text);
      out.push(10);
      x = true;
    }
  }
  const more = Math.max(report.notInstalled.length - MAX_MANIFESTS_LISTED, 0);
  if (more === 1) {
    out.addText(
      tinted(style.color, c => `${c.blue}note${c.r}${c.d}:${c.r} 1 more package.json has dependencies that are not installed.\n`),
    );
    const x: true | null = true;
  } else if (more > 1) {
    let x: true | null;
    if (style.color) {
      out.addText("\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m ");
      out.addDigits(more);
      out.addText(" more package.json files have dependencies that are not installed.\n");
      x = true;
    } else {
      out.addShort(0x203a65746f6en, 6);
      out.addDigits(more);
      out.addText(" more package.json files have dependencies that are not installed.\n");
      x = true;
    }
  }
  // `bun install` installs them too.
  const reportNotInstalleds = report.notInstalled.all();
  let found: boolean = false;
  outer: for (const reportNotInstalled of reportNotInstalleds) {
    for (const name of reportNotInstalled.names.all()) {
      if (isText(name.bytes(), "@types/bun")) {
        found = true;
        break outer;
      }
    }
  }
  if (isMissingBunTypes(report) && !found) {
    if (report.hasBunTypesInstalled) {
      out.addText(
        tinted(
          style.color,
          c =>
            `${c.blue}note${c.r}${c.d}:${c.r} Bun's type definitions (console, fetch, Bun, bun:test) are installed, but tsconfig.json does not include them. Add to compilerOptions: ${c.cyan}"types": ["bun"]${c.r}\n`,
        ),
      );
      const x: true | null = true;
    } else {
      out.addText(
        tinted(
          style.color,
          c =>
            `${c.blue}note${c.r}${c.d}:${c.r} Bun's type definitions (console, fetch, Bun, bun:test) are not installed. Run: ${c.cyan}bun add -d @types/bun${c.r}\n`,
        ),
      );
    }
  }
  if (report.followsReferences) {
    out.addText(
      tinted(
        style.color,
        c =>
          `${c.blue}note${c.r}${c.d}:${c.r} tsconfig.json has no files of its own. Checked the projects it references, like ${c.cyan}tsc -b${c.r}.\n`,
      ),
    );
  }
  if (report.filesNotChecked > 0) {
    const formatter = new Formatter();
    bStringDisplayFmt(plural(report.filesNotChecked, letters("file"), letters("files")), formatter);
    out.addText(tinted(style.color, c => `${c.blue}note${c.r}${c.d}:${c.r} Stopped before type checking `));
    out.addText(formatter.text);
    out.addText(". Fix the errors above to see the rest.\n");
  }
  const errors = report.errorCount();
  const took = new Elapsed(style.color, (Number(saturatingAddU64(report.loadTime, report.checkTime)) / 1000000000) * 1000);
  const print = allocPrint(` ${displayed(took)}`);
  const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
  const took2 = pinned(bStringFromBuf(buf));
  let projects: Pinned<Buf>;
  if (report.projectsChecked === 0) {
    projects = new Buf();
  } else {
    const n = report.projectsChecked;
    const print = allocPrint(` across ${formatted(f => bStringDisplayFmt(plural(n, letters("project"), letters("projects")), f))}`);
    const buf: Pinned<Buf> = print.kind === CowKind.Borrowed ? Buf.of(print.value) : print.value;
    projects = bStringFromBuf(buf);
  }
  const checked = pinned(plural(report.filesChecked, letters("file"), letters("files")));
  if (errors === 0 && report.incomplete.length !== 0) {
    let x: true | null;
    if (style.color) {
      const formatter = new Formatter();
      bStringDisplayFmt(plural(report.incomplete.length, letters("file"), letters("files")), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(checked, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(projects, formatter3);
      const formatter4 = new Formatter();
      bStringDisplayFmt(took2, formatter4);
      out.addText("\u001b[1m\u001b[31mCould not finish checking ");
      out.addText(formatter.text);
      out.addText("\u001b[0m\u001b[2m, checked ");
      out.addText(formatter2.text);
      out.addText(formatter3.text);
      out.addText(formatter4.text);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const formatter = new Formatter();
      bStringDisplayFmt(plural(report.incomplete.length, letters("file"), letters("files")), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(checked, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(projects, formatter3);
      const formatter4 = new Formatter();
      bStringDisplayFmt(took2, formatter4);
      out.addText("Could not finish checking ");
      out.addText(formatter.text);
      out.addText(", checked ");
      out.addText(formatter2.text);
      out.addText(formatter3.text);
      out.addText(formatter4.text);
      out.push(10);
      x = true;
    }
    return;
  }
  if (errors === 0) {
    let x: true | null;
    if (style.color) {
      const formatter = new Formatter();
      bStringDisplayFmt(checked, formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(projects, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(took2, formatter3);
      out.addText("\u001b[32m\xe2\x9c\x93\u001b[0m No type errors\u001b[2m in ");
      out.addText(formatter.text);
      out.addText(formatter2.text);
      out.addText(formatter3.text);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const formatter = new Formatter();
      bStringDisplayFmt(checked, formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(projects, formatter2);
      const formatter3 = new Formatter();
      bStringDisplayFmt(took2, formatter3);
      out.addText("\xe2\x9c\x93 No type errors in ");
      out.addText(formatter.text);
      out.addText(formatter2.text);
      out.addText(formatter3.text);
      out.push(10);
      x = true;
    }
    return;
  }
  const bString = pinned(plural(errors, letters("error"), letters("errors")));
  let x: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(bString, formatter);
    out.addText("\u001b[1m\u001b[31mFound ");
    out.addText(formatter.text);
    out.addShort(0x6d305b1bn, 4);
    x = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(bString, formatter);
    out.addShort(0x20646e756f46n, 6);
    out.addText(formatter.text);
    x = true;
  }
  if (filesWithErrors > 0) {
    const formatter = new Formatter();
    bStringDisplayFmt(plural(filesWithErrors, letters("file"), letters("files")), formatter);
    out.addShort(0x206e6920n, 4);
    out.addText(formatter.text);
  }
  let x2: true | null;
  if (style.color) {
    const formatter = new Formatter();
    bStringDisplayFmt(checked, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(projects, formatter2);
    const formatter3 = new Formatter();
    bStringDisplayFmt(took2, formatter3);
    out.addText("\u001b[2m, checked ");
    out.addText(formatter.text);
    out.addText(formatter2.text);
    out.addText(formatter3.text);
    out.addShort(0xa6d305b1bn, 5);
    x2 = true;
  } else {
    const formatter = new Formatter();
    bStringDisplayFmt(checked, formatter);
    const formatter2 = new Formatter();
    bStringDisplayFmt(projects, formatter2);
    const formatter3 = new Formatter();
    bStringDisplayFmt(took2, formatter3);
    out.addText(", checked ");
    out.addText(formatter.text);
    out.addText(formatter2.text);
    out.addText(formatter3.text);
    out.push(10);
    x2 = true;
  }
  if (filesWithErrors < 2) return;
  out.push(10);
  // Never truncated. In a terminal the end of the output is what stays on screen, so the files with the most errors
  // go last.
  if (style.layout === Layout.Pretty) {
    sharedSortByKey(
      byFile.all(),
      given => {
        const count = given[1];
        return count;
      },
      usizeCmp,
    );
  }
  const diagnostics = byFile.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const diagnostic of diagnostics) {
    const item = pinned(withCommas(diagnostic[1])).length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const width = best ?? 1;
  const byFileDiagnostics = byFile.all();
  for (const [first, count] of byFileDiagnostics) {
    const path =
      style.layout === Layout.Plain
        ? pinned(relativePath(first.path.bytes(), style.cwd, style))
        : pinned(displayPath(first.path.bytes(), style));
    let x: true | null;
    if (style.color) {
      const how = Formatter.with(671088672, width, null);
      const formatter = new Formatter(how);
      bStringDisplayFmt(withCommas(count), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(path, formatter2);
      out.addShort(0x2020n, 2);
      out.addText(formatter.text);
      out.addShort(0x6d36335b1b2020n, 7);
      out.addText(formatter2.text);
      out.addText("\u001b[0m\u001b[2m:");
      out.addDigits(first.line);
      out.addShort(0xa6d305b1bn, 5);
      x = true;
    } else {
      const how = Formatter.with(671088672, width, null);
      const formatter = new Formatter(how);
      bStringDisplayFmt(withCommas(count), formatter);
      const formatter2 = new Formatter();
      bStringDisplayFmt(path, formatter2);
      out.addShort(0x2020n, 2);
      out.addText(formatter.text);
      out.addShort(0x2020n, 2);
      out.addText(formatter2.text);
      out.push(58);
      out.addDigits(first.line);
      out.push(10);
      x = true;
    }
  }
}

const MAX_MANIFESTS_LISTED: usize = 3;
