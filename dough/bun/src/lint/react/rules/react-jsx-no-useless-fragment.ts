"use on demand";
"use among threads";
import { trimAsciiEnd, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLower } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { isLowercaseChar } from "../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import {
  isAllJsWhitespace,
  isAllUnicodeWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import {
  type Wtf8Codepoints,
  wtf8Codepoints,
  wtf8CodepointsNext,
  wtf8FirstCodepoint,
} from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getIdentifierName } from "../../oxlint/ast-util.ts";
import { type Child, ChildKind, isJsxFragment } from "../jsx.ts";
import { isJsx, isPaddingSpaces } from "../react.ts";
import { isFragment } from "../util-jsx.ts";
import { getFragmentFromContext, getFromContext } from "../util-pragma.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary fragments */
export class JsxNoUselessFragment implements Value {
  constructor(readonly allowExpressions: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-useless-fragment", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxNoUselessFragment {
    "use inline";
    return new JsxNoUselessFragment(objectBoolOr(optionsObject(options, 0), "allowExpressions", false));
  }

  start(file: File): Pragmas | null {
    // oxlint doesn't read the settings or the pragma comment.
    if (file.language.isOxlint) return isJsx(file) ? new Pragmas(letters("React"), letters("Fragment")) : null;
    return new Pragmas(getFromContext(file), getFragmentFromContext(file));
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoUselessFragment, Pragmas>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const file = cx.base.file;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint also keeps a fragment that has a `ref`.
    if (!jsx.isFragment()) {
      if (!(isOxlint ? isJsxFragment(jsx) : isFragment(jsx, cx.state.react, cx.state.fragment))) return;
      let found: boolean = false;
      for (const attr of jsx.attrs().each(Prop)) {
        const f = (it: Prop): Name | null => {
          const key = it.key();
          if (key === null) return null;
          return key.getName();
        };
        const name = f(attr);
        if (name === null) continue;
        if (name.is("key") || (isOxlint && name.is("ref"))) {
          found = true;
          break;
        }
      }
      if (found) return;
    }
    // The element or fragment it's a direct child of, with no braces in between.
    const parent2 = e.parent();
    let parent: Jsx | null;
    if (parent2.kind === NodeKind.Expr && e.jsxContainerSpan() === null && !e.isParenthesized()) {
      const parent3 = parent2.value;
      const kind = parent3.kind();
      if (kind.kind === ExprKindTag.Jsx) parent = kind.value;
      else parent = null;
    } else {
      parent = null;
    }
    const isChildOfHtmlElement = parent !== null && isHtmlElement(parent, isOxlint);
    const iterator = pinned(jsx.childrenWithWhitespace());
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
    let left = all.all();
    let first: Child | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const child = left2[0];
      if (
        isOxlint
          ? isPaddingSpaces(child)
          : child.kind === ChildKind.Text
            ? isOnlyWhitespace(child.value, isOxlint) && containsChar(child.value, 10)
            : false
      )
        continue;
      first = child;
      break;
    }
    let child: Child | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const child2 = left2[0];
      if (
        isOxlint
          ? isPaddingSpaces(child2)
          : child2.kind === ChildKind.Text
            ? isOnlyWhitespace(child2.value, isOxlint) && containsChar(child2.value, 10)
            : false
      )
        continue;
      child = child2;
      break;
    }
    const hasMore = child !== null;
    // In oxlint's AST a parenthesized call isn't a call.
    if (!hasMore) {
      const holds =
        first !== null &&
        first.kind === ChildKind.ExpressionContainer &&
        first.value.tag() === ExprTag.Call &&
        !first.value.isChainRoot() &&
        !(isOxlint && first.value.isParenthesized());
      if (!holds) {
        let holds2 = parent === null;
        if (holds2) {
          // `const a = <></>`, `const a = <>cat {meow}</>`
          const iterator = pinned(jsx.childrenWithWhitespace());
          const vec = pinned(new Vec<Child>());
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
            vec.push(child2);
          }
          let childs = vec.all();
          const left = childs;
          if (left.length > 0) childs = subarray(left, 1);
          const child = left.length > 0 ? left[0] : null;
          const left2 = childs;
          if (left2.length > 0) childs = subarray(left2, 1);
          holds2 = child !== null && child.kind === ChildKind.Text && left2.length === 0;
        }
        if (!holds2 && !(this.allowExpressions && first !== null && first.kind === ChildKind.ExpressionContainer)) {
          const message = NEEDS_MORE_CHILDREN;
          const oxlintMessage = OXLINT_NEEDS_MORE_CHILDREN;
          const fix = (fixer: File): Pinned<Fix> => {
            const closingSpan = jsx.closingSpan();
            const inside = closingSpan !== null ? slice(file, jsx.openingSpan().between(closingSpan)) : NOTHING;
            return fixerReplace<Expr, Bytes>(fixer, e, trimLikeReact(inside, isOxlint));
          };
          // oxlint reports the opening tag, and suggests what upstream fixes.
          let holds: boolean;
          if (parent === null) {
            const iterator = jsx.childrenWithWhitespace();
            const childrenWithWhitespace = jsx.childrenWithWhitespace();
            let child: Child | null = null;
            for (
              let childrenWithWhitespaceChild = childrenWithWhitespace.next();
              childrenWithWhitespaceChild !== null;
              childrenWithWhitespaceChild = childrenWithWhitespace.next()
            ) {
              if (childrenWithWhitespaceChild.kind === JsxChildKind.Whitespace) {
                const span = childrenWithWhitespaceChild.value;
                child = { kind: ChildKind.Text, value: slice(file, span) };
              } else {
                const e = childrenWithWhitespaceChild.value;
                const kind = e.kind();
                matched: {
                  switch (kind.kind) {
                    case ExprKindTag.Spread:
                      if (e.jsxContainerSpan() !== null) {
                        child = { kind: ChildKind.Spread };
                        break matched;
                      }
                      break;
                  }
                  if (e.jsxContainerSpan() !== null) {
                    child = { kind: ChildKind.ExpressionContainer, value: e };
                    break matched;
                  }
                  switch (kind.kind) {
                    case ExprKindTag.Jsx: {
                      const jsx = kind.value;
                      if (jsx.isFragment()) {
                        child = { kind: ChildKind.Fragment, value: jsx };
                        break matched;
                      }
                      const jsx2 = kind.value;
                      child = { kind: ChildKind.Element, value: jsx2 };
                      break matched;
                    }
                  }
                  child = { kind: ChildKind.Text, value: e.text() };
                }
              }
              break;
            }
            let holds2 = child !== null;
            if (holds2) {
              const iterator = pinned(jsx.childrenWithWhitespace());
              let holds: boolean = false;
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
                let holds2: boolean;
                if (child2.kind === ChildKind.Text) {
                  const raw = child2.value;
                  holds2 = !isOnlyWhitespace(raw, isOxlint);
                } else {
                  if (child2.kind === ChildKind.ExpressionContainer) holds2 = true;
                  else holds2 = false;
                }
                if (holds2) {
                  holds = true;
                  break;
                }
              }
              holds2 = !holds;
            }
            holds = holds2;
          } else {
            const isHtml = isOxlint ? isAllLowercase(parent) : isChildOfHtmlElement;
            holds =
              parent.isFragment() || isHtml || (isOxlint ? isJsxFragment(parent) : isFragment(parent, cx.state.react, cx.state.fragment));
          }
          if (isOxlint && holds) cx.report(jsx.openingSpan(), oxlintMessage).suggest(oxlintMessage, fix).drop();
          else if (isOxlint && !holds) cx.report(jsx.openingSpan(), oxlintMessage).drop();
          else if (!isOxlint && holds) cx.report(e, message).fix(fix).drop();
          else cx.report(e, message).drop();
        }
      }
    }
    if (isChildOfHtmlElement) {
      const message = CHILD_OF_HTML_ELEMENT;
      const oxlintMessage = OXLINT_CHILD_OF_HTML_ELEMENT;
      const fix = (fixer: File): Pinned<Fix> => {
        const closingSpan = jsx.closingSpan();
        const inside = closingSpan !== null ? slice(file, jsx.openingSpan().between(closingSpan)) : NOTHING;
        return fixerReplace<Expr, Bytes>(fixer, e, trimLikeReact(inside, isOxlint));
      };
      let holds: boolean;
      if (parent === null) {
        const iterator = jsx.childrenWithWhitespace();
        const childrenWithWhitespace = jsx.childrenWithWhitespace();
        let child: Child | null = null;
        for (
          let childrenWithWhitespaceChild = childrenWithWhitespace.next();
          childrenWithWhitespaceChild !== null;
          childrenWithWhitespaceChild = childrenWithWhitespace.next()
        ) {
          if (childrenWithWhitespaceChild.kind === JsxChildKind.Whitespace) {
            const span = childrenWithWhitespaceChild.value;
            child = { kind: ChildKind.Text, value: slice(file, span) };
          } else {
            const e = childrenWithWhitespaceChild.value;
            const kind = e.kind();
            matched: {
              switch (kind.kind) {
                case ExprKindTag.Spread:
                  if (e.jsxContainerSpan() !== null) {
                    child = { kind: ChildKind.Spread };
                    break matched;
                  }
                  break;
              }
              if (e.jsxContainerSpan() !== null) {
                child = { kind: ChildKind.ExpressionContainer, value: e };
                break matched;
              }
              switch (kind.kind) {
                case ExprKindTag.Jsx: {
                  const jsx = kind.value;
                  if (jsx.isFragment()) {
                    child = { kind: ChildKind.Fragment, value: jsx };
                    break matched;
                  }
                  const jsx2 = kind.value;
                  child = { kind: ChildKind.Element, value: jsx2 };
                  break matched;
                }
              }
              child = { kind: ChildKind.Text, value: e.text() };
            }
          }
          break;
        }
        let holds2 = child !== null;
        if (holds2) {
          const iterator = pinned(jsx.childrenWithWhitespace());
          let holds: boolean = false;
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
            let holds2: boolean;
            if (child2.kind === ChildKind.Text) {
              const raw = child2.value;
              holds2 = !isOnlyWhitespace(raw, isOxlint);
            } else {
              if (child2.kind === ChildKind.ExpressionContainer) holds2 = true;
              else holds2 = false;
            }
            if (holds2) {
              holds = true;
              break;
            }
          }
          holds2 = !holds;
        }
        holds = holds2;
      } else {
        // The `Eeee` in `<Eeee><>foo</></Eeee>` may require a single element.
        // For oxlint that's any name with a letter that isn't lowercase.
        const isHtml = isOxlint ? isAllLowercase(parent) : isChildOfHtmlElement;
        holds = parent.isFragment() || isHtml || (isOxlint ? isJsxFragment(parent) : isFragment(parent, cx.state.react, cx.state.fragment));
      }
      if (isOxlint && holds) cx.report(jsx.openingSpan(), oxlintMessage).suggest(oxlintMessage, fix).drop();
      else if (isOxlint && !holds) cx.report(jsx.openingSpan(), oxlintMessage).drop();
      else if (!isOxlint && holds) cx.report(e, message).fix(fix).drop();
      else cx.report(e, message).drop();
    }
  }
}

