"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isSame, isText, startsWithText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { either } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, containsChar, split } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { getIdentifierName } from "../../oxlint/ast-util.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { AttributeValueKind, type StringLiteral, attributeValueAsExpression, attributeValueSpan, getPropValue } from "../jsx.ts";
import {
  componentAttrsContains,
  formComponents as reactFormComponents,
  getComponentAttrsByName,
  isJsx,
  linkComponents as reactLinkComponents,
} from "../react.ts";
import { getFormComponent, getLinkComponent } from "../util-link-components.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const TARGET_BIT: u32 = bitOfName("target");

/** Disallow `target="_blank"` attribute without `rel="noreferrer"` */
export class JsxNoTargetBlank implements Value {
  constructor(
    readonly enforceDynamicLinks: boolean,
    readonly warnOnSpreadAttributes: boolean,
    readonly allowReferrer: boolean,
    readonly links: boolean,
    readonly forms: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-target-blank", Kind.None).withFixable(Fixable.Code).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxNoTargetBlank {
    const options2 = optionsObject(options, 0);
    return new JsxNoTargetBlank(
      /* enforceDynamicLinks */ objectStr(options2, "enforceDynamicLinks") !== "never",
      /* warnOnSpreadAttributes */ objectBoolOr(options2, "warnOnSpreadAttributes", false),
      /* allowReferrer */ objectBoolOr(options2, "allowReferrer", false),
      /* links */ objectBoolOr(options2, "links", true),
      /* forms */ objectBoolOr(options2, "forms", false),
    );
  }

