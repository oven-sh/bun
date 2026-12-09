"use on demand";
"use among threads";
import { Buf, makeAsciiUppercase } from "../../../../rust/buf.ts";
import { type Bytes, cut, isAsciiHexDigit, isAsciiLower } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { Literal } from "../../literal.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce uppercase characters for the value of the escape sequence. */
export class EscapeCase implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "escape-case", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().stringLiterals().withExprs([ExprTag.Regex, ExprTag.Template]);
  }

  static new(given: Lasting<Json[]>): EscapeCase {
    return new EscapeCase();
  }

  start(file: File): true | null {
    let rest = file.hir.text;
    for (;;) {
      const at = indexOfCharUsize(rest, ch("\\"));
      if (at === null) break;
      const from = at + 1;
      if (from > rest.length) return null;
      rest = cut(rest, from);
      if (rest.length > 0 && (rest[0] === 120 || rest[0] === 117 || rest[0] === 99)) return true;
    }
    return null;
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<EscapeCase>>): void {
    unicornEscapeCaseCheck(literal.span, false, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<EscapeCase>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Regex) {
      unicornEscapeCaseCheck(e.span(), true, cx);
      return;
    }
    if (tag === ExprTag.Template) this.template(e, cx);
  }

  template(e: Expr, cx: Pinned<Cx<EscapeCase>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Template) return;
    const template = kind.value;
    if (!containsChar(e.text(), ch("\\")) || isStringRawTaggedTemplateExpression(e.parent())) return;
    const count = template.quasiCount();
    for (let i = 0; i < count; i++) unicornEscapeCaseCheck(template.quasiSpan(i).shrink(1, i + 1 === count ? 1 : 2), false, cx);
  }
}

const ESCAPE_CASE: Message = Message.new("", "Use uppercase characters for the value of the escape sequence.");

function unicornEscapeCaseCheck(span: Span, isRegex: boolean, cx: Pinned<Cx<EscapeCase>>): void {
  const self_ = slice(cx.base.file, span);
  if (!containsChar(self_, ch("\\"))) return;
  let hasLowercase: boolean = false;
  forEachEscapedValue(self_, isRegex, ([from, to]: [usize, usize]): void => {
    const holds = from <= to && to <= self_.length && cut(self_, from, to).some(x => isAsciiLower(x));
    hasLowercase ||= holds;
  });
  if (hasLowercase) {
    const gone = pinned(
      cx.report(span, ESCAPE_CASE).fix((fixer: File): Pinned<Fix> => {
        const fixed = pinned(Buf.of(self_));
        forEachEscapedValue(self_, isRegex, ([from, to]: [usize, usize]): void => {
          if (from <= to && to <= fixed.length) {
            const digits = cut(fixed.room, from, to);
            makeAsciiUppercase(digits);
            return;
          }
        });
        return fixerReplace<Span, Pinned<Buf>>(fixer, span, fixed);
      }),
    );
    gone.drop();
  }
}

/**
 * Visits the ranges of the digits of `\xAB`, `ꯍ` and `\u{ABC}` in `value`, and in a regular expression the letter of
 * `\cA`.
 */
function forEachEscapedValue(value: Bytes, isRegex: boolean, visit: (a: [usize, usize]) => void): void {
  let at: usize = 0;
  let inEscape: boolean = false;
  for (;;) {
    if (at >= value.length) break;
    const c = value[at];
    at++;
    if (!inEscape) {
      inEscape = c === ch("\\");
      continue;
    }
    inEscape = false;
    switch (c) {
      case ch("x"): {
        const to = at + 2;
        if (at <= to && to <= value.length && cut(value, at, to).every(x => isAsciiHexDigit(x))) {
          visit([at, at + 2]);
          at += 2;
          continue;
        }
        break;
      }
      case ch("u"): {
        if (at < value.length && value[at] === ch("{")) {
          const from = at + 1;
          let count = 0;
          for (let i = from; i < value.length; i++) {
            if (!isAsciiHexDigit(value[i])) break;
            count++;
          }
          const at3 = at + 1 + count;
          if (at3 < value.length && value[at3] === ch("}")) {
            visit([at + 1, at + 1 + count]);
            at += count + 2;
          }
          continue;
        }
        const to = at + 4;
        if (at <= to && to <= value.length && cut(value, at, to).every(x => isAsciiHexDigit(x))) {
          visit([at, at + 4]);
          at += 4;
          continue;
        }
        break;
      }
      case ch("c"):
        if (isRegex && at < value.length && isAsciiLower(value[at])) {
          visit([at, at + 1]);
          at++;
          continue;
        }
        break;
    }
  }
}

/** ``String.raw`..` `` */
function isStringRawTaggedTemplateExpression(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const kind = node.value.kind();
  if (kind.kind !== ExprKindTag.TaggedTemplate) return false;
  const tagged = kind.value;
  const tag = tagged.callee();
  const tagKind = tag.kind();
  if (tagKind.kind === ExprKindTag.Dot) {
    const obj = tagKind.obj;
    if (tagKind.name.name.is("raw") && obj.isIdent("String") && !obj.isParenthesized() && !tag.isParenthesized()) return true;
  }
  return false;
}
