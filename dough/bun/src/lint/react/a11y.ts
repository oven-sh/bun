"use on demand";
"use among threads";
import { Buf, orderOfTextAndBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isAsciiUpper, isText, lower } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, mappedList, pinned, searchBy } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters, u64, wrapU64 } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import type { Prop } from "../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../ast/expr.ts";
import { slice } from "../ast/index.ts";
import { objectStrings } from "../options.ts";
import { containsName } from "../oxlint/text.ts";
import {
  type AttributeValue,
  AttributeValueKind,
  type Child,
  ChildKind,
  attributeValueAsExpression,
  getElementType,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxProp,
  hasJsxPropIgnoreCase,
  jsxIsUndefined,
  toBoolean,
} from "./jsx.ts";
import type { File } from "../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExprTag } from "../../sema/hir.ts";
import type { Json } from "../../sema/json.ts";

/** Each ARIA state and property, without its `aria-` prefix. */
const ARIA_PROPERTIES: Lasting<string[]> = [
  "activedescendant",
  "atomic",
  "autocomplete",
  "braillelabel",
  "brailleroledescription",
  "busy",
  "checked",
  "colcount",
  "colindex",
  "colspan",
  "controls",
  "current",
  "describedby",
  "description",
  "details",
  "disabled",
  "dropeffect",
  "errormessage",
  "expanded",
  "flowto",
  "grabbed",
  "haspopup",
  "hidden",
  "invalid",
  "keyshortcuts",
  "label",
  "labelledby",
  "level",
  "live",
  "modal",
  "multiline",
  "multiselectable",
  "orientation",
  "owns",
  "placeholder",
  "posinset",
  "pressed",
  "readonly",
  "relevant",
  "required",
  "roledescription",
  "rowcount",
  "rowindex",
  "rowspan",
  "selected",
  "setsize",
  "sort",
  "valuemax",
  "valuemin",
  "valuenow",
  "valuetext",
];

const ARIA_PROPERTIES_AT_HAND: Inline<Lasting<string[]>, 51> = ARIA_PROPERTIES.slice();

const NON_INTERACTIVE: u64 = 0x8000000000000000n; // 1n << 63

const GLOBAL: u64 = props(
  "atomic busy controls current describedby details dropeffect flowto grabbed hidden keyshortcuts live owns relevant roledescription",
);

const NAMED: u64 = GLOBAL | props("label labelledby");
const GLOBAL_IN_ARIA_1_1: u64 = NAMED | props("disabled errormessage expanded haspopup invalid");

/** `INTERACTIVE_ROLES`, `NON_INTERACTIVE_ROLES`: bits that no property uses. */
const INTERACTIVE: u64 = 0x4000000000000000n; // 1n << 62

/**
 * `VALID_ARIA_ROLES`: every non-abstract role with the states and properties it supports, and whether it's
 * interactive.
 */
