"use on demand";
"use among threads";
import { Buf, concat, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiAlphanumeric, isSame, isText } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { indexOf, split } from "../../../bun-core/string/immutable.ts";
import { isAllJsWhitespace, jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8LenUtf16, wtf8OffsetOfUtf16Index } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Prop } from "../../ast/decl.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, getValueOfExprKind_6 } from "../../ast/expr.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { optionsGet } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG } from "../a11y.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { getStaticStringValue, isLiteral } from "../../utils/ast-utils.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsArray } from "../../../sema/json.ts";

const REACT_BIT: u32 = bitOfName("React");
const REL_BIT: u32 = bitOfName("rel");

/** Disallow usage of invalid attributes */
export class NoInvalidHtmlAttribute implements Value {
  constructor(
    /** `rel` is the only attribute the schema allows. */
    readonly checksRel: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-invalid-html-attribute", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoInvalidHtmlAttribute {
    const json = optionsGet(options, 0);
    const attributes = json !== null ? jsonAsArray(json) : null;
    return new NoInvalidHtmlAttribute(attributes === null || attributes.length !== 0);
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // `React.#createElement()` counts as such a call too.
    const mentionsCreateElement = mentionsBit(file, CREATE_ELEMENT_BIT_2) || mentionsBit(file, CREATE_ELEMENT_BIT);
    if (mentionsBit(file, REACT_BIT) && mentionsCreateElement) return on.methodCalls(["createElement"]);
    return on.copy();
  }

  start(file: File): true | null {
    "use inline";
    return (this.checksRel && mentionsBit(file, REL_BIT)) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      for (const it of jsx.attrs().each(Prop)) {
        if (it.key()?.is("rel") !== true) continue;
        const tag = jsx.tag();
        const name = tag !== null ? tag.asIdent() : null;
        if (name !== null && isHtmlElement(name.bytes())) checkAttribute(it, name.bytes(), cx);
      }
      return;
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      checkCall(call, cx);
    }
  }
}

const EMPTY_IS_MEANINGLESS: Message = Message.new(
  "emptyIsMeaningless",
  "An empty \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d attribute is meaningless.",
);

const NEVER_VALID: Message = Message.new(
  "neverValid",
  "\xe2\x80\x9c{{reportingValue}}\xe2\x80\x9d is never a valid \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d attribute value.",
);

const NO_EMPTY: Message = Message.new("noEmpty", "An empty \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d attribute is meaningless.");
const NO_METHOD: Message = Message.new("noMethod", "The \xe2\x80\x9d{{attributeName}}\xe2\x80\x9c attribute cannot be a method.");

const NOT_ALONE: Message = Message.new(
  "notAlone",
  "\xe2\x80\x9c{{reportingValue}}\xe2\x80\x9d must be directly followed by \xe2\x80\x9c{{missingValue}}\xe2\x80\x9d.",
);

const NOT_PAIRED: Message = Message.new(
  "notPaired",
  "\xe2\x80\x9c{{reportingValue}}\xe2\x80\x9d can not be directly followed by \xe2\x80\x9c{{secondValue}}\xe2\x80\x9d without \xe2\x80\x9c{{missingValue}}\xe2\x80\x9d.",
);

const NOT_VALID_FOR: Message = Message.new(
  "notValidFor",
  "\xe2\x80\x9c{{reportingValue}}\xe2\x80\x9d is not a valid \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d attribute value for <{{elementName}}>.",
);

const ONLY_MEANINGFUL_FOR: Message = Message.new(
  "onlyMeaningfulFor",
  "The \xe2\x80\x9d{{attributeName}}\xe2\x80\x9c attribute only has meaning on the tags: {{tagNames}}",
);

const ONLY_STRINGS: Message = Message.new("onlyStrings", "\xe2\x80\x9c{{attributeName}}\xe2\x80\x9d attribute only supports strings.");

const SPACE_DELIMITED: Message = Message.new(
  "spaceDelimited",
  "\xe2\x80\x9d{{attributeName}}\xe2\x80\x9c attribute values should be space delimited.",
);

