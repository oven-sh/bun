"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes, stripSuffix, trimAscii, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isAsciiAlphanumeric, isAsciiBlank, isAsciiDigit, isSame, startsWithText } from "../../../rust/bytes.ts";
import { parseU32 } from "../../../rust/integers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, i64, latin1, letters } from "dough";
import type { Span } from "../diagnostics.ts";
import type { Entry } from "./sink.ts";
import { CodesCode, codeNumber } from "../diagnostic-codes.ts";
import { Kind0, type Msg } from "../../ast/index.ts";
import { indexOfAny, lastIndexOfAny } from "../../bun-core/string/immutable.ts";
import { Split } from "../../model/core/slice/iter.ts";
import { FileOrigin } from "../../sema/check/aot/diagnostic-effect.ts";
import type { FileAnalysis } from "../../sema/file-analysis.ts";
import { type ExprId, IGNORE_COMMENT_MARKER } from "../../sema/hir.ts";
import { type ImportSite, ImportSpecifierKind, importSiteKindCall, importSiteKindLoadsModule } from "../../sema/import-sites.ts";

export class IgnoreComment implements Value {
  constructor(
    readonly file: Inline<Pinned<Buf>>,
    readonly line: i64,
    readonly silencedCode: Span,
    readonly codes: Inline<Pinned<Vec<Pinned<IgnoredCode>>>>,
  ) {}
}

export class IgnoredCode implements Value {
  constructor(
    public number: u32,
    public hasSilenced: boolean,
    public hasMetError: boolean,
    public complaint: Msg | null,
    readonly errorComplaint: Msg | null,
  ) {}
}

export class IgnoreCommentOptions implements Value {
  constructor(
    readonly shouldReportStale: boolean,
    readonly shouldListSilenced: boolean,
  ) {}
}

export const COMPUTED_IMPORT_PATH: u32 = 0x186e0;

export function canBeSilenced(number: u32): boolean {
  "use inline";
  return number >= 0x186a0 && number <= 0x18a87 && number !== codeNumber(CodesCode.IgnoreCommentSilencesNothing);
}

export function textAfterMarker(text: Bytes, given: [u32, u32]): Bytes | null {
  const [marker, end] = given;
  if (!(marker <= end && end <= text.length)) return null;
  const comment = text.subarray(marker, end);
  const rest2 = stripPrefixBytes(comment, IGNORE_COMMENT_MARKER);
  if (rest2 === null) return null;
  const rest = stripSuffix(rest2, "*/") ?? rest2;
  return rest.length === 0 || isAsciiBlank(rest[0]) ? rest : null;
}

function startOfLine(text: Bytes, at: usize): usize {
  let before: usize = at;
  for (;;) {
    const found = lastIndexOfAny(text.subarray(0, before), letters("\n\r\xe2"));
    if (found === null) break;
    const x = text.subarray(found);
    if (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)) return found + 3;
    if (x.length >= 1 && x[0] === 226) before = found;
    else return found + 1;
  }
  return 0;
}

function endOfLine(text: Bytes, at: usize): usize {
  let end: usize = at;
  for (;;) {
    const found = indexOfAny(text.subarray(end), letters("\n\r\xe2"));
    if (found === null) break;
    end += found;
    const x = text.subarray(end);
    if (!(x.length >= 1 && x[0] === 226)) return end;
    const textX = text.subarray(end);
    if (textX.length >= 3 && textX[1] === 128 && (textX[2] === 168 || textX[2] === 169)) return end;
    end++;
  }
  return text.length;
}

function skipLineTerminator(text: Bytes, at: usize): usize {
  const x = text.subarray(at);
  if (x.length >= 2 && x[0] === 13 && x[1] === 10) return at + 2;
  if (x.length >= 1 && x[0] === 226) return at + 3;
  if (x.length >= 1) return at + 1;
  return at;
}

export function findSilencedCode(text: Bytes, given: [u32, u32]): usize {
  const [marker, end] = given;
  const lineStart = startOfLine(text, marker);
  const lineEnd = endOfLine(text, end);
  const skipBlanks = (from: usize, to: usize): usize => to - trimAsciiStart(text.subarray(from, to)).length;
  const opening = trimAscii(text.subarray(lineStart, marker));
  if (!opening.every(x => x === 47 || x === 42 || x === 123)) return skipBlanks(lineStart, marker);
  const rest = trimAscii(text.subarray(end, lineEnd));
  if (!(rest.length === 0 || (rest.length === 1 && rest[0] === ch("}")))) return skipBlanks(end, lineEnd);
  let lineEnd2: usize = lineEnd;
  while (lineEnd2 < text.length) {
    const lineStart = skipLineTerminator(text, lineEnd2);
    lineEnd2 = endOfLine(text, lineStart);
    const code = skipBlanks(lineStart, lineEnd2);
    if (code < lineEnd2 && !startsWithText(text.subarray(code), "//")) return code;
  }
  return text.length;
}

export function parseCodes(written: Bytes): Vec<u32> {
  const codes = pinned(new Vec<u32>());
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(
    written,
    given => isAsciiBlank(given) || given === 44 || given === 59,
    false,
  );
  for (let word = iterator.next_2(); word !== null; word = iterator.next_2()) {
    if (word.length === 0) continue;
    const rest = stripPrefix(word, "TS");
    if (rest === null) break;
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    const number = rest.subarray(0, count);
    const tail = rest.subarray(count);
    const number2 = isUtf8(number) ? parseU32(latin1(number), 10) : null;
    if (!(number2 !== null && !(tail.length > 0 && isAsciiAlphanumeric(tail[0])))) break;
    codes.push(number2);
    if (tail.length !== 0) break;
  }
  return codes.moved();
}

export function computedLoad(analysis: Pinned<FileAnalysis>, site: ImportSite): ExprId | null {
  const exprId = importSiteKindCall(site.kind);
  if (!(exprId !== null && importSiteKindLoadsModule(site.kind))) return null;
  return analysis.alternativesOf(site.specifier).some(x => x.kind === ImportSpecifierKind.Unknown || x.kind === ImportSpecifierKind.Pattern)
    ? exprId
    : null;
}

export function isEditedByUser(origin: FileOrigin): boolean {
  "use inline";
  if (origin === FileOrigin.ProgramSource || origin === FileOrigin.TestedSource || origin === FileOrigin.ProgramJavaScript) return true;
  return false;
}

export function ignoreCommentsSilence(comments: Lasting<Pinned<IgnoreComment>[]>, entry: Pinned<Entry>): boolean {
  const [, file, line, , number] = entry.key;
  if (!canBeSilenced(number)) return false;
  const kind = entry.message.kind;
  const isError = !(kind === Kind0.Warn || kind === Kind0.Note);
  let isSilenced: boolean = false;
  for (const part of comments) {
    if (!(part.line === line && isSame(part.file.bytes(), file.bytes()))) continue;
    for (const code of part.codes.all()) {
      if (code.number === number) {
        code.hasMetError ||= isError;
        code.hasSilenced ||= !isError;
        isSilenced = !isError;
      }
    }
  }
  return isSilenced;
}

export const REASON: Bytes = bytesOf("it doesn't name a warning. Write the codes after it, as in // bun-ignore TS100064");
