"use on demand";
"use among threads";
import { charIn, utf8Of } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../../rust/core.ts";
import { either } from "../../../../rust/lists.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, subarray } from "dough";
import { OfU32 } from "../../../common/manuals.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { isHiddenFromScreenReader } from "../a11y.ts";
import { type Child, ChildKind, asJsxElement, getElementType, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Inspects anchor link text for the use of ambiguous words. */
export class AnchorAmbiguousText implements Value {
  constructor(readonly words: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "anchor-ambiguous-text", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AnchorAmbiguousText {
    const config = optionsObject(options, 0);
    const words = objectHas(config, "words")
      ? pinned(objectStrings(config, "words"))
      : pinned(vecOf(["click here", "here", "link", "a link", "learn more"]));
    return new AnchorAmbiguousText(mappedList<string, string>(words.all(), item => item));
  }

  start(given: File): Pinned<HashMap<u32, Normalized | null, typeof OfU32>> | null {
    "use inline";
    return HashMap.default2(OfU32);
  }

  onExpr(e: Expr, cx: Pinned<Cx<AnchorAmbiguousText, Pinned<HashMap<u32, Normalized | null, typeof OfU32>>>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl !== null && isText(cowDeref_U8s(getElementType(cx.base.file, jsxEl)), "a")) {
      const text = this.ambiguousText(cx.base.file, jsxEl, cx.state);
      if (text !== null) cx.report(e, ANCHOR_HAS_AMBIGUOUS_TEXT).data("text", text).drop();
    }
  }

  /** Returns `anchor`'s text if it's one of the words. */
  ambiguousText(file: File, anchor: Jsx, texts: Pinned<HashMap<u32, Normalized | null, typeof OfU32>>): string | null {
    const all = this.words.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all) {
      const item2 = item.length;
      if (top === null || orderOf(item2, top) >= 0) {
        best = item2;
        top = item2;
      }
    }
    const longest = best ?? 0;
    const accessibleText = getAccessibleText(file, anchor);
    let normalized: Normalized | null;
    switch (accessibleText.kind) {
      case AccessibleTextKind.Explicit: {
        const text = accessibleText.value;
        let normalized2 = Normalized.default();
        normalized2 = normalized2.push(text);
        normalized = normalized2;
        break;
      }
      case AccessibleTextKind.FromChildren:
        normalized = textOfChildren(file, anchor, longest, texts);
        break;
      case AccessibleTextKind.None:
        normalized = null;
        break;
    }
    let normalized2: Normalized | null;
    if (normalized !== null) {
      normalized2 = normalized.hasText && holdsFor(normalized.text, text => this.words.all().includes(text)) ? normalized : null;
    } else {
      normalized2 = null;
    }
    return normalized2 !== null ? normalized2.text : null;
  }
}

const ANCHOR_HAS_AMBIGUOUS_TEXT: Message = Message.new(
  "",
  "Ambiguous text within anchor, screen reader users rely on link text for context.",
);

/** The text a screen reader reads for an element. */
const enum AccessibleTextKind {
  Explicit,
  FromChildren,
  None,
}
type AccessibleText =
  | { readonly kind: AccessibleTextKind.Explicit; readonly value: Bytes }
  | { readonly kind: AccessibleTextKind.FromChildren }
  | { readonly kind: AccessibleTextKind.None };

function getAccessibleText(file: File, jsxEl: Jsx): AccessibleText {
  const item2 = hasJsxPropIgnoreCase(jsxEl, "aria-label");
  const labelText = item2 !== null ? getStringLiteralPropValue(item2) : null;
  if (labelText !== null) return { kind: AccessibleTextKind.Explicit, value: labelText };
  if (isText(cowDeref_U8s(getElementType(file, jsxEl)), "img")) {
    const item2 = hasJsxPropIgnoreCase(jsxEl, "alt");
    const altText = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (altText !== null) return { kind: AccessibleTextKind.Explicit, value: altText };
  }
  if (isHiddenFromScreenReader(file, jsxEl)) return { kind: AccessibleTextKind.None };
  return { kind: AccessibleTextKind.FromChildren };
}