  start(file: File): State | null {
    if ((file.language.isOxlint && !isJsx(file)) || !(this.warnOnSpreadAttributes || mentionsBit(file, TARGET_BIT))) return null;
    return new State(reactLinkComponents(file), reactFormComponents(file));
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoTargetBlank, State>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    if (jsx.attrs().isEmpty(Prop)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const tag = jsx.tag();
    const exprTag = tag !== null ? tag.tag() : null;
    let tagName: Bytes | null;
    if (exprTag !== null && exprTag === ExprTag.This && !isOxlint) {
      // oxlint has no name for `<this>`.
      tagName = letters("this");
    } else {
      const identifierName = getIdentifierName(jsx);
      tagName = identifierName !== null ? identifierName.bytes() : null;
    }
    if (tagName === null) return;
    // Upstream checks a link by its attributes, then a form by its own, and has no `links` option.
    if (!isOxlint) {
      const attributes = getLinkComponent(cx.base.file, tagName);
      if (attributes !== null) this.check(jsx, Component.Link, name => attributes.all().some(other => isSame(other, name)), cx);
      if (this.forms) {
        const attributes = getFormComponent(cx.base.file, tagName);
        if (attributes !== null) this.check(jsx, Component.Form, name => attributes.all().some(other => isSame(other, name)), cx);
      }
      return;
    }
    const linkAttributes = getComponentAttrsByName(cx.state.linkComponents, tagName);
    const formAttributes = getComponentAttrsByName(cx.state.formComponents, tagName);
    const isLink = this.links && (isText(tagName, "a") || linkAttributes !== null);
    const isForm = this.forms && (isText(tagName, "form") || formAttributes !== null);
    if (!isLink && !isForm) return;
    const hasUrl = (name: Bytes): boolean =>
      !isText(name, "target") &&
      (isText(name, "href") ||
        isText(name, "action") ||
        (linkAttributes !== null && componentAttrsContains(linkAttributes, name)) ||
        (formAttributes !== null && componentAttrsContains(formAttributes, name)));
    this.check(jsx, isLink ? Component.Link : Component.Form, hasUrl, cx);
  }

  /** `hasUrl`: returns true if an attribute with that name holds the URL. */
  check(jsx: Jsx, component: Component, hasUrl: (a: Bytes) => boolean, cx: Pinned<Cx<JsxNoTargetBlank, State>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    // Upstream checks a form as if neither option were set.
    const isAsConfigured = isOxlint || component === Component.Link;
    const allowReferrer = this.allowReferrer && isAsConfigured;
    // `toLowerCase`. oxlint only lowercases ASCII.
    const isBlank = (it: Bytes): boolean => {
      if (isOxlint) return eqIgnoreAsciiCase(it, letters("_blank"));
      return isText(cowDeref_U8s(toLowerCase(it)), "_blank");
    };
    const targetBlank = Checked.default();
    const relValid = Checked.default();
    const href = Href.default();
    let targetBlank2 = targetBlank;
    let relValid2 = relValid;
    let href2 = href;
    let target: Prop | null = null;
    let spreadSpan: Span | null = null;
    for (const attribute of jsx.attrs().each(Prop)) {
      if (attribute.kind() === PropKind.Spread) {
        if (this.warnOnSpreadAttributes) {
          spreadSpan = attribute.span();
          if (isAsConfigured) {
            relValid2 = Checked.default();
            href2 = new Href(true, href2.isDynamicLink && !isOxlint);
          }
        }
        continue;
      }
      const key = attribute.key();
      const name2 = key !== null ? key.getName() : null;
      const name = name2 !== null ? name2.bytes() : null;
      if (name === null) continue;
      // A namespaced name is none of these. oxlint skips an attribute without a value.
      if (containsChar(name, ch(":")) || (isOxlint && getPropValue(attribute) === null)) continue;
      const isUrl = hasUrl(name);
      if (isText(name, "target")) {
        targetBlank2 = checkValue(attribute, false, isOxlint, isBlank);
        target = attribute as Prop | null;
      }
      if (isUrl) {
        // For upstream one dynamic link anywhere is enough.
        const isDynamicLink = href2.isDynamicLink && !isOxlint;
        href2 = checkHref(attribute, isOxlint);
        href2 = href2.withIsDynamicLink(either(href2.isDynamicLink, isDynamicLink));
      }
      // For oxlint an attribute is either the URL or `rel`, not both.
      if (isText(name, "rel") && !(isOxlint && isUrl))
        relValid2 = checkValue(attribute, true, isOxlint, it => checkRelVal(it, allowReferrer, isOxlint));
    }
    const isHrefValid = this.enforceDynamicLinks
      ? !(href2.isExternalLink || href2.isDynamicLink)
      : !href2.isExternalLink || (isOxlint && href2.isDynamicLink);
    if (isHrefValid) return;
    if (isOxlint && spreadSpan !== null) {
      if (!relValid2.isMatch) this.report(spreadSpan, EXPLICIT_PROPS_IN_SPREAD_ATTRIBUTES, ADD_NOREFERRER, jsx, component, cx);
      return;
    }
    if (!targetBlank2.isMatch && spreadSpan === null) return;
    const targetTest = targetBlank2.test;
    const relTest = relValid2.test;
    if (targetTest !== null && relTest !== null && target !== null && isSameTest(targetTest, relTest, isOxlint)) {
      // Upstream uses the first branch that's exactly `"_blank"`, case included.
      const exactly = checkValue(target, false, isOxlint, it => isText(it, "_blank"));
      // In that case oxlint ignores `target`, and has a separate message.
      if (isOxlint) {
        if (
          (!targetBlank2.isMatchInConsequent || relValid2.isMatchInConsequent) &&
          (!targetBlank2.isMatchInAlternate || relValid2.isMatchInAlternate)
        )
          return;
      } else if (!isOxlint && exactly.isMatchInConsequent) {
        if (relValid2.isMatchInConsequent) return;
      } else if (exactly.isMatchInAlternate && relValid2.isMatchInAlternate) return;
    } else if (relValid2.isMatch) return;
    let message: Message;
    let oxlintMessage: Message;
    let help: Message;
    if (this.allowReferrer) {
      message = NO_TARGET_BLANK_WITHOUT_NOOPENER;
      oxlintMessage = TARGET_BLANK_WITHOUT_NOOPENER;
      help = ADD_NOREFERRER_OR_NOOPENER;
    } else {
      message = NO_TARGET_BLANK_WITHOUT_NOREFERRER;
      oxlintMessage = TARGET_BLANK_WITHOUT_NOREFERRER;
      help = ADD_NOREFERRER;
    }
    // oxlint reports `target`'s value.
    const value = target !== null ? getPropValue(target) : null;
    if (value !== null && isOxlint) {
      this.report(attributeValueSpan(value), oxlintMessage, help, jsx, component, cx);
      return;
    }
    this.report(jsx.openingSpan(), isOxlint ? oxlintMessage : message, help, jsx, component, cx);
  }

  report(span: Span, message: Message, help: Message, jsx: Jsx, component: Component, cx: Pinned<Cx<JsxNoTargetBlank, State>>): void {
    const report = pinned(cx.report(span, message));
    let reportLives = true;
    try {
      if (component === Component.Link) {
        // oxlint suggests what upstream fixes.
        if (cx.base.file.language.isOxlint) {
          reportLives = false;
          report.suggest(help, fixer => this.addSecureRel(jsx, fixer)).drop();
        } else {
          reportLives = false;
          report.fix(fixer => this.addSecureRel(jsx, fixer)).drop();
        }
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  addSecureRel(jsx: Jsx, fixer: File): Pinned<Fix> | null {
    const isOxlint = fixer.language.isOxlint;
    // The last of each, except that upstream uses the first `rel`.
    let targetIndex: usize | null = null;
    let spreadIndex: usize | null = null;
    let relAttribute: Prop | null = null;
    let count = 0;
    for (const attribute of jsx.attrs().each(Prop)) {
      const i = count++;
      if (attribute.kind() === PropKind.Spread) {
        spreadIndex = i as usize | null;
      } else if (attribute.key()?.is("target") === true) {
        targetIndex = i as usize | null;
      } else if (attribute.key()?.is("rel") === true && (isOxlint || relAttribute === null)) relAttribute = attribute as Prop | null;
    }
    if (spreadIndex !== null) {
      if (relAttribute === null) return null;
      if (targetIndex === null || targetIndex < spreadIndex) return null;
    }
    const relValue = this.allowReferrer ? "noopener" : "noreferrer";
    if (relAttribute === null) {
      const at = jsx.attrs().last(Prop);
      if (at === null) return null;
      return fixerInsertAfter(fixer, at, ` rel="${relValue}"`);
    }
    const propValue = getPropValue(relAttribute);
    if (propValue === null) {
      return fixerInsertAfter(fixer, relAttribute, `="${relValue}"`);
    }
    if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
      const literal = propValue.value;
      const span = literal.span;
      const string_ = relAttribute.value();
      if (string_ === null) return null;
      return fixerReplace<Span, Pinned<Buf>>(fixer, span, appendNoreferrer(string_, isOxlint));
    }
    if (
      propValue !== null &&
      propValue.kind === AttributeValueKind.ExpressionContainer &&
      !(isOxlint && propValue.value.isParenthesized())
    ) {
      const e = propValue.value;
      // oxlint ignores anything parenthesized.
      switch (e.tag()) {
        case ExprTag.String:
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, appendNoreferrer(e, isOxlint));
        case ExprTag.True:
        case ExprTag.False:
        case ExprTag.Null:
        case ExprTag.Number:
        case ExprTag.BigInt:
        case ExprTag.Regex: {
          const at = e.jsxContainerSpan();
          if (at === null) return null;
          return pinned(fixerReplace(fixer, at, '"noreferrer"'));
        }
        default:
          return null;
      }
    } else {
      return null;
    }
  }
}

const NO_TARGET_BLANK_WITHOUT_NOREFERRER: Message = Message.new(
  "noTargetBlankWithoutNoreferrer",
  'Using target="_blank" without rel="noreferrer" (which implies rel="noopener") is a security risk in older browsers: see https://mathiasbynens.github.io/rel-noopener/#recommendations',
);

const NO_TARGET_BLANK_WITHOUT_NOOPENER: Message = Message.new(
  "noTargetBlankWithoutNoopener",
  'Using target="_blank" without rel="noreferrer" or rel="noopener" (the former implies the latter and is preferred due to wider support) is a security risk: see https://mathiasbynens.github.io/rel-noopener/#recommendations',
);

const TARGET_BLANK_WITHOUT_NOREFERRER: Message = Message.new(
  "",
  "Using target=`_blank` without rel=`noreferrer` (which implies rel=`noopener`) is a security risk in older browsers: see https://mathiasbynens.github.io/rel-noopener/#recommendations",
);

const TARGET_BLANK_WITHOUT_NOOPENER: Message = Message.new(
  "",
  "Using target=`_blank` without rel=`noreferrer` or rel=`noopener` (the former implies the latter and is preferred due to wider support) is a security risk: see https://mathiasbynens.github.io/rel-noopener/#recommendations",
);

const EXPLICIT_PROPS_IN_SPREAD_ATTRIBUTES: Message = Message.new(
  "",
  "all spread attributes are treated as if they contain an unsafe combination of props, unless specifically overridden by props after the last spread attribute prop.",
);

const ADD_NOREFERRER: Message = Message.new("", "add rel=`noreferrer` to the element");

const ADD_NOREFERRER_OR_NOOPENER: Message = Message.new("", "add rel=`noreferrer` or rel=`noopener` to the element");

/** `settings.react.linkComponents` and `formComponents`, which is where oxlint reads them from. */
export class State implements Value {
  constructor(
    readonly linkComponents: Lasting<Json[]>,
    readonly formComponents: Lasting<Json[]>,
  ) {}
}

/** Facts about the value of `target` or `rel`. */
class Checked implements Value {
  constructor(
    /** For `target`, true if it can be `_blank`. For `rel`, true if it's always safe. */
    readonly isMatch: boolean,
    /** The parts of `test ? consequent : alternate`. */
    readonly test: Expr | null,
    readonly isMatchInConsequent: boolean,
    readonly isMatchInAlternate: boolean,
  ) {}

  static default(): Checked {
    return new Checked(/* isMatch */ false, /* test */ null, /* isMatchInConsequent */ false, /* isMatchInAlternate */ false);
  }
}

/** Facts about the attribute that holds the URL. */
class Href implements Value {
  constructor(
    readonly isExternalLink: boolean,
    readonly isDynamicLink: boolean,
  ) {}

  withIsDynamicLink(value: boolean): Href {
    "use inline";
    return new Href(this.isExternalLink, value);
  }

  withIsExternalLink(value: boolean): Href {
    "use inline";
    return new Href(value, this.isDynamicLink);
  }

  static default(): Href {
    return new Href(false, false);
  }
}

/** The kind of component an element is checked as. */
const enum Component {
  Link,
  Form,
}

/** `string`: a string literal. oxlint keeps its quotes and its raw content. */
function appendNoreferrer(string_: Expr, isOxlint: boolean): Buf {
  const raw = string_.text();
  const value = string_.asString();
  let quote: Bytes;
  let content: Bytes;
  if (value !== null && !isOxlint) {
    quote = letters('"');
    content = value.bytes();
  } else {
    const to = Math.max(raw.length - 1, 0);
    quote = 1 <= raw.length ? cut(raw, 0, 1) : NOTHING;
    content = 1 <= to && to <= raw.length ? cut(raw, 1, to) : NOTHING;
  }
  const iterator = split(content, letters("noreferrer"));
  const parts = pinned(new Vec<Bytes>(64));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length === 0) continue;
    parts.push(next);
  }
  parts.push(letters("noreferrer"));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch(" "));
    isFirst = false;
    buf.add(part);
  }
  return concat(quote, buf.bytes(), quote);
}

