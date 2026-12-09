// What the parser has to say
import { display } from "../../rust/bytes.ts";
import { LineColumnTracker, Location, LogLevel, MsgKind, SourceRange, msgKindShouldPrint } from "../ast.ts";
import type { Source } from "../ast.ts";

export class MsgData {
  constructor(
    readonly text: string,
    readonly location: Location | null,
  ) {}
}

export class Msg {
  constructor(
    readonly kind: MsgKind,
    readonly data: MsgData,
    readonly notes: MsgData[],
  ) {}
}

export class Log {
  warnings: u32 = 0;
  errors: u32 = 0;
  msgs: Msg[] = [];
  private tracker: LineColumnTracker | null = null;

  constructor(public level: LogLevel = LogLevel.Warn) {}

  data(source: Source | null, r: SourceRange, text: string): MsgData {
    return new MsgData(text, Location.initOrNullTracked(source, r, (this.tracker ??= LineColumnTracker.initial())));
  }

  private add(kind: MsgKind, source: Source | null, r: SourceRange, text: string, notes: MsgData[]): void {
    "use cold";
    if (!msgKindShouldPrint(kind, this.level)) return;
    if (kind === MsgKind.Err) this.errors++;
    else if (kind === MsgKind.Warn) this.warnings++;
    this.msgs.push(new Msg(kind, this.data(source, r, text), notes.slice()));
  }

  error(source: Source | null, r: SourceRange, text: string): void {
    this.add(MsgKind.Err, source, r, text, []);
  }

  errorAt(source: Source | null, loc: i32, text: string): void {
    this.add(MsgKind.Err, source, new SourceRange(loc, 0), text, []);
  }

  errorWithNotes(source: Source | null, r: SourceRange, text: string, notes: Each<MsgData>): void {
    this.add(MsgKind.Err, source, r, text, [...notes]);
  }

  errorWithNote(source: Source | null, r: SourceRange, text: string, note: string, noteRange: SourceRange): void {
    this.add(MsgKind.Err, source, r, text, [this.data(source, noteRange, note)]);
  }

  warning(source: Source | null, r: SourceRange, text: string): void {
    this.add(MsgKind.Warn, source, r, text, []);
  }

  warningAt(source: Source | null, loc: i32, text: string): void {
    this.add(MsgKind.Warn, source, new SourceRange(loc, 0), text, []);
  }

  debug(source: Source | null, r: SourceRange, text: string): void {
    this.add(MsgKind.Debug, source, r, text, []);
  }

  alreadyDeclared(source: Source, name: Uint8Array, newLoc: i32, oldLoc: i32): void {
    const shown = display(name);
    const note = `"${shown}" was originally declared here`;
    this.errorWithNote(
      source,
      source.rangeOfIdentifier(newLoc),
      `"${shown}" has already been declared`,
      note,
      source.rangeOfIdentifier(oldLoc),
    );
  }

  appendTo(other: Log): void {
    for (const msg of this.msgs.splice(0)) other.msgs.push(msg);
    other.warnings += this.warnings;
    other.errors += this.errors;
    this.warnings = this.errors = 0;
  }
}
