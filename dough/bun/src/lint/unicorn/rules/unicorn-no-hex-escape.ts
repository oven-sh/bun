"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { plain } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces a convention of using Unicode escapes instead of hexadecimal escapes for consistency and clarity. */
export class NoHexEscape implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-hex-escape", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template, ExprTag.Regex]).stringLiterals();
  }

  static new(given: Lasting<Json[]>): NoHexEscape {
    return new NoHexEscape();
  }

  start(file: File): true | null {
    const text = file.hir.text;
    const index = indexOfCharUsize(text, ch("\\"));
    if (index === null) return null;
    if (index > text.length) return null;
    return contains(cut(text, index), letters("\\x")) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoHexEscape>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Template) {
      this.template(e, cx);
      return;
    }
    if (tag === ExprTag.Regex) this.regex(e, cx);
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<NoHexEscape>>): void {
    "use inline";
    // The reported span includes the quotes.
    unicornNoHexEscapeCheck(literal.span.shrink(1, 1), literal.span, cx);
  }

  template(e: Expr, cx: Pinned<Cx<NoHexEscape>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const lit = kind.value;
    // Only its own quasis, because templates can nest.
    const end = lit.quasiCount();
    for (let i = 0; i < end; i++) {
      const start = (lit.quasiSpan(i).start + 1) >>> 0;
      const quasi = Span.new(start, (start + (lit.raw(i).length >>> 0)) >>> 0);
      if (contains(slice(cx.base.file, quasi), letters("\\x"))) {
        if (isStringRawTaggedTemplateExpression(e.parent())) return;
        unicornNoHexEscapeCheck(quasi, quasi, cx);
      }
    }
  }

  regex(e: Expr, cx: Pinned<Cx<NoHexEscape>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Regex) return;
    const regex = kind.value;
    const pattern = regex.pattern();
    const start = (e.span().start + 1) >>> 0;
    let at: usize = 0;
    while (at <= pattern.length) {
      const rest = cut(pattern, at);
      const index = indexOfCharUsize(rest, ch("\\"));
      if (index === null) break;
      at += index;
      // `\x` without two digits is just an `x`.
      const to = at + 4;
      if (at <= to && to <= pattern.length && to - at >= 2 && pattern[at] === ch("\\") && pattern[at + 1] === ch("x")) {
        const digits = cut(pattern, at + 2, to);
        if (digits.every(x => isAsciiHexDigit(x))) {
          const span = Span.new((start + (at >>> 0)) >>> 0, (((start + (at >>> 0)) >>> 0) + 4) >>> 0);
          const report = pinned(cx.report(span, NO_HEX_ESCAPE).calledWith(e));
          report.fix((fixer: File): Pinned<Fix> => fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(letters("\\u00"), digits))).drop();
        }
      }
      at += 2;
    }
  }
}

const NO_HEX_ESCAPE: Message = Message.new("", "Use Unicode escapes instead of hexadecimal escapes.");

/** `escapes` is the span of the text that has the escapes. */
function unicornNoHexEscapeCheck(escapes: Span, reportSpan: Span, cx: Pinned<Cx<NoHexEscape>>): void {
  const fixed = checkEscape(slice(cx.base.file, escapes));
  if (fixed !== null) {
    // oxlint's fix replaces the quotes too.
    const before = Span.new(reportSpan.start, escapes.start);
    const after = Span.new(escapes.end, reportSpan.end);
    const fixed2 = pinned(concat(slice(cx.base.file, before), fixed.bytes(), slice(cx.base.file, after)));
    cx.report(reportSpan, NO_HEX_ESCAPE)
      .fix((fixer: File): Pinned<Fix> => fixerReplace(fixer, reportSpan, fixed2))
      .drop();
  }
}

/** Returns `value` with each `\x` replaced by `\u00`, if it has one. */
function checkEscape(value: Bytes): Pinned<Buf> | null {
  const fixed = pinned(new Buf());
  let at: usize = 0;
  let last: usize = 0;
  while (at <= value.length) {
    const rest = cut(value, at);
    const index = indexOfCharUsize(rest, ch("\\"));
    if (index === null) break;
    at += index;
    const at2 = at + 1;
    if (at2 < value.length && value[at2] === ch("x")) {
      fixed.add(last <= at && at <= value.length ? cut(value, last, at) : NOTHING);
      fixed.addShort(0x3030755cn, 4);
      last = at + 2;
    }
    at += 2;
  }
  const bytes = last <= value.length ? (last > 0 ? cut(value, last) : null) : null;
  if (bytes === null) return null;
  fixed.add(bytes);
  return fixed;
}

/** ``String.raw`..` `` */
function isStringRawTaggedTemplateExpression(node: Node): boolean {
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    if (kind.kind === ExprKindTag.TaggedTemplate) {
      const tagged = kind.value;
      const expr = plain(tagged.callee());
      const exprKind = expr !== null ? expr.kind() : null;
      if (
        exprKind !== null &&
        exprKind.kind === ExprKindTag.Dot &&
        exprKind.name.name.is("raw") &&
        plain(exprKind.obj)?.isIdent("String") === true
      ) {
        return true;
      }
    }
  }
  return false;
}