const NEEDS_MORE_CHILDREN: Message = Message.new(
  "NeedsMoreChildren",
  "Fragments should contain more than one child - otherwise, there\xe2\x80\x99s no need for a Fragment at all.",
);

const CHILD_OF_HTML_ELEMENT: Message = Message.new("ChildOfHtmlElement", "Passing a fragment to an HTML element is useless.");
const OXLINT_NEEDS_MORE_CHILDREN: Message = Message.new("", "Fragments should contain more than one child.");
const OXLINT_CHILD_OF_HTML_ELEMENT: Message = Message.new("", "Passing a fragment to a HTML element is useless.");

export class Pragmas implements Value {
  constructor(
    readonly react: Bytes,
    readonly fragment: Bytes,
  ) {}
}

/** `isOnlyWhitespace`. oxlint uses Unicode's `White_Space`. */
function isOnlyWhitespace(text: Bytes, isOxlint: boolean): boolean {
  if (isOxlint) return isAllUnicodeWhitespace(text);
  return isAllJsWhitespace(text);
}

/** Trims leading and trailing whitespace that contains a line break. oxlint only trims ASCII whitespace. */
function trimLikeReact(text: Bytes, isOxlint: boolean): Bytes {
  const rest = isOxlint ? trimAsciiStart(text) : trimJsWhitespaceStart(text);
  const at = text.length - rest.length;
  const blanks = cut(text, 0, at);
  const rest2 = cut(text, at);
  const text2 = containsChar(blanks, 10) ? rest2 : text;
  const rest3 = isOxlint ? trimAsciiEnd(text2) : trimJsWhitespaceEnd(text2);
  const at2 = rest3.length;
  const rest4 = cut(text2, 0, at2);
  const blanks2 = cut(text2, at2);
  if (containsChar(blanks2, 10)) return rest4;
  return text2;
}