const ARIA_ROLES: Lasting<[string, u64][]> = [
  ["alert", NON_INTERACTIVE | NAMED],
  ["alertdialog", NON_INTERACTIVE | NAMED | props("modal")],
  ["application", NON_INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("activedescendant")],
  ["article", NON_INTERACTIVE | NAMED | props("posinset setsize")],
  ["banner", NON_INTERACTIVE | NAMED],
  ["blockquote", NON_INTERACTIVE | NAMED],
  ["button", INTERACTIVE | NAMED | props("disabled expanded haspopup pressed")],
  ["caption", NON_INTERACTIVE | GLOBAL],
  ["cell", NON_INTERACTIVE | NAMED | props("colindex colspan rowindex rowspan")],
  ["checkbox", INTERACTIVE | NAMED | props("checked disabled errormessage expanded invalid readonly required")],
  ["code", GLOBAL],
  ["columnheader", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("colindex colspan readonly required rowindex rowspan selected sort")],
  ["combobox", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("activedescendant autocomplete readonly required")],
  ["complementary", NON_INTERACTIVE | NAMED],
  ["contentinfo", NON_INTERACTIVE | NAMED],
  ["definition", NON_INTERACTIVE | NAMED],
  ["deletion", NON_INTERACTIVE | GLOBAL],
  ["dialog", NON_INTERACTIVE | NAMED | props("modal")],
  ["directory", NON_INTERACTIVE | NAMED],
  ["doc-abstract", GLOBAL_IN_ARIA_1_1],
  ["doc-acknowledgments", GLOBAL_IN_ARIA_1_1],
  ["doc-afterword", GLOBAL_IN_ARIA_1_1],
  ["doc-appendix", GLOBAL_IN_ARIA_1_1],
  ["doc-backlink", GLOBAL_IN_ARIA_1_1],
  ["doc-biblioentry", GLOBAL_IN_ARIA_1_1 | props("level posinset setsize")],
  ["doc-bibliography", GLOBAL_IN_ARIA_1_1],
  ["doc-biblioref", GLOBAL_IN_ARIA_1_1],
  ["doc-chapter", GLOBAL_IN_ARIA_1_1],
  ["doc-colophon", GLOBAL_IN_ARIA_1_1],
  ["doc-conclusion", GLOBAL_IN_ARIA_1_1],
  ["doc-cover", GLOBAL_IN_ARIA_1_1],
  ["doc-credit", GLOBAL_IN_ARIA_1_1],
  ["doc-credits", GLOBAL_IN_ARIA_1_1],
  ["doc-dedication", GLOBAL_IN_ARIA_1_1],
  ["doc-endnote", GLOBAL_IN_ARIA_1_1 | props("level posinset setsize")],
  ["doc-endnotes", GLOBAL_IN_ARIA_1_1],
  ["doc-epigraph", GLOBAL_IN_ARIA_1_1],
  ["doc-epilogue", GLOBAL_IN_ARIA_1_1],
  ["doc-errata", GLOBAL_IN_ARIA_1_1],
  ["doc-example", GLOBAL_IN_ARIA_1_1],
  ["doc-footnote", GLOBAL_IN_ARIA_1_1],
  ["doc-foreword", GLOBAL_IN_ARIA_1_1],
  ["doc-glossary", GLOBAL_IN_ARIA_1_1],
  ["doc-glossref", GLOBAL_IN_ARIA_1_1],
  ["doc-index", GLOBAL_IN_ARIA_1_1],
  ["doc-introduction", GLOBAL_IN_ARIA_1_1],
  ["doc-noteref", GLOBAL_IN_ARIA_1_1],
  ["doc-notice", GLOBAL_IN_ARIA_1_1],
  ["doc-pagebreak", GLOBAL_IN_ARIA_1_1 | props("orientation")],
  ["doc-pagelist", GLOBAL_IN_ARIA_1_1],
  ["doc-part", GLOBAL_IN_ARIA_1_1],
  ["doc-preface", GLOBAL_IN_ARIA_1_1],
  ["doc-prologue", GLOBAL_IN_ARIA_1_1],
  ["doc-pullquote", 0n],
  ["doc-qna", GLOBAL_IN_ARIA_1_1],
  ["doc-subtitle", GLOBAL_IN_ARIA_1_1],
  ["doc-tip", GLOBAL_IN_ARIA_1_1],
  ["doc-toc", GLOBAL_IN_ARIA_1_1],
  ["document", NON_INTERACTIVE | NAMED],
  ["emphasis", GLOBAL],
  ["feed", NON_INTERACTIVE | NAMED],
  ["figure", NON_INTERACTIVE | NAMED],
  ["form", NON_INTERACTIVE | NAMED],
  ["generic", GLOBAL],
  ["graphics-document", GLOBAL_IN_ARIA_1_1],
  ["graphics-object", GLOBAL_IN_ARIA_1_1 | props("activedescendant")],
  ["graphics-symbol", GLOBAL_IN_ARIA_1_1],
  ["grid", INTERACTIVE | NAMED | props("activedescendant colcount disabled multiselectable readonly rowcount")],
  ["gridcell", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("colindex colspan required rowindex rowspan selected")],
  ["group", NON_INTERACTIVE | NAMED | props("activedescendant disabled")],
  ["heading", NON_INTERACTIVE | NAMED | props("level")],
  ["img", NON_INTERACTIVE | NAMED],
  ["insertion", NON_INTERACTIVE | GLOBAL],
  ["link", INTERACTIVE | NAMED | props("disabled expanded haspopup")],
  ["list", NON_INTERACTIVE | NAMED],
  [
    "listbox",
    INTERACTIVE |
      NAMED |
      props("activedescendant disabled errormessage expanded invalid") |
      props("multiselectable orientation readonly required"),
  ],
  ["listitem", NON_INTERACTIVE | NAMED | props("level posinset setsize")],
  ["log", NON_INTERACTIVE | NAMED],
  ["main", NON_INTERACTIVE | NAMED],
  ["mark", NAMED | props("braillelabel brailleroledescription description")],
  ["marquee", NON_INTERACTIVE | NAMED],
  ["math", NON_INTERACTIVE | NAMED],
  ["menu", INTERACTIVE | NAMED | props("activedescendant disabled orientation")],
  ["menubar", INTERACTIVE | NAMED | props("activedescendant disabled orientation")],
  ["menuitem", INTERACTIVE | NAMED | props("disabled expanded haspopup posinset setsize")],
  ["menuitemcheckbox", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("checked posinset readonly required setsize")],
  ["menuitemradio", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("checked posinset readonly required setsize")],
  ["meter", NAMED | props("valuemax valuemin valuenow valuetext")],
  ["navigation", NON_INTERACTIVE | NAMED],
  ["none", 0n],
  ["note", NON_INTERACTIVE | NAMED],
  ["option", INTERACTIVE | NAMED | props("checked disabled posinset selected setsize")],
  ["paragraph", NON_INTERACTIVE | GLOBAL],
  ["presentation", GLOBAL],
  ["progressbar", NON_INTERACTIVE | NAMED | props("valuemax valuemin valuenow valuetext")],
  ["radio", INTERACTIVE | NAMED | props("checked disabled posinset setsize")],
  ["radiogroup", INTERACTIVE | NAMED | props("activedescendant disabled errormessage invalid orientation readonly required")],
  ["region", NON_INTERACTIVE | NAMED],
  [
    "row",
    INTERACTIVE |
      NON_INTERACTIVE |
      NAMED |
      props("activedescendant colindex disabled expanded level") |
      props("posinset rowindex selected setsize"),
  ],
  ["rowgroup", NON_INTERACTIVE | NAMED],
  ["rowheader", INTERACTIVE | GLOBAL_IN_ARIA_1_1 | props("colindex colspan readonly required rowindex rowspan selected sort")],
  ["scrollbar", INTERACTIVE | NAMED | props("disabled orientation valuemax valuemin valuenow valuetext")],
  ["search", NON_INTERACTIVE | NAMED],
  [
    "searchbox",
    INTERACTIVE |
      NAMED |
      props("activedescendant autocomplete disabled errormessage haspopup") |
      props("invalid multiline placeholder readonly required"),
  ],
  ["separator", INTERACTIVE | NAMED | props("disabled orientation valuemax valuemin valuenow valuetext")],
  [
    "slider",
    INTERACTIVE |
      NAMED |
      props("disabled errormessage haspopup invalid orientation") |
      props("readonly valuemax valuemin valuenow valuetext"),
  ],
  [
    "spinbutton",
    INTERACTIVE |
      NAMED |
      props("activedescendant disabled errormessage invalid readonly") |
      props("required valuemax valuemin valuenow valuetext"),
  ],
  ["status", NON_INTERACTIVE | NAMED],
  ["strong", GLOBAL],
  ["subscript", GLOBAL],
  ["superscript", GLOBAL],
  ["switch", INTERACTIVE | NAMED | props("checked disabled errormessage expanded invalid readonly required")],
  ["tab", INTERACTIVE | NAMED | props("disabled expanded haspopup posinset selected setsize")],
  ["table", NON_INTERACTIVE | NAMED | props("colcount rowcount")],
  ["tablist", INTERACTIVE | NAMED | props("activedescendant disabled level multiselectable orientation")],
  ["tabpanel", NON_INTERACTIVE | NAMED],
  ["term", NON_INTERACTIVE | NAMED],
  [
    "textbox",
    INTERACTIVE |
      NAMED |
      props("activedescendant autocomplete disabled errormessage haspopup") |
      props("invalid multiline placeholder readonly required"),
  ],
  ["time", NON_INTERACTIVE | NAMED],
  ["timer", NON_INTERACTIVE | NAMED],
  ["toolbar", INTERACTIVE | NAMED | props("activedescendant disabled orientation")],
  ["tooltip", NON_INTERACTIVE | NAMED],
  ["tree", INTERACTIVE | NAMED | props("activedescendant disabled errormessage invalid") | props("multiselectable orientation required")],
  [
    "treegrid",
    INTERACTIVE |
      NAMED |
      props("activedescendant colcount disabled invalid multiselectable") |
      props("orientation readonly required rowcount"),
  ],
  ["treeitem", INTERACTIVE | NAMED | props("checked disabled expanded haspopup level posinset selected setsize")],
];

