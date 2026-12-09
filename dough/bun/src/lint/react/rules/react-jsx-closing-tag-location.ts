"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, cut } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { isNodeFirstInLine } from "../util-ast.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isOnSameLine, lineSpan, lineText, position } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce closing tag location for multiline JSX. */
export class JsxClosingTagLocation implements Value {
  constructor(readonly isLineAligned: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-closing-tag-location", Kind.None).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxClosingTagLocation {
    "use inline";
    const location = optionsStr(options, 0) ?? objectStr(optionsObject(options, 0), "location");
    return new JsxClosingTagLocation(location === "line-aligned");
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxClosingTagLocation>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const closing = jsx.closingSpan();
    if (closing === null) return;
    const file = cx.base.file;
    const opening = jsx.openingSpan().start;
    if (isOnSameLine(file, opening, closing.start)) return;
    const opening2 = position(file, opening);
    let indentation: u32;
    if (this.isLineAligned) {
      const line = lineText(file, opening2.line);
      const blank = line.length - trimJsWhitespaceStart(line).length;
      indentation = wtf8LenUtf16(blank <= line.length ? cut(line, 0, blank) : NOTHING);
    } else {
      indentation = opening2.column;
    }
    const indentation2 = indentation;
    const start = position(file, closing.start);
    if (indentation2 === start.column) return;
    const isFirstInLine = isNodeFirstInLine(file, closing);
    const message = !isFirstInLine ? ON_OWN_LINE : isFirstInLine && !this.isLineAligned ? MATCH_INDENT : ALIGN_WITH_OPENING;
    const gone = pinned(
      cx.report(closing, message).fix((fixer: File): Pinned<Fix> => {
        if (isFirstInLine) {
          const before = Span.new(lineSpan(file, start.line).start, closing.start);
          const all = pinned(new Buf());
          all.reserve(indentation2);
          for (let i = 0; i < indentation2; i++) all.push(ch(" "));
          return fixerReplace<Span, Pinned<Buf>>(fixer, before, all);
        }
        const all: Lasting<u8[]> = [10];
        const buf = pinned(new Buf());
        for (const item of all) buf.push(item);
        for (let i = 0; i < indentation2; i++) buf.push(ch(" "));
        return fixerInsertBefore<Span, Pinned<Buf>>(fixer, closing, buf);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const ON_OWN_LINE: Message = Message.new("onOwnLine", "Closing tag of a multiline JSX expression must be on its own line.");
const MATCH_INDENT: Message = Message.new("matchIndent", "Expected closing tag to match indentation of opening.");

const ALIGN_WITH_OPENING: Message = Message.new(
  "alignWithOpening",
  "Expected closing tag to be aligned with the line containing the opening tag",
);
