"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, skipTrivia, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import { BinOp, Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow confusing multiline expressions. */
export class NoUnexpectedMultiline implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unexpected-multiline", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Index, ExprTag.Call, ExprTag.TaggedTemplate]).withBinaries([BinOp.Div]);
  }

  checkIndex(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    const index = e.asIndex();
    if (index !== null) {
      const [obj, , chain] = index;
      if (chain !== Chain.Start) {
        const open = breakAfter(obj);
        if (open !== null) noUnexpectedMultilineReport(open, PROPERTY, cx);
      }
    }
  }

  checkCall(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    // oxlint also checks a call without arguments, and skips the last call of an optional chain.
    const isOxlint = cx.base.file.language.isOxlint;
    const call = e.asCall();
    if (call !== null && !call.isOptional() && (isOxlint ? !e.isChainRoot() : !call.args().isEmpty(Expr))) {
      const open = isOxlint && !call.typeArgs().isEmpty(TypeNode) ? breakAfterTypeArgs(call, cx.base.file) : breakAfter(call.callee());
      if (open !== null) noUnexpectedMultilineReport(open, FUNCTION, cx);
    }
  }

  checkTaggedTemplate(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.TaggedTemplate) return;
    const call = kind.value;
    const callTemplate = call.template();
    const template = callTemplate !== null ? callTemplate.span() : null;
    if (template === null) return;
    if (!containsJsLineBreak(slice(cx.base.file, call.callee().outerSpan().between(template)))) return;
    if (!call.typeArgs().isEmpty(TypeNode)) {
      const before = tokenBefore(cx.base.file, Span.empty(template.start));
      if (before === null) return;
      if (!containsJsLineBreak(slice(cx.base.file, before.span().between(template)))) return;
    }
    noUnexpectedMultilineReport(Span.new(template.start, (template.start + 1) >>> 0), TAGGED_TEMPLATE, cx);
  }

  /** `a / b / c` where `/ b /c` looks like a regular expression with the flags `c`. */
  checkDivision(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Div)) return;
    const inner = kind.left;
    const innerKind = inner.kind();
    if (!(innerKind.kind === ExprKindTag.Binary && innerKind.op === BinOp.Div)) return;
    const left = innerKind.left;
    const firstSlash = breakAfter(left);
    if (firstSlash === null) return;
    const secondSlash = e.operatorSpan();
    if (secondSlash === null) return;
    // oxlint compares the offset of the line break relative to the end of `a` with the absolute offset of `a`'s
    // start.
    if (cx.base.file.language.isOxlint) {
      const index = indexOfCharUsize(slice(cx.base.file, Span.new(left.span().end, e.span().end)), 10);
      if (index === null || index >= inner.span().start) return;
    }
    const after = tokenAfter(cx.base.file, secondSlash);
    if (after !== null && after.raw.kind === TokenKind.Identifier && after.raw.start === secondSlash.end) {
      const all = after.value();
      let found: boolean = true;
      for (const item of all) {
        let holds: boolean;
        switch (item) {
          case ch("g"):
          case ch("i"):
          case ch("m"):
          case ch("s"):
          case ch("u"):
          case ch("y"):
            holds = true;
            break;
          case ch("d"):
          case ch("v"):
            // oxlint doesn't know these flags.
            holds = !cx.base.file.language.isOxlint;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found) noUnexpectedMultilineReport(firstSlash, DIVISION, cx);
    }
  }

  static new(given: Lasting<Json[]>): NoUnexpectedMultiline {
    return new NoUnexpectedMultiline();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    switch (e.tag()) {
      case ExprTag.Index:
        this.checkIndex(e, cx);
        return;
      case ExprTag.Call:
        this.checkCall(e, cx);
        return;
      case ExprTag.TaggedTemplate:
        this.checkTaggedTemplate(e, cx);
        return;
      default:
        return;
    }
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
    this.checkDivision(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const FUNCTION: Message = Message.new("function", "Unexpected newline between function and ( of function call.");
const PROPERTY: Message = Message.new("property", "Unexpected newline between object and [ of property access.");
const TAGGED_TEMPLATE: Message = Message.new("taggedTemplate", "Unexpected newline between template tag and template literal.");
const DIVISION: Message = Message.new("division", "Unexpected newline between numerator and division operator.");

/** Returns the one-character token after `e` and its parentheses, if a line break comes before it. */
function breakAfter(e: Expr): Span | null {
  const file = e.file;
  const before = e.outerSpan();
  // Fast path: the token nearly always follows immediately.
  const at = before.end;
  if (!(
    at < file.hir.text.length &&
    ((file.hir.text[at] >= 9 && file.hir.text[at] <= 13) ||
      file.hir.text[at] === 32 ||
      file.hir.text[at] === 47 ||
      file.hir.text[at] >= 128)
  ))
    return null;
  const open = skipTrivia(file.hir.text, before.end);
  return containsJsLineBreak(slice(file, Span.after(before, open))) ? Span.new(open, (open + 1) >>> 0) : null;
}

/** Returns the `(` of a call with type arguments, if it isn't on the same line as their `>`. That's what oxlint checks. */
function breakAfterTypeArgs(call: Call, file: File): Span | null {
  const text = file.hir.text;
  // Fast path: `>(` nearly always follows the last type argument, which the text shows without tokenizing the file.
  const typeArgs = call.typeArgs().last(TypeNode);
  if (typeArgs === null) return null;
  let close: u32 = skipTrivia(text, typeArgs.span().end);
  for (;;) {
    if (!(close < text.length && text[close] === ch(")")) && !(close < text.length && text[close] === ch(","))) break;
    close = skipTrivia(text, (close + 1) >>> 0);
  }
  const open = skipTrivia(text, (close + 1) >>> 0);
  if (close < text.length && text[close] === ch(">") && open < text.length && text[open] === ch("(")) {
    const between = slice(file, Span.new((close + 1) >>> 0, open));
    return containsJsLineBreak(between) ? Span.new(open, (open + 1) >>> 0) : null;
  }
  const args = call.args().first(Expr);
  if (args === null) return null;
  const before = tokenBefore(file, args.outerSpan());
  if (before === null) return null;
  const beforeOpen = before.span();
  const token = tokenBefore(file, beforeOpen);
  if (token === null) return null;
  const tokenClose = token.span();
  return containsJsLineBreak(slice(file, tokenClose.between(beforeOpen))) ? beforeOpen : null;
}

/** With `--fix-dangerously` oxlint puts a `;` before it. */
function noUnexpectedMultilineReport(at: Span, message: Message, cx: Pinned<Cx<NoUnexpectedMultiline>>): void {
  const report = pinned(cx.report(at, message).hint("Parsed as part of the previous line. Add a semicolon there."));
  let reportLives = true;
  try {
    if (cx.base.file.language.isOxlint) {
      reportLives = false;
      report.fixDangerously(fixer => pinned(fixerInsertBefore(fixer, at, ";"))).drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}
