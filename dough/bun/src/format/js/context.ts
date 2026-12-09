"use on demand";
"use among threads";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { CURSOR_REGION_NONE, type CursorRegion } from "../cursor.ts";
import type { FormatElement } from "../ir/formatter.ts";
import { Comments, type FileComments } from "./comments.ts";
import { isParsedByBabelFlow } from "./print/flow.ts";
import { TailwindContext } from "./utils/tailwindcss.ts";
import { type Code, type FormatOptions, HtmlRoot } from "../options.ts";
import type { Expr } from "../../lint/ast/expr.ts";
import type { File } from "../../lint/runner.ts";
import { OfSpanSpan, type Span } from "../../lint/span.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

/**
 * True if Prettier parses the code with a parser that has no `ChainExpression` around an optional chain. That's Babel,
 * which parses JavaScript and every expression in HTML (even TypeScript ones), or `angular-estree-parser`. Prettier's
 * `flow` parser produces ESTree's tree, with the `ChainExpression`.
 */
export function hasBabelTree(file: File, options: Pinned<FormatOptions>): boolean {
  const isReadByFlowParser = file.isFlow && !isParsedByBabelFlow(options, file.path);
  return (
    (file.isJs && !isReadByFlowParser) ||
    options.inHtml.hasBabelTree ||
    !(options.inHtml.root === HtmlRoot.None || options.inHtml.root === HtmlRoot.Program)
  );
}

export class JsFormatContext implements Value {
  constructor(
    /** `null` for a document that isn't JavaScript. */
    readonly file: File | null,
    /** See `JsFormatContext.hasBabelTree`. */
    readonly hasBabelTree: boolean,
    readonly options: Inline<Pinned<FormatOptions>>,
    readonly comments: Inline<Pinned<Comments>>,
    /**
     * The next node written skips its trailing comments, because the caller prints them. See
     * `FormatNodeWithoutTrailingComments`.
     */
    public skipTrailingComments: boolean,
    /**
     * Nodes that were formatted early, keyed by span, such as an argument formatted to decide on the call's layout. A
     * node whose span is in here isn't formatted again, because that would print its comments twice.
     */
    readonly cachedElements: Inline<Pinned<HashMap<Span, FormatElement, typeof OfSpanSpan>>>,
    /** With `quoteProps: "consistent"`, one entry per enclosing object: true if its properties are quoted. */
    readonly quoteNeededStack: Inline<Pinned<Vec<boolean>>>,
    /** See `utils/tailwindcss.rs`. The last one is active. */
    readonly tailwindContexts: Inline<Pinned<Vec<TailwindContext>>>,
    /** See `Formatter.isQuiet`. */
    public isQuiet: boolean,
    public cursor: Pinned<CursorRegion>,
    readonly stackCheck: StackCheck,
    /** Something wasn't written because it's nested too deeply. */
    public ranOutOfStack: boolean,
    /**
     * Ids of the comments that weren't printed when the file was formatted the first time. See
     * `formatWithMarks`.
     */
    readonly commentsWithoutPrinter: Inline<Pinned<Vec<u32>>>,
    /**
     * Caches the last member access nested in many member accesses, and whether it stays on its object's line. The
     * enclosing member access has the same answer.
     */
    public longMemberChain: [Expr, boolean] | null,
    /** Caches an offset and the start of its line. */
    public lineStart: [u32, u32],
    /** True if the `a | b` being written is a Vue value and filter. */
    public isVueFilterSequence: boolean,
    /** Parses the code in HTML, overriding `FormatOptions.parseJavascript`. */
    public parseJavascript: ((a: Code, b: (a: File) => void) => void) | null,
  ) {}

  moved(): JsFormatContext {
    return new JsFormatContext(
      this.file,
      this.hasBabelTree,
      this.options.moved(),
      this.comments.moved(),
      this.skipTrailingComments,
      this.cachedElements.moved(),
      this.quoteNeededStack.moved(),
      this.tailwindContexts.moved(),
      this.isQuiet,
      this.cursor,
      this.stackCheck,
      this.ranOutOfStack,
      this.commentsWithoutPrinter.moved(),
      this.longMemberChain,
      this.lineStart,
      this.isVueFilterSequence,
      this.parseJavascript,
    );
  }

  static new(file: File, options: Pinned<FormatOptions>, comments: Pinned<FileComments>): JsFormatContext {
    const babelTree = hasBabelTree(file, options);
    const comments2 = pinned(Comments.new(file, options.flavor, comments));
    const base = pinned(JsFormatContext.withoutFile(options, comments));
    return new JsFormatContext(
      file,
      babelTree,
      base.options.moved(),
      comments2.moved(),
      base.skipTrailingComments,
      base.cachedElements.moved(),
      base.quoteNeededStack.moved(),
      base.tailwindContexts.moved(),
      base.isQuiet,
      base.cursor,
      base.stackCheck,
      base.ranOutOfStack,
      base.commentsWithoutPrinter.moved(),
      base.longMemberChain,
      base.lineStart,
      base.isVueFilterSequence,
      base.parseJavascript,
    );
  }

