"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { caught, failureOf, orderOf } from "../../rust/core.ts";
import { orderOfOptions } from "../../rust/formatting.ts";
import { Records } from "../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { int } from "dough";
import { isFoundAtLoad, toDriverDiagnostic } from "./diagnostics/sink.ts";
import { type CodesCode, codeSeverity } from "./diagnostic-codes.ts";
import { InternalError, Severity } from "./diagnostics/shared.ts";
import { type DeferredLoad, type Resolution, ThrownDataFailure } from "./load/source-provider.ts";
import type { Sources } from "./load/sources.ts";
import { Log } from "../ast/index.ts";
import { Stage } from "../codegen/aot-schema-interface.ts";
import { ThrownFailed } from "../common/records.ts";
import { appendTo } from "../model/ast.ts";
import { DiagnosticClass } from "../sema/check/aot/diagnostic-class.ts";
import type { FileOrigin } from "../sema/check/aot/diagnostic-effect.ts";
import { DiagnosticSubjectKind } from "../sema/check/aot/diagnostic-subject.ts";
import type { MessageChain } from "../sema/check/explain.ts";
import type { LoadedProgram } from "../sema/driver/compile.ts";
import { Locator } from "../sema/driver/compile/locator.ts";
import { Diagnostic } from "../sema/driver/index.ts";
import type { FoldOptions } from "../sema/fold/inputs.ts";
import type { DataModule } from "../sema/hir-from-data.ts";
import type { Category } from "../sema/messages.ts";
import type { FileInInArena, NodeData } from "../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../sema/program.ts";
import { byteRangeOfNode } from "../sema/program/code-file.ts";
import { GuardedBy2 } from "../threading/guarded.ts";

export const COMPILER_DIAGNOSTIC_CLASS: DiagnosticClass = DiagnosticClass.EarlyError;

export class Span implements Value {
  constructor(
    readonly file: FileId,
    readonly start: u32,
    readonly end: u32,
  ) {}

  cmp(other: Span): int {
    "use inline";
    const cmp = fileIdCmp(this.file, other.file);
    if (cmp === 0) {
      const cmp2 = orderOf(this.start, other.start);
      if (cmp2 === 0) return orderOf(this.end, other.end);
      return cmp2;
    }
    return cmp;
  }

  static ofNode(hir: Pinned<FileInInArena>, file: FileId, node: NodeData): Span {
    "use inline";
    const [start, end]: [u32, u32] = byteRangeOfNode(hir, node);
    return new Span(file, start, end);
  }
}

export class DiagnosticsDiagnostic implements Value {
  constructor(
    readonly code: CodesCode,
    public severity: Severity,
    readonly span: Span | null,
    readonly arguments_: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly related: Inline<Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>>,
  ) {}

  static new(code: CodesCode, span: Span | null, arguments_: Lasting<Bytes[]>): Pinned<DiagnosticsDiagnostic> {
    return new DiagnosticsDiagnostic(
      code,
      codeSeverity(code),
      span,
      toOwnedArguments(arguments_),
      /* related */ new Vec<Pinned<DiagnosticsDiagnostic>>(),
    );
  }
}

function toOwnedArguments(arguments_: Lasting<Bytes[]>): Vec<Pinned<Buf>> {
  "use inline";
  return mappedList<Bytes, Pinned<Buf>>(arguments_, item => Buf.of(item)).moved();
}

export class Int32Flow implements Value {
  constructor(
    readonly file: FileId,
    readonly position: u32,
  ) {}
}

export class DiagnosticBuffer implements Value {
  constructor(
    readonly diagnostics: Inline<Pinned<Vec<Pinned<DiagnosticsDiagnostic>>>>,
    readonly int32Flows: Inline<Pinned<Vec<Int32Flow>>>,
  ) {}

  moved(): DiagnosticBuffer {
    return new DiagnosticBuffer(this.diagnostics.moved(), this.int32Flows.moved());
  }

  static default(): Pinned<DiagnosticBuffer> {
    "use inline";
    return new DiagnosticBuffer(new Vec<Pinned<DiagnosticsDiagnostic>>(), new Vec<Int32Flow>());
  }

