"use on demand";
"use among threads";
import { isSame, isText } from "../../../../../rust/bytes.ts";
import { ch } from "dough";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import { Gap, T, tIsIdentifier, tIsWord } from "../lexer.ts";
import { type Parser, parserAssignment } from "./expression.ts";
import {
  parserAdd,
  parserAdd1,
  parserAdd2,
  parserEatBetween,
  parserEatSuffix,
  parserEnter,
  parserExpect,
  parserFlag,
  parserInBrackets,
  parserKind,
  parserLeaf,
  parserLeafWithoutNext,
  parserLeave,
  parserListBase,
  parserNext,
  parserNode,
  parserOdd,
  parserOddIf,
  parserPass,
  parserPassPrefix,
  parserPush,
  parserTakeList,
  parserText,
  require,
} from "./index.ts";
import { parserCheckClassesInAttribute } from "./tailwind.ts";
import { parserTypeArguments } from "./types.ts";
import { K, NONE, ODD, SELF_CLOSING } from "../tree.ts";

export function parserJsxExpression(self: Pinned<Parser>): u32 | null {
  self.lx.markupDepth = (self.lx.markupDepth + 1) >>> 0;
  const id = parserInBrackets(self, p => parserJsxElement(p, false));
  if (id === null) return null;
  self.lx.markupDepth = (self.lx.markupDepth - 1) >>> 0;
  // Adjacent elements, or something that only looks like them.
  const token = self.lx.at.token;
  if (require(!(token === T.Lt || token === T.Shl || token === T.LtEq || token === T.Gt)) === null) return null;
  return id;
}

/** At the `<`. */
function parserJsxElement(self: Pinned<Parser>, isChild: boolean): u32 | null {
  if (parserEnter(self) === null) return null;
  const start = self.lx.at.start;
  const opening = parserJsxOpening(self, isChild);
  if (opening === null) return null;
  const base = parserListBase(self);
  let closing: u32 = NONE;
  if (!parserNode(self, opening).has(SELF_CLOSING)) {
    if (parserJsxChildren(self) === null) return null;
    parserNext(self);
    if (parserExpect(self, T.Slash) === null) return null;
    const name = parserNode(self, opening).a;
    if (name !== NONE) {
      const trueJsxName = parserJsxName(self, true);
      if (trueJsxName === null) return null;
      closing = trueJsxName;
      if (require(isSame(parserText(self, closing), parserText(self, name))) === null) return null;
    }
    if (require(self.lx.at.token === T.Gt) === null) return null;
    parserLeaveJsx(self, isChild);
  }
  parserLeave(self);
  parserOdd(self);
  const id = parserAdd2(self, K.Jsx, start, opening, closing);
  return parserTakeList(self, id, base);
}

function parserLeaveJsx(self: Pinned<Parser>, isBeforeChild: boolean): void {
  if (isBeforeChild) {
    self.lx.nextJsxChild();
    return;
  }
  parserPass(self, Gap.None, Gap.Open);
}

function parserJsxOpening(self: Pinned<Parser>, isChild: boolean): u32 | null {
  const base = parserListBase(self);
  const start = self.lx.at.start;
  parserPassPrefix(self);
  let name: u32 = NONE;
  let typeArgs: u32 = NONE;
  let flags: u32 = 0;
  if (self.lx.at.token !== T.Gt) {
    const trueJsxName = parserJsxName(self, true);
    if (trueJsxName === null) return null;
    name = trueJsxName;
    if ((self.lx.at.token as T) === T.Lt) {
      const typeArguments2 = parserTypeArguments(self);
      if (typeArguments2 === null) return null;
      typeArgs = typeArguments2;
    }
    for (;;) {
      const token = self.lx.at.token as T;
      if (!!(token === T.Gt || token === T.Slash)) break;
      const attribute = parserJsxAttribute(self);
      if (attribute === null) return null;
      parserPush(self, attribute);
    }
    parserOddIf(self, self.style.hasOneAttributePerLine && parserListBase(self) > base + 1);
    if (parserEatBetween(self, Gap.Space, T.Slash, Gap.None)) {
      flags = SELF_CLOSING;
      if (require((self.lx.at.token as T) === T.Gt) === null) return null;
    }
  }
  parserLeaveJsx(self, isChild || flags === 0);
  const id = parserAdd(self, K.JsxOpening, T.Unknown, flags, start, [name, typeArgs, NONE, NONE]);
  return parserTakeList(self, id, base);
}