/**
 * True if `target` and `rel` depend on the same condition. For upstream that means both tests are variables with the
 * same name, or neither is a variable.
 */
function isSameTest(targetTest: Expr, relTest: Expr, isOxlint: boolean): boolean {
  if (!isOxlint) {
    const ident = targetTest.asIdent();
    const relTestIdent = relTest.asIdent();
    return ident === null || relTestIdent === null ? ident === null && relTestIdent === null : ident.eq2(relTestIdent);
  }
  return !targetTest.isParenthesized() && !relTest.isParenthesized() && isSameExpression(targetTest, relTest);
}

/**
 * Calls `visit` with the `a`, `b` and `c` of `x ? a : y ? b : c`, in this order, without looking inside parentheses.
 * For upstream it only visits `expr` itself.
 */
function forEachBranch(expr: Expr, isOxlint: boolean, visit: (a: Expr) => void): void {
  const pending = pinned(new Vec<Expr>(64));
  pending.push(expr);
  while (pending.length > 0) {
    const expr = pending.pop();
    const kind = expr.kind();
    if (kind.kind === ExprKindTag.Cond && isOxlint && !expr.isParenthesized()) {
      const { yes, no } = kind;
      pending.pushAll(no, yes);
    } else {
      visit(expr);
    }
  }
}