const ARIA_ROLES_AT_HAND: Inline<Lasting<[string, u64][]>, 125> = ARIA_ROLES.slice();

export function cowToAsciiLowercase(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (text.some(x => isAsciiUpper(x))) return { kind: CowKind.Owned, value: mappedBytes(text, lower) };
  return { kind: CowKind.Borrowed, value: text };
}

/** The elements that can't have ARIA roles, states or properties. */
export const RESERVED_HTML_TAG: Lasting<string[]> = [
  "base",
  "col",
  "colgroup",
  "head",
  "html",
  "link",
  "meta",
  "noembed",
  "noscript",
  "param",
  "picture",
  "script",
  "source",
  "style",
  "title",
  "track",
];

export const HTML_TAG: Lasting<string[]> = [
  "a",
  "abbr",
  "acronym",
  "address",
  "applet",
  "area",
  "article",
  "aside",
  "audio",
  "b",
  "base",
  "basefont",
  "bdi",
  "bdo",
  "bgsound",
  "big",
  "blink",
  "blockquote",
  "body",
  "br",
  "button",
  "canvas",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "command",
  "content",
  "data",
  "datalist",
  "dd",
  "del",
  "details",
  "dfn",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "element",
  "em",
  "embed",
  "fieldset",
  "figcaption",
  "figure",
  "font",
  "footer",
  "form",
  "frame",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hgroup",
  "hr",
  "html",
  "i",
  "iframe",
  "image",
  "img",
  "input",
  "ins",
  "isindex",
  "kbd",
  "keygen",
  "label",
  "legend",
  "li",
  "link",
  "listing",
  "main",
  "map",
  "mark",
  "marquee",
  "math",
  "menu",
  "menuitem",
  "meta",
  "meter",
  "multicol",
  "nav",
  "nextid",
  "nobr",
  "noembed",
  "noframes",
  "noscript",
  "object",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "param",
  "picture",
  "plaintext",
  "pre",
  "progress",
  "q",
  "rb",
  "rbc",
  "rp",
  "rt",
  "rtc",
  "ruby",
  "s",
  "samp",
  "script",
  "search",
  "section",
  "select",
  "shadow",
  "slot",
  "small",
  "source",
  "spacer",
  "span",
  "strike",
  "strong",
  "style",
  "sub",
  "summary",
  "sup",
  "svg",
  "table",
  "tbody",
  "td",
  "template",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "title",
  "tr",
  "track",
  "tt",
  "u",
  "ul",
  "var",
  "video",
  "wbr",
  "xmp",
];

