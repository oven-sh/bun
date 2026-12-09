"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { cut } from "../../../../rust/bytes.ts";
import { i64OfFloat, saturatingAddI64 } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, i64, letters } from "dough";
import { trimLeft } from "../../../bun-alloc/index.ts";
import { containsChar, immutableIndexOfNotChar, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRepeat, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectNumber, objectStr, optionsNumber, optionsObject, optionsStr } from "../../options.ts";
import { isNodeFirstInLine } from "../util-ast.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, lineSpan, position } from "../../source.ts";
import { Span } from "../../span.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce props indentation in JSX */
export class JsxIndentProps implements Value {
  constructor(
    readonly indent: IndentPropsIndent,
    readonly ignoreTernaryOperator: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-indent-props", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxIndentProps {
    const config = optionsObject(options, 0);
    const mode = optionsStr(options, 0) ?? objectStr(config, "indentMode");
    const size = optionsNumber(options, 0) ?? objectNumber(config, "indentMode");
    return new JsxIndentProps(
      mode !== null && mode === "first"
        ? { kind: IndentPropsIndentKind.First }
        : mode !== null && mode === "tab"
          ? { kind: IndentPropsIndentKind.Tab }
          : { kind: IndentPropsIndentKind.Spaces, value: size !== null ? i64OfFloat(size) : i64(4) },
      objectBoolOr(config, "ignoreTernaryOperator", false),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxIndentProps>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const firstPropNode = jsx.attrs().first(Prop);
    const lastPropNode = jsx.attrs().last(Prop);
    if (!(firstPropNode !== null && lastPropNode !== null)) return;
    // Only a prop that's first in its line is reported.
    const file = cx.base.file;
    if (!containsJsLineBreak(slice(file, Span.before(e.span().start, lastPropNode.span())))) return;
    const line = pinned(Line.default());
    const size = indentSize(this.indent);
    const propIndent =
      size === null
        ? i64(position(file, firstPropNode.span().start).column)
        : saturatingAddI64(this.getNodeIndent(jsx.openingSpan(), line, file), size);
    this.checkNodesIndent(jsx.attrs(), propIndent, line, [jsx.openingSpan(), cx]);
  }

  getNodeIndent(node: Span, line: Pinned<Line>, file: File): i64 {
    const src = slice(file, Span.new(startOfLine(file, node.start), node.end));
    const index = indexOfCharUsize(src, 10);
    const bytes = index !== null ? (index <= src.length ? cut(src, 0, index) : null) : null;
    const src2 = bytes ?? src;
    const all = trimLeft(src2, letters(" \t"));
    line.currentOperator = all.length > 0 && (all[0] === 58 || all[0] === 63);
    if (line.currentOperator) line.isUsingOperator = true;
    else if (containsChar(src2, ch("<"))) line.isUsingOperator = false;
    const indexOfNotChar2 = immutableIndexOfNotChar(src2, indentCharacter(this.indent));
    return indexOfNotChar2 !== null ? i64(indexOfNotChar2) : i64(src2.length);
  }

  checkNodesIndent(nodes: List<Prop>, indent: i64, line: Pinned<Line>, given: [Span, Pinned<Cx<JsxIndentProps>>]): void {
    const line2 = pinned(line.copy());
    const [opening, cx] = given;
    let nestedIndent = indent;
    for (const node of nodes.each(Prop)) {
      const nodeIndent = this.getNodeIndent(node.span(), line2, cx.base.file);
      if (line2.isUsingOperator && !line2.currentOperator && !this.ignoreTernaryOperator) {
        const size = indentSize(this.indent);
        if (size !== null) {
          nestedIndent = saturatingAddI64(nestedIndent, size);
          line2.isUsingOperator = false;
        }
      }
      if (nodeIndent !== nestedIndent && isNodeFirstInLine(cx.base.file, node.span()))
        this.report(node.span(), nestedIndent, nodeIndent, [opening, cx]);
    }
  }

  /** `opening`: the opening element, which is the node ESLint is visiting. */
  report(node: Span, needed: i64, gotten: i64, given: [Span, Pinned<Cx<JsxIndentProps>>]): void {
    const [opening, cx] = given;
    const character = indentCharacter(this.indent);
    const count = cx.repeatCount(Number(needed), opening);
    if (count === null) return;
    const gone = pinned(
      cx
        .report(node, WRONG_INDENT)
        .listenedOn(opening)
        .data("needed", needed)
        .data("type", character === 9 ? "tab" : "space")
        .data("characters", needed === 1n ? "character" : "characters")
        .data("gotten", gotten)
        .fix((fixer): Pinned<Fix> | null => {
          const indentation = Span.before(startOfLine(fixer, node.start), node);
          const buf = fixerRepeat(fixer, character, count);
          if (buf === null) return null;
          return fixerReplace<Span, Pinned<Buf>>(fixer, indentation, buf);
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

/** `indentSize` and `indentType` */
const enum IndentPropsIndentKind {
  /** Aligned with the first prop. */
  First,
  Tab,
  Spaces,
}
type IndentPropsIndent =
  | { readonly kind: IndentPropsIndentKind.First }
  | { readonly kind: IndentPropsIndentKind.Tab }
  | { readonly kind: IndentPropsIndentKind.Spaces; readonly value: i64 };

const WRONG_INDENT: Message = Message.new(
  "wrongIndent",
  "Expected indentation of {{needed}} {{type}} {{characters}} but found {{gotten}}.",
);

/** Upstream's `line`. Upstream carries it over from one element to the next, whose own `<` resets it. */
class Line implements Value {
  constructor(
    public isUsingOperator: boolean,
    public currentOperator: boolean,
  ) {}

  copy(): Line {
    return new Line(this.isUsingOperator, this.currentOperator);
  }

  static default(): Line {
    return new Line(false, false);
  }
}

/** `null`: `"first"` */
function indentSize(self: IndentPropsIndent): i64 | null {
  "use inline";
  switch (self.kind) {
    case IndentPropsIndentKind.First:
      return null;
    case IndentPropsIndentKind.Tab:
      return 1n;
    case IndentPropsIndentKind.Spaces:
      return self.value;
  }
}

function indentCharacter(self: IndentPropsIndent): u8 {
  "use inline";
  if (self.kind === IndentPropsIndentKind.Tab) return 9;
  return ch(" ");
}

function startOfLine(file: File, offset: u32): u32 {
  return lineSpan(file, lineOf(file, offset)).start;
}