  /** For a document in another language. Nothing that writes it calls [`file`](JsFormatContext::file). */
  static withoutFile(options: Pinned<FormatOptions>, comments: Pinned<FileComments>): JsFormatContext {
    const tailwind = options.tailwind;
    const pluginContext = tailwind !== null && tailwind.followsPlugin ? TailwindContext.forPlugin(tailwind) : null;
    const all: Lasting<TailwindContext[]> = pluginContext !== null ? [pluginContext] : [];
    const comments2 = pinned(Comments.new(null, options.flavor, comments));
    const tailwindContexts = pinned(vecOf(all));
    const stackCheck = init();
    return new JsFormatContext(
      /* file */ null,
      /* hasBabelTree */ false,
      options.moved(),
      comments2.moved(),
      /* skipTrailingComments */ false,
      /* cachedElements */ HashMap.default2(OfSpanSpan),
      /* quoteNeededStack */ new Vec<boolean>(),
      tailwindContexts.moved(),
      /* isQuiet */ false,
      CURSOR_REGION_NONE,
      stackCheck,
      /* ranOutOfStack */ false,
      /* commentsWithoutPrinter */ new Vec<u32>(),
      /* longMemberChain */ null,
      /* lineStart */ [0, 0],
      /* isVueFilterSequence */ false,
      /* parseJavascript */ null,
    );
  }

  getFile(this: Pinned<JsFormatContext>): File {
    return this.file!;
  }

  /**
   * True if there's enough stack left to write one more nested expression, statement or type. If not, this sets
   * `ranOutOfStack`, and the document must be discarded.
   */
  hasStackLeft(this: Pinned<JsFormatContext>): boolean {
    "use inline";
    const hasStackLeft = isSafeToRecurse(this.stackCheck);
    if (!hasStackLeft) this.ranOutOfStack = true;
    return hasStackLeft;
  }

  setSkipTrailingComments(this: Pinned<JsFormatContext>, skip: boolean): void {
    this.skipTrailingComments = skip;
  }

  /** Reads the flag and clears it, so it only applies to one node. */
  takeSkipTrailingComments(this: Pinned<JsFormatContext>): boolean {
    "use inline";
    const old = this.skipTrailingComments;
    this.skipTrailingComments = false;
    return old;
  }

  getCachedElement(this: Pinned<JsFormatContext>, key: Span): FormatElement | null {
    const result = key.span();
    return this.cachedElements.get(result);
  }

  cacheElement(this: Pinned<JsFormatContext>, key: Span, formatted: FormatElement): void {
    this.cachedElements.insert(key.span(), formatted);
  }

  pushQuoteNeeded(this: Pinned<JsFormatContext>, needed: boolean): void {
    this.quoteNeededStack.push(needed);
  }

  popQuoteNeeded(this: Pinned<JsFormatContext>): void {
    if (this.quoteNeededStack.length > 0) this.quoteNeededStack.pop();
  }

  isQuoteNeeded(this: Pinned<JsFormatContext>): boolean {
    "use inline";
    return this.quoteNeededStack.length > 0 && this.quoteNeededStack.room[this.quoteNeededStack.length - 1];
  }

  pushTailwindContext(this: Pinned<JsFormatContext>, context: TailwindContext): void {
    this.tailwindContexts.push(context);
  }

  popTailwindContext(this: Pinned<JsFormatContext>): void {
    if (this.tailwindContexts.length > 0) this.tailwindContexts.pop();
  }

  tailwindContext(this: Pinned<JsFormatContext>): TailwindContext | null {
    "use inline";
    return this.tailwindContexts.length > 0 ? this.tailwindContexts.room[this.tailwindContexts.length - 1] : null;
  }

  /**
   * Sets whether the content being written is inside a call to a function that doesn't take classes. Returns the
   * previous value, if there is a context.
   */
  disableTailwindContext(this: Pinned<JsFormatContext>, isDisabled: boolean): boolean | null {
    "use inline";
    const last = this.tailwindContexts.length - 1;
    if (!(this.tailwindContexts.length > 0 && !this.tailwindContexts.room[last].followsPlugin)) return null;
    const old = this.tailwindContexts.room[last].isDisabled;
    this.tailwindContexts.room[last] = this.tailwindContexts.room[last].withIsDisabled(isDisabled);
    return old;
  }
}
