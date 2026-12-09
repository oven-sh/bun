"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { pinned } from "../../../rust/vec.ts";
import { slice, span } from "../ast/index.ts";
import { nodeFromDeclFunc } from "../ast/node.ts";
import type { Stmt } from "../ast/stmt.ts";
import { type IntoTextIntoText, intoTextIntoText } from "../context.ts";
import { Fix, fixerReplace } from "../fix.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { skipTrivia } from "../tokens/index.ts";
import { getUpperFunction } from "./ast-utils.ts";
import { estreeSpan } from "./estree-compat.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

/**
 * ESLint's `FixTracker`. Creates a fix whose range is wider than what it changes, so that no other fix changes the
 * rest of the range in the same pass.
 *
 * `new FixTracker(fixer, sourceCode).retainRange(range).remove(node)` is
 * `FixTracker.new(fixer).retainRange(range).remove(node)`.
 */
export class FixTracker implements Value {
  constructor(
    readonly fixer: File,
    readonly retained: Span | null,
  ) {}

  withRetained(value: Span | null): FixTracker {
    "use inline";
    return new FixTracker(this.fixer, value);
  }

  /** ESLint's `new FixTracker(fixer, sourceCode)`. */
  static new(fixer: File): FixTracker {
    return new FixTracker(fixer, null);
  }

  /** ESLint's `retainRange`. Replaces the previously retained range. */
  retainRange(range: Span): FixTracker {
    "use inline";
    let self: FixTracker = this;
    self = self.withRetained(range);
    return self;
  }

  /**
   * ESLint's `retainEnclosingFunction`. Retains `node` if it's a function, otherwise the innermost function around
   * it, or else the whole program.
   */
  retainEnclosingFunction(node: Stmt): FixTracker {
    "use inline";
    const function_ = getUpperFunction(node);
    return this.retainRange(function_ !== null ? estreeSpan(nodeFromDeclFunc(function_)) : programSpan(this.fixer));
  }

  /** ESLint's `replaceTextRange`. */
  replaceTextRange<U extends IntoTextIntoText>(range: Span, text: U): Fix {
    const retained = this.retained;
    if (retained === null) return fixerReplace<Span, U>(this.fixer, range, text);
    const file = this.fixer;
    const actual = Span.new(Math.min(retained.start, range.start), Math.max(retained.end, range.end));
    const cow = intoTextIntoText(text);
    const before = slice(file, Span.new(actual.start, range.start));
    const after = slice(file, Span.new(range.end, actual.end));
    const all = pinned(new Buf(before.length + cowDeref_U8s(cow).length + after.length));
    all.add(before);
    all.add(cowDeref_U8s(cow));
    all.add(after);
    return new Fix(actual, all.moved());
  }

  /** ESLint's `remove`. */
  remove(at: Stmt): Fix {
    return this.replaceTextRange(at.span(), "");
  }
}

/**
 * ESLint's `sourceCode.ast.range`. espree's `Program` is the whole text, typescript-estree's starts
 * at the first token.
 */
function programSpan(file: File): Span {
  const whole = span(file);
  if (file.isJs) return whole;
  return Span.new(Math.min(skipTrivia(file.hir.text, 0), whole.end), whole.end);
}
