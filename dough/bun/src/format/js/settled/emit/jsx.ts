"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isText } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar } from "../../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../../bun-core/string/immutable/whitespace.ts";
import { textWithoutWhitespace } from "../../../ir/builders.ts";
import { Fallback, GroupMode, LineMode, TagKind } from "../../../ir/element.ts";
import { type FormatElement, formatElementWillBreak } from "../../../ir/formatter.ts";
import {
  type Child,
  ChildKind,
  Children,
  type Item,
  ItemKind,
  type Part,
  PartKind,
  Separator,
  equalsPart,
  partIsEmptyContent,
} from "../../print/jsx/child-list.ts";
import type { Emitter } from "./call.ts";
import { commentsBetween, commentsInJsxBraces, commentsInParentheses, commentsLeading, items, leadingCommentsOf } from "./comments.ts";
import { expr } from "./expression.ts";
import { makeGroupFlat } from "./follow.ts";
import { typeArguments } from "./function.ts";
import { emitterKind, emitterNode, emitterParent, emitterTextOf, giveUp, isNextLineEmpty, parentKind, shortcut, skip } from "./index.ts";
import { needsParentheses as parenthesesNeedsParentheses } from "./parentheses.ts";
import {
  bestFitting,
  blockIndent,
  boundary,
  capture,
  captured,
  emitterElement,
  emitterTag,
  emitterText,
  emitterToken,
  endFill,
  endGroup,
  entry,
  group,
  groupWith,
  hardLine,
  ifBreaks,
  ifFits,
  intern,
  isFlat,
  line as sinkLine,
  lineOf,
  mayBreak,
  softBlockIndent,
  softLine,
  softLineIndentOrSpace,
  sourceOf,
  space,
  startFill,
  startGroupOf,
  tokenIfBreaks,
  variant,
  wideSource,
  willBreak,
} from "./sink.ts";
import type { Comment } from "../lexer.ts";
import { COMMENT, ESCAPE, K, NONE, type Node, SELF_CLOSING } from "../tree.ts";
import { isJsxWhitespace, isMeaningfulJsxText } from "../../utils/jsx.ts";
import { AttributePosition, quoteStyleAsByte, quoteStyleOther } from "../../../options.ts";
import { isSafeToRecurse } from "../../../../model/core/util.ts";

export class JsxNode implements Value {
  constructor(
    readonly id: u32,
    readonly isTag: boolean,
    readonly isSelfClosing: boolean,
  ) {}

  isSelfClosingElement(): boolean {
    return this.isSelfClosing;
  }

  childNodeIsTag(): boolean {
    return this.isTag;
  }

  isExpressionContainer(): boolean {
    return !this.isTag;
  }
}

export function jsxElement(self: Pinned<Emitter>, id: u32): void {
  if (!isSafeToRecurse(self.stack)) {
    giveUp(self);
    return;
  }
  const parent = emitterParent(self, id);
  const kind = emitterKind(self, parent);
  switch (kind) {
    case K.Array:
    case K.Jsx:
    case K.JsxContainer:
    case K.Cond:
    case K.Call:
    case K.New:
    case K.ExprStmt:
      jsxTagsAndChildren(self, id);
      return;
    default: {
      const k = kind as K;
      let comments: Lasting<Comment[]>;
      switch (k) {
        case K.Return:
        case K.Arrow:
        case K.Declarator:
        case K.Assign:
        case K.Prop:
        case K.Logical:
          comments = commentsInParentheses(self, parent, id);
          break;
        default:
          comments = [];
      }
      const comments2 = comments;
      const needsParentheses = parenthesesNeedsParentheses(self, id);
      const shouldExpand =
        (kind as K) === K.Arrow &&
        emitterKind(self, emitterNode(self, parent).parent) === K.Args &&
        parentKind(self, parent) === K.Call &&
        parentKind(self, emitterParent(self, parent)) === K.JsxContainer;
      groupWith(self, shouldExpand, null, e => {
        if (!needsParentheses) tokenIfBreaks(e, "(");
        softBlockIndent(e, e2 => {
          leadingCommentsOf(e2, id, comments2);
          jsxTagsAndChildren(e2, id);
        });
        if (!needsParentheses) {
          tokenIfBreaks(e, ")");
          return;
        }
      });
      return;
    }
  }
}