  report(this: Pinned<DiagnosticBuffer>, code: CodesCode, span: Span, arguments_: Lasting<Bytes[]>): void {
    this.push(DiagnosticsDiagnostic.new(code, span, arguments_));
  }

  push(this: Pinned<DiagnosticBuffer>, diagnostic: Pinned<DiagnosticsDiagnostic>): void {
    this.diagnostics.push(diagnostic);
  }

  leaveOutErrors(this: Pinned<DiagnosticBuffer>, isRefused: (a: FileId) => boolean): void {
    "use inline";
    this.diagnostics.retain(it => {
      return it.severity !== Severity.Error || !(it.span !== null && isRefused(it.span.file));
    });
  }

  append(this: Pinned<DiagnosticBuffer>, other: Pinned<DiagnosticBuffer>): void {
    "use inline";
    this.diagnostics.add(other.diagnostics.all());
    other.diagnostics.length = 0;
    this.int32Flows.add(other.int32Flows.all());
    other.int32Flows.length = 0;
  }

  takeErrorsFoundAtLoad(this: Pinned<DiagnosticBuffer>, view: ProgramView): Pinned<Buf> | null {
    const all = this.diagnostics.all();
    let best: Pinned<DiagnosticsDiagnostic> | null = null as Pinned<DiagnosticsDiagnostic> | null;
    let top: Span | null | undefined = undefined as Span | null | undefined;
    for (const item of all) {
      if (!isFoundAtLoad(item)) continue;
      const key = item.span;
      if (top === undefined || orderOfOptions(key, top, (x, y) => x.cmp(y)) < 0) {
        best = item;
        top = key;
      }
    }
    if (best === null) return null;
    const located = toDriverDiagnostic(SpanLocator.new(view), best);
    const sentence = pinned(located.text.moved());
    if (best.span !== null) {
      const position = ` (${located.line}:${located.column})`;
      sentence.addText(position);
    }
    this.diagnostics.retain(it => !isFoundAtLoad(it));
    return sentence;
  }
}

export class FileDiagnostic implements Value {
  constructor(
    readonly code: CodesCode,
    readonly severity: Severity,
    readonly start: u32,
    readonly end: u32,
    readonly arguments_: Pinned<Vec<Pinned<Buf>>>,
  ) {}

  clone(): FileDiagnostic {
    return new FileDiagnostic(this.code, this.severity, this.start, this.end, vecOf(this.arguments_.all().map(x => pinned(x.clone()))));
  }

  static new(code: CodesCode, range: [u32, u32], arguments_: Lasting<Bytes[]>): FileDiagnostic {
    return new FileDiagnostic(code, codeSeverity(code), /* start */ range[0], /* end */ range[1], toOwnedArguments(arguments_));
  }

  intoDiagnostic(file: FileId): Pinned<DiagnosticsDiagnostic> {
    "use inline";
    return new DiagnosticsDiagnostic(
      this.code,
      this.severity,
      new Span(file, this.start, this.end),
      this.arguments_.moved(),
      /* related */ new Vec<Pinned<DiagnosticsDiagnostic>>(),
    );
  }
}

export class LoadMessageLists implements Value {
  constructor(
    readonly log: Log,
    readonly internalErrors: Pinned<Vec<Pinned<InternalError>>>,
  ) {}

  static default(): LoadMessageLists {
    return LoadMessageLists.default2();
  }

  static default2(): LoadMessageLists {
    "use inline";
    return new LoadMessageLists(Log.init(), new Vec<Pinned<InternalError>>());
  }
}

export class LoadMessages implements Value {
  constructor(readonly lists: Pinned<GuardedBy2<LoadMessageLists>>) {}

  static default(): LoadMessages {
    return new LoadMessages(GuardedBy2.default_2());
  }

  reportInternalError(message: Pinned<Buf>): void {
    const error = pinned(new InternalError(Stage.Load, message.moved()));
    using made = this.lists.lock();
    made.unsynchronizedValue.internalErrors.push(error);
  }