/**
 * `AriaProperty::tryFrom`: returns the index in `ARIA_PROPERTIES` of the state or property `name`, which starts
 * with a lowercase `aria-`.
 */
function ariaProperty(name: Bytes): usize | null {
  "use inline";
  const name2 = stripPrefix(name, "aria-");
  if (name2 === null) return null;
  const result = searchBy(ARIA_PROPERTIES, it => orderOfTextAndBytes(it, name2));
  return !(result instanceof ThrownUsize) ? result : null;
}

export function isValidAriaProperty(name: Bytes): boolean {
  return ariaProperty(name) !== null;
}

/** Returns the set of the space-separated states and properties in `names`. Bit `1 << i` is `ARIA_PROPERTIES[i]`. */
function props(names: string): u64 {
  let set: u64 = 0n;
  let start: usize = 0;
  while (start < names.length) {
    let end: usize = start;
    while (end < names.length && names.charCodeAt(end) !== ch(" ")) end++;
    // An unknown name runs off the end of the array, which is a compile error.
    let index: usize = 0;
    while (!isAt(bytesNear(names), start, end, bytesNear(ARIA_PROPERTIES_AT_HAND[index]))) index++;
    set |= wrapU64(1n << u64(index));
    start = end + 1;
  }
  return set;
}

function isAt(text: Bytes, start: usize, end: usize, name: Bytes): boolean {
  "use inline";
  let i: usize = 0;
  while (i < name.length && start + i < end && text[start + i] === name[i]) i++;
  return i === name.length && start + i === end;
}

/** Returns the `ARIA_ROLES` entry for `role`. */
function ariaRole(role: Bytes): u64 | null {
  "use inline";
  const index = searchBy(ARIA_ROLES, it => orderOfTextAndBytes(it[0], role));
  if (!!(index instanceof ThrownUsize)) return null;
  return index < 125 ? ARIA_ROLES_AT_HAND[index][1] : null;
}

/** `VALID_ARIA_ROLES.contains(role)` */
export function isValidAriaRole(role: Bytes): boolean {
  "use inline";
  return ariaRole(role) !== null;
}

/**
 * True if the role `roleValue` supports the state or property `name`, which starts with a lowercase `aria-`. False if
 * there's no such role or property.
 */
