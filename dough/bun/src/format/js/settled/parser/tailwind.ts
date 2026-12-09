"use on demand";
"use among threads";
import { trimAscii } from "../../../../../rust/buf.ts";
import { cut, isSame } from "../../../../../rust/bytes.ts";
import { letters } from "dough";
import { indexOfAny } from "../../../../bun-core/string/immutable.ts";
import type { Parser } from "./expression.ts";
import { parserKind, parserNode, parserSlice, parserText, require } from "./index.ts";
import { CHAIN, ESCAPE, K, MULTILINE, NONE } from "../tree.ts";
import { TailwindContext, hasWhiteSpace, isClassAttribute, isNameOfClassFunction, sortedTemplateText } from "../../utils/tailwindcss.ts";
import type { Tailwind } from "../../../tailwind.ts";
import { cowDeref_U8s } from "../../../../model/alloc/borrow.ts";

export function parserMayBeClassFunction(self: Pinned<Parser>, callee: u32): boolean {
  const tailwind = self.tailwind;
  if (tailwind === null) return false;
  let node = parserNode(self, callee);
  for (;;) {
    const kind = node.kind;
    if (!(kind === K.Call || kind === K.Dot || kind === K.Index || kind === K.NonNull)) break;
    node = parserNode(self, node.a);
  }
  return node.kind === K.Ident && isNameOfClassFunction(parserSlice(self, [node.start, node.end]), tailwind);
}

export function parserCheckClassesInCall(self: Pinned<Parser>, call: u32): true | null {
  const node = parserNode(self, call);
  if (!parserMayBeClassFunction(self, node.a)) return true;
  if (require(parserKind(self, node.a) === K.Ident && !node.has(CHAIN)) === null) return null;
  return parserCheckClassesIn(self, node.c);
}

export function parserCheckClassesInAttribute(self: Pinned<Parser>, attribute: u32): true | null {
  const node = parserNode(self, attribute);
  if (node.b !== NONE) {
    const tailwind = self.tailwind;
    if (tailwind === null) return null;
    if (isClassAttribute(parserText(self, node.a), tailwind)) return parserCheckClassesIn(self, node.b);
  }
  return true;
}

/** `root` is the arguments of a function, or the value of an attribute, that takes classes. */
function parserCheckClassesIn(self: Pinned<Parser>, root: u32): true | null {
  const tailwind = self.tailwind;
  if (tailwind === null) return null;
  const start = parserNode(self, root).start;
  const end = root + 1;
  for (let id = end - 1; id >= 1; id--) {
    const node = parserNode(self, id);
    if (node.start < start) break;
    const text = parserText(self, id);
    const kind = node.kind;
    if (!(kind === K.Str || kind === K.JsxStr || kind === K.Template || kind === K.TemplateType) || !hasWhiteSpace(text)) continue;
    const isSorted = parserIsSortedIn(self, root, id);
    if (isSorted === null) return null;
    if (!isSorted) continue;
    if (require(!node.has(ESCAPE | MULTILINE)) === null) return null;
    const nodeKind = node.kind;
    let isUnchanged: boolean;
    if (nodeKind === K.Template) {
      isUnchanged = parserAreTextsUnchanged(self, id, tailwind);
    } else {
      const to = text.length - 1;
      if (!(1 <= to && to <= text.length)) return null;
      const classes = cut(text, 1, to);
      isUnchanged =
        trimAscii(classes).length === classes.length &&
        indexOfAny(classes, letters("&\"'")) === null &&
        isSame(cowDeref_U8s(tailwind.sorted(classes)), classes);
    }
    if (require(isUnchanged) === null) return null;
  }
  return true;
}

/** False if it isn't sorted, or a function between it and `root` has checked it. */
function parserIsSortedIn(self: Pinned<Parser>, root: u32, leaf: u32): boolean | null {
  const tailwind = self.tailwind;
  if (tailwind === null) return null;
  const followsPlugin = tailwind.followsPlugin;
  const isTemplate = parserKind(self, leaf) === K.Template;
  let current: u32 = leaf;
  let isSorted: boolean | null = null;
  while (current !== root) {
    current = parserNode(self, current).parent;
    const node = parserNode(self, current);
    const nodeKind = node.kind;
    switch (nodeKind) {
      case K.Call:
        if (parserMayBeClassFunction(self, node.a)) return false;
        if (!followsPlugin && !isTemplate) {
          if (isSorted === null) isSorted = false as boolean | null;
          continue;
        }
        continue;
      case K.Template:
        if (isTemplate) return null;
        if (isSorted === null) isSorted = true as boolean | null;
        continue;
      case K.Binary:
        if (isTemplate) return null;
        continue;
      case K.Args:
      case K.Dot:
      case K.Index:
      case K.NonNull:
      case K.Spread:
      case K.Unary:
      case K.Cond:
      case K.Logical:
      case K.Array:
      case K.Object:
      case K.Prop:
        continue;
      case K.JsxContainer:
        if (current === root) continue;
        break;
    }
    return null;
  }
  return isSorted ?? true;
}

function parserAreTextsUnchanged(self: Pinned<Parser>, template: u32, tailwind: Pinned<Tailwind>): boolean {
  const parts = self.tree.list(template);
  const context = TailwindContext.forLoneTemplate(tailwind);
  let found: boolean = true;
  for (let item = 0; item < parts.length; item += 2) {
    const quasi = parserNode(self, parts[item]);
    const isLast = item + 1 === parts.length;
    const text = parserSlice(self, [(quasi.start + 1) >>> 0, (quasi.end - (isLast ? 1 : 2)) >>> 0]);
    if (!!hasWhiteSpace(text)) {
      const templateText = sortedTemplateText(text, [item === 0, isLast], context, tailwind);
      if (!(templateText === null || isSame(templateText.bytes(), text))) {
        found = false;
        break;
      }
    }
  }
  return found;
}
