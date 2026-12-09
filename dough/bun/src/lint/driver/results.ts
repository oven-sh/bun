"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, letters, u64 } from "dough";
import { Severity } from "../context.ts";
import { LintMessage, NotNumbers, type Suggestion, type Suppression } from "../linter/message.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import { LineBreaks, LineStarts, lineBreaksLineStarts } from "../source.ts";

/** ESLint's `calculateStatsPerFile`. */
export class Counts implements Value {
  constructor(
    public errors: usize,
    public fatalErrors: usize,
    public warnings: usize,
    public fixableErrors: usize,
    public fixableWarnings: usize,
  ) {}

  become(this: Pinned<Counts>, other: Counts): void {
    this.errors = other.errors;
    this.fatalErrors = other.fatalErrors;
    this.warnings = other.warnings;
    this.fixableErrors = other.fixableErrors;
    this.fixableWarnings = other.fixableWarnings;
  }

  copy(): Counts {
    return new Counts(this.errors, this.fatalErrors, this.warnings, this.fixableErrors, this.fixableWarnings);
  }

  moved(): Counts {
    return new Counts(this.errors, this.fatalErrors, this.warnings, this.fixableErrors, this.fixableWarnings);
  }

  static default(): Counts {
    return new Counts(/* errors */ 0, /* fatalErrors */ 0, /* warnings */ 0, /* fixableErrors */ 0, /* fixableWarnings */ 0);
  }

  static of(messages: Lasting<Pinned<LintMessage>[]>): Counts {
    const counts = pinned(Counts.default());
    for (const message of messages) {
      const isFixable = bitOf(message.fix !== null);
      if (message.isFatal || message.severity === Severity.Error) {
        counts.errors++;
        counts.fatalErrors += bitOf(message.isFatal);
        counts.fixableErrors += isFixable;
      } else {
        counts.warnings++;
        counts.fixableWarnings += isFixable;
      }
    }
    return counts.copy();
  }

  add(this: Pinned<Counts>, other: Pinned<Counts>): void {
    "use inline";
    this.errors += other.errors;
    this.fatalErrors += other.fatalErrors;
    this.warnings += other.warnings;
    this.fixableErrors += other.fixableErrors;
    this.fixableWarnings += other.fixableWarnings;
  }
}

/** Extra state for a file that was linted. */
export class Linted implements Value {
  constructor(
    readonly config: Pinned<ResolvedConfig>,
    /** `FileResult.text` is ESLint's `source`. */
    readonly hasSource: boolean,
  ) {}
}

export class FileResult implements Value {
  constructor(
    /** The path as printed: absolute, or `<text>`. */
    readonly path: Inline<Pinned<Buf>>,
    readonly messages: Inline<Pinned<Vec<Pinned<LintMessage>>>>,
    readonly suppressed: Inline<Pinned<Vec<Pinned<LintMessage>>>>,
    /** The error ESLint throws while linting the file. If set, nothing else is printed. */
    public thrown: Pinned<Buf> | null,
    /** True if it was linted with types. */
    public hadTypes: boolean,
    readonly counts: Inline<Pinned<Counts>>,
    /**
     * The text the messages refer to: the file's, or `output` if there is one. Only kept if there's something to
     * report about the file and the format reads it.
     */
    public text: Pinned<Buf> | null,
    /** The line starts of `text`, if they were computed during linting. */
    public lineStarts: Pinned<Vec<u32>> | null,
    /** [`LintResult.runKeys`](bun_lint::linter::LintResult::run_keys), for when the file is linted again. */
    readonly runKeys: Inline<Pinned<Vec<[u64, Wide]>>>,
    /** Fixes changed the text, so `text` is ESLint's `output`. */
    public isFixed: boolean,
    /** Number of fixes applied. */
    public fixes: usize,
    /**
     * The fixed text, if it isn't `text`. oxlint fixes once and reports the remaining problems at their original
     * locations.
     */
    public fixedText: Pinned<Buf> | null,
    /** `null` is ESLint's `createIgnoreResult`: the file isn't linted, and the only message explains why. */
    public linted: Linted | null,
    /** ESLint's `usedDeprecatedRules` as JSON, if ESLint itself linted the file. */
    public deprecated: Pinned<Buf> | null,
  ) {}

