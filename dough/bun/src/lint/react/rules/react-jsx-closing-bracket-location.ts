"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectGet, optionsGet, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, lineText, position } from "../../source.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensIn } from "../../tokens/index.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Enforce closing bracket location in JSX. */
export class JsxClosingBracketLocation implements Value {
  constructor(
    /** `null` is `false`, which allows any location. */
    readonly nonEmpty: Location | null,
    readonly selfClosing: Location | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-closing-bracket-location", Kind.None).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxClosingBracketLocation {
    const config = optionsObject(options, 0);
    let both: Location | null = Location.TagAligned;
    // `"tag-aligned"` is short for `{ location: "tag-aligned" }`.
    const json = optionsGet(options, 0);
    const location: Json | null = json !== null && jsonAsStr(json) !== null ? json : objectGet(config, "location");
    if (location !== null) both = locationFromOption(location);
    const option2 = objectGet(config, "nonEmpty");
    const nonEmpty = option2 !== null ? locationFromOption(option2) : both;
    const json2 = objectGet(config, "selfClosing");
    return new JsxClosingBracketLocation(nonEmpty, json2 !== null ? locationFromOption(json2) : both);
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxClosingBracketLocation>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tag = jsx.tag();
    const name = tag !== null ? tag.span() : null;
    if (name === null) return;
    const file = cx.base.file;
    const node = jsx.openingSpan();
    const isSelfClosing = jsx.isSelfClosing();
    const closing = closingBracket(file, node, isSelfClosing);
    const attrs = jsx.attrs().last(Prop);
    const lastProp = attrs !== null ? attrs.span() : null;
    if (lastProp === null) {
      if (!isOnOneLine(file, Span.new(name.start, closing))) {
        const closingTag = isSelfClosing ? " />" : " >";
        const gone = pinned(
          cx
            .reportAt(closing, BRACKET_LOCATION)
            .data("location", "placed after the opening tag")
            .data("details", "")
            .fix((fixer: File): Pinned<Fix> => pinned(fixerReplace(fixer, Span.after(name, node.end), closingTag))),
        );
        gone.drop();
      }
      return;
    }
    // `getExpectedLocation`
    const isOnOneLine2 = isOnOneLine(file, node.to(lastProp));
    const expected = isOnOneLine2 ? Location.AfterProps : !isOnOneLine2 && isSelfClosing ? this.selfClosing : this.nonEmpty;
    if (expected === null) return;
    // `getCorrectColumn`
    let correctColumn: u32 | null;
    switch (expected) {
      case Location.AfterProps:
        correctColumn = null;
        break;
      case Location.PropsAligned:
        correctColumn = position(file, lastProp.start).column;
        break;
      case Location.TagAligned:
        correctColumn = position(file, node.start).column;
        break;
      default:
        correctColumn = wtf8LenUtf16(indentation(file, node.start));
        break;
    }
    const correctColumn2 = correctColumn;
    // `hasCorrectLocation`, and `usingSameIndentation`
    if (correctColumn2 === null) {
      if (isOnOneLine(file, Span.after(lastProp, closing))) return;
    } else {
      let position2 = correctColumn2 === position(file, closing).column;
      if (position2) {
        position2 = (expected as Location) !== Location.TagAligned;
        if (!position2) {
          const all = lineText(file, lineOf(file, node.start));
          const x = all.length > 0 && all[0] === 9;
          const text = lineText(file, lineOf(file, closing));
          position2 = x === (text.length > 0 && text[0] === 9);
        }
      }
      if (position2) return;
    }
    let details: string;
    if (correctColumn2 !== null) {
      const line = isOnOneLine(file, Span.after(lastProp, closing)) ? " on the next line" : "";
      details = ` (expected column ${(correctColumn2 + 1) >>> 0}${line})`;
    } else {
      details = "";
    }
    const gone = pinned(
      cx
        .reportAt(closing, BRACKET_LOCATION)
        .data("location", locationMessage(expected))
        .data("details", details)
        .fix((fixer: File): Pinned<Fix> => {
          const replacement = pinned(new Buf());
          if (correctColumn2 !== null) {
            const alignedWith = (expected as Location) === Location.PropsAligned ? lastProp : node;
            replacement.push(10);
            pushIndentation(replacement, indentation(file, alignedWith.start), correctColumn2);
          }
          replacement.addText(isSelfClosing ? "/>" : ">");
          return fixerReplace<Span, Pinned<Buf>>(fixer, Span.after(lastProp, node.end), replacement);
        }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Location {
  AfterProps,
  PropsAligned,
  TagAligned,
  LineAligned,
}

const BRACKET_LOCATION: Message = Message.new("bracketLocation", "The closing bracket must be {{location}}{{details}}");

function locationFromOption(option: Json): Location | null {
  const str = jsonAsStr(option);
  if (str === null) return null;
  if (isText(str, "after-props")) return Location.AfterProps;
  if (isText(str, "props-aligned")) return Location.PropsAligned;
  if (isText(str, "tag-aligned")) return Location.TagAligned;
  if (isText(str, "line-aligned")) return Location.LineAligned;
  return null;
}

/** `MESSAGE_LOCATION` */
function locationMessage(self: Location): string {
  switch (self) {
    case Location.AfterProps:
      return "placed after the last prop";
    case Location.PropsAligned:
      return "aligned with the last prop";
    case Location.TagAligned:
      return "aligned with the opening tag";
    default:
      return "aligned with the line containing the opening tag";
  }
}

/** Returns the offset of the opening element `node`'s `>`, or of the `/` before it. */
function closingBracket(file: File, node: Span, isSelfClosing: boolean): u32 {
  const bracket = Math.max(node.end - 1, 0);
  if (!isSelfClosing) return bracket;
  // Make sure the `/` isn't the end of a comment between the two.
  if (bracket <= file.hir.text.length && bracket >= 2 && file.hir.text[bracket - 1] === ch("/")) {
    const before = file.hir.text[bracket - 2];
    if (before !== ch("*")) return (bracket - 1) >>> 0;
  }
  const iterator = pinned(tokensIn(file, node));
  let found: TokensToken | null = null;
  let count = 0;
  for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
    if (!(count++ >= 1)) continue;
    found = next;
    break;
  }
  return found !== null ? found.raw.start : bracket;
}

/** `/^\s* /.exec(line)[0]` for the line that contains `at`. */
function indentation(file: File, at: u32): Bytes {
  const whole = lineText(file, lineOf(file, at));
  const to = whole.length - trimJsWhitespaceStart(whole).length;
  return to <= whole.length ? cut(whole, 0, to) : NOTHING;
}

/** `getIndentation`: pads with spaces for the non-whitespace characters before the column. */
function pushIndentation(out: Pinned<Buf>, indentation: Bytes, correctColumn: u32): void {
  "use inline";
  const len = wtf8LenUtf16(indentation);
  out.add(indentation);
  if ((len + 1) >>> 0 < correctColumn) {
    const count = (correctColumn - len) >>> 0;
    for (let i = 0; i < count; i++) out.push(ch(" "));
  }
}
