"use on demand";
"use among threads";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf } from "dough";
import type { FxHasher } from "../../model/rustc-hash.ts";

const FMT_TABLE_10: Inline<Lasting<usize[]>, 26> = [
  0, 6, 23, 40, 48, 60, 79, 96, 116, 129, 137, 142, 161, 190, 205, 230, 246, 253, 268, 278, 283, 290, 308, 315, 322, 334,
];

const SEVERITY_TABLE_2: Inline<Lasting<ErrorSeverity[]>, 26> = [
  0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 0, 0, 0,
];

export function errorCategoryFmt(self: ErrorCategory, f: Formatter): true | null {
  "use inline";
  f.add(
    "Hooks CapitalizedCalls StaticComponents UseMemo VoidUseMemo PreserveManualMemo MemoDependencies IncompatibleLibrary Immutability Globals Refs EffectDependencies EffectExhaustiveDependencies EffectSetState EffectDerivationsOfState ErrorBoundaries Purity RenderSetState Invariant Todo Syntax UnsupportedSyntax Config Gating Suppression FBT"
      .slice(FMT_TABLE_10[self])
      .split(" ")[0],
  );
  return true;
}

/** Error categories matching the TS ErrorCategory enum */
export const enum ErrorCategory {
  Hooks,
  CapitalizedCalls,
  StaticComponents,
  UseMemo,
  VoidUseMemo,
  PreserveManualMemo,
  MemoDependencies,
  IncompatibleLibrary,
  Immutability,
  Globals,
  Refs,
  EffectDependencies,
  EffectExhaustiveDependencies,
  EffectSetState,
  EffectDerivationsOfState,
  ErrorBoundaries,
  Purity,
  RenderSetState,
  Invariant,
  Todo,
  Syntax,
  UnsupportedSyntax,
  Config,
  Gating,
  Suppression,
  FBT,
}

/** Error severity levels */
const enum ErrorSeverity {
  Error,
  Warning,
  Hint,
  Off,
}

function errorCategorySeverity(self: ErrorCategory): ErrorSeverity {
  "use inline";
  // These map to "Compilation Skipped" (Warning severity)
  // Todo is Hint
  // Invariant and all others are Error severity
  return SEVERITY_TABLE_2[self];
}

/** Suggestion operations for auto-fixes */
export const enum CompilerSuggestionOperation {
  InsertBefore,
  InsertAfter,
  Remove,
  Replace,
}

/** A compiler suggestion for fixing an error */
export class CompilerSuggestion implements Value {
  constructor(
    readonly op: CompilerSuggestionOperation,
    readonly range: [usize, usize],
    readonly description: string,
    readonly text: string | null,
  ) {}
}

/**
 * Source location (matches Babel's SourceLocation format)
 * This is the HIR source location, separate from AST's BaseNode location.
 * GeneratedSource is represented as None.
 */
export class SourceLocation implements Value {
  constructor(
    readonly start: u32 | null,
    readonly end: u32 | null,
  ) {}

  eq(other: SourceLocation): boolean {
    return this.equals(other);
  }

  equals(sourceLocation: SourceLocation): boolean {
    return this.start === sourceLocation.start && this.end === sourceLocation.end;
  }

  fmt(f: Formatter): true | null {
    f.add(`SourceLocation { start: ${formatted(f => positionFmt(this.start, f))}, end: ${formatted(f => positionFmt(this.end, f))} }`);
    return true;
  }

  hash(state: Pinned<FxHasher>): void {
    positionHash(this.start, state);
    positionHash(this.end, state);
  }
}

function positionHash(self: u32 | null, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(bitOf(self !== null));
  if (self !== null) state.writeU32(self);
}

function positionFmt(self: u32 | null, f: Formatter): true | null {
  "use inline";
  f.add(`Position { line: ${String(0)}, column: ${String(0)}, index: ${self !== null ? `Some(${String(self)})` : "None"} }`);
  return true;
}

/** Sentinel value for generated/synthetic source locations */
export const GENERATED_SOURCE: SourceLocation | null = null;