const SUGGEST_REMOVE_DEFAULT: Message = Message.new("suggestRemoveDefault", '"remove {{attributeName}}"');
const SUGGEST_REMOVE_EMPTY: Message = Message.new("suggestRemoveEmpty", '"remove empty attribute {{attributeName}}"');

const SUGGEST_REMOVE_INVALID: Message = Message.new(
  "suggestRemoveInvalid",
  "\xe2\x80\x9cremove invalid attribute {{reportingValue}}\xe2\x80\x9d",
);

const SUGGEST_REMOVE_WHITESPACES: Message = Message.new(
  "suggestRemoveWhitespaces",
  "remove whitespaces in \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d",
);

const SUGGEST_REMOVE_NON_STRING: Message = Message.new(
  "suggestRemoveNonString",
  "remove non-string value in \xe2\x80\x9c{{attributeName}}\xe2\x80\x9d",
);

const REL: Bytes = bytesOf("rel");
const ATTRIBUTE_NAME: [[string, Bytes]] = [["attributeName", REL]];
const TAG_NAMES: string = '"<link>", "<a>", "<area>", "<form>"';
const LINK: u8 = 1;
const AREA: u8 = 2;
const A: u8 = 4;
const FORM: u8 = 8;

/** upstream's `rel`: each value with the elements it's valid on. */
const VALID_VALUES: Lasting<[Bytes, u8][]> = [
  [letters("alternate"), LINK | AREA | A],
  [letters("apple-touch-icon"), LINK],
  [letters("apple-touch-startup-image"), LINK],
  [letters("author"), LINK | AREA | A],
  [letters("bookmark"), AREA | A],
  [letters("canonical"), LINK],
  [letters("dns-prefetch"), LINK],
  [letters("external"), AREA | A | FORM],
  [letters("help"), LINK | AREA | A | FORM],
  [letters("icon"), LINK],
  [letters("license"), LINK | AREA | A | FORM],
  [letters("manifest"), LINK],
  [letters("mask-icon"), LINK],
  [letters("modulepreload"), LINK],
  [letters("next"), LINK | AREA | A | FORM],
  [letters("nofollow"), AREA | A | FORM],
  [letters("noopener"), AREA | A | FORM],
  [letters("noreferrer"), AREA | A | FORM],
  [letters("opener"), AREA | A | FORM],
  [letters("pingback"), LINK],
  [letters("preconnect"), LINK],
  [letters("prefetch"), LINK],
  [letters("preload"), LINK],
  [letters("prerender"), LINK],
  [letters("prev"), LINK | AREA | A | FORM],
  [letters("search"), LINK | AREA | A | FORM],
  [letters("shortcut"), LINK],
  [letters("shortcut icon"), LINK],
  [letters("stylesheet"), LINK],
  [letters("tag"), AREA | A],
];