/** `a`, `a-b`, and in a tag `a.b.c`, as one node. */
function parserJsxName(self: Pinned<Parser>, isTag: boolean): u32 | null {
  const start = self.lx.at.start;
  const first = self.lx.at.token;
  if (require(tIsWord(first) && !(isTag && first === T.Const)) === null) return null;
  const plainEnd = self.lx.at.end;
  self.lx.rescanJsxName();
  const hasHyphen = self.lx.at.end !== plainEnd;
  if (!isTag) return parserLeafWithoutNext(self, K.JsxName);
  parserNext(self);
  while (self.lx.at.token === T.Dot) {
    const dot = self.lx.at.start;
    if (require(!hasHyphen && (tIsIdentifier(first) || first === T.This)) === null) return null;
    if (require(dot === self.lx.at.prevEnd) === null) return null;
    parserPass(self, Gap.None, Gap.None);
    if (require(tIsWord(self.lx.at.token) && self.lx.at.start === (dot + 1) >>> 0) === null) return null;
    parserNext(self);
  }
  return parserAdd1(self, K.JsxName, start, NONE);
}

function parserJsxAttribute(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  if (parserEatBetween(self, Gap.Space, T.OpenBrace, Gap.None)) {
    if (require(parserEatBetween(self, Gap.None, T.DotDotDot, Gap.None)) === null) return null;
    const argument = self.spreadArgument();
    if (argument === null) return null;
    if (require(parserEatSuffix(self, T.CloseBrace)) === null) return null;
    return parserAdd1(self, K.JsxSpreadAttr, start, argument);
  }
  const name = parserJsxName(self, false);
  if (name === null) return null;
  parserPass(self, Gap.Space, Gap.Open);
  let value: u32 = NONE;
  if (self.lx.at.token === T.Eq) {
    self.lx.nextJsxAttributeValue();
    const token = self.lx.at.token as T;
    if (token === T.Str && self.lx.at.start === self.lx.at.prevEnd) {
      const id = parserLeaf(self, K.JsxStr);
      const text = parserText(self, id);
      parserOddIf(self, !(text.length > 0 && text[0] === self.style.jsxQuote) || containsChar(text, ch("&")));
      value = id;
    } else if (token === T.OpenBrace) {
      const container = parserJsxContainer(self, name);
      if (container === null) return null;
      value = container;
    } else {
      return null;
    }
  }
  const id = parserAdd2(self, K.JsxAttr, start, name, value);
  if (self.tailwind !== null && parserCheckClassesInAttribute(self, id) === null) return null;
  return id;
}

/** `attribute`: the name of the one whose value it is */
function parserJsxContainer(self: Pinned<Parser>, attribute: u32 | null): u32 | null {
  const isChild = attribute === null;
  const mayBeCss = attribute === null || isText(parserText(self, attribute), "css");
  const start = self.lx.at.start;
  parserPassPrefix(self);
  const token = self.lx.at.token;
  let e: u32;
  if (token === T.CloseBrace && isChild) {
    e = NONE;
  } else {
    const assignment2 = parserAssignment(self);
    if (assignment2 === null) return null;
    e = assignment2;
  }
  if (require(self.lx.at.token === T.CloseBrace) === null) return null;
  if (mayBeCss && parserKind(self, e) === K.Template) {
    parserFlag(self, e, ODD);
    parserOdd(self);
  }
  parserLeaveJsx(self, isChild);
  return parserAdd1(self, K.JsxContainer, start, e);
}

/** Up to the `<` of the closing tag. */
function parserJsxChildren(self: Pinned<Parser>): true | null {
  for (;;) {
    if (require(self.lx.wasted < self.budget) === null) return null;
    const token = self.lx.at.token;
    let child: u32;
    switch (token) {
      case T.JsxText: {
        const id = parserLeafWithoutNext(self, K.JsxText);
        self.lx.nextJsxChild();
        child = id;
        break;
      }
      case T.OpenBrace: {
        const container = parserJsxContainer(self, null);
        if (container === null) return null;
        child = container;
        break;
      }
      case T.Lt: {
        const at = self.lx.at.end;
        if (at < self.lx.src.length && self.lx.src[at] === ch("/")) return true;
        const element = parserJsxElement(self, true);
        if (element === null) return null;
        child = element;
        break;
      }
      default:
        return null;
    }
    parserPush(self, child);
  }
}
