"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { type JsLines, jsLines, jsLinesNext } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { getJsxElementName } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow multiple spaces between inline JSX props */
export class JsxPropsNoMultiSpaces implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-props-no-multi-spaces", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxPropsNoMultiSpaces {
    return new JsxPropsNoMultiSpaces();
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxPropsNoMultiSpaces>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const name = jsx.tag();
    const attrs = jsx.attrs().first(Prop);
    if (!(name !== null && attrs !== null)) return;
    // `getGenericNode`
    let prevSpan: Span = jsx.typeArgs().angleBracketsSpan() ?? name.span();
    let prev: Prop | null = null;
    for (const node of jsx.attrs().each(Prop)) {
      const span = node.span();
      const between = prevSpan.between(span);
      if (!isText(slice(cx.base.file, between), " ")) checkSpacing(jsx, prev, between, node, cx);
      prev = node as Prop | null;
      prevSpan = span;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_LINE_GAP: Message = Message.new(
  "noLineGap",
  "Expected no line gap between \xe2\x80\x9c{{prop1}}\xe2\x80\x9d and \xe2\x80\x9c{{prop2}}\xe2\x80\x9d",
);

const ONLY_ONE_SPACE: Message = Message.new(
  "onlyOneSpace",
  "Expected only one space between \xe2\x80\x9c{{prop1}}\xe2\x80\x9d and \xe2\x80\x9c{{prop2}}\xe2\x80\x9d",
);

/**
 * `checkSpacing`. `prev` is `null` for the tag name before the first attribute. The caller has checked that `between`
 * isn't a single space.
 */
function checkSpacing(jsx: Jsx, prev: Prop | null, between: Span, node: Prop, cx: Pinned<Cx<JsxPropsNoMultiSpaces>>): void {
  const file = cx.base.file;
  // A name with type arguments is a copy of the opening element with a different `range`, so its `loc` ends where the
  // tag ends.
  const isGeneric = prev === null && jsx.typeArgs().first(TypeNode) !== null;
  // Capped at 2.
  let iterator = jsLines(slice(file, between));
  let count = 0;
  let count2 = 0;
  let count3 = 0;
  while (count2 < 2) {
    const ref = new Ref<JsLines>(iterator);
    const result = jsLinesNext(ref);
    iterator = ref.value;
    if (result === null) break;
    if (!(count3++ >= 1)) continue;
    count2++;
    count++;
  }
  if (count === 2 && hasEmptyLines(file, between, isGeneric)) {
    const gone = pinned(
      cx
        .report(node, NO_LINE_GAP)
        .listenedOn(jsx.openingSpan())
        .data("prop1", getPropName(jsx, prev))
        .data("prop2", getPropName(jsx, node)),
    );
    gone.drop();
  }
  // Check whether both end on the same line.
  const isOnOneLine2 = isGeneric
    ? isOnOneLine(file, Span.after(node.span(), jsx.openingSpan().end))
    : count === 0 && isOnOneLine(file, node.span());
  if (isOnOneLine2) {
    const gone = pinned(
      cx
        .report(node, ONLY_ONE_SPACE)
        .listenedOn(jsx.openingSpan())
        .data("prop1", getPropName(jsx, prev))
        .data("prop2", getPropName(jsx, node))
        .fix(fixer => pinned(fixerReplace(fixer, between, " "))),
    );
    gone.drop();
  }
}

/** `hasEmptyLines` for the two nodes around `between`, which only contains whitespace and comments. */
function hasEmptyLines(file: File, between: Span, isGeneric: boolean): boolean {
  // Nothing can start two lines after the end of the tag.
  const prev = Span.empty(between.start);
  const canBeFar = !isGeneric;
  let prev2 = prev;
  let canBeFar2 = canBeFar;
  const iterator = pinned(commentsIn(file, between));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    if (canBeFar2 && hasTwoLineBreaks(file, prev2.between(comment.span()))) return true;
    prev2 = comment.span();
    canBeFar2 = true;
  }
  return canBeFar2 && hasTwoLineBreaks(file, Span.after(prev2, between.end));
}

function hasTwoLineBreaks(file: File, span: Span): boolean {
  const ref: Gc<Ref<JsLines>> = new Ref<JsLines>(jsLines(slice(file, span)));
  let found: Bytes | null = null;
  let count = 0;
  for (let next = jsLinesNext(ref); next !== null; next = jsLinesNext(ref)) {
    if (!(count++ >= 2)) continue;
    found = next;
    break;
  }
  return found !== null;
}

/** `getPropName`. `null` stands for the tag name before the first attribute. */
function getPropName(jsx: Jsx, propNode: Prop | null): Cow<Bytes, Pinned<Buf>> {
  // A `JSXNamespacedName`'s name is a node.
  if (propNode === null) {
    const isGeneric = jsx.typeArgs().first(TypeNode) !== null;
    const tag = jsx.tag();
    const exprKind = tag !== null ? tag.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Dot && isGeneric) {
      // The opening element's `name` is a node that has no `name` itself.
      return { kind: CowKind.Borrowed, value: letters("undefined") };
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
      const name = exprKind.value;
      const parts = splitOnceChar(name.bytes(), ch(":"));
      const bytes = parts !== null && isGeneric ? NODE : parts !== null ? parts[1] : name.bytes();
      return { kind: CowKind.Borrowed, value: bytes };
    }
    return getJsxElementName(jsx);
  }
  const key = propNode.key();
  const name = key !== null ? key.getName() : null;
  let bytes: Bytes;
  if (name !== null && containsChar(name.bytes(), ch(":"))) {
    bytes = NODE;
  } else if (name !== null) {
    bytes = name.bytes();
  } else {
    const expr = propNode.value();
    const bytes2 = expr !== null ? expr.text() : null;
    bytes = bytes2 ?? NOTHING;
  }
  return { kind: CowKind.Borrowed, value: bytes };
}

const NODE: Bytes = bytesOf("[object Object]");