/** `VALID_VALUES.get("rel").get(value)` */
function reactNoInvalidHtmlAttributeAllowedTags(value: Bytes): u8 | null {
  let found: [Bytes, u8] | null = null;
  for (const item of VALID_VALUES) {
    if (isSame(item[0], value)) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : null;
}

/** upstream's `HTML_ELEMENTS`. It has `portal`, and lacks eight entries of the list jsx-a11y uses. */
function isHtmlElement(name: Bytes): boolean {
  return (
    isText(name, "portal") ||
    (containsName(HTML_TAG, name) &&
      !(
        isSame(name, MISSING_UPSTREAM[0]) ||
        isSame(name, MISSING_UPSTREAM[1]) ||
        isSame(name, MISSING_UPSTREAM[2]) ||
        isSame(name, MISSING_UPSTREAM[3]) ||
        isSame(name, MISSING_UPSTREAM[4]) ||
        isSame(name, MISSING_UPSTREAM[5]) ||
        isSame(name, MISSING_UPSTREAM[6]) ||
        isSame(name, MISSING_UPSTREAM[7])
      ))
  );
}

const MISSING_UPSTREAM: Lasting<Bytes[]> = [
  letters("command"),
  letters("element"),
  letters("isindex"),
  letters("listing"),
  letters("multicol"),
  letters("nextid"),
  letters("rbc"),
  letters("search"),
];

/** One element of upstream's `COMPONENT_ATTRIBUTE_MAP.get("rel")`. */
class Element implements Value {
  constructor(
    readonly name: Bytes,
    /** Its bit in `VALID_VALUES`. */
    readonly bit: u8,
  ) {}

  static new(name: Bytes): Element | null {
    let bit: u8;
    if (isText(name, "link")) bit = LINK;
    else if (name.length === 1 && name[0] === ch("a")) bit = A;
    else if (isText(name, "area")) bit = AREA;
    else if (isText(name, "form")) bit = FORM;
    else return null;
    return new Element(name, bit);
  }
}

/** A match of `/\s+/g` or `/\S+/g` in a string's value. */
class Part implements Value {
  constructor(
    readonly value: Bytes,
    /** Its start offset in the string's value. */
    readonly start: usize,
    readonly isSpace: boolean,
  ) {}
}

/**
 * Maps a part of a string's value to the source range that upstream assumes for it, which is as many UTF-16 units
 * after the opening quote as in the VALUE. After a `\n` escape or an `&amp;` that's too far to the left.
 */
class Ranges implements Value {
  constructor(
    public value: Bytes,
    /** The source text after the opening quote. */
    readonly source: Bytes,
    readonly sourceStart: u32,
    /** The last offset requested, and the matching offset in `source`. */
    public valueAt: usize,
    public sourceAt: usize,
  ) {}

  static new(node: Expr, value: Bytes): Ranges {
    const all = node.text();
    const source: Bytes = 1 <= all.length ? cut(all, 1) : NOTHING;
    return new Ranges(value, source, (node.span().start + 1) >>> 0, /* valueAt */ 0, /* sourceAt */ 0);
  }

  /** `at`: an offset in the value, not before the last one requested. */
  offset(this: Pinned<Ranges>, at: usize): u32 {
    const units = wtf8LenUtf16(this.valueAt <= at && at <= this.value.length ? cut(this.value, this.valueAt, at) : NOTHING);
    const rest = this.sourceAt <= this.source.length ? cut(this.source, this.sourceAt) : NOTHING;
    const more = wtf8OffsetOfUtf16Index(rest, units);
    this.sourceAt += more;
    this.valueAt = at;
    return (this.sourceStart + (this.sourceAt >>> 0)) >>> 0;
  }

  spanOf(this: Pinned<Ranges>, part: Part): Span {
    "use inline";
    const start = this.offset(part.start);
    return Span.new(start, this.offset(part.start + part.value.length));
  }
}

function checkAttribute(node: Prop, parentNodeName: Bytes, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
  const key = node.key();
  const name = key !== null ? key.span(cx.base.file) : null;
  if (name === null) return;
  const element = Element.new(parentNodeName);
  if (element === null) {
    const gone = pinned(
      cx
        .report(name, ONLY_MEANINGFUL_FOR)
        .data("attributeName", REL)
        .data("tagNames", TAG_NAMES)
        .suggestWith(SUGGEST_REMOVE_DEFAULT, [ATTRIBUTE_NAME[0]], fixer => pinned(fixerRemove(fixer, node))),
    );
    gone.drop();
    return;
  }
  const value = node.value();
  if (value === null) {
    const gone = pinned(
      cx
        .report(name, EMPTY_IS_MEANINGLESS)
        .data("attributeName", REL)
        .suggestWith(SUGGEST_REMOVE_EMPTY, [ATTRIBUTE_NAME[0]], fixer => pinned(fixerRemove(fixer, node))),
    );
    gone.drop();
    return;
  }
  if (isLiteral(value)) {
    checkLiteralValueNode(value, node, element, cx);
    return;
  }
  // Upstream throws if the value is an element.
  const container = value.jsxContainerSpan();
  if (container !== null && (value.tag() === ExprTag.Object || value.isIdent("undefined"))) {
    const gone = pinned(
      cx
        .report(container, ONLY_STRINGS)
        .data("attributeName", REL)
        .suggestWith(SUGGEST_REMOVE_DEFAULT, [ATTRIBUTE_NAME[0]], fixer => pinned(fixerRemove(fixer, node))),
    );
    gone.drop();
  }
}

/** upstream's `checkLiteralValueNode`. `parentNode`: the attribute. */
function checkLiteralValueNode(node: Expr, parentNode: Prop, element: Element, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
  const nodeString = node.asString();
  const value = nodeString !== null ? nodeString.bytes() : null;
  if (value === null) {
    const gone = pinned(
      cx
        .report(node, ONLY_STRINGS)
        .data("attributeName", REL)
        .suggestWith(SUGGEST_REMOVE_NON_STRING, [ATTRIBUTE_NAME[0]], fixer => pinned(fixerRemove(fixer, parentNode))),
    );
    gone.drop();
    return;
  }
  if (isAllJsWhitespace(value)) {
    // `node.parent`, which for `{""}` is the braces.
    const gone = pinned(
      cx
        .report(node, NO_EMPTY)
        .data("attributeName", REL)
        .suggestWith(SUGGEST_REMOVE_EMPTY, [ATTRIBUTE_NAME[0]], fixer => {
          return pinned(fixerRemove(fixer, node.jsxContainerSpan() ?? parentNode.span()));
        }),
    );
    gone.drop();
    return;
  }
  const ranges = pinned(Ranges.new(node, value));
  let at: usize = 0;
  const next = (): Part | null => {
    const start = at;
    if (!(start <= value.length && start !== value.length)) return null;
    const isSpace = jsWhitespaceLen(cut(value, start)) > 0;
    while (at <= value.length && at !== value.length) {
      const rest = cut(value, at);
      const len = jsWhitespaceLen(rest);
      if (len > 0 !== isSpace) break;
      at += Math.max(len, 1);
    }
    if (!(start <= at && at <= value.length)) return null;
    return new Part(cut(value, start, at), start, isSpace);
  };
  for (;;) {
    const singlePart = next();
    if (singlePart === null) break;
    if (singlePart.isSpace) continue;
    const reportingValue = singlePart.value;
    const allowedTags = reactNoInvalidHtmlAttributeAllowedTags(reportingValue);
    let report: Pinned<Report>;
    if (allowedTags === null) {
      report = pinned(cx.report(node, NEVER_VALID));
    } else if (allowedTags !== null && (allowedTags & element.bit) === 0) {
      report = cx.report(node, NOT_VALID_FOR).data("elementName", element.name);
    } else {
      continue;
    }
    const gone = pinned(
      report
        .data("attributeName", REL)
        .data("reportingValue", reportingValue)
        .suggestWith(
          SUGGEST_REMOVE_INVALID,
          [
            ["attributeName", REL],
            ["reportingValue", reportingValue],
          ],
          fixer => pinned(fixerRemove(fixer, ranges.spanOf(singlePart))),
        ),
    );
    gone.drop();
  }
  // What `/(?=(\b\S+\s*\S+))/g` captures can only be `shortcut`, or start with `shortcut` and whitespace, at the end
  // of a part.
  let at2: usize = 0;
  const next2 = (): Part | null => {
    const start = at2;
    if (!(start <= value.length && start !== value.length)) return null;
    const isSpace = jsWhitespaceLen(cut(value, start)) > 0;
    while (at2 <= value.length && at2 !== value.length) {
      const rest = cut(value, at2);
      const len = jsWhitespaceLen(rest);
      if (len > 0 !== isSpace) break;
      at2 += Math.max(len, 1);
    }
    if (!(start <= at2 && at2 <= value.length)) return null;
    return new Part(cut(value, start, at2), start, isSpace);
  };
  for (let part = next2(); part !== null; part = next2()) {
    if (part.isSpace) continue;
    const before = stripSuffix(part.value, "shortcut");
    if (before === null) continue;
    if (before.length > 0) {
      const it = before[before.length - 1];
      if (isAsciiAlphanumeric(it) || it === ch("_")) continue;
    }
    // The whitespace and the part after it. Trailing whitespace isn't captured.
    const from = part.start + part.value.length;
    const rest = from <= value.length ? cut(value, from) : NOTHING;
    let at: usize = 0;
    const next = (): Part | null => {
      const start = at;
      if (!(start <= rest.length && start !== rest.length)) return null;
      const isSpace = jsWhitespaceLen(cut(rest, start)) > 0;
      while (at <= rest.length && at !== rest.length) {
        const rest2 = cut(rest, at);
        const len = jsWhitespaceLen(rest2);
        if (len > 0 !== isSpace) break;
        at += Math.max(len, 1);
      }
      if (!(start <= at && at <= rest.length)) return null;
      return new Part(cut(rest, start, at), start, isSpace);
    };
    let at2: usize = 0;
    const next3 = (): Part | null => {
      const start = at2;
      if (!(start <= rest.length && start !== rest.length)) return null;
      const isSpace = jsWhitespaceLen(cut(rest, start)) > 0;
      while (at2 <= rest.length && at2 !== rest.length) {
        const rest2 = cut(rest, at2);
        const len = jsWhitespaceLen(rest2);
        if (len > 0 !== isSpace) break;
        at2 += Math.max(len, 1);
      }
      if (!(start <= at2 && at2 <= rest.length)) return null;
      return new Part(cut(rest, start, at2), start, isSpace);
    };
    let found: Part | null = null;
    let count = 0;
    for (let item = next3(); item !== null; item = next3()) {
      if (!(count++ >= 1)) continue;
      found = item;
      break;
    }
    const next4 = found !== null ? found.start + found.value.length : 0;
    const attributes = split(next4 <= rest.length ? cut(rest, 0, next4) : NOTHING, letters(" "));
    const bytes = attributes.next();
    if (bytes !== null && bytes.length !== 0) continue;
    const secondValue = attributes.next();
    let sum: Bytes | null = null;
    for (let next = attributes.iteratorNext(); next !== null; next = attributes.iteratorNext()) sum = next;
    const bytes2 = sum ?? secondValue;
    if (bytes2 !== null && isText(bytes2, "icon")) continue;
    const secondValue2 = secondValue !== null && secondValue.length !== 0 ? secondValue : null;
    const report = pinned(
      cx
        .report(node, secondValue2 !== null ? NOT_PAIRED : NOT_ALONE)
        .data("reportingValue", "shortcut")
        .data("missingValue", "icon"),
    );
    let reportLives = true;
    try {
      if (secondValue2 !== null) {
        reportLives = false;
        report.data("secondValue", secondValue2).drop();
      }
    } finally {
      if (reportLives) report.drop();
    }
  }
  const ranges2 = pinned(Ranges.new(node, value));
  let at3: usize = 0;
  const next3 = (): Part | null => {
    const start = at3;
    if (!(start <= value.length && start !== value.length)) return null;
    const isSpace = jsWhitespaceLen(cut(value, start)) > 0;
    while (at3 <= value.length && at3 !== value.length) {
      const rest = cut(value, at3);
      const len = jsWhitespaceLen(rest);
      if (len > 0 !== isSpace) break;
      at3 += Math.max(len, 1);
    }
    if (!(start <= at3 && at3 <= value.length)) return null;
    return new Part(cut(value, start, at3), start, isSpace);
  };
  for (;;) {
    const whitespacePart = next3();
    if (whitespacePart === null) break;
    if (!whitespacePart.isSpace) continue;
    // A value with a `\n` escape or an `&amp;` is shorter than its source text, so nothing in it is at the closing
    // quote.
    const end = whitespacePart.start + whitespacePart.value.length;
    const isAtAQuote = whitespacePart.start === 0 || end + 2 === node.span().len();
    if (!isAtAQuote && isText(whitespacePart.value, " ")) continue;
    const gone = pinned(
      cx
        .report(node, SPACE_DELIMITED)
        .data("attributeName", REL)
        .suggestWith(SUGGEST_REMOVE_WHITESPACES, [ATTRIBUTE_NAME[0]], fixer =>
          pinned(fixerReplace(fixer, ranges2.spanOf(whitespacePart), isAtAQuote ? "" : " ")),
        ),
    );
    gone.drop();
  }
}

/** upstream's `isValidCreateElement`, its call listener and `checkCreateProps` */
function checkCall(node: Call, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
  const callee = node.callee();
  if (!isMemberCalled(callee, "createElement") || callee.object()?.isIdent("React") !== true) return;
  const elemNameArg = node.args().first(Expr);
  if (!(elemNameArg !== null && isLiteral(elemNameArg))) return;
  // A literal that isn't a string is checked as an element that's none of the four.
  const elemNameArgString = elemNameArg.asString();
  const elementName = elemNameArgString !== null ? elemNameArgString.bytes() : null;
  if (elementName !== null && !isHtmlElement(elementName)) return;
  const args = node.args().get(1, Expr);
  const exprKind = args !== null ? args.kind() : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
  const properties = exprKind.value;
  for (const prop of properties.each(Prop)) {
    const it = prop.key();
    if (it === null) continue;
    const name = nameOfKey(it);
    const key = name !== null && isSame(name, REL) ? it : null;
    if (key === null) continue;
    const element = elementName !== null ? Element.new(elementName) : null;
    if (element === null) {
      cx.report(key.innerSpan(cx.base.file), ONLY_MEANINGFUL_FOR).data("attributeName", REL).data("tagNames", TAG_NAMES).drop();
      continue;
    }
    const kind = prop.kind();
    const propIt = prop.value();
    const expr: [Expr, ExprKind] | null = propIt !== null ? [propIt, propIt.kind()] : null;
    if (kind === PropKind.Method) {
      cx.report(prop, NO_METHOD).data("attributeName", REL).drop();
    } else if (!key.isComputed()) {
      if (kind === PropKind.Init && expr !== null && expr[1].kind === ExprKindTag.Array) {
        const elements = getValueOfExprKind_6(expr[1]);
        // Upstream throws on a hole.
        for (const value of elements.each(Expr)) checkPropValidValue(value, element, cx);
      } else if (kind === PropKind.Init && expr !== null) {
        checkPropValidValue(expr[0], element, cx);
      }
    }
  }
}

function checkPropValidValue(value: Expr, element: Element, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
  if (!isLiteral(value)) return;
  const string2 = value.asString();
  const validTagSet = string2 !== null ? reactNoInvalidHtmlAttributeAllowedTags(string2.bytes()) : null;
  if (validTagSet === null) {
    reportNeverValid(value, cx);
    return;
  }
  if (validTagSet !== null && (validTagSet & element.bit) === 0) {
    cx.report(value, NOT_VALID_FOR)
      .data("attributeName", REL)
      .data("reportingValue", value.text())
      .data("elementName", element.name)
      .drop();
  }
}

function reportNeverValid(value: Expr, cx: Pinned<Cx<NoInvalidHtmlAttribute>>): void {
  "use cold";
  // `String(value.value)`
  const valueValue = getStaticStringValue(value);
  if (valueValue === null) return;
  const reportingValue = cowDeref_U8s(valueValue);
  const data = pinned(cx.report(value, NEVER_VALID).data("attributeName", REL));
  const cow = valueValue;
  const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
    ? { kind: CowKind.Borrowed, value: cow.value }
    : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
  const gone = pinned(
    data.data("reportingValue", cow2).suggestWith(
      SUGGEST_REMOVE_INVALID,
      [
        ["attributeName", REL],
        ["reportingValue", reportingValue],
      ],
      (fixer: File): Pinned<Fix> | null => {
        // `value.raw.replace(value.value, "")`
        const raw = value.text();
        const kind = value.kind();
        const at = indexOf(raw, reportingValue);
        let replaced: Pinned<Buf>;
        if (kind.kind === ExprKindTag.Regex) {
          const it = kind.value;
          const regex: Pinned<Regex> | null = orNull(() => Regex.fromBytes(it.pattern(), it.flags()), ThrownValidatorSyntaxError);
          if (regex === null) return null;
          const regexReplace: Cow<Bytes, Pinned<Buf>> = regex.replace(raw, NOTHING);
          const buf: Pinned<Buf> = regexReplace.kind === CowKind.Borrowed ? Buf.of(regexReplace.value) : regexReplace.value;
          replaced = buf;
        } else if (at !== null) {
          if (at > raw.length) return null;
          const from = at + reportingValue.length;
          if (from > raw.length) return null;
          replaced = concat(cut(raw, 0, at), cut(raw, from));
        } else {
          replaced = Buf.of(raw);
        }
        return fixerReplace<Expr, Pinned<Buf>>(fixer, value, replaced);
      },
    ),
  );
  gone.drop();
}