/** Returns the value if it's a string. For oxlint the string can't be parenthesized. */
function stringLiteral(expr: Expr, isOxlint: boolean): Bytes | null {
  "use inline";
  const exprString = expr.asString();
  const name = exprString !== null && !(isOxlint && expr.isParenthesized()) ? exprString : null;
  return name !== null ? name.bytes() : null;
}

/** Returns the `b` in `a="b"`. oxlint keeps `&amp;` as written. */
function valueOf(attribute: Prop, literal: StringLiteral, isOxlint: boolean): Bytes {
  const expr = attribute.value();
  const name = expr !== null ? expr.asString() : null;
  return name !== null && !isOxlint ? name.bytes() : literal.value;
}

/**
 * `checkTarget` and `check_rel`; upstream's `attributeValuePossiblyBlank` and `getStringFromValue`. `isRel`:
 * `predicate` has to be true for all the strings the value can be, not just one.
 */
function checkValue(attribute: Prop, isRel: boolean, isOxlint: boolean, predicate: (a: Bytes) => boolean): Checked {
  const value = getPropValue(attribute);
  if (value === null) return Checked.default();
  if (value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    const isMatch = predicate(valueOf(attribute, literal, isOxlint));
    return new Checked(isMatch, /* test */ null, /* isMatchInConsequent */ false, /* isMatchInAlternate */ false);
  }
  const expr = attributeValueAsExpression(value);
  if (expr === null) return Checked.default();
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Cond) {
    const { test, yes, no } = kind;
    if (!(isOxlint && expr.isParenthesized())) {
      let all: boolean = true;
      let any_: boolean = false;
      forEachBranch(yes, isOxlint, branch => {
        const literal = stringLiteral(branch, isOxlint);
        const branchMatches = literal !== null && predicate(literal);
        all = all && branchMatches;
        any_ = any_ || branchMatches;
      });
      const isMatchInConsequent = isRel ? all : any_;
      let holds: boolean = true;
      let any2: boolean = false;
      forEachBranch(no, isOxlint, branch => {
        const literal = stringLiteral(branch, isOxlint);
        const branchMatches = literal !== null && predicate(literal);
        holds = holds && branchMatches;
        any2 = any2 || branchMatches;
      });
      const isMatchInAlternate = isRel ? holds : any2;
      const isMatch = isRel ? isMatchInConsequent && isMatchInAlternate : isMatchInConsequent || isMatchInAlternate;
      return new Checked(isMatch, test, isMatchInConsequent, isMatchInAlternate);
    }
  }
  if (kind.kind === ExprKindTag.Template) {
    const template = kind.value;
    if (isRel && !isOxlint) {
      // Upstream only reads a template up to its first substitution.
      const cooked = template.cooked(0);
      const isMatch = cooked !== null && predicate(cooked.bytes());
      return new Checked(isMatch, /* test */ null, /* isMatchInConsequent */ false, /* isMatchInAlternate */ false);
    }
  }
  let all: boolean = true;
  let any_: boolean = false;
  forEachBranch(expr, isOxlint, branch => {
    const literal = stringLiteral(branch, isOxlint);
    const branchMatches = literal !== null && predicate(literal);
    all = all && branchMatches;
    any_ = any_ || branchMatches;
  });
  return new Checked(/* isMatch */ isRel ? all : any_, /* test */ null, /* isMatchInConsequent */ false, /* isMatchInAlternate */ false);
}

