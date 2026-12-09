"use on demand";
"use among threads";
import { unreachable } from "../../../rust/core.ts";
import { Vec } from "../../../rust/vec.ts";
import type { Span } from "../span.ts";
import type { CompilerSuggestionOperation, ErrorCategory } from "../../react-compiler/diagnostics/index.ts";

export function getSpanOfDetail(detail: Detail): Span | null {
  switch (detail.kind) {
    case DetailKind.Error:
      return detail.span;
    default:
      unreachable();
  }
}

export function withSpanOfDetail(detail: Detail, value: Span | null): Detail {
  switch (detail.kind) {
    case DetailKind.Error:
      return { kind: DetailKind.Error, span: value, message: detail.message };
    default:
      unreachable();
  }
}

/** One of the compiler's `CompilerDiagnostic`s or `CompilerErrorDetail`s. */
export class Finding implements Value {
  constructor(
    public category: ErrorCategory,
    public reason: string,
    public description: string | null,
    /**
     * In the order the compiler added them. A `CompilerErrorDetail` has exactly one, a
     * `Detail.Error` without a message.
     */
    readonly details: Inline<Pinned<Vec<Detail>>>,
    readonly suggestions: Inline<Pinned<Vec<Suggestion>>>,
    /** True if it was a `CompilerErrorDetail`, which has one span and no separate message. */
    public isErrorDetail: boolean,
    /**
     * oxc's `FunctionNode.diagnosticSpan()` for the compiled function. A diagnostic without a
     * span is reported there.
     */
    public functionSpan: Span | null,
  ) {}

  moved(): Finding {
    return new Finding(
      this.category,
      this.reason,
      this.description,
      this.details.moved(),
      this.suggestions.moved(),
      this.isErrorDetail,
      this.functionSpan,
    );
  }

  become(this: Pinned<Finding>, other: Finding): void {
    this.category = other.category;
    this.reason = other.reason;
    this.description = other.description;
    this.details.become(other.details);
    this.suggestions.become(other.suggestions);
    this.isErrorDetail = other.isErrorDetail;
    this.functionSpan = other.functionSpan;
  }
}

export const enum DetailKind {
  Error,
  Hint,
}
export type Detail =
  | { readonly kind: DetailKind.Error; readonly span: Span | null; readonly message: string | null }
  | { readonly kind: DetailKind.Hint; readonly message: string };

export class Suggestion implements Value {
  constructor(
    readonly op: CompilerSuggestionOperation,
    readonly range: Span,
    readonly description: string,
    /** `null` for `Remove`. */
    readonly text: string | null,
  ) {}
}