function jsxClosing(self: Pinned<Emitter>, node: Node): void {
  if (!emitterNode(self, node.a).has(SELF_CLOSING)) {
    emitterToken(self, "</");
    if (node.b !== NONE) sourceOf(self, node.b);
    emitterToken(self, ">");
  }
}

function jsxChild(self: Pinned<Emitter>, id: u32): Child<JsxNode> {
  const node = emitterNode(self, id);
  if (node.kind === K.JsxText) {
    const text = emitterTextOf(self, id);
    let first: u8 | null = null;
    for (const item of text) {
      if (!isJsxWhitespace(item)) {
        first = item;
        break;
      }
    }
    if (first !== null && (first < ch(" ") || first >= 128) && trimJsWhitespace(text).length === 0) giveUp(self);
    return { kind: ChildKind.Text, value: text };
  }
  if ((node.kind as K) === K.JsxContainer && emitterKind(self, node.a) === K.Str) {
    const text = emitterTextOf(self, node.a);
    if ((isText(text, '" "') || isText(text, "' '")) && !node.has(COMMENT)) return { kind: ChildKind.Text, value: letters(" ") };
    let mayBeSpace: boolean = contains(text, letters("20")) || contains(text, letters("40"));
    if (!mayBeSpace) {
      let found: boolean = true;
      for (const item of text) {
        let holds: boolean;
        switch (item) {
          case 32:
          case 92:
          case 10:
          case 34:
          case 39:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      mayBeSpace = found;
    }
    if (emitterNode(self, node.a).has(ESCAPE) && mayBeSpace) giveUp(self);
  }
  const isTag = (node.kind as K) === K.Jsx;
  return { kind: ChildKind.Node, value: new JsxNode(id, isTag, isTag && emitterNode(self, node.a).has(SELF_CLOSING)) };
}

function jsxTagsAndChildren(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  const opening = emitterNode(self, node.a);
  const list = self.tree.listOf(node);
  const isFragment = opening.a === NONE;
  if (list.length === 0 && !isFragment) {
    jsxOpening(self, node.a);
    jsxClosing(self, node);
    return;
  }
  done: {
    if (list.length === 1) {
      const id = list[0];
      if (emitterKind(self, id) === K.JsxText) {
        if (!isFragment && !isMeaningfulJsxText(emitterTextOf(self, id))) {
          giveUp(self);
          return;
        }
        break done;
      }
    }
    if (list.length === 1) {
      const id = list[0];
      const kind2 = emitterKind(self, emitterNode(self, id).a);
      if (kind2 === K.Template || kind2 === K.Tagged) {
        jsxOpening(self, node.a);
        jsxContainer(self, id);
        jsxClosing(self, node);
        return;
      }
    }
  }
  const isFbt = isText(emitterTextOf(self, opening.a), "fbt");
  const flavor = self.f.options().flavor;
  const children = pinned(
    Children.newJsxNode(mappedList<u32, Child<JsxNode>>(list, item => jsxChild(self, item)).all(), isFbt, false, flavor),
  );
  const forcedBreak = opening.len > 1 || children.meta.containsTag || children.meta.containsMultipleExpressions;
  if (isFlat(self)) {
    groupWith(self, forcedBreak, null, e => {
      jsxOpening(e, node.a);
      mayBreak(e);
      flatJsxChildren(e, children, []);
      jsxClosing(e, node);
    });
    return;
  }
  if (self.flat.isOn) {
    followJsx(self, node, children, forcedBreak);
    return;
  }
  const opening2 = capture(self, e => {
    jsxOpening(e, node.a);
  });
  let forcedBreak2: boolean = forcedBreak || willBreak(self, opening2);
  if (children.parts.length === 1) {
    const itemsOf = children.itemsOf(children.parts.room[0]);
    if (itemsOf.length === 1) {
      const item2 = itemsOf[0];
      group(self, e => {
        captured(e, opening2);
        if (forcedBreak2) {
          blockIndent(e, e2 => {
            jsxItem(e2, item2);
          });
        } else {
          softBlockIndent(e, e2 => {
            jsxItem(e2, item2);
          });
        }
        jsxClosing(e, node);
      });
      return;
    }
  }
  const part: Part = { kind: PartKind.Separator, value: Separator.HardLine };
  const more = children.parts.all().some(other => equalsPart(other, part));
  forcedBreak2 ||= more;
  const formatted = pinned(new Vec<FormatElement | null>(192));
  if (!forcedBreak2) {
    for (const part of children.parts.all()) {
      for (const item of children.itemsOf(part)) {
        if (item.kind === ItemKind.Node) {
          const element = intern(self, e => {
            jsxItem(e, item);
          });
          const more = element !== null && formatElementWillBreak(element, self.f);
          forcedBreak2 ||= more;
          formatted.push(element);
        }
      }
    }
  }
  const multiline = (e: Pinned<Emitter>): void => {
    group(e, e2 => {
      captured(e2, opening2);
      multilineJsxChildren(e2, children, formatted.all());
      jsxClosing(e2, node);
    });
  };
  if (forcedBreak2) {
    multiline(self);
    return;
  }
  const flat = variant(self, e => {
    group(e, e2 => {
      captured(e2, opening2);
      flatJsxChildren(e2, children, formatted.all());
      jsxClosing(e2, node);
    });
  });
  const multiline2 = variant(self, multiline);
  bestFitting(self, [flat, multiline2], Fallback.MostExpanded);
}

function followJsx(self: Pinned<Emitter>, node: Node, children: Pinned<Children<JsxNode>>, forcedBreak: boolean): void {
  group(self, e => {
    const before = e.follow.forcedBreaks;
    jsxOpening(e, node.a);
    const forcedBreak2 = forcedBreak || e.follow.forcedBreaks !== before;
    done: {
      if (children.parts.length === 1) {
        const itemsOf = children.itemsOf(children.parts.room[0]);
        if (itemsOf.length === 1) {
          const item2 = itemsOf[0];
          if (forcedBreak2) {
            blockIndent(e, e2 => {
              jsxItem(e2, item2);
            });
          } else {
            softBlockIndent(e, e2 => {
              jsxItem(e2, item2);
            });
          }
          break done;
        }
      }
      if (children.meta.containsText) {
        mayBreak(e);
        makeGroupFlat(e);
        e.flat.matches &&= !forcedBreak2;
        flatJsxChildren(e, children, []);
      } else {
        e.flat.matches &&= children.parts.length !== 0;
        multilineJsxChildren(e, children, []);
      }
    }
    jsxClosing(e, node);
  });
}

function jsxItem(self: Pinned<Emitter>, item: Item<JsxNode>): void {
  switch (item.kind) {
    case ItemKind.Word: {
      const word = item.value;
      if (self.flat.isOn) {
        emitterText(self, word);
        return;
      }
      const word2 = item.value;
      textWithoutWhitespace(word2).fmt(self.f);
      return;
    }
    case ItemKind.Node: {
      const node = item.value;
      if (node.isTag) {
        expr(self, node.id);
        return;
      }
      const node2 = item.value;
      jsxContainer(self, node2.id);
      return;
    }
  }
}

/** `formatted` has the nodes that are left, or nothing if they haven't been formatted. */
function jsxContent(self: Pinned<Emitter>, items: Lasting<Item<JsxNode>[]>, formatted: Ref<Lasting<(FormatElement | null)[]>>): void {
  for (const item of items) {
    if (item.kind === ItemKind.Node && formatted.value.length >= 1) {
      const first = formatted.value[0];
      const rest = subarray(formatted.value, 1);
      emitterElement(self, first);
      formatted.value = rest;
    } else {
      jsxItem(self, item);
    }
  }
}

function jsxRawSpace(self: Pinned<Emitter>): void {
  emitterToken(self, self.quote === ch('"') ? '{" "}' : "{' '}");
}

function jsxSeparator(self: Pinned<Emitter>, separator: Separator): void {
  switch (separator) {
    case Separator.JsxWhitespace:
      ifBreaks(self, null, e => {
        jsxRawSpace(e);
        softLine(e);
      });
      ifFits(self, null, space);
      return;
    case Separator.Line:
      sinkLine(self);
      return;
    case Separator.SoftLine:
      softLine(self);
      return;
    default:
      hardLine(self);
      return;
  }
}

function flatJsxChildren(self: Pinned<Emitter>, children: Pinned<Children<JsxNode>>, formatted: Lasting<(FormatElement | null)[]>): void {
  for (const part of children.parts.all()) {
    if (part.kind === PartKind.Separator) {
      const separator = part.value;
      jsxSeparator(self, separator);
    } else {
      const lent = new Ref<Lasting<(FormatElement | null)[]>>(formatted);
      jsxContent(self, children.itemsOf(part), lent);
      formatted = lent.value;
    }
  }
}

function multilineJsxChildren(
  self: Pinned<Emitter>,
  children: Pinned<Children<JsxNode>>,
  formatted: Lasting<(FormatElement | null)[]>,
): void {
  const parts = children.parts.all();
  const isFill = children.meta.containsText;
  if (parts.length === 0 && !isFill) {
    hardLine(self);
    lineOf(self, LineMode.Empty);
    return;
  }
  blockIndent(self, e => {
    if (isFill) {
      startFill(e);
      emitterTag(e, { kind: TagKind.StartEntry });
    } else {
      startGroupOf(e, GroupMode.Expand, null);
    }
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (part.kind !== PartKind.Separator) {
        const lent = new Ref<Lasting<(FormatElement | null)[]>>(formatted);
        jsxContent(e, children.itemsOf(part), lent);
        formatted = lent.value;
        continue;
      }
      const separator = part.value;
      const n = 1 as usize;
      let childListPart: Part | null;
      if (index >= n) {
        const at = index - n;
        childListPart = at < parts.length ? parts[at] : null;
      } else {
        childListPart = null;
      }
      const isAfterNothing = childListPart !== null && partIsEmptyContent(childListPart);
      let isAfterLineBreak = isAfterNothing;
      if (isAfterLineBreak) {
        const n = 2 as usize;
        let part: Part | null;
        if (index >= n) {
          const at = index - n;
          part = at < parts.length ? parts[at] : null;
        } else {
          part = null;
        }
        isAfterLineBreak = part !== null && equalsPart(part, { kind: PartKind.Separator, value: Separator.HardLine });
      }
      {
        switch (separator) {
          case Separator.JsxWhitespace:
            if (index === 1 && isAfterNothing && parts.length > 2) {
              const write = (e: Pinned<Emitter>): void => {
                jsxRawSpace(e);
                hardLine(e);
              };
              if (!isFill) {
                write(e);
              } else {
                emitterTag(e, { kind: TagKind.EndEntry });
                entry(e, write);
                emitterTag(e, { kind: TagKind.StartEntry });
              }
              continue;
            }
            if (index + 1 === parts.length || isAfterLineBreak) {
              jsxRawSpace(e);
              continue;
            }
            break;
          case Separator.HardLine:
            if (isAfterLineBreak) {
              const write = (e: Pinned<Emitter>): void => {
                lineOf(e, LineMode.Empty);
              };
              if (!isFill) {
                write(e);
              } else {
                emitterTag(e, { kind: TagKind.EndEntry });
                entry(e, write);
                emitterTag(e, { kind: TagKind.StartEntry });
              }
              continue;
            }
            break;
        }
        const write = (e: Pinned<Emitter>): void => {
          jsxSeparator(e, separator);
        };
        if (!isFill) {
          write(e);
        } else {
          emitterTag(e, { kind: TagKind.EndEntry });
          entry(e, write);
          emitterTag(e, { kind: TagKind.StartEntry });
        }
      }
    }
    if (isFill) {
      emitterTag(e, { kind: TagKind.EndEntry });
      endFill(e);
      return;
    }
    endGroup(e);
  });
}

function jsxContainer(self: Pinned<Emitter>, id: u32): void {
  const e = emitterNode(self, id).a;
  if (e === NONE) {
    group(self, e => {
      emitterToken(e, "{");
      commentsInJsxBraces(e, id);
      boundary(e);
      emitterToken(e, "}");
    });
    return;
  }
  const comments = commentsLeading(self, emitterNode(self, id), e);
  if (comments.length !== 0) {
    if (emitterKind(self, e) === K.Arrow && emitterKind(self, emitterNode(self, e).d) !== K.Body) {
      giveUp(self);
      return;
    }
    group(self, this_ => {
      emitterToken(this_, "{");
      softBlockIndent(this_, this2 => {
        leadingCommentsOf(this2, e, comments);
        expr(this2, e);
      });
      boundary(this_);
      emitterToken(this_, "}");
    });
    return;
  }
  const isInline = shouldInlineJsxExpression(self, e, parentKind(self, id) === K.Jsx);
  shortcut(self, id, this_ => {
    group(this_, this2 => {
      emitterToken(this2, "{");
      if (isInline) {
        expr(this2, e);
      } else {
        softBlockIndent(this2, this3 => {
          expr(this3, e);
        });
      }
      boundary(this2);
      emitterToken(this2, "}");
    });
  });
}

function shouldInlineJsxExpression(self: Pinned<Emitter>, id: u32, isChild: boolean): boolean {
  for (;;) {
    const node = emitterNode(self, id);
    switch (node.kind) {
      case K.Array:
      case K.Object:
      case K.Arrow:
      case K.Fn:
      case K.Template:
      case K.Tagged:
        return true;
      case K.Await: {
        const it = emitterNode(self, node.a);
        if (it.kind === K.Jsx && emitterNode(self, it.a).a !== NONE) return true;
        id = node.a;
        isChild = false;
        break;
      }
      case K.Cond:
      case K.Logical:
      case K.Binary:
        return isChild;
      default:
        return emitterKind(self, self.stripNonNull(id)) === K.Call;
    }
  }
}

function jsxAttribute(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (skip(self, node, node)) return;
  if (node.kind === K.JsxSpreadAttr) {
    emitterToken(self, "{...");
    expr(self, node.a);
    emitterToken(self, "}");
    return;
  }
  sourceOf(self, node.a);
  if (node.b === NONE) return;
  emitterToken(self, "=");
  if (emitterKind(self, node.b) === K.JsxContainer) {
    jsxContainer(self, node.b);
    return;
  }
  const text = emitterTextOf(self, node.b);
  const to = Math.max(text.length - 1, 0);
  const content: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
  const quote = self.f.options().jsxQuoteStyle;
  const isSettled =
    !contains(content, letters("&apos;")) &&
    !contains(content, letters("&quot;")) &&
    (containsChar(content, quoteStyleAsByte(quote))
      ? text.length > 0 && text[0] === quoteStyleAsByte(quoteStyleOther(quote))
      : text.length > 0 && text[0] === quoteStyleAsByte(quote));
  if (!isSettled) {
    giveUp(self);
    return;
  }
  wideSource(self, emitterNode(self, node.b).start, emitterNode(self, node.b).end);
}

function jsxOpening(self: Pinned<Emitter>, id: u32): void {
  const node = emitterNode(self, id);
  if (skip(self, node, node)) return;
  if (node.a === NONE) {
    emitterToken(self, "<>");
    return;
  }
  const attributes = self.tree.listOf(node);
  const isSelfClosing = node.has(SELF_CLOSING);
  if (isSelfClosing && attributes.length === 0) {
    emitterToken(self, "<");
    sourceOf(self, node.a);
    typeArguments(self, node.b);
    space(self);
    emitterToken(self, "/>");
    return;
  }
  if (attributes.length === 1) {
    const id = attributes[0];
    if (emitterKind(self, emitterNode(self, id).b) === K.JsxStr && !node.has(COMMENT)) {
      group(self, e => {
        emitterToken(e, "<");
        sourceOf(e, node.a);
        typeArguments(e, node.b);
        space(e);
        jsxAttribute(e, id);
        if (isSelfClosing) space(e);
        emitterToken(e, isSelfClosing ? "/>" : ">");
      });
      return;
    }
  }
  const options = self.f.options();
  const isBracketOnSameLine =
    attributes.length === 0 ||
    (options.bracketSameLine &&
      !(
        node.has(COMMENT) &&
        attributes.length > 0 &&
        commentsBetween(self, emitterNode(self, attributes[attributes.length - 1]).end, node.end).length !== 0
      ));
  const line = options.attributePosition === AttributePosition.Multiline ? LineMode.Hard : LineMode.SoftOrSpace;
  group(self, e => {
    emitterToken(e, "<");
    sourceOf(e, node.a);
    typeArguments(e, node.b);
    if (attributes.length !== 0) {
      softLineIndentOrSpace(e, e2 => {
        items(
          e2,
          id,
          node.start,
          (e, previous, given, given2) => {
            if (isNextLineEmpty(e, emitterNode(e, previous).end)) {
              lineOf(e, LineMode.Empty);
              return;
            }
            lineOf(e, line);
          },
          jsxAttribute,
          (given, given2, given3) => {},
        );
      });
    }
    if (isSelfClosing) {
      sinkLine(e);
      emitterToken(e, "/>");
      return;
    }
    if (!isBracketOnSameLine) softLine(e);
    emitterToken(e, ">");
  });
}