/** Upstream's regex is `/^(?:\w+:|\/\/)/`. */
function checkIsExternalLink(link: Bytes, isOxlint: boolean): boolean {
  if (isOxlint) return contains(link, letters("//"));
  let count = 0;
  for (const item of link) {
    if (!(isAsciiAlphanumeric(item) || item === 95)) break;
    count++;
  }
  return startsWithText(link, "//") || (count > 0 && count < link.length && link[count] === ch(":"));
}

function checkHref(attribute: Prop, isOxlint: boolean): Href {
  let href = Href.default();
  const value = getPropValue(attribute);
  if (value !== null && value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    const next = checkIsExternalLink(valueOf(attribute, literal, isOxlint), isOxlint);
    href = href.withIsExternalLink(next);
  } else if (value !== null && value.kind === AttributeValueKind.ExpressionContainer && !isOxlint) {
    // For upstream anything in braces is dynamic.
    href = href.withIsDynamicLink(true);
  } else {
    const expr = value !== null ? attributeValueAsExpression(value) : null;
    if (expr !== null) {
      // The last string counts.
      forEachBranch(expr, isOxlint, branch => {
        const link = stringLiteral(branch, isOxlint);
        if (link !== null) {
          const next = checkIsExternalLink(link, isOxlint);
          href = href.withIsExternalLink(next);
          return;
        }
        const more = branch.tag() === ExprTag.Ident && !branch.isParenthesized();
        href = href.withIsDynamicLink(either(href.isDynamicLink, more));
      });
    }
  }
  return href;
}

/** With `allowReferrer` oxlint's comparison is case-sensitive. */
function checkRelVal(value: Bytes, allowReferrer: boolean, isOxlint: boolean): boolean {
  const cow: Cow<Bytes, Pinned<Buf>> = isOxlint && allowReferrer ? { kind: CowKind.Borrowed, value } : toLowerCase(value);
  const iterator = split(cowDeref_U8s(cow), letters(" "));
  let found: boolean = false;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    if (isText(it, "noreferrer") || (allowReferrer && isText(it, "noopener"))) {
      found = true;
      break;
    }
  }
  return found;
}
