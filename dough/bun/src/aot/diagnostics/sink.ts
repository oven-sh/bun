"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, isSame } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i64, letters } from "dough";
import { DiagnosticsDiagnostic, type Span, type SpanLocator, newDriverDiagnostic } from "../diagnostics.ts";
import { CodesCode, codeMessage_VecU8, codeNumber } from "../diagnostic-codes.ts";
import { type InternalError, Severity, severityCategory } from "./shared.ts";
import { Data, Kind0, type Log, MetadataKind, Msg } from "../../ast/index.ts";
import { stageName } from "../../codegen/aot-schema-interface.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { logMessage } from "../../sema/driver/compile/log-message.ts";
import type { Diagnostic } from "../../sema/driver/index.ts";
import type { Files } from "../../sema/program.ts";
import { sharedSortBy } from "../../sema/util.ts";

const MAX_PRINTED_SOURCE_BYTES: usize = 80;
const BUG_REPORT_REQUEST: Bytes = bytesOf("This is a bug in Bun. Please report it at https://github.com/oven-sh/bun/issues");

export function isFoundAtLoad(diagnostic: Pinned<DiagnosticsDiagnostic>): boolean {
  let holds = diagnostic.severity === Severity.Error;
  if (holds) {
    switch (diagnostic.code) {
      case CodesCode.ExportNotFound:
      case CodesCode.AmbiguousExport:
      case CodesCode.InvalidRegExp:
      case CodesCode.InvalidRegExpFlags:
      case CodesCode.ImportStatementInCommonJs:
      case CodesCode.MacroInExportStar:
      case CodesCode.MacroInExportFrom:
      case CodesCode.UnknownBundleExport:
      case CodesCode.FeatureArgumentCount:
      case CodesCode.FeatureArgumentNotString:
      case CodesCode.FeatureFlagNotAscii:
      case CodesCode.FeatureOutsideCondition:
      case CodesCode.FeatureImportedTwice:
      case CodesCode.NestedTooDeeply:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

export function logDiagnostic(log: Log, code: CodesCode, arguments_: Lasting<Bytes[]>): void {
  "use inline";
  const diagnostic = DiagnosticsDiagnostic.new(code, null, arguments_);
  writeMessage(log, toMessage(null, diagnostic));
}

export function writeMessage(log: Log, message: Msg): void {
  switch (message.kind) {
    case Kind0.Err:
      log.errors = (log.errors + 1) >>> 0;
      break;
    case Kind0.Warn:
      log.warnings = (log.warnings + 1) >>> 0;
      break;
    default:
      break;
  }
  log.addMsg(message);
}

export function writeInternalErrors(log: Log, errors: Pinned<Vec<Pinned<InternalError>>>): void {
  sharedSortBy(errors.all(), (a, b) => orderOf(a.stage, b.stage) || orderOfBytes(a.message.bytes(), b.message.bytes()));
  errors.dedupAt((i, k) => {
    const next = errors.room[i];
    const previous = errors.room[k];
    return next.stage === previous.stage && isSame(next.message.bytes(), previous.message.bytes());
  });
  const count = errors.length;
  const all = errors.all();
  for (let index = 0; index < all.length; index++) {
    const error = all[index];
    const text = pinned(
      concat(letters("internal compiler error ("), bytesOf(stageName(error.stage)), letters("): "), error.message.bytes()),
    );
    const notes: Lasting<Data[]> = index + 1 === count ? [dataWithoutLocation({ kind: CowKind.Borrowed, value: BUG_REPORT_REQUEST })] : [];
    writeMessage(
      log,
      new Msg(
        Kind0.Err,
        dataWithoutLocation({ kind: CowKind.Owned, value: text }),
        { kind: MetadataKind.Build },
        notes,
        /* redactSensitiveInformation */ false,
      ),
    );
  }
}

function dataWithoutLocation(text: Cow<Bytes, Pinned<Buf>>): Data {
  return new Data(text, null);
}

export function appendLocation(message: Pinned<Buf>, path: Bytes, line: u32, column: u32): void {
  "use inline";
  message.addShort(0x20746120n, 4);
  message.add(path);
  message.addText(`:${line}:${column}`);
}

export function appendSourceText(message: Pinned<Buf>, files: Files, span: Span): void {
  const text = cowDeref_U8s(files.hir(span.file).text);
  const end = Math.min(span.end, span.start + MAX_PRINTED_SOURCE_BYTES);
  if (!(span.start <= end && end <= text.length && span.start !== end)) return;
  const source = text.subarray(span.start, end);
  message.addShort(0x203an, 2);
  message.add(source);
}

export function toDriverDiagnostic(locator: Pinned<SpanLocator> | null, diagnostic: Pinned<DiagnosticsDiagnostic>): Pinned<Diagnostic> {
  const code = diagnostic.code;
  const number = codeNumber(code);
  const category = severityCategory(diagnostic.severity);
  const text = pinned(codeMessage_VecU8(code, diagnostic.arguments_.all()));
  const reported = newDriverDiagnostic(number, category, text, diagnostic.arguments_.all());
  const span = diagnostic.span;
  if (locator !== null && span !== null) return locator.locate(span, reported);
  if (locator === null && span !== null) return reported;
  return reported;
}

export class Entry implements Value {
  unused: u8 = 0;

  constructor(
    readonly key: [boolean, Pinned<Buf>, i64, i64, u32, Pinned<Buf>],
    readonly message: Msg,
  ) {}

  static new(code: u32, message: Msg): Pinned<Entry> {
    const location = message.data.location;
    let file: Pinned<Buf>;
    let line: i64;
    let column: i64;
    if (location !== null) {
      file = Buf.of(location.file);
      line = i64(location.line);
      column = i64(location.column);
    } else {
      file = new Buf();
      line = 0n;
      column = 0n;
    }
    const isClosingNote = message.kind === Kind0.Note && message.data.location === null;
    const text = pinned(Buf.of(cowDeref_U8s(message.data.text)));
    return new Entry([isClosingNote, file, line, column, code, text], message);
  }
}

export function toLogMessage(reported: Pinned<Diagnostic>, severity: Severity): Msg {
  "use inline";
  const message = logMessage(reported)!;
  if (severity === Severity.Note) message.kind = Kind0.Note as Kind0;
  return message;
}

export function toMessage(locator: Pinned<SpanLocator> | null, diagnostic: Pinned<DiagnosticsDiagnostic>): Msg {
  const reported = toDriverDiagnostic(locator, diagnostic);
  const all = diagnostic.related.all();
  const records = pinned(new Records<Diagnostic>());
  records.reserve(all.length);
  for (const item of all) records.push(toDriverDiagnostic(locator, item));
  reported.related.become(records);
  return toLogMessage(reported, diagnostic.severity);
}