/** Detail for a diagnostic */
export const enum CompilerDiagnosticDetailKind {
  Error,
  Hint,
}
export type CompilerDiagnosticDetail =
  | { readonly kind: CompilerDiagnosticDetailKind.Error; readonly loc: SourceLocation | null; readonly message: string | null }
  | { readonly kind: CompilerDiagnosticDetailKind.Hint; readonly message: string };

/** A single compiler diagnostic (new-style) */
export class CompilerDiagnostic implements Value {
  constructor(
    public category: ErrorCategory,
    public reason: string,
    public description: string | null,
    readonly details: Inline<Pinned<Vec<CompilerDiagnosticDetail>>>,
    public suggestions: Pinned<Vec<CompilerSuggestion>> | null,
  ) {}

  moved(): CompilerDiagnostic {
    return new CompilerDiagnostic(this.category, this.reason, this.description, this.details.moved(), this.suggestions);
  }

  become(this: Pinned<CompilerDiagnostic>, other: CompilerDiagnostic): void {
    this.category = other.category;
    this.reason = other.reason;
    this.description = other.description;
    this.details.become(other.details);
    this.suggestions = other.suggestions;
  }

  clone(this: Pinned<CompilerDiagnostic>): CompilerDiagnostic {
    const suggestions = this.suggestions;
    return new CompilerDiagnostic(
      this.category,
      this.reason,
      this.description,
      this.details.clone(),
      suggestions !== null ? suggestions.clone() : null,
    );
  }

  static new(category: ErrorCategory, reason: string, description: string | null): CompilerDiagnostic {
    "use inline";
    return new CompilerDiagnostic(category, reason, description, /* details */ new Vec<CompilerDiagnosticDetail>(), /* suggestions */ null);
  }

  severity(this: Pinned<CompilerDiagnostic>): ErrorSeverity {
    "use inline";
    return errorCategorySeverity(this.category);
  }

  withDetail(this: Pinned<CompilerDiagnostic>, detail: CompilerDiagnosticDetail): CompilerDiagnostic {
    "use inline";
    this.details.push(detail);
    return this.moved();
  }

  /** Create a Todo diagnostic (matches TS `CompilerError.throwTodo()`). */
  static todo(reason: string, loc: SourceLocation | null): CompilerDiagnostic {
    "use inline";
    const diag = pinned(CompilerDiagnostic.new(ErrorCategory.Todo, reason, null));
    diag.details.push({ kind: CompilerDiagnosticDetailKind.Error, loc, message: reason });
    return diag.moved();
  }

  /** Create a diagnostic from a CompilerErrorDetail. */
  static fromDetail(detail: CompilerErrorDetail): CompilerDiagnostic {
    return CompilerDiagnostic.new(detail.category, detail.reason, detail.description).withDetail({
      kind: CompilerDiagnosticDetailKind.Error,
      loc: detail.loc,
      message: detail.reason,
    });
  }

  primaryLocation(this: Pinned<CompilerDiagnostic>): SourceLocation | null {
    const all = this.details.all();
    let found: SourceLocation | null = null;
    for (const item of all) {
      let sourceLocation: SourceLocation | null;
      if (item.kind === CompilerDiagnosticDetailKind.Error) {
        // identifier_name covered by ..
        sourceLocation = item.loc;
      } else {
        sourceLocation = null;
      }
      if (sourceLocation !== null) {
        found = sourceLocation;
        break;
      }
    }
    return found;
  }

  static from(err: Pinned<CompilerError>): CompilerDiagnostic {
    const all = err.details.all();
    const compilerErrorOrDiagnostics = err.details.all();
    if (0 < compilerErrorOrDiagnostics.length) {
      const first = compilerErrorOrDiagnostics[0];
      if (first.kind === CompilerErrorOrDiagnosticKind.Diagnostic) return first.value.moved();
      return CompilerDiagnostic.fromDetail(first.value);
    }
    return CompilerDiagnostic.new(ErrorCategory.Invariant, "Unknown compiler error", null);
  }
}

/** Legacy-style error detail (matches CompilerErrorDetail in TS) */
export class CompilerErrorDetail implements Value {
  constructor(
    readonly category: ErrorCategory,
    readonly reason: string,
    readonly description: string | null,
    readonly loc: SourceLocation | null,
    readonly suggestions: Pinned<Vec<CompilerSuggestion>> | null,
  ) {}