function isAllLowercase(jsx: Jsx): boolean {
  const name = getIdentifierName(jsx);
  if (name === null) return false;
  const ref: Gc<Ref<Wtf8Codepoints>> = new Ref<Wtf8Codepoints>(wtf8Codepoints(name.bytes()));
  let found: boolean = true;
  for (let next = wtf8CodepointsNext(ref); next !== null; next = wtf8CodepointsNext(ref)) {
    const fromU322 = fromU32(next[1]);
    if (!(fromU322 !== null && isLowercaseChar(fromU322))) {
      found = false;
      break;
    }
  }
  return found;
}

/** `isChildOfHtmlElement`: the name matches `/^[a-z]+$/`. For oxlint it starts with a lowercase letter: `<a>`, `<a-b>`. */
function isHtmlElement(jsx: Jsx, isOxlint: boolean): boolean {
  if (!isOxlint) {
    const tag = jsx.tag();
    const exprKind = tag !== null ? tag.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) return exprKind.value.bytes().every(x => isAsciiLower(x));
    if (exprKind !== null && exprKind.kind === ExprKindTag.This) return true;
    return false;
  }
  const name = getIdentifierName(jsx);
  if (name === null) return false;
  const all = name.bytes();
  if (all.length > 0) {
    const first = all[0];
    if (isAsciiCode(first)) return isAsciiLower(first);
  }
  // Without a hyphen it's a variable's name.
  if (!containsChar(name.bytes(), ch("-"))) return false;
  const wtf8FirstCodepoint2 = wtf8FirstCodepoint(name.bytes());
  const it = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
  return it !== null && isLowercaseChar(it);
}