  moved(): FileResult {
    return new FileResult(
      this.path.moved(),
      this.messages.moved(),
      this.suppressed.moved(),
      this.thrown,
      this.hadTypes,
      this.counts.copy(),
      this.text,
      this.lineStarts,
      this.runKeys.moved(),
      this.isFixed,
      this.fixes,
      this.fixedText,
      this.linted,
      this.deprecated,
    );
  }

  become(this: Pinned<FileResult>, other: FileResult): void {
    this.path.become(other.path);
    this.messages.become(other.messages);
    this.suppressed.become(other.suppressed);
    this.thrown = other.thrown;
    this.hadTypes = other.hadTypes;
    this.counts.become(other.counts);
    this.text = other.text;
    this.lineStarts = other.lineStarts;
    this.runKeys.become(other.runKeys);
    this.isFixed = other.isFixed;
    this.fixes = other.fixes;
    this.fixedText = other.fixedText;
    this.linted = other.linted;
    this.deprecated = other.deprecated;
  }

  /** Returns the line starts of `text`, using the line breaks of the file's language. */
  lines(this: Pinned<FileResult>): LineStarts {
    const starts = this.lineStarts;
    if (starts !== null) return LineStarts.at(starts.clone());
    const linted = this.linted;
    const config = linted !== null ? linted.config : null;
    const breaks = config !== null ? config.lineBreaks : LineBreaks.EcmaScript;
    const text = this.text;
    return lineBreaksLineStarts(breaks, text !== null ? text.bytes() : NOTHING);
  }

  /** ESLint's `createIgnoreResult`. */
  static ignored(path: Pinned<Buf>, message: Bytes): FileResult {
    return FileResult.about(path, Severity.Warn, message);
  }

  /**
   * oxlint's error for the file at `path`, which it can't open. It then continues with the next file. `error` is
   * formatted like Rust prints it. For oxlint the problem belongs to no file, so `belongsToFile` is false.
   */
  static unopened(path: Pinned<Buf>, error: Bytes, belongsToFile: boolean): FileResult {
    "use inline";
    const message = pinned(concat(letters("Failed to open file "), path.bytes(), letters(' with error "'), error, letters('"')));
    const path2 = belongsToFile ? path : pinned(new Buf());
    return FileResult.about(path2, Severity.Error, message.bytes());
  }

  /** A problem with no rule and no location, about the file at `path`, which isn't linted. */
  static about(path: Pinned<Buf>, severity: Severity, message: Bytes): FileResult {
    const messages = pinned(
      vecOf<Pinned<LintMessage>>([
        new LintMessage(
          /* ruleId */ null,
          severity,
          Buf.of(message),
          /* messageId */ null,
          /* line */ 0,
          /* column */ 0,
          /* end */ null,
          /* isFatal */ false,
          /* claim */ null,
          /* fix */ null,
          /* suggestions */ new Records<Suggestion>(),
          new Vec<Suppression>(),
          /* commentsApplyAt */ null,
          NotNumbers.default(),
          /* details */ null,
          /* constantHelp */ null,
          /* reported */ 0,
        ),
      ]),
    );
    const counts = pinned(Counts.of(messages.all()));
    return new FileResult(
      path.moved(),
      messages.moved(),
      /* suppressed */ new Vec<Pinned<LintMessage>>(),
      /* thrown */ null,
      /* hadTypes */ false,
      counts.moved(),
      /* text */ null,
      /* lineStarts */ null,
      /* runKeys */ new Vec<[u64, Wide]>(),
      /* isFixed */ false,
      /* fixes */ 0,
      /* fixedText */ null,
      /* linted */ null,
      /* deprecated */ null,
    );
  }

  /** The text that `--fix` writes. */
  textToWrite(this: Pinned<FileResult>): Bytes | null {
    "use inline";
    const fixedText = this.fixedText;
    const text = this.text;
    return fixedText !== null ? fixedText.bytes() : text !== null ? text.bytes() : null;
  }

  /** ESLint's `getErrorResults` for one result: drops everything that `--quiet` hides. */
  keepErrorsOnly(this: Pinned<FileResult>): void {
    this.messages.retain(it => it.severity === Severity.Error);
    this.suppressed.retain(it => it.severity === Severity.Error);
    this.counts.errors = this.messages.length;
    this.counts.warnings = 0;
    this.counts.fixableWarnings = 0;
  }
}