  withLoc(value: SourceLocation | null): CompilerErrorDetail {
    "use inline";
    return new CompilerErrorDetail(this.category, this.reason, this.description, /* loc */ value, this.suggestions);
  }

  withDescription(value: string | null): CompilerErrorDetail {
    "use inline";
    return new CompilerErrorDetail(this.category, this.reason, /* description */ value, this.loc, this.suggestions);
  }

  clone(): CompilerErrorDetail {
    const suggestions = this.suggestions;
    return new CompilerErrorDetail(
      this.category,
      this.reason,
      this.description,
      this.loc,
      suggestions !== null ? suggestions.clone() : null,
    );
  }

  static new(category: ErrorCategory, reason: string): CompilerErrorDetail {
    return new CompilerErrorDetail(category, reason, /* description */ null, /* loc */ null, /* suggestions */ null);
  }

  withWithDescription(description: string): CompilerErrorDetail {
    "use inline";
    let self: CompilerErrorDetail = this;
    self = self.withDescription(description);
    return self;
  }

  withWithLoc(loc: SourceLocation | null): CompilerErrorDetail {
    "use inline";
    let self: CompilerErrorDetail = this;
    self = self.withLoc(loc);
    return self;
  }

  severity(): ErrorSeverity {
    "use inline";
    return errorCategorySeverity(this.category);
  }
}

/**
 * Aggregate compiler error - can contain multiple diagnostics.
 * This is the main error type thrown/returned by the compiler.
 */
export class CompilerError implements Value {
  constructor(
    readonly details: Inline<Pinned<Vec<CompilerErrorOrDiagnostic>>>,
    /**
     * When false, this error was accumulated on the Environment via
     * `recordError()` / `recordDiagnostic()` and returned at the end
     * of the pipeline. In TS, `CompileUnexpectedThrow` is only emitted
     * for errors that are **thrown** (not accumulated). Defaults to `true`
     * because errors created directly (e.g., via `?` from a pass) are
     * analogous to thrown errors in the TS code.
     */
    public isThrown: boolean,
  ) {}

  moved(): CompilerError {
    return new CompilerError(this.details.moved(), this.isThrown);
  }

  become(this: Pinned<CompilerError>, other: CompilerError): void {
    this.details.become(other.details);
    this.isThrown = other.isThrown;
  }

  static new(): CompilerError {
    return new CompilerError(new Vec<CompilerErrorOrDiagnostic>(), true);
  }

  pushDiagnostic(this: Pinned<CompilerError>, diagnostic: Pinned<CompilerDiagnostic>): void {
    "use inline";
    if (diagnostic.severity() !== ErrorSeverity.Off) {
      this.details.push({ kind: CompilerErrorOrDiagnosticKind.Diagnostic, value: diagnostic });
    }
  }

  pushErrorDetail(this: Pinned<CompilerError>, detail: CompilerErrorDetail): void {
    "use inline";
    if (detail.severity() !== ErrorSeverity.Off) this.details.push({ kind: CompilerErrorOrDiagnosticKind.ErrorDetail, value: detail });
  }

  hasErrors(this: Pinned<CompilerError>): boolean {
    return this.details.all().some(x => compilerErrorOrDiagnosticSeverity(x) === ErrorSeverity.Error);
  }

  hasAnyErrors(this: Pinned<CompilerError>): boolean {
    return this.details.length !== 0;
  }

  /** Check if any error detail has Invariant category. */
  hasInvariantErrors(this: Pinned<CompilerError>): boolean {
    return this.details.all().some(x => compilerErrorOrDiagnosticCategory(x) === ErrorCategory.Invariant);
  }

  merge(this: Pinned<CompilerError>, other: Pinned<CompilerError>): void {
    this.details.add(other.details.all());
  }

  static default(): CompilerError {
    return CompilerError.new();
  }