/**
 * `normalize_str` of pieces of text joined by a space: lowercased, punctuation removed, each run of whitespace
 * collapsed to one space.
 */
export class Normalized implements Value {
  constructor(
    readonly text: string,
    /** True if any piece had more than whitespace. */
    readonly hasText: boolean,
  ) {}

  withHasText(value: boolean): Normalized {
    "use inline";
    return new Normalized(this.text, value);
  }

  withText(value: string): Normalized {
    "use inline";
    return new Normalized(value, this.hasText);
  }

  static default(): Normalized {
    return new Normalized("", false);
  }

  push(piece: Bytes): Normalized {
    let self: Normalized = this;
    let isAfterWhitespace: boolean = true;
    const bytes = cowDeref_U8s(toLowerCase(piece));
    const text: string = isUtf8(bytes) ? latin1(bytes) : "";
    for (let next: usize = 0; next < text.length;) {
      const found = charIn(text, next);
      next = next + found[1];
      const c = found[0];
      if (isWhitespaceChar(c)) {
        isAfterWhitespace = true;
        continue;
      }
      self = self.withHasText(true);
      switch (c) {
        case 44:
        case 46:
        case 63:
        case 191:
        case 33:
        case 8253:
        case 161:
        case 59:
        case 58:
          continue;
      }
      if (isAfterWhitespace && self.text !== "") self = self.withText(self.text + utf8Of(ch(" ")));
      isAfterWhitespace = false;
      self = self.withText(self.text + utf8Of(c));
    }
    return self;
  }
}

/** Like `push`, for pieces that are already normalized. */
function normalizedAppend(self: Ref<Normalized>, pieces: Normalized): void {
  self.value = self.value.withHasText(either(self.value.hasText, pieces.hasText));
  if (pieces.text !== "") {
    if (self.value.text !== "") self.value = self.value.withText(self.value.text + utf8Of(ch(" ")));
    self.value = self.value.withText(self.value.text + pieces.text);
  }
}