  handOnTo(heard: LoadMessages): void {
    const made = this.lists.lock();
    let loadMessageLists: LoadMessageLists;
    try {
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = LoadMessageLists.default2();
      loadMessageLists = old;
    } finally {
      made.drop();
    }
    const log = loadMessageLists.log;
    const internalErrors = loadMessageLists.internalErrors;
    using heard2 = heard.lists.lock();
    if (log.msgs.length !== 0 || log.warnings !== 0 || log.errors !== 0) appendTo(log, heard2.unsynchronizedValue.log);
    heard2.unsynchronizedValue.internalErrors.add(internalErrors.all());
    internalErrors.length = 0;
  }

  withLog(call: (a: Log) => Pinned<FoldOptions>): Pinned<FoldOptions> {
    "use inline";
    const log = Log.init();
    const result = call(log);
    this.say(log);
    return result;
  }

  withLogALogDataModule(call: (a: Log) => DataModule): DataModule {
    const log = Log.init();
    const result = caught(() => call(log), ThrownDataFailure);
    this.say(log);
    if (result instanceof ThrownDataFailure) throw result;
    return result;
  }

  withLogALogSourceProviderResolution(call: (a: Log) => Resolution): Resolution {
    const log = Log.init();
    const result = caught(() => call(log), ThrownFailed);
    this.say(log);
    if (result instanceof ThrownFailed) throw result;
    return result;
  }

  withLog_4(call: (a: Log) => void): void {
    const log = Log.init();
    const result = failureOf(() => call(log), ThrownFailed);
    this.say(log);
    if (result instanceof ThrownFailed) throw result;
  }

  withLog_5(call: (a: Log) => void): void {
    "use inline";
    const log = Log.init();
    call(log);
    this.say(log);
  }

  withLogVec(call: (a: Log) => Pinned<Vec<Pinned<DeferredLoad>>>): Vec<Pinned<DeferredLoad>> {
    const log = Log.init();
    const result = call(log);
    this.say(log);
    return result.moved();
  }

  say(log: Log): void {
    if (log.msgs.length !== 0 || log.warnings !== 0 || log.errors !== 0) {
      using made = this.lists.lock();
      appendTo(log, made.unsynchronizedValue.log);
    }
  }
}

export class ProgramView implements Value {
  constructor(
    readonly loaded: Pinned<LoadedProgram>,
    readonly sources: Pinned<Sources>,
  ) {}

  files(): Files {
    return this.loaded.files;
  }

  origin(file: FileId): FileOrigin {
    return this.loaded.origin(file);
  }
}

export class SpanLocator implements Value {
  constructor(
    readonly view: ProgramView,
    public lastFile: Pinned<Locator> | null,
  ) {}

  static new(view: ProgramView): Pinned<SpanLocator> {
    return new SpanLocator(view, null);
  }

  locate(this: Pinned<SpanLocator>, span: Span, reported: Pinned<Diagnostic>): Pinned<Diagnostic> {
    const files = this.view.files();
    const lastFile = this.lastFile;
    let locator2: Pinned<Locator> | null;
    if (lastFile !== null && lastFile.file !== span.file) {
      const old = this.lastFile;
      this.lastFile = null as Pinned<Locator> | null;
      locator2 = old;
    } else {
      locator2 = null;
    }
    if (this.lastFile === null) this.lastFile = Locator.new(files, span.file);
    const locator = this.lastFile;
    return locator.locate(span.start, span.end, reported);
  }
}

export function newDriverDiagnostic(
  code: u32,
  category: Category,
  text: Pinned<Buf>,
  arguments_: Lasting<Pinned<Buf>[]>,
): Pinned<Diagnostic> {
  const all = pinned(new Vec<Bytes>());
  all.reserve(arguments_.length);
  for (const item of arguments_) all.push(kept(item.bytes()));
  return new Diagnostic(
    /* path */ new Buf(),
    /* start */ 0,
    /* end */ 0,
    /* hasUndefinedRange */ true,
    /* line */ 0,
    /* column */ 0,
    /* endLine */ 0,
    /* endColumn */ 0,
    code,
    category,
    text.moved(),
    /* args */ all.all(),
    new Vec<MessageChain>(),
    /* source */ new Vec<Bytes>(),
    /* sourceLine */ 0,
    /* related */ new Records<Diagnostic>(),
    /* project */ 0,
    COMPILER_DIAGNOSTIC_CLASS,
    { kind: DiagnosticSubjectKind.None },
    /* file */ null,
  );
}