export function isValidAriaPropertyForRole(roleValue: Bytes, name: Bytes): boolean {
  const set = ariaRole(roleValue);
  const index = ariaProperty(name);
  if (set !== null && index !== null && ((set >> u64(index)) & 1n) !== 0n) return true;
  return false;
}

/** `<input type="hidden">`, `aria-hidden`, `aria-hidden="true"`, `aria-hidden={true}` or any other truthy literal. */
export function isHiddenFromScreenReader(file: File, node: Jsx): boolean {
  if (eqIgnoreAsciiCase(cowDeref_U8s(getElementType(file, node)), letters("input"))) {
    const item = hasJsxPropIgnoreCase(node, "type");
    if (item !== null) {
      const stringLiteralPropValue = getStringLiteralPropValue(item);
      if (stringLiteralPropValue !== null && eqIgnoreAsciiCase(stringLiteralPropValue, letters("hidden"))) return true;
    }
  }
  const it = hasJsxPropIgnoreCase(node, "aria-hidden");
  if (it === null) return false;
  const value = getPropValue(it);
  if (value === null) return true;
  if (value !== null && value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return isText(literal.value, "true");
  }
  const expression = attributeValueAsExpression(value);
  const x = expression !== null ? toBoolean(expression) : null;
  return x ?? false;
}

/**
 * True if a screen reader can read one of the children: text, even if it's blank, an element that isn't
 * [hidden](is_hidden_from_screen_reader), or `{e}` other than `{null}` and `{undefined}`. Also true if there's a
 * `dangerouslySetInnerHTML` or `children` attribute.
 */