/** Returns `null` if the text is longer than `longest`. */
function textOfChildren(
  file: File,
  anchor: Jsx,
  longest: usize,
  texts: Pinned<HashMap<u32, Normalized | null, typeof OfU32>>,
): Normalized | null {
  const text = isText(cowDeref_U8s(getElementType(file, anchor)), "a");
  let x: u32 | null;
  if (text) {
    const tag = anchor.tag();
    x = tag !== null ? tag.span().start : null;
  } else {
    x = null;
  }
  const key = x;
  let normalized: Normalized | null | undefined;
  if (key !== null) {
    normalized = texts.lookUp(key);
  } else {
    normalized = undefined;
  }
  if (normalized !== undefined) return normalized;
  // The stack of elements being read, each nested in the previous one: (an anchor's key, the children still to read,
  // the text of those already read).
  const open = pinned(new Vec<[u32 | null, Lasting<Child[]>, Normalized]>(144));
  const iterator = pinned(anchor.childrenWithWhitespace());
  const all = pinned(new Vec<Child>());
  for (let child = iterator.next(); child !== null; child = iterator.next()) {
    let child2: Child;
    if (child.kind === JsxChildKind.Whitespace) {
      const span = child.value;
      child2 = { kind: ChildKind.Text, value: slice(file, span) };
    } else {
      const e = child.value;
      const kind = e.kind();
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Spread:
            if (e.jsxContainerSpan() !== null) {
              child2 = { kind: ChildKind.Spread };
              break matched;
            }
            break;
        }
        if (e.jsxContainerSpan() !== null) {
          child2 = { kind: ChildKind.ExpressionContainer, value: e };
          break matched;
        }
        switch (kind.kind) {
          case ExprKindTag.Jsx: {
            const jsx = kind.value;
            if (jsx.isFragment()) {
              child2 = { kind: ChildKind.Fragment, value: jsx };
              break matched;
            }
            const jsx2 = kind.value;
            child2 = { kind: ChildKind.Element, value: jsx2 };
            break matched;
          }
        }
        child2 = { kind: ChildKind.Text, value: e.text() };
      }
    }
    all.push(child2);
  }
  open.push([key, all.all(), Normalized.default()]);
  for (;;) {
    const last = open.length - 1;
    if (open.length === 0) return null;
    const item = open.room[last];
    let isTooLong: boolean = false;
    const left = open.room[last][1];
    if (left.length > 0) open.room[last] = [open.room[last][0], subarray(left, 1), open.room[last][2]];
    const child = left.length > 0 ? left[0] : null;
    if (child !== null && child.kind === ChildKind.Text) {
      const piece = child.value;
      const ref = new Ref<Normalized>(open.room[last][2]);
      ref.value = ref.value.push(piece);
      open.room[last] = [open.room[last][0], open.room[last][1], ref.value];
    } else if (child !== null && child.kind === ChildKind.Element) {
      const childEl = child.value;
      const accessibleText = getAccessibleText(file, childEl);
      switch (accessibleText.kind) {
        case AccessibleTextKind.Explicit: {
          const piece = accessibleText.value;
          const ref = new Ref<Normalized>(open.room[last][2]);
          ref.value = ref.value.push(piece);
          open.room[last] = [open.room[last][0], open.room[last][1], ref.value];
          break;
        }
        case AccessibleTextKind.FromChildren: {
          const text = isText(cowDeref_U8s(getElementType(file, childEl)), "a");
          let x: u32 | null;
          if (text) {
            const tag = childEl.tag();
            x = tag !== null ? tag.span().start : null;
          } else {
            x = null;
          }
          const key = x;
          let normalized: Normalized | null | undefined;
          if (key !== null) {
            normalized = texts.lookUp(key);
          } else {
            normalized = undefined;
          }
          if (normalized !== undefined && normalized !== null) {
            const ref = new Ref<Normalized>(open.room[last][2]);
            normalizedAppend(ref, normalized);
            open.room[last] = [open.room[last][0], open.room[last][1], ref.value];
          } else if (normalized !== undefined && normalized === null) {
            isTooLong = true;
          } else {
            const iterator = pinned(childEl.childrenWithWhitespace());
            const vec = pinned(new Vec<Child>());
            for (let child = iterator.next(); child !== null; child = iterator.next()) {
              let child2: Child;
              if (child.kind === JsxChildKind.Whitespace) {
                const span = child.value;
                child2 = { kind: ChildKind.Text, value: slice(file, span) };
              } else {
                const e = child.value;
                const kind = e.kind();
                matched2: {
                  switch (kind.kind) {
                    case ExprKindTag.Spread:
                      if (e.jsxContainerSpan() !== null) {
                        child2 = { kind: ChildKind.Spread };
                        break matched2;
                      }
                      break;
                  }
                  if (e.jsxContainerSpan() !== null) {
                    child2 = { kind: ChildKind.ExpressionContainer, value: e };
                    break matched2;
                  }
                  switch (kind.kind) {
                    case ExprKindTag.Jsx: {
                      const jsx = kind.value;
                      if (jsx.isFragment()) {
                        child2 = { kind: ChildKind.Fragment, value: jsx };
                        break matched2;
                      }
                      const jsx2 = kind.value;
                      child2 = { kind: ChildKind.Element, value: jsx2 };
                      break matched2;
                    }
                  }
                  child2 = { kind: ChildKind.Text, value: e.text() };
                }
              }
              vec.push(child2);
            }
            open.push([key, vec.all(), Normalized.default()]);
          }
          break;
        }
        case AccessibleTextKind.None:
          break;
      }
    } else if (child === null) {
      if (open.length === 0) return null;
      const [key, , text] = open.pop();
      if (key !== null) texts.insert_2(key, text);
      const last = open.length - 1;
      if (open.length > 0) {
        const ref = new Ref<Normalized>(open.room[last][2]);
        normalizedAppend(ref, text);
        open.room[last] = [open.room[last][0], open.room[last][1], ref.value];
      } else {
        return text;
      }
    }
    // Then the text of every enclosing element is too long as well.
    if (isTooLong || (open.length > 0 && open.room[open.length - 1][2].text.length > longest)) {
      for (const [k] of open.all()) {
        if (k === null) continue;
        const v: Normalized | null = null as Normalized | null;
        texts.insert_2(k, v);
      }
      return null;
    }
  }
}