  static from(diagnostic: Pinned<CompilerDiagnostic>): CompilerError {
    const error = pinned(CompilerError.new());
    // Todo diagnostics should produce ErrorDetail (flat loc format), matching
    // the TS behavior where CompilerError.throwTodo() creates a CompilerErrorDetail
    // with loc directly on it, not a CompilerDiagnostic with sub-details.
    if (diagnostic.category === ErrorCategory.Todo) {
      const loc = diagnostic.primaryLocation();
      error.pushErrorDetail(
        new CompilerErrorDetail(diagnostic.category, diagnostic.reason, diagnostic.description, loc, diagnostic.suggestions),
      );
    } else {
      error.pushDiagnostic(diagnostic);
    }
    return error.moved();
  }

  fmt(this: Pinned<CompilerError>, f: Formatter): true | null {
    for (const detail of this.details.all()) {
      if (detail.kind === CompilerErrorOrDiagnosticKind.Diagnostic) {
        const d = detail.value;
        f.add(`${formatCategoryHeading(d.category)}: ${d.reason}`);
        const desc = d.description;
        if (desc !== null) {
          f.add(`. ${desc}.`);
        }
      } else {
        const d = detail.value;
        f.add(`${formatCategoryHeading(d.category)}: ${d.reason}`);
        const desc = d.description;
        if (desc !== null) {
          f.add(`. ${desc}.`);
        }
      }
      f.add("\n");
    }
    return true;
  }
}

/** Either a new-style diagnostic or legacy error detail */
export const enum CompilerErrorOrDiagnosticKind {
  Diagnostic,
  ErrorDetail,
}
export type CompilerErrorOrDiagnostic =
  | { readonly kind: CompilerErrorOrDiagnosticKind.Diagnostic; readonly value: Pinned<CompilerDiagnostic> }
  | { readonly kind: CompilerErrorOrDiagnosticKind.ErrorDetail; readonly value: CompilerErrorDetail };

function compilerErrorOrDiagnosticSeverity(self: CompilerErrorOrDiagnostic): ErrorSeverity {
  "use inline";
  if (self.kind === CompilerErrorOrDiagnosticKind.Diagnostic) return self.value.severity();
  return self.value.severity();
}

export function compilerErrorOrDiagnosticCategory(self: CompilerErrorOrDiagnostic): ErrorCategory {
  "use inline";
  if (self.kind === CompilerErrorOrDiagnosticKind.Diagnostic) return self.value.category;
  return self.value.category;
}

export function formatCategoryHeading(category: ErrorCategory): string {
  "use inline";
  switch (category) {
    case ErrorCategory.EffectDependencies:
    case ErrorCategory.IncompatibleLibrary:
    case ErrorCategory.PreserveManualMemo:
    case ErrorCategory.UnsupportedSyntax:
      return "Compilation Skipped";
    case ErrorCategory.Invariant:
      return "Invariant";
    case ErrorCategory.Todo:
      return "Todo";
    default:
      return "Error";
  }
}

export function coldDiagnostic(
  category: ErrorCategory,
  reason: string,
  description: string | null,
  loc: SourceLocation | null,
): CompilerError {
  "use cold";
  return CompilerError.from(
    CompilerDiagnostic.new(category, reason, description).withDetail({ kind: CompilerDiagnosticDetailKind.Error, loc, message: null }),
  );
}

export function coldTodo(reason: string, loc: SourceLocation | null): CompilerError {
  "use cold";
  return coldDiagnostic(ErrorCategory.Todo, reason, null, loc);
}

/** Upstream's `CompilerError.invariant(holds, { reason })`. A panic would end the process. */
export function invariant(holds: boolean, reason: string): void {
  "use inline";
  if (holds) return;
  throw new ThrownCompilerDiagnostic(CompilerDiagnostic.from(coldInvariant(reason, null, null)));
}

export function coldInvariant(reason: string, desc: string | null, loc: SourceLocation | null): CompilerError {
  "use cold";
  return coldDiagnostic(ErrorCategory.Invariant, reason, desc, loc);
}

export class ThrownCompilerDiagnostic {
  constructor(readonly error: Pinned<CompilerDiagnostic>) {}
}

export class ThrownCompilerError {
  constructor(readonly error: Pinned<CompilerError>) {}
}