export function objectHasAccessibleChild(file: File, node: Jsx): boolean {
  const iterator = pinned(node.childrenWithWhitespace());
  let found: boolean = false;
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
    let holds: boolean;
    switch (child2.kind) {
      case ChildKind.Text:
        holds = true;
        break;
      case ChildKind.Element: {
        const element = child2.value;
        holds = !isHiddenFromScreenReader(file, element);
        break;
      }
      case ChildKind.ExpressionContainer: {
        const e = child2.value;
        holds = !isNullLiteral(e) && !jsxIsUndefined(e);
        break;
      }
      case ChildKind.Fragment:
      case ChildKind.Spread:
        holds = false;
        break;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found || hasJsxPropIgnoreCase(node, "dangerouslySetInnerHTML") !== null || hasJsxPropIgnoreCase(node, "children") !== null;
}

/** `JSXExpression::NullLiteral`, `Expression.NullLiteral`: not parenthesized. */
export function isNullLiteral(e: Expr): boolean {
  "use inline";
  return e.tag() === ExprTag.Null && !e.isParenthesized();
}

/** `elementType`: from `getElementType`. */
export function isInteractiveElement(elementType: Bytes, jsxOpeningEl: Jsx): boolean {
  if (
    isText(elementType, "audio") ||
    isText(elementType, "button") ||
    isText(elementType, "canvas") ||
    isText(elementType, "datalist") ||
    isText(elementType, "embed") ||
    isText(elementType, "menuitem") ||
    isText(elementType, "option") ||
    isText(elementType, "select") ||
    isText(elementType, "summary") ||
    isText(elementType, "td") ||
    isText(elementType, "th") ||
    isText(elementType, "tr") ||
    isText(elementType, "textarea") ||
    isText(elementType, "video")
  )
    return true;
  if (isText(elementType, "input")) {
    const item2 = hasJsxProp(jsxOpeningEl, "type");
    const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
    return !(bytes !== null && eqIgnoreAsciiCase(bytes, letters("hidden")));
  }
  if ((elementType.length === 1 && elementType[0] === ch("a")) || isText(elementType, "area"))
    return hasJsxProp(jsxOpeningEl, "href") !== null;
  if (isText(elementType, "img")) return hasJsxProp(jsxOpeningEl, "usemap") !== null;
  return false;
}

/** `role="presentation"`, `role="none"` */
export function isPresentationRole(jsxOpeningEl: Jsx): boolean {
  "use inline";
  const item2 = hasJsxProp(jsxOpeningEl, "role");
  const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
  if (bytes !== null && (isText(bytes, "presentation") || isText(bytes, "none"))) return true;
  return false;
}

/** `{null}`, `{undefined}` */
export function isNullishValue(value: AttributeValue): boolean {
  if (value.kind === AttributeValueKind.ExpressionContainer) {
    const e = value.value;
    if (isNullLiteral(e) || jsxIsUndefined(e)) return true;
  }
  return false;
}

export function isInteractiveRole(role: Bytes): boolean {
  const ariaRole2 = ariaRole(role);
  return ariaRole2 !== null && (ariaRole2 & INTERACTIVE) !== 0n;
}

/** `row` is also [interactive](is_interactive_role). */
export function isNonInteractiveRole(role: Bytes): boolean {
  const ariaRole2 = ariaRole(role);
  return ariaRole2 !== null && (ariaRole2 & NON_INTERACTIVE) !== 0n;
}

export function isAbstractRoleName(role: Bytes): boolean {
  if (
    isText(role, "command") ||
    isText(role, "composite") ||
    isText(role, "input") ||
    isText(role, "landmark") ||
    isText(role, "range") ||
    isText(role, "roletype") ||
    isText(role, "section") ||
    isText(role, "sectionhead") ||
    isText(role, "select") ||
    isText(role, "structure") ||
    isText(role, "widget") ||
    isText(role, "window")
  )
    return true;
  return false;
}

/** True for an HTML element whose `role="…"` is an abstract role. */
export function isAbstractRole(file: File, jsxOpeningEl: Jsx): boolean {
  if (!containsName(HTML_TAG, cowDeref_U8s(getElementType(file, jsxOpeningEl)))) return false;
  const item2 = hasJsxProp(jsxOpeningEl, "role");
  const role = item2 !== null ? getStringLiteralPropValue(item2) : null;
  return role !== null && isAbstractRoleName(role);
}

/** `disabled` with any value, `aria-disabled="true"`, `aria-disabled={true}` */
export function isDisabledElement(jsxEl: Jsx): boolean {
  if (hasJsxProp(jsxEl, "disabled") !== null) return true;
  const item2 = hasJsxProp(jsxEl, "aria-disabled");
  const attributeValue = item2 !== null ? getPropValue(item2) : null;
  const holds =
    attributeValue !== null && attributeValue.kind === AttributeValueKind.StringLiteral
      ? isText(attributeValue.value.value, "true")
      : attributeValue !== null && attributeValue.kind === AttributeValueKind.ExpressionContainer
        ? attributeValue.value.tag() === ExprTag.True && !attributeValue.value.isParenthesized()
        : false;
  return holds;
}

const NON_INTERACTIVE_ELEMENT_TYPES: Lasting<string[]> = [
  "abbr",
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "caption",
  "code",
  "dd",
  "del",
  "details",
  "dfn",
  "dialog",
  "dir",
  "dl",
  "dt",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "html",
  "iframe",
  "img",
  "ins",
  "label",
  "legend",
  "li",
  "main",
  "mark",
  "marquee",
  "menu",
  "meter",
  "nav",
  "ol",
  "optgroup",
  "output",
  "p",
  "pre",
  "progress",
  "ruby",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "tfoot",
  "thead",
  "time",
  "ul",
];

/** `elementType`: from `getElementType`. A `section` only counts if it has an accessible name. */
export function isNonInteractiveElement(elementType: Bytes, jsxOpeningEl: Jsx): boolean {
  if (isText(elementType, "section"))
    return hasJsxPropIgnoreCase(jsxOpeningEl, "aria-label") !== null || hasJsxPropIgnoreCase(jsxOpeningEl, "aria-labelledby") !== null;
  return containsName(NON_INTERACTIVE_ELEMENT_TYPES, elementType);
}

/** `MOUSE_EVENT_HANDLERS`, `KEYBOARD_EVENT_HANDLERS` */
export const MOUSE_AND_KEYBOARD_EVENT_HANDLERS: Lasting<string[]> = [
  "onClick",
  "onContextMenu",
  "onDblClick",
  "onDoubleClick",
  "onDrag",
  "onDragEnd",
  "onDragEnter",
  "onDragExit",
  "onDragLeave",
  "onDragOver",
  "onDragStart",
  "onDrop",
  "onMouseDown",
  "onMouseEnter",
  "onMouseLeave",
  "onMouseMove",
  "onMouseOut",
  "onMouseOver",
  "onMouseUp",
  "onKeyDown",
  "onKeyPress",
  "onKeyUp",
];

export function newNamesByElement(entries: Lasting<[string, Lasting<string[]>][]>): Vec<[string, Pinned<Vec<string>>]> {
  const all = pinned(new Vec<[string, Pinned<Vec<string>>]>());
  all.reserve(entries.length);
  for (const entry of entries) all.push([entry[0], mappedList<string, string>(entry[1], item => item)]);
  return all.moved();
}

/** Copies every entry of `config` except the key `except`. */
export function namesByElementFromOptionExcept(config: Lasting<[Pinned<Buf>, Json][]>, except: string): Vec<[string, Pinned<Vec<string>>]> {
  const all = pinned(new Vec<[string, Pinned<Vec<string>>]>());
  for (const item of config) {
    const bytes = item[0].bytes();
    if (!isUtf8(bytes)) continue;
    const key = latin1(bytes);
    if (key === except) continue;
    all.push([key, mappedList<string, string>(objectStrings(config, key).all(), item => item)]);
  }
  return all.moved();
}

/** Returns `null` if the option has no entry for `element`. */
export function namesByElementHasIfListed(self: Pinned<Vec<[string, Pinned<Vec<string>>]>>, element: Bytes, name: Bytes): boolean | null {
  const names = self.all().find(item => isText(element, item[0])) ?? null;
  if (names === null) return null;
  return names[1].all().some(x => isText(name, x));
}

export function namesByElementHas(self: Pinned<Vec<[string, Pinned<Vec<string>>]>>, element: Bytes, name: Bytes): boolean {
  return namesByElementHasIfListed(self, element, name) === true;
}

/** Returns the `b` in `a="b"` or `a={"b"}`. */
export function getStaticStringPropValue(prop: Prop): Bytes | null {
  const propValue = getPropValue(prop);
  if (propValue === null) return null;
  if (propValue.kind === AttributeValueKind.StringLiteral) return propValue.value.value;
  if (propValue.kind === AttributeValueKind.ExpressionContainer) {
    const e = propValue.value;
    if (!e.isParenthesized()) {
      const string2 = e.asString();
      return string2 !== null ? string2.bytes() : null;
    }
  }
  return null;
}

/** HTML elements and their implicit roles. If an element has several, the attributes decide which one applies. */
export const ELEMENT_ROLE_MAP: Lasting<[string, string][]> = [
  ["a", "link"],
  ["address", "group"],
  ["area", "link"],
  ["article", "article"],
  ["aside", "complementary"],
  ["blockquote", "blockquote"],
  ["button", "button"],
  ["caption", "caption"],
  ["code", "code"],
  ["datalist", "listbox"],
  ["del", "deletion"],
  ["details", "group"],
  ["dfn", "term"],
  ["dialog", "dialog"],
  ["em", "emphasis"],
  ["fieldset", "group"],
  ["figure", "figure"],
  ["footer", "contentinfo"],
  ["form", "form"],
  ["h1", "heading"],
  ["h2", "heading"],
  ["h3", "heading"],
  ["h4", "heading"],
  ["h5", "heading"],
  ["h6", "heading"],
  ["header", "banner"],
  ["hgroup", "group"],
  ["hr", "separator"],
  ["img", "img"],
  ["img", "image"],
  ["input", "checkbox"],
  ["input", "combobox"],
  ["input", "radio"],
  ["input", "searchbox"],
  ["input", "slider"],
  ["input", "spinbutton"],
  ["input", "textbox"],
  ["ins", "insertion"],
  ["li", "listitem"],
  ["main", "main"],
  ["math", "math"],
  ["menu", "list"],
  ["meter", "meter"],
  ["nav", "navigation"],
  ["ol", "list"],
  ["optgroup", "group"],
  ["option", "option"],
  ["output", "status"],
  ["p", "paragraph"],
  ["progress", "progressbar"],
  ["s", "deletion"],
  ["search", "search"],
  ["section", "region"],
  ["select", "combobox"],
  ["select", "listbox"],
  ["strong", "strong"],
  ["sub", "subscript"],
  ["sup", "superscript"],
  ["svg", "graphics-document"],
  ["table", "table"],
  ["tbody", "rowgroup"],
  ["td", "cell"],
  ["td", "gridcell"],
  ["textarea", "textbox"],
  ["tfoot", "rowgroup"],
  ["th", "columnheader"],
  ["th", "rowheader"],
  ["th", "gridcell"],
  ["thead", "rowgroup"],
  ["time", "time"],
  ["tr", "row"],
  ["ul", "list"],
];

/** How `searchForAccessibleLabel` recognizes a label. */
export class LabelSearch implements Value {
  constructor(
    /** How many levels of children to search. */
    readonly depth: u8,
    readonly hasLabellingProp: (a: Jsx) => boolean,
    /** Gets the result of `getElementType`. */
    readonly isControlComponent: (a: Bytes) => boolean,
  ) {}
}

/**
 * True if `node`, which is `depth` levels below a label or a control, may be text for it: non-blank text, `{e}`, an
 * element with a labelling attribute, a component without children that isn't a control, or anything nested in it that
 * qualifies.
 */
export function searchForAccessibleLabel(file: File, node: Child, depth: u8, search: LabelSearch): boolean {
  if (depth > search.depth) return false;
  let parent: Jsx;
  switch (node.kind) {
    case ChildKind.ExpressionContainer:
      return true;
    case ChildKind.Text: {
      const text = node.value;
      let rest = text;
      const next = (): Bytes | null => {
        rest = trimUnicodeWhitespaceStart(rest);
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let found: usize | null = null;
        for (let item = from; item < end; item++) {
          if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
            found = item;
            break;
          }
        }
        const len = found ?? rest.length;
        const word = cut(rest, 0, len);
        const after = cut(rest, len);
        rest = after;
        return word.length !== 0 ? word : null;
      };
      let rest2 = text;
      const next2 = (): Bytes | null => {
        rest2 = trimUnicodeWhitespaceStart(rest2);
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest2.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let found: usize | null = null;
        for (let item = from; item < end; item++) {
          if (unicodeWhitespaceLen(cut(rest2, item)) > 0) {
            found = item;
            break;
          }
        }
        const len = found ?? rest2.length;
        const word = cut(rest2, 0, len);
        const after = cut(rest2, len);
        rest2 = after;
        return word.length !== 0 ? word : null;
      };
      let found: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        found = item;
        break;
      }
      return found !== null;
    }
    case ChildKind.Spread:
      return false;
    case ChildKind.Fragment:
      parent = node.value;
      break;
    case ChildKind.Element: {
      const element = node.value;
      if (search.hasLabellingProp(element)) return true;
      const iterator = element.childrenWithWhitespace();
      const childrenWithWhitespace = element.childrenWithWhitespace();
      let found: Child | null = null;
      for (let child = childrenWithWhitespace.next(); child !== null; child = childrenWithWhitespace.next()) {
        if (child.kind === JsxChildKind.Whitespace) {
          const span = child.value;
          found = { kind: ChildKind.Text, value: slice(file, span) };
        } else {
          const e = child.value;
          const kind = e.kind();
          matched2: {
            switch (kind.kind) {
              case ExprKindTag.Spread:
                if (e.jsxContainerSpan() !== null) {
                  found = { kind: ChildKind.Spread };
                  break matched2;
                }
                break;
            }
            if (e.jsxContainerSpan() !== null) {
              found = { kind: ChildKind.ExpressionContainer, value: e };
              break matched2;
            }
            switch (kind.kind) {
              case ExprKindTag.Jsx: {
                const jsx = kind.value;
                if (jsx.isFragment()) {
                  found = { kind: ChildKind.Fragment, value: jsx };
                  break matched2;
                }
                const jsx2 = kind.value;
                found = { kind: ChildKind.Element, value: jsx2 };
                break matched2;
              }
            }
            found = { kind: ChildKind.Text, value: e.text() };
          }
        }
        break;
      }
      if (found === null) {
        const name = getElementType(file, element);
        const all = cowDeref_U8s(name);
        if (all.length > 0 && isAsciiUpper(all[0]) && !search.isControlComponent(cowDeref_U8s(name))) return true;
      }
      parent = element;
      break;
    }
  }
  const iterator = pinned(parent.childrenWithWhitespace());
  let found: boolean = false;
  for (let child = iterator.next(); child !== null; child = iterator.next()) {
    let node: Child;
    if (child.kind === JsxChildKind.Whitespace) {
      const span = child.value;
      node = { kind: ChildKind.Text, value: slice(file, span) };
    } else {
      const e = child.value;
      const kind = e.kind();
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Spread:
            if (e.jsxContainerSpan() !== null) {
              node = { kind: ChildKind.Spread };
              break matched;
            }
            break;
        }
        if (e.jsxContainerSpan() !== null) {
          node = { kind: ChildKind.ExpressionContainer, value: e };
          break matched;
        }
        switch (kind.kind) {
          case ExprKindTag.Jsx: {
            const jsx = kind.value;
            if (jsx.isFragment()) {
              node = { kind: ChildKind.Fragment, value: jsx };
              break matched;
            }
            const jsx2 = kind.value;
            node = { kind: ChildKind.Element, value: jsx2 };
            break matched;
          }
        }
        node = { kind: ChildKind.Text, value: e.text() };
      }
    }
    if (searchForAccessibleLabel(file, node, (depth + 1) & 255, search)) {
      found = true;
      break;
    }
  }
  return found;
}
