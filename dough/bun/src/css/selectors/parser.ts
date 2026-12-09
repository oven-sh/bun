"use on demand";
"use among threads";
import { bytesOf32, listed, oneByte } from "../../../rust/buf.ts";
import { type Bytes, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { copyLowercase } from "../../bun-alloc/index.ts";
import { arenaPtrGlobal, newArenaPtr } from "../../bun-alloc/stack-fallback.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { immutableStartsWith, indexOfAny, startsWithChar } from "../../bun-core/string/immutable.ts";
import { smallListAppend, smallListDefault, smallListInitCapacity, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import {
  CSS_REF_TAG_CLASS,
  CSS_REF_TAG_ID,
  type CssRefTag,
  CssTokenKind,
  DELIMITERS_COMMA,
  PARSER_FLAGS_DEEP_SELECTOR_COMBINATOR,
  PARSER_OPTS_GLOBAL_SCOPE,
  type Parser,
  type ParserOptions,
  type SourceLocation,
  type Token,
  parseNth,
  parserOptsCssModules,
  parserOptsLocalScope,
} from "../css-parser.ts";
import {
  BasicParseErrorKindTag,
  type ParserError,
  ParserErrorKindTag,
  ParserErrorTag,
  type SelectorError,
  SelectorErrorKind,
  ThrownParseErrorParserError,
  parserErrorIntoParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import {
  boxEql,
  boxHash,
  directionEql,
  genericsEqlCssEql_U8s,
  genericsHash_U8s,
  identHash as genericsIdentHash,
  u8sEql,
  vecEql,
  vecHash,
  vendorPrefixEql,
  vendorPrefixHash,
  webKitScrollbarPseudoElementEql as genericsWebKitScrollbarPseudoElementEql,
} from "../generics.ts";
import {
  SelectorBuilder,
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_NONE,
  VENDOR_PREFIX_O,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
} from "../index.ts";
import { Feature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { TokenList, type TokenOrValue } from "../properties/custom.ts";
import { type Direction, directionHash, directionParse } from "../properties/text.ts";
import type { Targets } from "../targets.ts";
import { cssStringFnsToCss } from "../values/css-string.ts";
import {
  type IdentOrRef,
  IdentOrRefKind,
  customIdentEql,
  customIdentHash,
  customIdentParse,
  customIdentToCss,
  identEql,
  identHash as identIdentHash,
  identOrRefEql,
  identOrRefHash,
  identParse,
  identToCss,
  isReservedCustomIdent,
} from "../values/ident.ts";
import { allocSliceFillCopy_U8 } from "../../model/alloc/mimalloc-arena.ts";
import type { Wyhash } from "../../wyhash/index.ts";

const SELECTOR_WHITESPACE_TABLE: Bytes = listed([ch(" "), 9, 10, 13, 12]);

function cloneGenericComponent(genericComponent: GenericComponent): GenericComponent {
  switch (genericComponent.kind) {
    case GenericComponentKind.Combinator:
      return { kind: GenericComponentKind.Combinator, value: genericComponent.value };
    case GenericComponentKind.ExplicitAnyNamespace:
      return { kind: GenericComponentKind.ExplicitAnyNamespace };
    case GenericComponentKind.ExplicitNoNamespace:
      return { kind: GenericComponentKind.ExplicitNoNamespace };
    case GenericComponentKind.DefaultNamespace:
      return { kind: GenericComponentKind.DefaultNamespace, value: genericComponent.value };
    case GenericComponentKind.Namespace:
      return { kind: GenericComponentKind.Namespace, prefix: genericComponent.prefix, url: genericComponent.url };
    case GenericComponentKind.ExplicitUniversalType:
      return { kind: GenericComponentKind.ExplicitUniversalType };
    case GenericComponentKind.LocalName:
      return { kind: GenericComponentKind.LocalName, value: genericComponent.value };
    case GenericComponentKind.Id:
      return { kind: GenericComponentKind.Id, value: genericComponent.value };
    case GenericComponentKind.Class:
      return { kind: GenericComponentKind.Class, value: genericComponent.value };
    case GenericComponentKind.AttributeInNoNamespaceExists:
      return {
        kind: GenericComponentKind.AttributeInNoNamespaceExists,
        localName: genericComponent.localName,
        localNameLower: genericComponent.localNameLower,
      };
    case GenericComponentKind.AttributeInNoNamespace:
      return {
        kind: GenericComponentKind.AttributeInNoNamespace,
        localName: genericComponent.localName,
        operator: genericComponent.operator,
        value: genericComponent.value,
        caseSensitivity: genericComponent.caseSensitivity,
        neverMatches: genericComponent.neverMatches,
      };
    case GenericComponentKind.AttributeOther:
      return { kind: GenericComponentKind.AttributeOther, value: pinned(genericComponent.value.clone()) };
    case GenericComponentKind.Negation:
      return { kind: GenericComponentKind.Negation, value: genericComponent.value.map(x => pinned(x.clone())) };
    case GenericComponentKind.Root:
      return { kind: GenericComponentKind.Root };
    case GenericComponentKind.Empty:
      return { kind: GenericComponentKind.Empty };
    case GenericComponentKind.Scope:
      return { kind: GenericComponentKind.Scope };
    case GenericComponentKind.Nth:
      return { kind: GenericComponentKind.Nth, value: genericComponent.value };
    case GenericComponentKind.NthOf:
      return { kind: GenericComponentKind.NthOf, value: genericComponent.value.clone() };
    case GenericComponentKind.NonTsPseudoClass:
      return { kind: GenericComponentKind.NonTsPseudoClass, value: clonePseudoClass(genericComponent.value) };
    case GenericComponentKind.Slotted:
      return { kind: GenericComponentKind.Slotted, value: pinned(genericComponent.value.clone()) };
    case GenericComponentKind.Part:
      return { kind: GenericComponentKind.Part, value: genericComponent.value.slice() };
    case GenericComponentKind.Host: {
      const genericSelector = genericComponent.value;
      return { kind: GenericComponentKind.Host, value: genericSelector !== null ? pinned(genericSelector.clone()) : null };
    }
    case GenericComponentKind.Where:
      return { kind: GenericComponentKind.Where, value: genericComponent.value.map(x => pinned(x.clone())) };
    case GenericComponentKind.Is:
      return { kind: GenericComponentKind.Is, value: genericComponent.value.map(x => pinned(x.clone())) };
    case GenericComponentKind.Any:
      return {
        kind: GenericComponentKind.Any,
        vendorPrefix: genericComponent.vendorPrefix,
        selectors: genericComponent.selectors.map(x => pinned(x.clone())),
      };
    case GenericComponentKind.Has:
      return { kind: GenericComponentKind.Has, value: genericComponent.value.map(x => pinned(x.clone())) };
    case GenericComponentKind.PseudoElement:
      return { kind: GenericComponentKind.PseudoElement, value: clonePseudoElement(genericComponent.value) };
    case GenericComponentKind.Nesting:
      return { kind: GenericComponentKind.Nesting };
  }
}

function clonePseudoClass(pseudoClass: PseudoClass): PseudoClass {
  switch (pseudoClass.kind) {
    case PseudoClassKind.Lang:
      return { kind: PseudoClassKind.Lang, languages: pinned(pseudoClass.languages.clone()) };
    case PseudoClassKind.Dir:
      return { kind: PseudoClassKind.Dir, direction: pseudoClass.direction };
    case PseudoClassKind.Hover:
      return { kind: PseudoClassKind.Hover };
    case PseudoClassKind.Active:
      return { kind: PseudoClassKind.Active };
    case PseudoClassKind.Focus:
      return { kind: PseudoClassKind.Focus };
    case PseudoClassKind.FocusVisible:
      return { kind: PseudoClassKind.FocusVisible };
    case PseudoClassKind.FocusWithin:
      return { kind: PseudoClassKind.FocusWithin };
    case PseudoClassKind.Current:
      return { kind: PseudoClassKind.Current };
    case PseudoClassKind.Past:
      return { kind: PseudoClassKind.Past };
    case PseudoClassKind.Future:
      return { kind: PseudoClassKind.Future };
    case PseudoClassKind.Playing:
      return { kind: PseudoClassKind.Playing };
    case PseudoClassKind.Paused:
      return { kind: PseudoClassKind.Paused };
    case PseudoClassKind.Seeking:
      return { kind: PseudoClassKind.Seeking };
    case PseudoClassKind.Buffering:
      return { kind: PseudoClassKind.Buffering };
    case PseudoClassKind.Stalled:
      return { kind: PseudoClassKind.Stalled };
    case PseudoClassKind.Muted:
      return { kind: PseudoClassKind.Muted };
    case PseudoClassKind.VolumeLocked:
      return { kind: PseudoClassKind.VolumeLocked };
    case PseudoClassKind.Fullscreen:
      return { kind: PseudoClassKind.Fullscreen, value: pseudoClass.value };
    case PseudoClassKind.Open:
      return { kind: PseudoClassKind.Open };
    case PseudoClassKind.Closed:
      return { kind: PseudoClassKind.Closed };
    case PseudoClassKind.Modal:
      return { kind: PseudoClassKind.Modal };
    case PseudoClassKind.PictureInPicture:
      return { kind: PseudoClassKind.PictureInPicture };
    case PseudoClassKind.PopoverOpen:
      return { kind: PseudoClassKind.PopoverOpen };
    case PseudoClassKind.Defined:
      return { kind: PseudoClassKind.Defined };
    case PseudoClassKind.AnyLink:
      return { kind: PseudoClassKind.AnyLink, value: pseudoClass.value };
    case PseudoClassKind.Link:
      return { kind: PseudoClassKind.Link };
    case PseudoClassKind.LocalLink:
      return { kind: PseudoClassKind.LocalLink };
    case PseudoClassKind.Target:
      return { kind: PseudoClassKind.Target };
    case PseudoClassKind.TargetWithin:
      return { kind: PseudoClassKind.TargetWithin };
    case PseudoClassKind.Visited:
      return { kind: PseudoClassKind.Visited };
    case PseudoClassKind.Enabled:
      return { kind: PseudoClassKind.Enabled };
    case PseudoClassKind.Disabled:
      return { kind: PseudoClassKind.Disabled };
    case PseudoClassKind.ReadOnly:
      return { kind: PseudoClassKind.ReadOnly, value: pseudoClass.value };
    case PseudoClassKind.ReadWrite:
      return { kind: PseudoClassKind.ReadWrite, value: pseudoClass.value };
    case PseudoClassKind.PlaceholderShown:
      return { kind: PseudoClassKind.PlaceholderShown, value: pseudoClass.value };
    case PseudoClassKind.Default:
      return { kind: PseudoClassKind.Default };
    case PseudoClassKind.Checked:
      return { kind: PseudoClassKind.Checked };
    case PseudoClassKind.Indeterminate:
      return { kind: PseudoClassKind.Indeterminate };
    case PseudoClassKind.Blank:
      return { kind: PseudoClassKind.Blank };
    case PseudoClassKind.Valid:
      return { kind: PseudoClassKind.Valid };
    case PseudoClassKind.Invalid:
      return { kind: PseudoClassKind.Invalid };
    case PseudoClassKind.InRange:
      return { kind: PseudoClassKind.InRange };
    case PseudoClassKind.OutOfRange:
      return { kind: PseudoClassKind.OutOfRange };
    case PseudoClassKind.Required:
      return { kind: PseudoClassKind.Required };
    case PseudoClassKind.Optional:
      return { kind: PseudoClassKind.Optional };
    case PseudoClassKind.UserValid:
      return { kind: PseudoClassKind.UserValid };
    case PseudoClassKind.UserInvalid:
      return { kind: PseudoClassKind.UserInvalid };
    case PseudoClassKind.Autofill:
      return { kind: PseudoClassKind.Autofill, value: pseudoClass.value };
    case PseudoClassKind.Local:
      return { kind: PseudoClassKind.Local, selector: pinned(pseudoClass.selector.clone()) };
    case PseudoClassKind.Global:
      return { kind: PseudoClassKind.Global, selector: pinned(pseudoClass.selector.clone()) };
    case PseudoClassKind.WebkitScrollbar:
      return { kind: PseudoClassKind.WebkitScrollbar, value: pseudoClass.value };
    case PseudoClassKind.WindowInactive:
      return { kind: PseudoClassKind.WindowInactive };
    case PseudoClassKind.Custom:
      return { kind: PseudoClassKind.Custom, name: pseudoClass.name };
    case PseudoClassKind.CustomFunction:
      return { kind: PseudoClassKind.CustomFunction, name: pseudoClass.name, arguments_: pinned(pseudoClass.arguments_.clone()) };
  }
}

function clonePseudoElement(pseudoElement: PseudoElement): PseudoElement {
  switch (pseudoElement.kind) {
    case PseudoElementTag.After:
      return { kind: PseudoElementTag.After };
    case PseudoElementTag.Before:
      return { kind: PseudoElementTag.Before };
    case PseudoElementTag.FirstLine:
      return { kind: PseudoElementTag.FirstLine };
    case PseudoElementTag.FirstLetter:
      return { kind: PseudoElementTag.FirstLetter };
    case PseudoElementTag.Selection:
      return { kind: PseudoElementTag.Selection, value: pseudoElement.value };
    case PseudoElementTag.Placeholder:
      return { kind: PseudoElementTag.Placeholder, value: pseudoElement.value };
    case PseudoElementTag.Marker:
      return { kind: PseudoElementTag.Marker };
    case PseudoElementTag.Backdrop:
      return { kind: PseudoElementTag.Backdrop, value: pseudoElement.value };
    case PseudoElementTag.FileSelectorButton:
      return { kind: PseudoElementTag.FileSelectorButton, value: pseudoElement.value };
    case PseudoElementTag.WebkitScrollbar:
      return { kind: PseudoElementTag.WebkitScrollbar, value: pseudoElement.value };
    case PseudoElementTag.Cue:
      return { kind: PseudoElementTag.Cue };
    case PseudoElementTag.CueRegion:
      return { kind: PseudoElementTag.CueRegion };
    case PseudoElementTag.CueFunction:
      return { kind: PseudoElementTag.CueFunction, selector: pinned(pseudoElement.selector.clone()) };
    case PseudoElementTag.CueRegionFunction:
      return { kind: PseudoElementTag.CueRegionFunction, selector: pinned(pseudoElement.selector.clone()) };
    case PseudoElementTag.ViewTransition:
      return { kind: PseudoElementTag.ViewTransition };
    case PseudoElementTag.ViewTransitionGroup:
      return { kind: PseudoElementTag.ViewTransitionGroup, part: pseudoElement.part.clone() };
    case PseudoElementTag.ViewTransitionImagePair:
      return { kind: PseudoElementTag.ViewTransitionImagePair, part: pseudoElement.part.clone() };
    case PseudoElementTag.ViewTransitionOld:
      return { kind: PseudoElementTag.ViewTransitionOld, part: pseudoElement.part.clone() };
    case PseudoElementTag.ViewTransitionNew:
      return { kind: PseudoElementTag.ViewTransitionNew, part: pseudoElement.part.clone() };
    case PseudoElementTag.ViewTransitionGroupChildren:
      return { kind: PseudoElementTag.ViewTransitionGroupChildren, part: pseudoElement.part.clone() };
    case PseudoElementTag.DetailsContent:
      return { kind: PseudoElementTag.DetailsContent };
    case PseudoElementTag.PickerIcon:
      return { kind: PseudoElementTag.PickerIcon };
    case PseudoElementTag.Checkmark:
      return { kind: PseudoElementTag.Checkmark };
    case PseudoElementTag.PickerFunction:
      return { kind: PseudoElementTag.PickerFunction, identifier: pseudoElement.identifier };
    case PseudoElementTag.Custom:
      return { kind: PseudoElementTag.Custom, name: pseudoElement.name };
    case PseudoElementTag.CustomFunction:
      return { kind: PseudoElementTag.CustomFunction, name: pseudoElement.name, arguments_: pinned(pseudoElement.arguments_.clone()) };
  }
}

function equalsParsedAttrSelectorOperation(
  parsedAttrSelectorOperation: ParsedAttrSelectorOperation,
  parsedAttrSelectorOperation2: ParsedAttrSelectorOperation,
): boolean {
  switch (parsedAttrSelectorOperation.kind) {
    case ParsedAttrSelectorOperationKind.Exists:
      return parsedAttrSelectorOperation2.kind === ParsedAttrSelectorOperationKind.Exists;
    case ParsedAttrSelectorOperationKind.WithValue:
      return (
        parsedAttrSelectorOperation2.kind === ParsedAttrSelectorOperationKind.WithValue &&
        parsedAttrSelectorOperation.operator === parsedAttrSelectorOperation2.operator &&
        parsedAttrSelectorOperation.caseSensitivity === parsedAttrSelectorOperation2.caseSensitivity &&
        isSame(parsedAttrSelectorOperation.expectedValue, parsedAttrSelectorOperation2.expectedValue)
      );
  }
}

export type SelectorFlags = u8;

type SelectorParsingState = u16;

/** Allocate an ASCII-lowercased copy of `name` in the parse-session bump arena. */
function arenaLowercase(name: Bytes): Bytes {
  "use inline";
  const buf = allocSliceFillCopy_U8(name.length, 0);
  copyLowercase(name, buf);
  return buf;
}

function eqlSelectorSlice(a: Lasting<Pinned<GenericSelector>[]>, b: Lasting<Pinned<GenericSelector>[]>): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  const count = Math.min(a.length, b.length);
  return allFrom(0, count, i => a[i].eql(b[i]));
}

function hashSelectorSlice(s: Lasting<Pinned<GenericSelector>[]>, hasher: Pinned<Wyhash>): void {
  "use inline";
  for (const sel of s) sel.hash(hasher);
}

function deepCloneSelectorSlice(s: Lasting<Pinned<GenericSelector>[]>): Lasting<Pinned<GenericSelector>[]> {
  "use inline";
  const all = pinned(new Vec<Pinned<GenericSelector>>());
  all.reserve(s.length);
  for (const item of s) all.push(item.deepClone());
  return all.all();
}

/** The definition of whitespace per CSS Selectors Level 3 § 4. */
const SELECTOR_WHITESPACE: Bytes = SELECTOR_WHITESPACE_TABLE;

class NamespaceUrl implements Value {
  constructor(
    readonly prefix: Bytes,
    readonly url: Bytes,
  ) {}

  eql(rhs: NamespaceUrl): boolean {
    "use inline";
    // `BunSelectorImpl` fixes `NamespacePrefix = Ident`, `NamespaceUrl = &[u8]`.
    return genericsEqlCssEql_U8s(this.prefix, rhs.prefix) && isSame(this.url, rhs.url);
  }

  deepClone(): NamespaceUrl {
    return new NamespaceUrl(this.prefix, this.url);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    identIdentHash(this.prefix, hasher);
    hasher.update(this.url);
  }
}

function htmlcaseinsensitiveattributesContains(key: Bytes): boolean {
  switch (key.length) {
    case 3:
      if (isText(key, "dir")) return true;
      if (isText(key, "rel")) return true;
      if (isText(key, "rev")) return true;
      return false;
    case 4:
      if (isText(key, "axis")) return true;
      if (isText(key, "face")) return true;
      if (isText(key, "lang")) return true;
      if (isText(key, "link")) return true;
      if (isText(key, "text")) return true;
      if (isText(key, "type")) return true;
      return false;
    case 5:
      if (isText(key, "align")) return true;
      if (isText(key, "alink")) return true;
      if (isText(key, "clear")) return true;
      if (isText(key, "color")) return true;
      if (isText(key, "defer")) return true;
      if (isText(key, "frame")) return true;
      if (isText(key, "media")) return true;
      if (isText(key, "rules")) return true;
      if (isText(key, "scope")) return true;
      if (isText(key, "shape")) return true;
      if (isText(key, "vlink")) return true;
      return false;
    case 6:
      if (isText(key, "accept")) return true;
      if (isText(key, "method")) return true;
      if (isText(key, "nohref")) return true;
      if (isText(key, "nowrap")) return true;
      if (isText(key, "target")) return true;
      if (isText(key, "valign")) return true;
      return false;
    case 7:
      if (isText(key, "bgcolor")) return true;
      if (isText(key, "charset")) return true;
      if (isText(key, "checked")) return true;
      if (isText(key, "compact")) return true;
      if (isText(key, "declare")) return true;
      if (isText(key, "enctype")) return true;
      if (isText(key, "noshade")) return true;
      return false;
    case 8:
      if (isText(key, "codetype")) return true;
      if (isText(key, "disabled")) return true;
      if (isText(key, "hreflang")) return true;
      if (isText(key, "language")) return true;
      if (isText(key, "multiple")) return true;
      if (isText(key, "noresize")) return true;
      if (isText(key, "readonly")) return true;
      if (isText(key, "selected")) return true;
      return false;
    case 9:
      if (isText(key, "direction")) return true;
      if (isText(key, "scrolling")) return true;
      if (isText(key, "valuetype")) return true;
      return false;
    case 10:
      if (isText(key, "http_equiv")) return true;
      return false;
    case 14:
      if (isText(key, "accept_charset")) return true;
      return false;
    default:
      return false;
  }
}

class AttrSelectorWithOptionalNamespace implements Value {
  constructor(
    readonly namespace: NamespaceConstraint | null,
    public localName: Bytes,
    readonly localNameLower: Bytes,
    readonly operation: ParsedAttrSelectorOperation,
    readonly neverMatches: boolean,
  ) {}

  clone(this: Pinned<AttrSelectorWithOptionalNamespace>): AttrSelectorWithOptionalNamespace {
    return new AttrSelectorWithOptionalNamespace(this.namespace, this.localName, this.localNameLower, this.operation, this.neverMatches);
  }

  toCss(this: Pinned<AttrSelectorWithOptionalNamespace>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = dest.writeChar(ch("["));
    if (result instanceof ThrownPrintErr) return result;
    const nsp = this.namespace;
    if (nsp !== null) {
      const namespaceConstraint = nsp;
      if (namespaceConstraint.kind === NamespaceConstraintKind.Specific) {
        const css = identToCss(namespaceConstraint.value.prefix, dest);
        if (css instanceof ThrownPrintErr) return css;
        const writeChar = dest.writeChar(ch("|"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      } else {
        const writeStrString = dest.writeStrString("*|");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
    }
    const css = identToCss(this.localName, dest);
    if (css instanceof ThrownPrintErr) return css;
    const operation = this.operation;
    if (operation.kind !== ParsedAttrSelectorOperationKind.Exists) {
      const { operator, caseSensitivity, expectedValue } = operation;
      const css = attrSelectorOperatorToCss(operator, dest);
      if (css instanceof ThrownPrintErr) return css;
      // try v.expected_value.toCss(dest);
      const expectedValueCss = cssStringFnsToCss(expectedValue, dest);
      if (expectedValueCss instanceof ThrownPrintErr) return expectedValueCss;
      switch (caseSensitivity) {
        case ParsedCaseSensitivity.CaseSensitive:
        case ParsedCaseSensitivity.AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument:
          break;
        case ParsedCaseSensitivity.AsciiCaseInsensitive: {
          const writeStrString = dest.writeStrString(" i");
          if (writeStrString instanceof ThrownPrintErr) return writeStrString;
          break;
        }
        default: {
          const writeStrString = dest.writeStrString(" s");
          if (writeStrString instanceof ThrownPrintErr) return writeStrString;
          break;
        }
      }
    }
    return dest.writeChar(ch("]"));
  }

  eql(this: Pinned<AttrSelectorWithOptionalNamespace>, rhs: Pinned<AttrSelectorWithOptionalNamespace>): boolean {
    const a = this.namespace;
    const b = rhs.namespace;
    let holds: boolean;
    if (a === null && b === null) holds = true;
    else if (a !== null && b !== null) holds = namespaceConstraintEql(a, b);
    else return false;
    return (
      holds &&
      genericsEqlCssEql_U8s(this.localName, rhs.localName) &&
      genericsEqlCssEql_U8s(this.localNameLower, rhs.localNameLower) &&
      parsedAttrSelectorOperationEql(this.operation, rhs.operation) &&
      this.neverMatches === rhs.neverMatches
    );
  }

  deepClone(this: Pinned<AttrSelectorWithOptionalNamespace>): AttrSelectorWithOptionalNamespace {
    const namespaceConstraint = this.namespace;
    return new AttrSelectorWithOptionalNamespace(
      namespaceConstraint !== null ? namespaceConstraintDeepClone(namespaceConstraint) : null,
      this.localName,
      this.localNameLower,
      this.operation,
      this.neverMatches,
    );
  }

  hash(this: Pinned<AttrSelectorWithOptionalNamespace>, hasher: Pinned<Wyhash>): void {
    const ns = this.namespace;
    if (ns !== null) namespaceConstraintHash(ns, hasher);
    identIdentHash(this.localName, hasher);
    identIdentHash(this.localNameLower, hasher);
    parsedAttrSelectorOperationHash(this.operation, hasher);
    hasher.update(oneByte(bitOf(this.neverMatches)));
  }
}

const enum NamespaceConstraintKind {
  Any,
  /** Empty string for no namespace */
  Specific,
}
type NamespaceConstraint =
  { readonly kind: NamespaceConstraintKind.Any } | { readonly kind: NamespaceConstraintKind.Specific; readonly value: NamespaceUrl };

function namespaceConstraintEql(self: NamespaceConstraint, rhs: NamespaceConstraint): boolean {
  if (self.kind === NamespaceConstraintKind.Any && rhs.kind === NamespaceConstraintKind.Any) return true;
  if (self.kind === NamespaceConstraintKind.Specific && rhs.kind === NamespaceConstraintKind.Specific) return self.value.eql(rhs.value);
  return false;
}

function namespaceConstraintHash(self: NamespaceConstraint, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self.kind === NamespaceConstraintKind.Any) {
    hasher.update(bytesOf32(0));
    return;
  }
  const n = self.value;
  hasher.update(bytesOf32(1));
  n.hash(hasher);
}

function combinatorEql(self: Combinator, other: Combinator): boolean {
  return self === other;
}

function namespaceConstraintDeepClone(self: NamespaceConstraint): NamespaceConstraint {
  "use inline";
  if (self.kind === NamespaceConstraintKind.Any) return { kind: NamespaceConstraintKind.Any };
  return { kind: NamespaceConstraintKind.Specific, value: self.value.deepClone() };
}

export const enum ParsedAttrSelectorOperationKind {
  Exists,
  WithValue,
}
export type ParsedAttrSelectorOperation =
  | { readonly kind: ParsedAttrSelectorOperationKind.Exists }
  | {
      readonly kind: ParsedAttrSelectorOperationKind.WithValue;
      readonly operator: AttrSelectorOperator;
      readonly caseSensitivity: ParsedCaseSensitivity;
      readonly expectedValue: Bytes;
    };

function parsedAttrSelectorOperationEql(self: ParsedAttrSelectorOperation, rhs: ParsedAttrSelectorOperation): boolean {
  return equalsParsedAttrSelectorOperation(self, rhs);
}

function parsedAttrSelectorOperationHash(self: ParsedAttrSelectorOperation, hasher: Pinned<Wyhash>): void {
  if (self.kind === ParsedAttrSelectorOperationKind.Exists) {
    hasher.update(bytesOf32(0));
    return;
  }
  const { operator, caseSensitivity, expectedValue } = self;
  hasher.update(bytesOf32(1));
  attrSelectorOperatorHash(operator, hasher);
  parsedCaseSensitivityHash(caseSensitivity, hasher);
  hasher.update(expectedValue);
}

function attrSelectorOperatorHash(self: AttrSelectorOperator, hasher: Pinned<Wyhash>): void {
  "use inline";
  switch (self) {
    case AttrSelectorOperator.Equal:
      hasher.update(bytesOf32(0));
      return;
    case AttrSelectorOperator.Includes:
      hasher.update(bytesOf32(1));
      return;
    case AttrSelectorOperator.DashMatch:
      hasher.update(bytesOf32(2));
      return;
    case AttrSelectorOperator.Prefix:
      hasher.update(bytesOf32(3));
      return;
    case AttrSelectorOperator.Substring:
      hasher.update(bytesOf32(4));
      return;
    default:
      hasher.update(bytesOf32(5));
      return;
  }
}

export const enum AttrSelectorOperator {
  Equal,
  Includes,
  DashMatch,
  Prefix,
  Substring,
  Suffix,
}

export function attrSelectorOperatorToCss(self: AttrSelectorOperator, dest: Pinned<Printer>): true | ThrownPrintErr {
  // https://drafts.csswg.org/cssom/#serializing-selectors
  // See "attribute selector".
  let x: string;
  switch (self) {
    case AttrSelectorOperator.Equal:
      x = "=";
      break;
    case AttrSelectorOperator.Includes:
      x = "~=";
      break;
    case AttrSelectorOperator.DashMatch:
      x = "|=";
      break;
    case AttrSelectorOperator.Prefix:
      x = "^=";
      break;
    case AttrSelectorOperator.Substring:
      x = "*=";
      break;
    default:
      x = "$=";
      break;
  }
  return dest.writeStrString(x);
}

function parsedCaseSensitivityHash(self: ParsedCaseSensitivity, hasher: Pinned<Wyhash>): void {
  "use inline";
  switch (self) {
    case ParsedCaseSensitivity.ExplicitCaseSensitive:
      hasher.update(bytesOf32(0));
      return;
    case ParsedCaseSensitivity.AsciiCaseInsensitive:
      hasher.update(bytesOf32(1));
      return;
    case ParsedCaseSensitivity.CaseSensitive:
      hasher.update(bytesOf32(2));
      return;
    default:
      hasher.update(bytesOf32(3));
      return;
  }
}

export const enum ParsedCaseSensitivity {
  ExplicitCaseSensitive,
  AsciiCaseInsensitive,
  CaseSensitive,
  AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument,
}

export class Specificity implements Value {
  constructor(
    public idSelectors: u32,
    public classLikeSelectors: u32,
    public elementSelectors: u32,
  ) {}

  copy(): Specificity {
    return new Specificity(this.idSelectors, this.classLikeSelectors, this.elementSelectors);
  }

  static default(): Specificity {
    return new Specificity(0, 0, 0);
  }

  toU32(this: Pinned<Specificity>): u32 {
    "use inline";
    return (
      (Math.min(this.idSelectors, SPECIFICITY_MAX_10BIT) << 20) |
      (Math.min(this.classLikeSelectors, SPECIFICITY_MAX_10BIT) << 10) |
      Math.min(this.elementSelectors, SPECIFICITY_MAX_10BIT)
    );
  }

  static fromU32(value: u32): Specificity {
    "use inline";
    return new Specificity(value >>> 20, (value >>> 10) & SPECIFICITY_MAX_10BIT, value & SPECIFICITY_MAX_10BIT);
  }

  add(this: Pinned<Specificity>, rhs: Pinned<Specificity>): void {
    "use inline";
    this.idSelectors = (this.idSelectors + rhs.idSelectors) >>> 0;
    this.elementSelectors = (this.elementSelectors + rhs.elementSelectors) >>> 0;
    this.classLikeSelectors = (this.classLikeSelectors + rhs.classLikeSelectors) >>> 0;
  }
}

const SPECIFICITY_MAX_10BIT: u32 = (1 << 10) - 1;

export function computeSpecificity(iter: Lasting<GenericComponent[]>): u32 {
  const spec = pinned(computeComplexSelectorSpecificity(iter));
  return spec.toU32();
}

function computeComplexSelectorSpecificity(iter: Lasting<GenericComponent[]>): Specificity {
  "use inline";
  const specificity = pinned(Specificity.default());
  for (const simpleSelector of iter) computeSimpleSelectorSpecificity(simpleSelector, specificity);
  return specificity.copy();
}

function computeSimpleSelectorSpecificity(simpleSelector: GenericComponent, specificity: Pinned<Specificity>): void {
  switch (simpleSelector.kind) {
    case GenericComponentKind.Combinator:
      unreachable();
    case GenericComponentKind.Part:
    case GenericComponentKind.PseudoElement:
    case GenericComponentKind.LocalName:
      specificity.elementSelectors = (specificity.elementSelectors + 1) >>> 0;
      return;
    case GenericComponentKind.Slotted: {
      const selector = simpleSelector.value;
      specificity.elementSelectors = (specificity.elementSelectors + 1) >>> 0;
      // Note that due to the way ::slotted works we only compete with
      // other ::slotted rules, so the above rule doesn't really
      // matter, but we do it still for consistency with other
      // pseudo-elements.
      //
      // See: https://github.com/w3c/csswg-drafts/issues/1915
      specificity.add(Specificity.fromU32(selector.specificityAndFlags.specificity));
      return;
    }
    case GenericComponentKind.Host: {
      const maybeSelector = simpleSelector.value;
      specificity.classLikeSelectors = (specificity.classLikeSelectors + 1) >>> 0;
      if (maybeSelector !== null) {
        // See: https://github.com/w3c/csswg-drafts/issues/1915
        specificity.add(Specificity.fromU32(maybeSelector.specificityAndFlags.specificity));
        return;
      }
      return;
    }
    case GenericComponentKind.Id:
      specificity.idSelectors = (specificity.idSelectors + 1) >>> 0;
      return;
    case GenericComponentKind.Class:
    case GenericComponentKind.AttributeInNoNamespace:
    case GenericComponentKind.AttributeInNoNamespaceExists:
    case GenericComponentKind.AttributeOther:
    case GenericComponentKind.Root:
    case GenericComponentKind.Empty:
    case GenericComponentKind.Scope:
    case GenericComponentKind.Nth:
    case GenericComponentKind.NonTsPseudoClass:
      // https://drafts.csswg.org/selectors/#specificity-rules:
      //
      //     The specificity of the :nth-last-child() pseudo-class,
      //     like the :nth-child() pseudo-class, combines the
      //     specificity of a regular pseudo-class with that of its
      //     selector argument S.
      specificity.classLikeSelectors = (specificity.classLikeSelectors + 1) >>> 0;
      return;
    case GenericComponentKind.NthOf: {
      const nthOfData = simpleSelector.value;
      specificity.classLikeSelectors = (specificity.classLikeSelectors + 1) >>> 0;
      let max: u32 = 0;
      for (const selector of nthOfData.selectors) max = Math.max(selector.specificityAndFlags.specificity, max);
      specificity.add(Specificity.fromU32(max));
      return;
    }
    case GenericComponentKind.Negation:
    case GenericComponentKind.Is:
    case GenericComponentKind.Any: {
      // https://drafts.csswg.org/selectors/#specificity-rules:
      //
      //     The specificity of an :is() pseudo-class is replaced by the
      //     specificity of the most specific complex selector in its
      //     selector list argument.
      let genericSelectors: Lasting<Pinned<GenericSelector>[]>;
      switch (simpleSelector.kind) {
        case GenericComponentKind.Negation:
          genericSelectors = simpleSelector.value;
          break;
        case GenericComponentKind.Is:
          genericSelectors = simpleSelector.value;
          break;
        case GenericComponentKind.Any: {
          const selectors = simpleSelector.selectors;
          genericSelectors = selectors;
          break;
        }
        default:
          unreachable();
      }
      let max: u32 = 0;
      for (const selector of genericSelectors) max = Math.max(selector.specificityAndFlags.specificity, max);
      specificity.add(Specificity.fromU32(max));
      // Does not affect specificity
      // No specificity contribution here. Whether `&` should
      // contribute specificity at this point is unresolved;
      // nesting substitution happens at print time, after
      // specificity is computed.
      return;
    }
    case GenericComponentKind.Where:
    case GenericComponentKind.Has:
    case GenericComponentKind.ExplicitUniversalType:
    case GenericComponentKind.ExplicitAnyNamespace:
    case GenericComponentKind.ExplicitNoNamespace:
    case GenericComponentKind.DefaultNamespace:
    case GenericComponentKind.Namespace:
    case GenericComponentKind.Nesting:
      return;
  }
  unreachable();
}

/**
 * Build up a Selector.
 * selector : simple_selector_sequence [ combinator simple_selector_sequence ]* ;
 *
 * `Err` means invalid selector.
 */
function parseSelector(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
  nestingRequirement: NestingRequirement,
): GenericSelector {
  if (nestingRequirement === NestingRequirement.Prefixed) {
    const parserState = input.state();
    if (
      !!(
        failureOf(() => input.expectDelim(ch("&")), ThrownParseErrorParserError, spareParseErrorParserError) instanceof
        ThrownParseErrorParserError
      )
    ) {
      throw thrownParseErrorParserError(
        input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.MissingNestingPrefix })),
      );
    }
    input.reset(parserState);
  }
  const builder = pinned(SelectorBuilder.initIn(newArenaPtr()));
  outer: for (;;) {
    // Parse a sequence of simple selectors.
    const empty = parseCompoundSelector(parser, state, input, builder);
    if (empty) {
      const kind: SelectorParseErrorKind = builder.hasCombinators()
        ? { kind: SelectorParseErrorKindTag.DanglingCombinator }
        : { kind: SelectorParseErrorKindTag.EmptySelector };
      throw thrownParseErrorParserError(input.newCustomError(selectorParseErrorKindIntoDefaultParserError(kind)));
    }
    if (selectorParsingStateAfterAnyPseudo(state.value)) {
      const sourceLocation = input.currentSourceLocation();
      const next = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(next instanceof ThrownParseErrorParserError)) {
        throw thrownParseErrorParserError(
          sourceLocation.newCustomError<ParserError>(
            selectorParseErrorKindIntoDefaultParserError({
              kind: SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement,
              value: next,
            }),
            parserErrorIntoParserError,
          ),
        );
      }
      break;
    }
    // Parse a combinator
    let anyWhitespace: boolean = false;
    let combinator: Combinator;
    for (;;) {
      const beforeThisToken = input.state();
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) break outer;
      const vv = result;
      if (vv.kind === CssTokenKind.Whitespace) {
        anyWhitespace = true;
        continue;
      }
      if (vv.kind === CssTokenKind.Delim) {
        const d = vv.value;
        // `Token.Delim` carries `u32` codepoint; cast to
        // `u8` for ASCII match (all CSS combinator delims are ASCII).
        if (d <= 255 && d === ch(">")) {
          let deepCombinatorEnabled = parser.deepCombinatorEnabled();
          if (deepCombinatorEnabled) {
            let result: true | ThrownParseErrorParserError;
            try {
              input.tryParseAParserVoid(i => {
                i.expectDelim(ch(">"));
                i.expectDelim(ch(">"));
              });
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              spareParseErrorParserError(e);
              result = e;
            }
            deepCombinatorEnabled = !(result instanceof ThrownParseErrorParserError);
          }
          if (deepCombinatorEnabled) combinator = Combinator.DeepDescendant;
          else combinator = Combinator.Child;
          break;
        }
        if (d <= 255 && d === ch("+")) {
          combinator = Combinator.NextSibling;
          break;
        }
        if (d <= 255 && d === ch("~")) {
          combinator = Combinator.LaterSibling;
          break;
        }
        if (d <= 255 && d === ch("/") && parser.deepCombinatorEnabled()) {
          let result: true | ThrownParseErrorParserError;
          try {
            input.tryParseAParserVoid(i => {
              i.expectIdentMatching(letters("deep"));
              i.expectDelim(ch("/"));
            });
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            spareParseErrorParserError(e);
            result = e;
          }
          if (!(result instanceof ThrownParseErrorParserError)) {
            combinator = Combinator.Deep;
            break;
          }
          break outer;
        }
      }
      input.reset(beforeThisToken);
      if (anyWhitespace) {
        combinator = Combinator.Descendant;
        break;
      }
      break outer;
    }
    if (!selectorParsingStateAllowsCombinators(state.value)) {
      throw thrownParseErrorParserError(
        input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
      );
    }
    builder.pushCombinator(combinator);
  }
  if ((state.value & SELECTOR_PARSING_STATE_AFTER_NESTING) !== SELECTOR_PARSING_STATE_AFTER_NESTING) {
    if (nestingRequirement === NestingRequirement.Implicit) {
      builder.addNestingPrefix();
    } else if (nestingRequirement === NestingRequirement.Contained || nestingRequirement === NestingRequirement.Prefixed) {
      throw thrownParseErrorParserError(
        input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.MissingNestingSelector })),
      );
    }
  }
  let flags: SelectorFlags = 0;
  if (
    (state.value & SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT) === SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT ||
    (state.value & SELECTOR_PARSING_STATE_AFTER_UNKNOWN_PSEUDO_ELEMENT) !== 0
  )
    flags |= SELECTOR_FLAGS_HAS_PSEUDO;
  if ((state.value & SELECTOR_PARSING_STATE_AFTER_SLOTTED) === SELECTOR_PARSING_STATE_AFTER_SLOTTED) flags |= SELECTOR_FLAGS_HAS_SLOTTED;
  if ((state.value & SELECTOR_PARSING_STATE_AFTER_PART) === SELECTOR_PARSING_STATE_AFTER_PART) flags |= SELECTOR_FLAGS_HAS_PART;
  const result = builder.build(flags);
  return new GenericSelector(result.specificityAndFlags, result.components.moved());
}

const SELECTOR_FLAGS_HAS_PART: SelectorFlags = 1 << 2;

const SELECTOR_FLAGS_HAS_PSEUDO: SelectorFlags = 1 << 0;

const SELECTOR_FLAGS_HAS_SLOTTED: SelectorFlags = 1 << 1;

/** Set with `AFTER_PART`, which alone lets unknown pseudo-classes and pseudo-elements through. */
const SELECTOR_PARSING_STATE_AFTER_ELEMENT_BACKED: SelectorParsingState = 1 << 12;

/** Whether we have seen a nesting selector. */
const SELECTOR_PARSING_STATE_AFTER_NESTING: SelectorParsingState = 1 << 7;

/**
 * Whether we've parsed a non-stateful pseudo-element (again, as-in
 * `Impl::PseudoElement`) already. If so, then other pseudo-classes are
 * disallowed. If this flag is set, `AFTER_PSEUDO_ELEMENT` must be set
 * as well.
 */
const SELECTOR_PARSING_STATE_AFTER_NON_STATEFUL_PSEUDO_ELEMENT: SelectorParsingState = 1 << 4;

/**
 * Whether we've parsed a ::part() or an element-backed pseudo-element already.
 *
 * If so, then we can only parse a subset of pseudo-elements, and
 * whatever comes after them if so.
 */
const SELECTOR_PARSING_STATE_AFTER_PART: SelectorParsingState = 1 << 2;

/**
 * Whether we've parsed a pseudo-element (as in, an
 * `Impl::PseudoElement` thus not accounting for `::slotted` or
 * `::part`) already.
 *
 * If so, then other pseudo-elements and most other selectors are
 * disallowed.
 */
const SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT: SelectorParsingState = 1 << 3;

const SELECTOR_PARSING_STATE_AFTER_SELECTION: SelectorParsingState = 1 << 11;

/**
 * Whether we've parsed a ::slotted() pseudo-element already.
 *
 * If so, then we can only parse a subset of pseudo-elements, and
 * whatever comes after them if so.
 */
const SELECTOR_PARSING_STATE_AFTER_SLOTTED: SelectorParsingState = 1 << 1;

const SELECTOR_PARSING_STATE_AFTER_UNKNOWN_PSEUDO_ELEMENT: SelectorParsingState = 1 << 10;

const SELECTOR_PARSING_STATE_AFTER_VIEW_TRANSITION: SelectorParsingState = 1 << 9;

const SELECTOR_PARSING_STATE_AFTER_WEBKIT_SCROLLBAR: SelectorParsingState = 1 << 8;

/** Whether we explicitly disallow combinators. */
const SELECTOR_PARSING_STATE_DISALLOW_COMBINATORS: SelectorParsingState = 1 << 5;

/** Whether we explicitly disallow pseudo-element-like things. */
const SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS: SelectorParsingState = 1 << 6;

/**
 * Whether we should avoid adding default namespaces to selectors that
 * aren't type or universal selectors.
 */
const SELECTOR_PARSING_STATE_SKIP_DEFAULT_NAMESPACE: SelectorParsingState = 1 << 0;

/**
 * simple_selector_sequence
 * : [ type_selector | universal ] [ HASH | class | attrib | pseudo | negation ]*
 * | [ HASH | class | attrib | pseudo | negation ]+
 *
 * `Err(())` means invalid selector.
 * `Ok(true)` is an empty selector
 */
function parseCompoundSelector(
  parser: Pinned<SelectorParser>,
  state: Ref<SelectorParsingState>,
  input: Pinned<Parser>,
  builder: Pinned<SelectorBuilder>,
): boolean {
  input.skipWhitespace();
  if (parserOptsCssModules(input.flags)) {
    for (;;) {
      const global = caught(() => input.tryParse<boolean>(parseScopeSwitch), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!!(global instanceof ThrownParseErrorParserError)) break;
      if (global) input.flags |= PARSER_OPTS_GLOBAL_SCOPE;
      else input.flags &= ~PARSER_OPTS_GLOBAL_SCOPE & 255;
    }
  }
  let empty: boolean = true;
  if (parser.isNestingAllowed) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectDelim(ch("&"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
      builder.pushSimpleSelector({ kind: GenericComponentKind.Nesting });
      empty = false;
    }
  }
  if (parseTypeSelector(parser, input, state.value, builder)) empty = false;
  for (;;) {
    const ret = parseOneSimpleSelector(parser, input, state, builder);
    if (ret === null) break;
    if (empty) {
      const url = parser.defaultNamespace();
      if (url !== null) {
        // If there was no explicit type selector, but there is a
        // default namespace, there is an implicit "<defaultns>|*" type
        // selector. Except for :host() or :not() / :is() / :where(),
        // where we ignore it.
        //
        // https://drafts.csswg.org/css-scoping/#host-element-in-tree:
        //
        //     When considered within its own shadow trees, the shadow
        //     host is featureless. Only the :host, :host(), and
        //     :host-context() pseudo-classes are allowed to match it.
        //
        // https://drafts.csswg.org/selectors-4/#featureless:
        //
        //     A featureless element does not match any selector at all,
        //     except those it is explicitly defined to match. If a
        //     given selector is allowed to match a featureless element,
        //     it must do so while ignoring the default namespace.
        //
        // https://drafts.csswg.org/selectors-4/#matches
        //
        //     Default namespace declarations do not affect the compound
        //     selector representing the subject of any selector within
        //     a :is() pseudo-class, unless that compound selector
        //     contains an explicit universal selector or type selector.
        //
        //     (Similar quotes for :where() / :not())
        //
        const ignoreDefaultNs =
          (state.value & SELECTOR_PARSING_STATE_SKIP_DEFAULT_NAMESPACE) !== 0 ||
          holdsFor(
            ret,
            simpleSelectorParseResult =>
              simpleSelectorParseResult.kind === SimpleSelectorParseResultKind.SimpleSelector &&
              simpleSelectorParseResult.value.kind === GenericComponentKind.Host,
          );
        if (!ignoreDefaultNs) builder.pushSimpleSelector({ kind: GenericComponentKind.DefaultNamespace, value: url });
      }
    }
    empty = false;
    const s = ret;
    switch (s.kind) {
      case SimpleSelectorParseResultKind.SimpleSelector:
        builder.pushSimpleSelector(s.value);
        break;
      case SimpleSelectorParseResultKind.PartPseudo: {
        const selector = s.value;
        state.value |= SELECTOR_PARSING_STATE_AFTER_PART;
        builder.pushCombinator(Combinator.Part);
        builder.pushSimpleSelector({ kind: GenericComponentKind.Part, value: selector });
        break;
      }
      case SimpleSelectorParseResultKind.SlottedPseudo: {
        const selector = s.value;
        state.value |= SELECTOR_PARSING_STATE_AFTER_SLOTTED;
        builder.pushCombinator(Combinator.SlotAssignment);
        builder.pushSimpleSelector({ kind: GenericComponentKind.Slotted, value: selector });
        break;
      }
      case SimpleSelectorParseResultKind.PseudoElement: {
        const p = s.value;
        if (!pseudoElementIsUnknown(p)) {
          state.value |= pseudoElementIsElementBacked(p)
            ? SELECTOR_PARSING_STATE_AFTER_PART | SELECTOR_PARSING_STATE_AFTER_ELEMENT_BACKED
            : SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT;
          builder.pushCombinator(Combinator.PseudoElement);
        } else {
          state.value |= SELECTOR_PARSING_STATE_AFTER_UNKNOWN_PSEUDO_ELEMENT;
        }
        if (!pseudoElementAcceptsStatePseudoClasses(p)) state.value |= SELECTOR_PARSING_STATE_AFTER_NON_STATEFUL_PSEUDO_ELEMENT;
        if (pseudoElementIsWebkitScrollbar(p)) state.value |= SELECTOR_PARSING_STATE_AFTER_WEBKIT_SCROLLBAR;
        if (pseudoElementIsViewTransition(p)) state.value |= SELECTOR_PARSING_STATE_AFTER_VIEW_TRANSITION;
        if (p.kind === PseudoElementTag.Selection && pseudoElementGetPrefix(p) === VENDOR_PREFIX_NONE)
          state.value |= SELECTOR_PARSING_STATE_AFTER_SELECTION;
        builder.pushSimpleSelector({ kind: GenericComponentKind.PseudoElement, value: p });
        break;
      }
    }
  }
  return empty;
}

/**
 * A bare `:global` or `:local` of a CSS module, with white space on both sides as in css-loader.
 * It sets the scope of the names that follow, up to the end of the selector.
 */
function parseScopeSwitch(input: Pinned<Parser>): boolean {
  input.expectColon();
  const name = input.nextIncludingWhitespace();
  const after = input.nextIncludingWhitespace();
  if (!(name.kind === CssTokenKind.Ident && after.kind === CssTokenKind.Whitespace))
    throw thrownParseErrorParserError(input.newUnexpectedTokenError(after));
  const name2 = name.value;
  input.skipWhitespace();
  if (eqlCaseInsensitiveAsciiCheckLength(name2, letters("global"))) return true;
  if (eqlCaseInsensitiveAsciiCheckLength(name2, letters("local"))) return false;
  throw thrownParseErrorParserError(input.newUnexpectedTokenError(after));
}

function parseRelativeSelector(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
  nestingRequirement_: NestingRequirement,
): GenericSelector {
  // https://www.w3.org/TR/selectors-4/#parse-relative-selector
  let nestingRequirement = nestingRequirement_;
  const s = input.state();
  let combinator: Combinator | null;
  block: {
    const tok = input.next();
    if (tok.kind === CssTokenKind.Delim) {
      const c = tok.value;
      if (c <= 255 && c === ch(">")) {
        combinator = Combinator.Child;
        break block;
      }
      if (c <= 255 && c === ch("+")) {
        combinator = Combinator.NextSibling;
        break block;
      }
      if (c <= 255 && c === ch("~")) {
        combinator = Combinator.LaterSibling;
        break block;
      }
    }
    input.reset(s);
    combinator = null;
  }
  const scope: GenericComponent =
    nestingRequirement === NestingRequirement.Implicit || nestingRequirement === NestingRequirement.Scoped
      ? { kind: GenericComponentKind.Nesting }
      : { kind: GenericComponentKind.Scope };
  if (combinator !== null) nestingRequirement = NestingRequirement.None as NestingRequirement;
  const selector = pinned(parseSelector(parser, input, state, nestingRequirement));
  if (combinator !== null) {
    const womboCombo = combinator as Combinator;
    // https://www.w3.org/TR/selectors/#absolutizing
    selector.components.push({ kind: GenericComponentKind.Combinator, value: womboCombo });
    selector.components.push(scope);
  }
  return selector.moved();
}

function pseudoClassEql(self: PseudoClass, other: PseudoClass): boolean {
  switch (self.kind) {
    case PseudoClassKind.Lang:
      if (other.kind === PseudoClassKind.Lang) {
        const lLanguages = self.languages;
        const rLanguages = other.languages;
        return vecEql(lLanguages, rLanguages, u8sEql);
      }
      break;
    case PseudoClassKind.Dir:
      if (other.kind === PseudoClassKind.Dir) {
        const lDirection = self.direction;
        const rDirection = other.direction;
        return directionEql(lDirection, rDirection);
      }
      break;
    case PseudoClassKind.Hover:
      return other.kind === PseudoClassKind.Hover;
    case PseudoClassKind.Active:
      return other.kind === PseudoClassKind.Active;
    case PseudoClassKind.Focus:
      return other.kind === PseudoClassKind.Focus;
    case PseudoClassKind.FocusVisible:
      return other.kind === PseudoClassKind.FocusVisible;
    case PseudoClassKind.FocusWithin:
      return other.kind === PseudoClassKind.FocusWithin;
    case PseudoClassKind.Current:
      return other.kind === PseudoClassKind.Current;
    case PseudoClassKind.Past:
      return other.kind === PseudoClassKind.Past;
    case PseudoClassKind.Future:
      return other.kind === PseudoClassKind.Future;
    case PseudoClassKind.Playing:
      return other.kind === PseudoClassKind.Playing;
    case PseudoClassKind.Paused:
      return other.kind === PseudoClassKind.Paused;
    case PseudoClassKind.Seeking:
      return other.kind === PseudoClassKind.Seeking;
    case PseudoClassKind.Buffering:
      return other.kind === PseudoClassKind.Buffering;
    case PseudoClassKind.Stalled:
      return other.kind === PseudoClassKind.Stalled;
    case PseudoClassKind.Muted:
      return other.kind === PseudoClassKind.Muted;
    case PseudoClassKind.VolumeLocked:
      return other.kind === PseudoClassKind.VolumeLocked;
    case PseudoClassKind.Fullscreen:
      return other.kind === PseudoClassKind.Fullscreen && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.Open:
      return other.kind === PseudoClassKind.Open;
    case PseudoClassKind.Closed:
      return other.kind === PseudoClassKind.Closed;
    case PseudoClassKind.Modal:
      return other.kind === PseudoClassKind.Modal;
    case PseudoClassKind.PictureInPicture:
      return other.kind === PseudoClassKind.PictureInPicture;
    case PseudoClassKind.PopoverOpen:
      return other.kind === PseudoClassKind.PopoverOpen;
    case PseudoClassKind.Defined:
      return other.kind === PseudoClassKind.Defined;
    case PseudoClassKind.AnyLink:
      return other.kind === PseudoClassKind.AnyLink && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.Link:
      return other.kind === PseudoClassKind.Link;
    case PseudoClassKind.LocalLink:
      return other.kind === PseudoClassKind.LocalLink;
    case PseudoClassKind.Target:
      return other.kind === PseudoClassKind.Target;
    case PseudoClassKind.TargetWithin:
      return other.kind === PseudoClassKind.TargetWithin;
    case PseudoClassKind.Visited:
      return other.kind === PseudoClassKind.Visited;
    case PseudoClassKind.Enabled:
      return other.kind === PseudoClassKind.Enabled;
    case PseudoClassKind.Disabled:
      return other.kind === PseudoClassKind.Disabled;
    case PseudoClassKind.ReadOnly:
      return other.kind === PseudoClassKind.ReadOnly && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.ReadWrite:
      return other.kind === PseudoClassKind.ReadWrite && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.PlaceholderShown:
      return other.kind === PseudoClassKind.PlaceholderShown && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.Default:
      return other.kind === PseudoClassKind.Default;
    case PseudoClassKind.Checked:
      return other.kind === PseudoClassKind.Checked;
    case PseudoClassKind.Indeterminate:
      return other.kind === PseudoClassKind.Indeterminate;
    case PseudoClassKind.Blank:
      return other.kind === PseudoClassKind.Blank;
    case PseudoClassKind.Valid:
      return other.kind === PseudoClassKind.Valid;
    case PseudoClassKind.Invalid:
      return other.kind === PseudoClassKind.Invalid;
    case PseudoClassKind.InRange:
      return other.kind === PseudoClassKind.InRange;
    case PseudoClassKind.OutOfRange:
      return other.kind === PseudoClassKind.OutOfRange;
    case PseudoClassKind.Required:
      return other.kind === PseudoClassKind.Required;
    case PseudoClassKind.Optional:
      return other.kind === PseudoClassKind.Optional;
    case PseudoClassKind.UserValid:
      return other.kind === PseudoClassKind.UserValid;
    case PseudoClassKind.UserInvalid:
      return other.kind === PseudoClassKind.UserInvalid;
    case PseudoClassKind.Autofill:
      return other.kind === PseudoClassKind.Autofill && vendorPrefixEql(self.value, other.value);
    case PseudoClassKind.Local:
      if (other.kind === PseudoClassKind.Local) {
        const lSelector = self.selector;
        const rSelector = other.selector;
        return boxEql(lSelector, rSelector);
      }
      break;
    case PseudoClassKind.Global:
      if (other.kind === PseudoClassKind.Global) {
        const lSelector = self.selector;
        const rSelector = other.selector;
        return boxEql(lSelector, rSelector);
      }
      break;
    case PseudoClassKind.WebkitScrollbar:
      return other.kind === PseudoClassKind.WebkitScrollbar && webKitScrollbarPseudoClassEql(self.value, other.value);
    case PseudoClassKind.WindowInactive:
      return other.kind === PseudoClassKind.WindowInactive;
    case PseudoClassKind.Custom:
      if (other.kind === PseudoClassKind.Custom) {
        const lName = self.name;
        const rName = other.name;
        return genericsEqlCssEql_U8s(lName, rName);
      }
      break;
    case PseudoClassKind.CustomFunction:
      if (other.kind === PseudoClassKind.CustomFunction) {
        const { name: lName, arguments_: lArguments } = self;
        const { name: rName, arguments_: rArguments } = other;
        return genericsEqlCssEql_U8s(lName, rName) && lArguments.eql(rArguments);
      }
      break;
  }
  return false;
}

function pseudoClassHash(self: PseudoClass, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case PseudoClassKind.Lang: {
      const languages = self.languages;
      hasher.update(bytesOf32(0));
      vecHash(languages, hasher);
      return;
    }
    case PseudoClassKind.Dir: {
      const direction = self.direction;
      hasher.update(bytesOf32(1));
      directionHash(direction, hasher);
      return;
    }
    case PseudoClassKind.Hover:
      hasher.update(bytesOf32(2));
      return;
    case PseudoClassKind.Active:
      hasher.update(bytesOf32(3));
      return;
    case PseudoClassKind.Focus:
      hasher.update(bytesOf32(4));
      return;
    case PseudoClassKind.FocusVisible:
      hasher.update(bytesOf32(5));
      return;
    case PseudoClassKind.FocusWithin:
      hasher.update(bytesOf32(6));
      return;
    case PseudoClassKind.Current:
      hasher.update(bytesOf32(7));
      return;
    case PseudoClassKind.Past:
      hasher.update(bytesOf32(8));
      return;
    case PseudoClassKind.Future:
      hasher.update(bytesOf32(9));
      return;
    case PseudoClassKind.Playing:
      hasher.update(bytesOf32(10));
      return;
    case PseudoClassKind.Paused:
      hasher.update(bytesOf32(11));
      return;
    case PseudoClassKind.Seeking:
      hasher.update(bytesOf32(12));
      return;
    case PseudoClassKind.Buffering:
      hasher.update(bytesOf32(13));
      return;
    case PseudoClassKind.Stalled:
      hasher.update(bytesOf32(14));
      return;
    case PseudoClassKind.Muted:
      hasher.update(bytesOf32(15));
      return;
    case PseudoClassKind.VolumeLocked:
      hasher.update(bytesOf32(16));
      return;
    case PseudoClassKind.Fullscreen: {
      const f0 = self.value;
      hasher.update(bytesOf32(17));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.Open:
      hasher.update(bytesOf32(18));
      return;
    case PseudoClassKind.Closed:
      hasher.update(bytesOf32(19));
      return;
    case PseudoClassKind.Modal:
      hasher.update(bytesOf32(20));
      return;
    case PseudoClassKind.PictureInPicture:
      hasher.update(bytesOf32(21));
      return;
    case PseudoClassKind.PopoverOpen:
      hasher.update(bytesOf32(22));
      return;
    case PseudoClassKind.Defined:
      hasher.update(bytesOf32(23));
      return;
    case PseudoClassKind.AnyLink: {
      const f0 = self.value;
      hasher.update(bytesOf32(24));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.Link:
      hasher.update(bytesOf32(25));
      return;
    case PseudoClassKind.LocalLink:
      hasher.update(bytesOf32(26));
      return;
    case PseudoClassKind.Target:
      hasher.update(bytesOf32(27));
      return;
    case PseudoClassKind.TargetWithin:
      hasher.update(bytesOf32(28));
      return;
    case PseudoClassKind.Visited:
      hasher.update(bytesOf32(29));
      return;
    case PseudoClassKind.Enabled:
      hasher.update(bytesOf32(30));
      return;
    case PseudoClassKind.Disabled:
      hasher.update(bytesOf32(31));
      return;
    case PseudoClassKind.ReadOnly: {
      const f0 = self.value;
      hasher.update(bytesOf32(32));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.ReadWrite: {
      const f0 = self.value;
      hasher.update(bytesOf32(33));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.PlaceholderShown: {
      const f0 = self.value;
      hasher.update(bytesOf32(34));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.Default:
      hasher.update(bytesOf32(35));
      return;
    case PseudoClassKind.Checked:
      hasher.update(bytesOf32(36));
      return;
    case PseudoClassKind.Indeterminate:
      hasher.update(bytesOf32(37));
      return;
    case PseudoClassKind.Blank:
      hasher.update(bytesOf32(38));
      return;
    case PseudoClassKind.Valid:
      hasher.update(bytesOf32(39));
      return;
    case PseudoClassKind.Invalid:
      hasher.update(bytesOf32(40));
      return;
    case PseudoClassKind.InRange:
      hasher.update(bytesOf32(41));
      return;
    case PseudoClassKind.OutOfRange:
      hasher.update(bytesOf32(42));
      return;
    case PseudoClassKind.Required:
      hasher.update(bytesOf32(43));
      return;
    case PseudoClassKind.Optional:
      hasher.update(bytesOf32(44));
      return;
    case PseudoClassKind.UserValid:
      hasher.update(bytesOf32(45));
      return;
    case PseudoClassKind.UserInvalid:
      hasher.update(bytesOf32(46));
      return;
    case PseudoClassKind.Autofill: {
      const f0 = self.value;
      hasher.update(bytesOf32(47));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoClassKind.Local: {
      const selector = self.selector;
      hasher.update(bytesOf32(48));
      boxHash(selector, hasher);
      return;
    }
    case PseudoClassKind.Global: {
      const selector = self.selector;
      hasher.update(bytesOf32(49));
      boxHash(selector, hasher);
      return;
    }
    case PseudoClassKind.WebkitScrollbar: {
      const f0 = self.value;
      hasher.update(bytesOf32(50));
      webKitScrollbarPseudoClassHash(f0, hasher);
      return;
    }
    case PseudoClassKind.WindowInactive:
      hasher.update(bytesOf32(51));
      return;
    case PseudoClassKind.Custom: {
      const name = self.name;
      hasher.update(bytesOf32(52));
      genericsHash_U8s(name, hasher);
      return;
    }
    case PseudoClassKind.CustomFunction: {
      const { name, arguments_ } = self;
      hasher.update(bytesOf32(53));
      genericsHash_U8s(name, hasher);
      arguments_.hash(hasher);
      return;
    }
  }
}

/** A pseudo class. */
export const enum PseudoClassKind {
  /**
   * https://drafts.csswg.org/selectors-4/#linguistic-pseudos
   * The [:lang()](https://drafts.csswg.org/selectors-4/#the-lang-pseudo) pseudo class.
   */
  Lang,
  /** The [:dir()](https://drafts.csswg.org/selectors-4/#the-dir-pseudo) pseudo class. */
  Dir,
  /** The [:hover](https://drafts.csswg.org/selectors-4/#the-hover-pseudo) pseudo class. */
  Hover,
  /** The [:active](https://drafts.csswg.org/selectors-4/#the-active-pseudo) pseudo class. */
  Active,
  /** The [:focus](https://drafts.csswg.org/selectors-4/#the-focus-pseudo) pseudo class. */
  Focus,
  /** The [:focus-visible](https://drafts.csswg.org/selectors-4/#the-focus-visible-pseudo) pseudo class. */
  FocusVisible,
  /** The [:focus-within](https://drafts.csswg.org/selectors-4/#the-focus-within-pseudo) pseudo class. */
  FocusWithin,
  /**
   * https://drafts.csswg.org/selectors-4/#time-pseudos
   * The [:current](https://drafts.csswg.org/selectors-4/#the-current-pseudo) pseudo class.
   */
  Current,
  /** The [:past](https://drafts.csswg.org/selectors-4/#the-past-pseudo) pseudo class. */
  Past,
  /** The [:future](https://drafts.csswg.org/selectors-4/#the-future-pseudo) pseudo class. */
  Future,
  /**
   * https://drafts.csswg.org/selectors-4/#resource-pseudos
   * The [:playing](https://drafts.csswg.org/selectors-4/#selectordef-playing) pseudo class.
   */
  Playing,
  /** The [:paused](https://drafts.csswg.org/selectors-4/#selectordef-paused) pseudo class. */
  Paused,
  /** The [:seeking](https://drafts.csswg.org/selectors-4/#selectordef-seeking) pseudo class. */
  Seeking,
  /** The [:buffering](https://drafts.csswg.org/selectors-4/#selectordef-buffering) pseudo class. */
  Buffering,
  /** The [:stalled](https://drafts.csswg.org/selectors-4/#selectordef-stalled) pseudo class. */
  Stalled,
  /** The [:muted](https://drafts.csswg.org/selectors-4/#selectordef-muted) pseudo class. */
  Muted,
  /** The [:volume-locked](https://drafts.csswg.org/selectors-4/#selectordef-volume-locked) pseudo class. */
  VolumeLocked,
  /** The [:fullscreen](https://fullscreen.spec.whatwg.org/#:fullscreen-pseudo-class) pseudo class. */
  Fullscreen,
  /**
   * https://drafts.csswg.org/selectors/#display-state-pseudos
   * The [:open](https://drafts.csswg.org/selectors/#selectordef-open) pseudo class.
   */
  Open,
  /** The [:closed](https://drafts.csswg.org/selectors/#selectordef-closed) pseudo class. */
  Closed,
  /** The [:modal](https://drafts.csswg.org/selectors/#modal-state) pseudo class. */
  Modal,
  /** The [:picture-in-picture](https://drafts.csswg.org/selectors/#pip-state) pseudo class. */
  PictureInPicture,
  /**
   * https://html.spec.whatwg.org/multipage/semantics-other.html#selector-popover-open
   * The [:popover-open](https://html.spec.whatwg.org/multipage/semantics-other.html#selector-popover-open) pseudo class.
   */
  PopoverOpen,
  /** The [:defined](https://drafts.csswg.org/selectors-4/#the-defined-pseudo) pseudo class. */
  Defined,
  /**
   * https://drafts.csswg.org/selectors-4/#location
   * The [:any-link](https://drafts.csswg.org/selectors-4/#the-any-link-pseudo) pseudo class.
   */
  AnyLink,
  /** The [:link](https://drafts.csswg.org/selectors-4/#link-pseudo) pseudo class. */
  Link,
  /** The [:local-link](https://drafts.csswg.org/selectors-4/#the-local-link-pseudo) pseudo class. */
  LocalLink,
  /** The [:target](https://drafts.csswg.org/selectors-4/#the-target-pseudo) pseudo class. */
  Target,
  /** The [:target-within](https://drafts.csswg.org/selectors-4/#the-target-within-pseudo) pseudo class. */
  TargetWithin,
  /** The [:visited](https://drafts.csswg.org/selectors-4/#visited-pseudo) pseudo class. */
  Visited,
  /**
   * https://drafts.csswg.org/selectors-4/#input-pseudos
   * The [:enabled](https://drafts.csswg.org/selectors-4/#enabled-pseudo) pseudo class.
   */
  Enabled,
  /** The [:disabled](https://drafts.csswg.org/selectors-4/#disabled-pseudo) pseudo class. */
  Disabled,
  /** The [:read-only](https://drafts.csswg.org/selectors-4/#read-only-pseudo) pseudo class. */
  ReadOnly,
  /** The [:read-write](https://drafts.csswg.org/selectors-4/#read-write-pseudo) pseudo class. */
  ReadWrite,
  /** The [:placeholder-shown](https://drafts.csswg.org/selectors-4/#placeholder) pseudo class. */
  PlaceholderShown,
  /** The [:default](https://drafts.csswg.org/selectors-4/#the-default-pseudo) pseudo class. */
  Default,
  /** The [:checked](https://drafts.csswg.org/selectors-4/#checked) pseudo class. */
  Checked,
  /** The [:indeterminate](https://drafts.csswg.org/selectors-4/#indeterminate) pseudo class. */
  Indeterminate,
  /** The [:blank](https://drafts.csswg.org/selectors-4/#blank) pseudo class. */
  Blank,
  /** The [:valid](https://drafts.csswg.org/selectors-4/#valid-pseudo) pseudo class. */
  Valid,
  /** The [:invalid](https://drafts.csswg.org/selectors-4/#invalid-pseudo) pseudo class. */
  Invalid,
  /** The [:in-range](https://drafts.csswg.org/selectors-4/#in-range-pseudo) pseudo class. */
  InRange,
  /** The [:out-of-range](https://drafts.csswg.org/selectors-4/#out-of-range-pseudo) pseudo class. */
  OutOfRange,
  /** The [:required](https://drafts.csswg.org/selectors-4/#required-pseudo) pseudo class. */
  Required,
  /** The [:optional](https://drafts.csswg.org/selectors-4/#optional-pseudo) pseudo class. */
  Optional,
  /** The [:user-valid](https://drafts.csswg.org/selectors-4/#user-valid-pseudo) pseudo class. */
  UserValid,
  /** The [:used-invalid](https://drafts.csswg.org/selectors-4/#user-invalid-pseudo) pseudo class. */
  UserInvalid,
  /** The [:autofill](https://html.spec.whatwg.org/multipage/semantics-other.html#selector-autofill) pseudo class. */
  Autofill,
  /** The CSS modules :local() pseudo class. */
  Local,
  /** The CSS modules :global() pseudo class. */
  Global,
  /** A [webkit scrollbar](https://webkit.org/blog/363/styling-scrollbars/) pseudo class. */
  WebkitScrollbar,
  /** The non-standard `:window-inactive` pseudo class of WebKit and Blink. */
  WindowInactive,
  /** An unknown pseudo class. */
  Custom,
  /** An unknown functional pseudo class. */
  CustomFunction,
}
export type PseudoClass =
  | { readonly kind: PseudoClassKind.Lang; readonly languages: Pinned<Vec<Bytes>> }
  | { readonly kind: PseudoClassKind.Dir; readonly direction: Direction }
  | { readonly kind: PseudoClassKind.Hover }
  | { readonly kind: PseudoClassKind.Active }
  | { readonly kind: PseudoClassKind.Focus }
  | { readonly kind: PseudoClassKind.FocusVisible }
  | { readonly kind: PseudoClassKind.FocusWithin }
  | { readonly kind: PseudoClassKind.Current }
  | { readonly kind: PseudoClassKind.Past }
  | { readonly kind: PseudoClassKind.Future }
  | { readonly kind: PseudoClassKind.Playing }
  | { readonly kind: PseudoClassKind.Paused }
  | { readonly kind: PseudoClassKind.Seeking }
  | { readonly kind: PseudoClassKind.Buffering }
  | { readonly kind: PseudoClassKind.Stalled }
  | { readonly kind: PseudoClassKind.Muted }
  | { readonly kind: PseudoClassKind.VolumeLocked }
  | { readonly kind: PseudoClassKind.Fullscreen; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.Open }
  | { readonly kind: PseudoClassKind.Closed }
  | { readonly kind: PseudoClassKind.Modal }
  | { readonly kind: PseudoClassKind.PictureInPicture }
  | { readonly kind: PseudoClassKind.PopoverOpen }
  | { readonly kind: PseudoClassKind.Defined }
  | { readonly kind: PseudoClassKind.AnyLink; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.Link }
  | { readonly kind: PseudoClassKind.LocalLink }
  | { readonly kind: PseudoClassKind.Target }
  | { readonly kind: PseudoClassKind.TargetWithin }
  | { readonly kind: PseudoClassKind.Visited }
  | { readonly kind: PseudoClassKind.Enabled }
  | { readonly kind: PseudoClassKind.Disabled }
  | { readonly kind: PseudoClassKind.ReadOnly; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.ReadWrite; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.PlaceholderShown; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.Default }
  | { readonly kind: PseudoClassKind.Checked }
  | { readonly kind: PseudoClassKind.Indeterminate }
  | { readonly kind: PseudoClassKind.Blank }
  | { readonly kind: PseudoClassKind.Valid }
  | { readonly kind: PseudoClassKind.Invalid }
  | { readonly kind: PseudoClassKind.InRange }
  | { readonly kind: PseudoClassKind.OutOfRange }
  | { readonly kind: PseudoClassKind.Required }
  | { readonly kind: PseudoClassKind.Optional }
  | { readonly kind: PseudoClassKind.UserValid }
  | { readonly kind: PseudoClassKind.UserInvalid }
  | { readonly kind: PseudoClassKind.Autofill; readonly value: VendorPrefix }
  | { readonly kind: PseudoClassKind.Local; readonly selector: Pinned<GenericSelector> }
  | { readonly kind: PseudoClassKind.Global; readonly selector: Pinned<GenericSelector> }
  | { readonly kind: PseudoClassKind.WebkitScrollbar; readonly value: WebKitScrollbarPseudoClass }
  | { readonly kind: PseudoClassKind.WindowInactive }
  | { readonly kind: PseudoClassKind.Custom; readonly name: Bytes }
  | { readonly kind: PseudoClassKind.CustomFunction; readonly name: Bytes; readonly arguments_: Pinned<TokenList> };

export function pseudoClassIsEquivalent(self: PseudoClass, other: PseudoClass): boolean {
  if (self.kind === PseudoClassKind.Fullscreen && other.kind === PseudoClassKind.Fullscreen) return true;
  if (self.kind === PseudoClassKind.AnyLink && other.kind === PseudoClassKind.AnyLink) return true;
  if (self.kind === PseudoClassKind.ReadOnly && other.kind === PseudoClassKind.ReadOnly) return true;
  if (self.kind === PseudoClassKind.ReadWrite && other.kind === PseudoClassKind.ReadWrite) return true;
  if (self.kind === PseudoClassKind.PlaceholderShown && other.kind === PseudoClassKind.PlaceholderShown) return true;
  if (self.kind === PseudoClassKind.Autofill && other.kind === PseudoClassKind.Autofill) return true;
  return pseudoClassEql(self, other);
}

function pseudoClassDeepClone(self: PseudoClass): PseudoClass {
  return clonePseudoClass(self);
}

export function pseudoClassGetPrefix(self: PseudoClass): VendorPrefix {
  switch (self.kind) {
    case PseudoClassKind.Fullscreen:
      return self.value;
    case PseudoClassKind.AnyLink:
      return self.value;
    case PseudoClassKind.ReadOnly:
      return self.value;
    case PseudoClassKind.ReadWrite:
      return self.value;
    case PseudoClassKind.PlaceholderShown:
      return self.value;
    case PseudoClassKind.Autofill:
      return self.value;
    default:
      return 0;
  }
}

export function pseudoClassGetNecessaryPrefixes(self: Aim<PseudoClass>, targets: Pinned<Targets>): VendorPrefix {
  const aimed2 = aimed<PseudoClass>(self);
  let vendorPrefix: [Aim<VendorPrefix>, Feature];
  switch (aimed2.kind) {
    case PseudoClassKind.Fullscreen: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.Fullscreen, value: p });
          },
        ),
        Feature.PseudoClassFullscreen,
      ];
      break;
    }
    case PseudoClassKind.AnyLink: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.AnyLink, value: p });
          },
        ),
        Feature.PseudoClassAnyLink,
      ];
      break;
    }
    case PseudoClassKind.ReadOnly: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.ReadOnly, value: p });
          },
        ),
        Feature.PseudoClassReadOnly,
      ];
      break;
    }
    case PseudoClassKind.ReadWrite: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.ReadWrite, value: p });
          },
        ),
        Feature.PseudoClassReadWrite,
      ];
      break;
    }
    case PseudoClassKind.PlaceholderShown: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.PlaceholderShown, value: p });
          },
        ),
        Feature.PseudoClassPlaceholderShown,
      ];
      break;
    }
    case PseudoClassKind.Autofill: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoClass>(self, { kind: PseudoClassKind.Autofill, value: p });
          },
        ),
        Feature.PseudoClassAutofill,
      ];
      break;
    }
    default:
      return 0;
  }
  const [p, feature] = vendorPrefix;
  aim<u8>(p, targets.prefixes(aimed(p), feature));
  return aimed<u8>(p);
}

function pseudoClassIsUserActionState(self: PseudoClass): boolean {
  "use inline";
  switch (self.kind) {
    case PseudoClassKind.Active:
    case PseudoClassKind.Hover:
    case PseudoClassKind.Focus:
    case PseudoClassKind.FocusWithin:
    case PseudoClassKind.FocusVisible:
      return true;
    default:
      return false;
  }
}

function pseudoClassIsValidAfterWebkitScrollbar(self: PseudoClass): boolean {
  "use inline";
  switch (self.kind) {
    case PseudoClassKind.WebkitScrollbar:
    case PseudoClassKind.WindowInactive:
    case PseudoClassKind.Enabled:
    case PseudoClassKind.Disabled:
    case PseudoClassKind.Hover:
    case PseudoClassKind.Active:
      return true;
    default:
      return false;
  }
}

function webKitScrollbarPseudoClassEql(self: WebKitScrollbarPseudoClass, other: WebKitScrollbarPseudoClass): boolean {
  switch (self) {
    case WebKitScrollbarPseudoClass.Horizontal:
      return other === WebKitScrollbarPseudoClass.Horizontal;
    case WebKitScrollbarPseudoClass.Vertical:
      return other === WebKitScrollbarPseudoClass.Vertical;
    case WebKitScrollbarPseudoClass.Decrement:
      return other === WebKitScrollbarPseudoClass.Decrement;
    case WebKitScrollbarPseudoClass.Increment:
      return other === WebKitScrollbarPseudoClass.Increment;
    case WebKitScrollbarPseudoClass.Start:
      return other === WebKitScrollbarPseudoClass.Start;
    case WebKitScrollbarPseudoClass.End:
      return other === WebKitScrollbarPseudoClass.End;
    case WebKitScrollbarPseudoClass.DoubleButton:
      return other === WebKitScrollbarPseudoClass.DoubleButton;
    case WebKitScrollbarPseudoClass.SingleButton:
      return other === WebKitScrollbarPseudoClass.SingleButton;
    case WebKitScrollbarPseudoClass.NoButton:
      return other === WebKitScrollbarPseudoClass.NoButton;
    case WebKitScrollbarPseudoClass.CornerPresent:
      return other === WebKitScrollbarPseudoClass.CornerPresent;
  }
  return false;
}

function webKitScrollbarPseudoClassHash(self: WebKitScrollbarPseudoClass, hasher: Pinned<Wyhash>): void {
  switch (self) {
    case WebKitScrollbarPseudoClass.Horizontal:
      hasher.update(bytesOf32(0));
      return;
    case WebKitScrollbarPseudoClass.Vertical:
      hasher.update(bytesOf32(1));
      return;
    case WebKitScrollbarPseudoClass.Decrement:
      hasher.update(bytesOf32(2));
      return;
    case WebKitScrollbarPseudoClass.Increment:
      hasher.update(bytesOf32(3));
      return;
    case WebKitScrollbarPseudoClass.Start:
      hasher.update(bytesOf32(4));
      return;
    case WebKitScrollbarPseudoClass.End:
      hasher.update(bytesOf32(5));
      return;
    case WebKitScrollbarPseudoClass.DoubleButton:
      hasher.update(bytesOf32(6));
      return;
    case WebKitScrollbarPseudoClass.SingleButton:
      hasher.update(bytesOf32(7));
      return;
    case WebKitScrollbarPseudoClass.NoButton:
      hasher.update(bytesOf32(8));
      return;
    default:
      hasher.update(bytesOf32(9));
      return;
  }
}

/** A [webkit scrollbar](https://webkit.org/blog/363/styling-scrollbars/) pseudo class. */
export const enum WebKitScrollbarPseudoClass {
  /** :horizontal */
  Horizontal,
  /** :vertical */
  Vertical,
  /** :decrement */
  Decrement,
  /** :increment */
  Increment,
  /** :start */
  Start,
  /** :end */
  End,
  /** :double-button */
  DoubleButton,
  /** :single-button */
  SingleButton,
  /** :no-button */
  NoButton,
  /** :corner-present */
  CornerPresent,
}

function webKitScrollbarPseudoElementHash(self: WebKitScrollbarPseudoElement, hasher: Pinned<Wyhash>): void {
  "use inline";
  switch (self) {
    case WebKitScrollbarPseudoElement.Scrollbar:
      hasher.update(bytesOf32(0));
      return;
    case WebKitScrollbarPseudoElement.Button:
      hasher.update(bytesOf32(1));
      return;
    case WebKitScrollbarPseudoElement.Track:
      hasher.update(bytesOf32(2));
      return;
    case WebKitScrollbarPseudoElement.TrackPiece:
      hasher.update(bytesOf32(3));
      return;
    case WebKitScrollbarPseudoElement.Thumb:
      hasher.update(bytesOf32(4));
      return;
    case WebKitScrollbarPseudoElement.Corner:
      hasher.update(bytesOf32(5));
      return;
    default:
      hasher.update(bytesOf32(6));
      return;
  }
}

/** A [webkit scrollbar](https://webkit.org/blog/363/styling-scrollbars/) pseudo element. */
export const enum WebKitScrollbarPseudoElement {
  /** ::-webkit-scrollbar */
  Scrollbar,
  /** ::-webkit-scrollbar-button */
  Button,
  /** ::-webkit-scrollbar-track */
  Track,
  /** ::-webkit-scrollbar-track-piece */
  TrackPiece,
  /** ::-webkit-scrollbar-thumb */
  Thumb,
  /** ::-webkit-scrollbar-corner */
  Corner,
  /** ::-webkit-resizer */
  Resizer,
}

export function webKitScrollbarPseudoElementEql(self: WebKitScrollbarPseudoElement, rhs: WebKitScrollbarPseudoElement): boolean {
  return self === rhs;
}

export class SelectorParser implements Value {
  constructor(
    public isNestingAllowed: boolean,
    readonly options: Pinned<ParserOptions>,
  ) {}

  newLocalIdentifier(this: Pinned<SelectorParser>, input: Pinned<Parser>, tag: CssRefTag, raw: Bytes, loc: usize): IdentOrRef {
    "use inline";
    if (parserOptsLocalScope(input.flags)) return { kind: IdentOrRefKind.Ref, value: input.addSymbolForName(raw, tag, loc) };
    return { kind: IdentOrRefKind.Ident, value: raw };
  }

  namespaceForPrefix(this: Pinned<SelectorParser>, prefix: Bytes): Bytes | null {
    return prefix;
  }

  parseFunctionalPseudoElement(this: Pinned<SelectorParser>, name: Bytes, input: Pinned<Parser>): PseudoElement {
    // This lookup is intentionally CASE-SENSITIVE: `::CUE(..)` /
    // `::View-Transition-Group(..)` fall through to `CustomFunction`,
    // so look up `name` verbatim with no case folding.
    //
    // PERF: 8 entries with near-unique lengths (3/6/10/19/19/21/26/30) —
    // a length-gated `match` rejects the overwhelmingly-common miss path
    // (unknown `::-webkit-foo(...)` etc.) on a single `usize` compare,
    // versus a hash lookup's hash + table load + slice compare. Only
    // len==19 has two candidates, disambiguated by one full slice compare
    // each. Stays a hand-rolled `match` (not `comptime_string_map!`)
    // because each arm parses `input` differently rather than yielding a
    // constant.
    const x = name.length;
    switch (x) {
      case 3:
        if (isText(name, "cue")) return { kind: PseudoElementTag.CueFunction, selector: pinned(GenericSelector.parse(this, input)) };
        break;
      case 6:
        if (isText(name, "picker")) return { kind: PseudoElementTag.PickerFunction, identifier: identParse(input) };
        break;
      case 10:
        if (isText(name, "cue-region")) {
          return { kind: PseudoElementTag.CueRegionFunction, selector: pinned(GenericSelector.parse(this, input)) };
        }
        break;
      case 19:
        if (isText(name, "view-transition-old")) {
          return { kind: PseudoElementTag.ViewTransitionOld, part: ViewTransitionPartSelector.parse(this, input) };
        }
        if (isText(name, "view-transition-new")) {
          return { kind: PseudoElementTag.ViewTransitionNew, part: ViewTransitionPartSelector.parse(this, input) };
        }
        break;
      case 21:
        if (isText(name, "view-transition-group")) {
          return { kind: PseudoElementTag.ViewTransitionGroup, part: ViewTransitionPartSelector.parse(this, input) };
        }
        break;
      case 26:
        if (isText(name, "view-transition-image-pair")) {
          return { kind: PseudoElementTag.ViewTransitionImagePair, part: ViewTransitionPartSelector.parse(this, input) };
        }
        break;
      case 30:
        if (isText(name, "view-transition-group-children")) {
          return { kind: PseudoElementTag.ViewTransitionGroupChildren, part: ViewTransitionPartSelector.parse(this, input) };
        }
        break;
    }
    if (!immutableStartsWith(name, letters("-"))) {
      this.options.warn(
        input.newCustomError(
          selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement, value: name }),
        ),
      );
    }
    const args = pinned(new Vec<TokenOrValue>());
    TokenList.parseRaw(input, args, this.options, 0);
    return { kind: PseudoElementTag.CustomFunction, name, arguments_: new TokenList(args.moved()) };
  }

  parseIsAndWhere(this: Pinned<SelectorParser>): boolean {
    return true;
  }

  /** Whether the given function name is an alias for the `:is()` function. */
  parseAnyPrefix(this: Pinned<SelectorParser>, name: Bytes): VendorPrefix | null {
    "use inline";
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-any"))) return VENDOR_PREFIX_WEBKIT;
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-any"))) return VENDOR_PREFIX_MOZ;
    return null;
  }

  parseNonTsPseudoClass(this: Pinned<SelectorParser>, loc: SourceLocation, name: Bytes): PseudoClass {
    // @compileError(css.todo_stuff.match_ignore_ascii_case);
    let pseudoClass: PseudoClass;
    const pseudo = lookupNonTsPseudoClass(name);
    if (pseudo !== null) {
      pseudoClass = pseudo;
    } else {
      if (startsWithChar(name, ch("_"))) {
        this.options.warn(
          loc.newCustomError<SelectorParseErrorKind>(
            { kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement, value: name },
            selectorParseErrorKindIntoParserError,
          ),
        );
      } else if (
        this.options.cssModules !== null &&
        (eqlCaseInsensitiveAsciiCheckLength(name, letters("local")) || eqlCaseInsensitiveAsciiCheckLength(name, letters("global")))
      ) {
        throw thrownParseErrorParserError(
          loc.newCustomError<SelectorParseErrorKind>(
            { kind: SelectorParseErrorKindTag.AmbiguousCssModuleClass, value: name },
            selectorParseErrorKindIntoParserError,
          ),
        );
      }
      return { kind: PseudoClassKind.Custom, name };
    }
    return pseudoClass;
  }

  parseHost(this: Pinned<SelectorParser>): boolean {
    return true;
  }

  parseNonTsFunctionalPseudoClass(this: Pinned<SelectorParser>, name: Bytes, parser: Pinned<Parser>): PseudoClass {
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("lang"))) {
      const languages = pinned(parser.parseCommaSeparated(p => p.expectIdentOrString()));
      return { kind: PseudoClassKind.Lang, languages };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("dir"))) return { kind: PseudoClassKind.Dir, direction: directionParse(parser) };
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("local")) && this.options.cssModules !== null) {
      return {
        kind: PseudoClassKind.Local,
        selector: parser.parseWithGlobalScope(false, parser => GenericSelector.parse(this, parser)),
      };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("global")) && this.options.cssModules !== null) {
      return {
        kind: PseudoClassKind.Global,
        selector: parser.parseWithGlobalScope(true, parser => GenericSelector.parse(this, parser)),
      };
    }
    if (!startsWithChar(name, ch("-"))) {
      this.options.warn(
        parser.newCustomError(
          selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement, value: name }),
        ),
      );
    }
    const args = pinned(new Vec<TokenOrValue>());
    TokenList.parseRaw(parser, args, this.options, 0);
    return { kind: PseudoClassKind.CustomFunction, name, arguments_: new TokenList(args.moved()) };
  }

  deepCombinatorEnabled(this: Pinned<SelectorParser>): boolean {
    return (this.options.flags & PARSER_FLAGS_DEEP_SELECTOR_COMBINATOR) !== 0;
  }

  defaultNamespace(this: Pinned<SelectorParser>): Bytes | null {
    return null;
  }

  parsePart(this: Pinned<SelectorParser>): boolean {
    return true;
  }

  parseSlotted(this: Pinned<SelectorParser>): boolean {
    return true;
  }

  /** The error recovery that selector lists inside :is() and :where() have. */
  isAndWhereErrorRecovery(this: Pinned<SelectorParser>): ParseErrorRecovery {
    return ParseErrorRecovery.IgnoreInvalidSelector;
  }

  parsePseudoElement(this: Pinned<SelectorParser>, loc: SourceLocation, name: Bytes): PseudoElement {
    const pseudoElement = lookupPseudoElement(name);
    if (pseudoElement !== null) return pseudoElement;
    if (!startsWithChar(name, ch("-"))) {
      this.options.warn(
        loc.newCustomError<SelectorParseErrorKind>(
          { kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement, value: name },
          selectorParseErrorKindIntoParserError,
        ),
      );
    }
    return { kind: PseudoElementTag.Custom, name };
  }
}

/** Case-insensitive lookup table for `parseNonTsPseudoClass`. */
function lookupNonTsPseudoClass(name: Bytes): PseudoClass | null {
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("hover"))) {
    // https://drafts.csswg.org/selectors-4/#useraction-pseudos
    return { kind: PseudoClassKind.Hover };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("active"))) return { kind: PseudoClassKind.Active };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("focus"))) return { kind: PseudoClassKind.Focus };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("focus-visible"))) return { kind: PseudoClassKind.FocusVisible };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("focus-within"))) return { kind: PseudoClassKind.FocusWithin };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("current"))) {
    // https://drafts.csswg.org/selectors-4/#time-pseudos
    return { kind: PseudoClassKind.Current };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("past"))) return { kind: PseudoClassKind.Past };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("future"))) return { kind: PseudoClassKind.Future };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("playing"))) {
    // https://drafts.csswg.org/selectors-4/#resource-pseudos
    return { kind: PseudoClassKind.Playing };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("paused"))) return { kind: PseudoClassKind.Paused };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("seeking"))) return { kind: PseudoClassKind.Seeking };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("buffering"))) return { kind: PseudoClassKind.Buffering };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("stalled"))) return { kind: PseudoClassKind.Stalled };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("muted"))) return { kind: PseudoClassKind.Muted };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("volume-locked"))) return { kind: PseudoClassKind.VolumeLocked };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("fullscreen"))) {
    // https://fullscreen.spec.whatwg.org/#:fullscreen-pseudo-class
    return { kind: PseudoClassKind.Fullscreen, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-full-screen"))) {
    return { kind: PseudoClassKind.Fullscreen, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-full-screen"))) {
    return { kind: PseudoClassKind.Fullscreen, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-fullscreen"))) {
    return { kind: PseudoClassKind.Fullscreen, value: VENDOR_PREFIX_MS };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("open"))) {
    // https://drafts.csswg.org/selectors/#display-state-pseudos
    return { kind: PseudoClassKind.Open };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("closed"))) return { kind: PseudoClassKind.Closed };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("modal"))) return { kind: PseudoClassKind.Modal };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("picture-in-picture"))) return { kind: PseudoClassKind.PictureInPicture };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("popover-open"))) {
    // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-popover-open
    return { kind: PseudoClassKind.PopoverOpen };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("defined"))) {
    // https://drafts.csswg.org/selectors-4/#the-defined-pseudo
    return { kind: PseudoClassKind.Defined };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("any-link"))) {
    // https://drafts.csswg.org/selectors-4/#location
    return { kind: PseudoClassKind.AnyLink, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-any-link"))) {
    return { kind: PseudoClassKind.AnyLink, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-any-link"))) {
    return { kind: PseudoClassKind.AnyLink, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("link"))) return { kind: PseudoClassKind.Link };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("local-link"))) return { kind: PseudoClassKind.LocalLink };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("target"))) return { kind: PseudoClassKind.Target };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("target-within"))) return { kind: PseudoClassKind.TargetWithin };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("visited"))) return { kind: PseudoClassKind.Visited };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("enabled"))) {
    // https://drafts.csswg.org/selectors-4/#input-pseudos
    return { kind: PseudoClassKind.Enabled };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("disabled"))) return { kind: PseudoClassKind.Disabled };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("read-only"))) return { kind: PseudoClassKind.ReadOnly, value: VENDOR_PREFIX_NONE };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-read-only"))) {
    return { kind: PseudoClassKind.ReadOnly, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("read-write"))) {
    return { kind: PseudoClassKind.ReadWrite, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-read-write"))) {
    return { kind: PseudoClassKind.ReadWrite, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("placeholder-shown"))) {
    return { kind: PseudoClassKind.PlaceholderShown, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-placeholder-shown"))) {
    return { kind: PseudoClassKind.PlaceholderShown, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-placeholder-shown"))) {
    return { kind: PseudoClassKind.PlaceholderShown, value: VENDOR_PREFIX_MS };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("default"))) return { kind: PseudoClassKind.Default };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("checked"))) return { kind: PseudoClassKind.Checked };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("indeterminate"))) return { kind: PseudoClassKind.Indeterminate };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("blank"))) return { kind: PseudoClassKind.Blank };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("valid"))) return { kind: PseudoClassKind.Valid };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("invalid"))) return { kind: PseudoClassKind.Invalid };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("in-range"))) return { kind: PseudoClassKind.InRange };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("out-of-range"))) return { kind: PseudoClassKind.OutOfRange };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("required"))) return { kind: PseudoClassKind.Required };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("optional"))) return { kind: PseudoClassKind.Optional };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("user-valid"))) return { kind: PseudoClassKind.UserValid };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("user-invalid"))) return { kind: PseudoClassKind.UserInvalid };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("autofill"))) {
    // https://html.spec.whatwg.org/multipage/semantics-other.html#selector-autofill
    return { kind: PseudoClassKind.Autofill, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-autofill"))) {
    return { kind: PseudoClassKind.Autofill, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-o-autofill"))) return { kind: PseudoClassKind.Autofill, value: VENDOR_PREFIX_O };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("horizontal"))) {
    // https://webkit.org/blog/363/styling-scrollbars/
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.Horizontal };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("vertical"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.Vertical };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("decrement"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.Decrement };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("increment"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.Increment };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("start"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.Start };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("end"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.End };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("double-button"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.DoubleButton };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("single-button"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.SingleButton };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("no-button"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.NoButton };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("corner-present"))) {
    return { kind: PseudoClassKind.WebkitScrollbar, value: WebKitScrollbarPseudoClass.CornerPresent };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("window-inactive"))) {
    // Not a scrollbar state: WebKit and Blink also take it after `::selection` and `::part()`.
    return { kind: PseudoClassKind.WindowInactive };
  }
  return null;
}

/** Case-insensitive lookup table for `parsePseudoElement`. */
function lookupPseudoElement(name: Bytes): PseudoElement | null {
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("before"))) return { kind: PseudoElementTag.Before };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("after"))) return { kind: PseudoElementTag.After };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("first-line"))) return { kind: PseudoElementTag.FirstLine };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("first-letter"))) return { kind: PseudoElementTag.FirstLetter };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("cue"))) return { kind: PseudoElementTag.Cue };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("cue-region"))) return { kind: PseudoElementTag.CueRegion };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("selection"))) {
    return { kind: PseudoElementTag.Selection, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-selection"))) {
    return { kind: PseudoElementTag.Selection, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("placeholder"))) {
    return { kind: PseudoElementTag.Placeholder, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-input-placeholder"))) {
    return { kind: PseudoElementTag.Placeholder, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-placeholder"))) {
    return { kind: PseudoElementTag.Placeholder, value: VENDOR_PREFIX_MOZ };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-input-placeholder"))) {
    return { kind: PseudoElementTag.Placeholder, value: VENDOR_PREFIX_MS };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("marker"))) return { kind: PseudoElementTag.Marker };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("backdrop"))) return { kind: PseudoElementTag.Backdrop, value: VENDOR_PREFIX_NONE };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-backdrop"))) {
    return { kind: PseudoElementTag.Backdrop, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("file-selector-button"))) {
    return { kind: PseudoElementTag.FileSelectorButton, value: VENDOR_PREFIX_NONE };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-file-upload-button"))) {
    return { kind: PseudoElementTag.FileSelectorButton, value: VENDOR_PREFIX_WEBKIT };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-browse"))) {
    return { kind: PseudoElementTag.FileSelectorButton, value: VENDOR_PREFIX_MS };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Scrollbar };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar-button"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Button };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar-track"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Track };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar-track-piece"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.TrackPiece };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar-thumb"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Thumb };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-scrollbar-corner"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Corner };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-resizer"))) {
    return { kind: PseudoElementTag.WebkitScrollbar, value: WebKitScrollbarPseudoElement.Resizer };
  }
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("view-transition"))) return { kind: PseudoElementTag.ViewTransition };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("details-content"))) return { kind: PseudoElementTag.DetailsContent };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("picker-icon"))) return { kind: PseudoElementTag.PickerIcon };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("checkmark"))) return { kind: PseudoElementTag.Checkmark };
  return null;
}

export class GenericSelectorList implements Value {
  constructor(readonly v: Inline<Pinned<Vec<Pinned<GenericSelector>>>>) {}

  moved(): GenericSelectorList {
    return new GenericSelectorList(this.v.moved());
  }

  static default(): GenericSelectorList {
    return new GenericSelectorList(smallListDefault<Pinned<GenericSelector>>());
  }

  /**
   * Consume `this.v` and return a heap slice — used by `:is()`/`:where()`/
   * `:has()`/`:not()`/`:nth-*(.. of ..)` which store `Box<[Selector]>` to
   * keep `Component` small.
   */
  intoBoxedSelectors(this: Pinned<GenericSelectorList>): Lasting<Pinned<GenericSelector>[]> {
    "use inline";
    const error = this.v;
    const one: [Pinned<GenericSelector>] | ThrownSmallVecGenericSelectorSelectorss1 =
      error.length === 1 ? [error.room[0]] : new ThrownSmallVecGenericSelectorSelectorss1(error);
    if (!(one instanceof ThrownSmallVecGenericSelectorSelectorss1)) return [one[0]];
    return one.error.all();
  }

  static parse(
    parser: Pinned<SelectorParser>,
    input: Pinned<Parser>,
    errorRecovery: ParseErrorRecovery,
    nestingRequirement: NestingRequirement,
  ): GenericSelectorList {
    let state: SelectorParsingState = 0;
    const ref = new Ref<u16>(state);
    let given: Pinned<GenericSelectorList>;
    try {
      given = GenericSelectorList.parseWithState(parser, input, ref, errorRecovery, nestingRequirement);
    } finally {
      state = ref.value;
    }
    return given.moved();
  }

  static parseRelative(
    parser: Pinned<SelectorParser>,
    input: Pinned<Parser>,
    errorRecovery: ParseErrorRecovery,
    nestingRequirement: NestingRequirement,
  ): GenericSelectorList {
    let state: SelectorParsingState = 0;
    const ref = new Ref<u16>(state);
    let given: Pinned<GenericSelectorList>;
    try {
      given = GenericSelectorList.parseRelativeWithState(parser, input, ref, errorRecovery, nestingRequirement);
    } finally {
      state = ref.value;
    }
    return given.moved();
  }

  static parseWithState(
    parser: Pinned<SelectorParser>,
    input: Pinned<Parser>,
    state: Ref<SelectorParsingState>,
    recovery: ParseErrorRecovery,
    nestingRequirement: NestingRequirement,
  ): GenericSelectorList {
    "use inline";
    return GenericSelectorList.parseListWithState(
      parser,
      input,
      state,
      recovery,
      nestingRequirement,
      (a, b, c, d): Pinned<GenericSelector> => {
        return parseSelector(a, b, c, d);
      },
    );
  }

  static parseRelativeWithState(
    parser: Pinned<SelectorParser>,
    input: Pinned<Parser>,
    state: Ref<SelectorParsingState>,
    recovery: ParseErrorRecovery,
    nestingRequirement: NestingRequirement,
  ): GenericSelectorList {
    "use inline";
    return GenericSelectorList.parseListWithState(parser, input, state, recovery, nestingRequirement, (a, b, c, d) => {
      return parseRelativeSelector(a, b, c, d);
    });
  }

  static parseListWithState(
    parser: Pinned<SelectorParser>,
    input: Pinned<Parser>,
    state: Ref<SelectorParsingState>,
    recovery: ParseErrorRecovery,
    nestingRequirement: NestingRequirement,
    parseOne: (
      a: Pinned<SelectorParser>,
      b: Pinned<Parser>,
      c: Ref<SelectorParsingState>,
      d: NestingRequirement,
    ) => Pinned<GenericSelector>,
  ): GenericSelectorList {
    const originalState = state.value;
    const values = pinned(smallListDefault<Pinned<GenericSelector>>());
    for (;;) {
      let sawNesting: boolean = false;
      let selector: Pinned<GenericSelector> | ThrownParseErrorParserError;
      try {
        selector = input.parseUntilBefore_2(DELIMITERS_COMMA, input2 => {
          let selectorState: SelectorParsingState = originalState;
          // A bare `:global` ends with its selector.
          const flags = input2.flags;
          let genericSelector: Pinned<GenericSelector> | ThrownParseErrorParserError;
          try {
            const ref = new Ref<u16>(selectorState);
            try {
              genericSelector = parseOne(parser, input2, ref, nestingRequirement);
            } finally {
              selectorState = ref.value;
            }
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            genericSelector = e;
          }
          input2.flags = flags;
          if ((selectorState & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING) sawNesting = true;
          if (genericSelector instanceof ThrownParseErrorParserError) throw genericSelector;
          return genericSelector;
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        selector = e;
      }
      if (sawNesting) state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
      if (!(selector instanceof ThrownParseErrorParserError)) {
        smallListAppend(values, selector);
      } else {
        const e = selector.error;
        if (recovery === ParseErrorRecovery.DiscardList) throw new ThrownParseErrorParserError(e);
      }
      // Shouldn't have got a selector if getting here.
      const result = caught(() => input.next(), ThrownParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        const tok = result;
        if (tok.kind === CssTokenKind.Comma) continue;
      }
      return new GenericSelectorList(values.moved());
    }
  }

  static fromSelector(selector: Pinned<GenericSelector>): GenericSelectorList {
    "use inline";
    const result = pinned(GenericSelectorList.default());
    smallListAppend(result.v, selector);
    return result.moved();
  }

  deepClone(this: Pinned<GenericSelectorList>): GenericSelectorList {
    const v = pinned(smallListInitCapacity<Pinned<GenericSelector>>(smallListLen(this.v)));
    for (const sel of smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.v)) {
      smallListAppend(v, pinned(sel.deepClone()));
    }
    return new GenericSelectorList(v.moved());
  }

  eql(this: Pinned<GenericSelectorList>, rhs: Pinned<GenericSelectorList>): boolean {
    return eqlSelectorSlice(
      smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.v),
      smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(rhs.v),
    );
  }

  hash(this: Pinned<GenericSelectorList>, hasher: Pinned<Wyhash>): void {
    hashSelectorSlice(smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.v), hasher);
  }
}

/**
 * -- original comment from servo --
 * A Selector stores a sequence of simple selectors and combinators. The
 * iterator classes allow callers to iterate at either the raw sequence level or
 * at the level of sequences of simple selectors separated by combinators. Most
 * callers want the higher-level iterator.
 *
 * We store compound selectors internally right-to-left (in matching order).
 * Additionally, we invert the order of top-level compound selectors so that
 * each one matches left-to-right. This is because matching namespace, local name,
 * id, and class are all relatively cheap, whereas matching pseudo-classes might
 * be expensive (depending on the pseudo-class). Since authors tend to put the
 * pseudo-classes on the right, it's faster to start matching on the left.
 *
 * This reordering doesn't change the semantics of selector matching, and we
 * handle it in to_css to make it invisible to serialization.
 */
export class GenericSelector implements Value {
  constructor(
    readonly specificityAndFlags: SpecificityAndFlags,
    readonly components: Inline<Pinned<Vec<GenericComponent>>>,
  ) {}

  moved(): GenericSelector {
    return new GenericSelector(this.specificityAndFlags, this.components.moved());
  }

  clone(this: Pinned<GenericSelector>): GenericSelector {
    return new GenericSelector(this.specificityAndFlags, vecOf(this.components.all().map(x => cloneGenericComponent(x))));
  }

  /** Parse a selector, without any pseudo-element. */
  static parse(parser: Pinned<SelectorParser>, input: Pinned<Parser>): GenericSelector {
    let state: SelectorParsingState = 0;
    const ref = new Ref<u16>(state);
    let given: Pinned<GenericSelector>;
    try {
      given = parseSelector(parser, input, ref, NestingRequirement.None);
    } finally {
      state = ref.value;
    }
    return given.moved();
  }

  append(this: Pinned<GenericSelector>, component: GenericComponent): void {
    let index: usize;
    block: {
      const all = this.components.all();
      for (let i = 0; i < all.length; i++) {
        const comp = all[i];
        if (comp.kind === GenericComponentKind.Combinator || comp.kind === GenericComponentKind.PseudoElement) {
          index = i;
          break block;
        }
      }
      index = this.components.length;
    }
    this.components.insert(index, component);
  }

  deepClone(this: Pinned<GenericSelector>): GenericSelector {
    const components = pinned(roomy<GenericComponent>(this.components.length));
    for (const component of this.components.all()) components.push(genericComponentDeepClone(component));
    return new GenericSelector(this.specificityAndFlags, components.moved());
  }

  eql(this: Pinned<GenericSelector>, other: Pinned<GenericSelector>): boolean {
    if (!(this.specificityAndFlags.eql(other.specificityAndFlags) && this.components.length === other.components.length)) return false;
    const all = this.components.all();
    const genericComponents = other.components.all();
    const count = Math.min(all.length, genericComponents.length);
    return allFrom(0, count, i => genericComponentEql(all[i], genericComponents[i]));
  }

  hasCombinator(this: Pinned<GenericSelector>): boolean {
    for (const c of this.components.all()) {
      if (c.kind === GenericComponentKind.Combinator) {
        const comb = c.value;
        if (combinatorIsTreeCombinator(comb)) return true;
      }
    }
    return false;
  }

  /** Also true for `::part()` and `::slotted()`. */
  hasPseudoElement(this: Pinned<GenericSelector>): boolean {
    return this.specificityAndFlags.flags !== 0;
  }

  /** Returns count of simple selectors and combinators in the Selector. */
  len(this: Pinned<GenericSelector>): usize {
    return this.components.length;
  }

  static fromComponent(component: GenericComponent): GenericSelector {
    return GenericSelector.fromComponentIn(component, arenaPtrGlobal());
  }

  static fromComponentIn(component: GenericComponent, alloc: true | null): GenericSelector {
    const builder = pinned(SelectorBuilder.initIn(alloc));
    const combinator = genericComponentAsCombinator(component);
    if (combinator !== null) builder.pushCombinator(combinator);
    else builder.pushSimpleSelector(component);
    const result = builder.build(0);
    return new GenericSelector(result.specificityAndFlags, result.components.moved());
  }

  iterRawMatchOrder(this: Pinned<GenericSelector>): RawMatchOrderIterator {
    return new RawMatchOrderIterator(this.components.all(), 0);
  }

  /**
   * Returns an iterator over the sequence of simple selectors and
   * combinators, in parse order (from left to right), starting from
   * `offset`.
   */
  iterRawParseOrderFrom(this: Pinned<GenericSelector>, offset: usize): RawParseOrderFromIter {
    "use inline";
    return new RawParseOrderFromIter(subarray(this.components.room, 0, this.components.length - offset), 0);
  }

  hash(this: Pinned<GenericSelector>, hasher: Pinned<Wyhash>): void {
    "use inline";
    this.specificityAndFlags.hash(hasher);
    for (const c of this.components.all()) genericComponentHash(c, hasher);
  }

  eqlGenericSelectorSelectors(this: Pinned<GenericSelector>, other: Pinned<GenericSelector>): boolean {
    return this.eql(other);
  }

  hashWyhash(this: Pinned<GenericSelector>, hasher: Pinned<Wyhash>): void {
    "use inline";
    this.hash(hasher);
  }
}

class RawMatchOrderIterator implements Value {
  constructor(
    public slice: Lasting<GenericComponent[]>,
    public i: usize,
  ) {}

  next(this: Pinned<RawMatchOrderIterator>): GenericComponent | null {
    "use inline";
    if (this.i >= this.slice.length) return null;
    const result = this.slice[this.i];
    this.i++;
    return result;
  }
}

class RawParseOrderFromIter implements Value {
  constructor(
    public slice: Lasting<GenericComponent[]>,
    public i: usize,
  ) {}

  next(this: Pinned<RawParseOrderFromIter>): GenericComponent | null {
    "use inline";
    if (this.i >= this.slice.length) return null;
    const result = this.slice[this.slice.length - 1 - this.i];
    this.i++;
    return result;
  }
}

/**
 * A CSS simple selector or combinator. We store both in the same enum for
 * optimal packing and cache performance, see [1].
 *
 * [1] https://bugzilla.mozilla.org/show_bug.cgi?id=1357973
 */
export const enum GenericComponentKind {
  Combinator,
  ExplicitAnyNamespace,
  ExplicitNoNamespace,
  DefaultNamespace,
  Namespace,
  ExplicitUniversalType,
  LocalName,
  Id,
  Class,
  AttributeInNoNamespaceExists,
  AttributeInNoNamespace,
  /** Use a Box in the less common cases with more data to keep size_of::<Component>() small. */
  AttributeOther,
  /** Pseudo-classes */
  Negation,
  Root,
  Empty,
  Scope,
  Nth,
  NthOf,
  NonTsPseudoClass,
  /**
   * The ::slotted() pseudo-element:
   *
   * https://drafts.csswg.org/css-scoping/#slotted-pseudo
   *
   * The selector here is a compound selector, that is, no combinators.
   *
   * NOTE(emilio): This should support a list of selectors, but as of this
   * writing no other browser does, and that allows them to put ::slotted()
   * in the rule hash, so we do that too.
   *
   * See https://github.com/w3c/csswg-drafts/issues/2158
   */
  Slotted,
  /**
   * The `::part` pseudo-element.
   *   https://drafts.csswg.org/css-shadow-parts/#part
   */
  Part,
  /**
   * The `:host` pseudo-class:
   *
   * https://drafts.csswg.org/css-scoping/#host-selector
   *
   * NOTE(emilio): This should support a list of selectors, but as of this
   * writing no other browser does, and that allows them to put :host()
   * in the rule hash, so we do that too.
   *
   * See https://github.com/w3c/csswg-drafts/issues/2158
   */
  Host,
  /**
   * The `:where` pseudo-class.
   *
   * https://drafts.csswg.org/selectors/#zero-matches
   *
   * The inner argument is conceptually a SelectorList, but we move the
   * selectors to the heap to keep Component small.
   */
  Where,
  /**
   * The `:is` pseudo-class.
   *
   * https://drafts.csswg.org/selectors/#matches-pseudo
   *
   * Same comment as above re. the argument.
   */
  Is,
  Any,
  /**
   * The `:has` pseudo-class.
   *
   * https://www.w3.org/TR/selectors/#relational
   */
  Has,
  /** An implementation-dependent pseudo-element selector. */
  PseudoElement,
  /**
   * A nesting selector:
   *
   * https://drafts.csswg.org/css-nesting-1/#nest-selector
   *
   * NOTE: This is a lightningcss addition.
   */
  Nesting,
}
export type GenericComponent =
  | { readonly kind: GenericComponentKind.Combinator; readonly value: Combinator }
  | { readonly kind: GenericComponentKind.ExplicitAnyNamespace }
  | { readonly kind: GenericComponentKind.ExplicitNoNamespace }
  | { readonly kind: GenericComponentKind.DefaultNamespace; readonly value: Bytes }
  | { readonly kind: GenericComponentKind.Namespace; readonly prefix: Bytes; readonly url: Bytes }
  | { readonly kind: GenericComponentKind.ExplicitUniversalType }
  | { readonly kind: GenericComponentKind.LocalName; readonly value: LocalName }
  | { readonly kind: GenericComponentKind.Id; readonly value: IdentOrRef }
  | { readonly kind: GenericComponentKind.Class; readonly value: IdentOrRef }
  | { readonly kind: GenericComponentKind.AttributeInNoNamespaceExists; readonly localName: Bytes; readonly localNameLower: Bytes }
  | {
      readonly kind: GenericComponentKind.AttributeInNoNamespace;
      readonly localName: Bytes;
      readonly operator: AttrSelectorOperator;
      readonly value: Bytes;
      readonly caseSensitivity: ParsedCaseSensitivity;
      readonly neverMatches: boolean;
    }
  | { readonly kind: GenericComponentKind.AttributeOther; readonly value: Pinned<AttrSelectorWithOptionalNamespace> }
  | { readonly kind: GenericComponentKind.Negation; readonly value: Lasting<Pinned<GenericSelector>[]> }
  | { readonly kind: GenericComponentKind.Root }
  | { readonly kind: GenericComponentKind.Empty }
  | { readonly kind: GenericComponentKind.Scope }
  | { readonly kind: GenericComponentKind.Nth; readonly value: NthSelectorData }
  | { readonly kind: GenericComponentKind.NthOf; readonly value: NthOfSelectorData }
  | { readonly kind: GenericComponentKind.NonTsPseudoClass; readonly value: PseudoClass }
  | { readonly kind: GenericComponentKind.Slotted; readonly value: Pinned<GenericSelector> }
  | { readonly kind: GenericComponentKind.Part; readonly value: Lasting<Bytes[]> }
  | { readonly kind: GenericComponentKind.Host; readonly value: Pinned<GenericSelector> | null }
  | { readonly kind: GenericComponentKind.Where; readonly value: Lasting<Pinned<GenericSelector>[]> }
  | { readonly kind: GenericComponentKind.Is; readonly value: Lasting<Pinned<GenericSelector>[]> }
  | { readonly kind: GenericComponentKind.Any; readonly vendorPrefix: VendorPrefix; readonly selectors: Lasting<Pinned<GenericSelector>[]> }
  | { readonly kind: GenericComponentKind.Has; readonly value: Lasting<Pinned<GenericSelector>[]> }
  | { readonly kind: GenericComponentKind.PseudoElement; readonly value: PseudoElement }
  | { readonly kind: GenericComponentKind.Nesting };

export function genericComponentAsClass(self: GenericComponent): IdentOrRef | null {
  "use inline";
  if (self.kind === GenericComponentKind.Class) return self.value;
  return null;
}

function genericComponentDeepClone(self: GenericComponent): GenericComponent {
  // Hand-written variant-walk.
  // Borrowed payloads are copied; owning containers (`Vec`/`Box`) recurse.
  switch (self.kind) {
    case GenericComponentKind.Combinator:
      return { kind: GenericComponentKind.Combinator, value: self.value };
    case GenericComponentKind.ExplicitAnyNamespace:
      return { kind: GenericComponentKind.ExplicitAnyNamespace };
    case GenericComponentKind.ExplicitNoNamespace:
      return { kind: GenericComponentKind.ExplicitNoNamespace };
    case GenericComponentKind.DefaultNamespace:
      return { kind: GenericComponentKind.DefaultNamespace, value: self.value };
    case GenericComponentKind.Namespace:
      return { kind: GenericComponentKind.Namespace, prefix: self.prefix, url: self.url };
    case GenericComponentKind.ExplicitUniversalType:
      return { kind: GenericComponentKind.ExplicitUniversalType };
    case GenericComponentKind.LocalName:
      return { kind: GenericComponentKind.LocalName, value: self.value.deepClone() };
    case GenericComponentKind.Id:
      return { kind: GenericComponentKind.Id, value: self.value };
    case GenericComponentKind.Class:
      return { kind: GenericComponentKind.Class, value: self.value };
    case GenericComponentKind.AttributeInNoNamespaceExists:
      return { kind: GenericComponentKind.AttributeInNoNamespaceExists, localName: self.localName, localNameLower: self.localNameLower };
    case GenericComponentKind.AttributeInNoNamespace: {
      const { localName, operator, value, caseSensitivity, neverMatches } = self;
      return { kind: GenericComponentKind.AttributeInNoNamespace, localName, operator, value, caseSensitivity, neverMatches };
    }
    case GenericComponentKind.AttributeOther:
      return { kind: GenericComponentKind.AttributeOther, value: pinned(self.value.deepClone()) };
    case GenericComponentKind.Negation: {
      const s = self.value;
      return { kind: GenericComponentKind.Negation, value: deepCloneSelectorSlice(s) };
    }
    case GenericComponentKind.Root:
      return { kind: GenericComponentKind.Root };
    case GenericComponentKind.Empty:
      return { kind: GenericComponentKind.Empty };
    case GenericComponentKind.Scope:
      return { kind: GenericComponentKind.Scope };
    case GenericComponentKind.Nth:
      return { kind: GenericComponentKind.Nth, value: self.value };
    case GenericComponentKind.NthOf:
      return { kind: GenericComponentKind.NthOf, value: self.value.deepClone() };
    case GenericComponentKind.NonTsPseudoClass:
      return { kind: GenericComponentKind.NonTsPseudoClass, value: pseudoClassDeepClone(self.value) };
    case GenericComponentKind.Slotted:
      return { kind: GenericComponentKind.Slotted, value: pinned(self.value.deepClone()) };
    case GenericComponentKind.Part: {
      const p = self.value;
      return { kind: GenericComponentKind.Part, value: mappedList<Bytes, Bytes>(p, item => item).all() };
    }
    case GenericComponentKind.Host: {
      const h = self.value;
      return { kind: GenericComponentKind.Host, value: h !== null ? pinned(h.deepClone()) : null };
    }
    case GenericComponentKind.Where: {
      const s = self.value;
      return { kind: GenericComponentKind.Where, value: deepCloneSelectorSlice(s) };
    }
    case GenericComponentKind.Is: {
      const s = self.value;
      return { kind: GenericComponentKind.Is, value: deepCloneSelectorSlice(s) };
    }
    case GenericComponentKind.Any: {
      const vendorPrefix = self.vendorPrefix;
      const selectors = self.selectors;
      return { kind: GenericComponentKind.Any, vendorPrefix, selectors: deepCloneSelectorSlice(selectors) };
    }
    case GenericComponentKind.Has: {
      const s = self.value;
      return { kind: GenericComponentKind.Has, value: deepCloneSelectorSlice(s) };
    }
    case GenericComponentKind.PseudoElement:
      return { kind: GenericComponentKind.PseudoElement, value: pseudoElementDeepClone(self.value) };
    case GenericComponentKind.Nesting:
      return { kind: GenericComponentKind.Nesting };
  }
}

export function genericComponentEql(self: GenericComponent, rhs: GenericComponent): boolean {
  let a: Lasting<Pinned<GenericSelector>[]>;
  let b: Lasting<Pinned<GenericSelector>[]>;
  arm: {
    switch (self.kind) {
      case GenericComponentKind.Combinator:
        if (rhs.kind === GenericComponentKind.Combinator) return combinatorEql(self.value, rhs.value);
        break;
      case GenericComponentKind.ExplicitAnyNamespace:
        if (rhs.kind === GenericComponentKind.ExplicitAnyNamespace) return true;
        break;
      case GenericComponentKind.ExplicitNoNamespace:
        if (rhs.kind === GenericComponentKind.ExplicitNoNamespace) return true;
        break;
      case GenericComponentKind.ExplicitUniversalType:
        if (rhs.kind === GenericComponentKind.ExplicitUniversalType) return true;
        break;
      case GenericComponentKind.Root:
        if (rhs.kind === GenericComponentKind.Root) return true;
        break;
      case GenericComponentKind.Empty:
        if (rhs.kind === GenericComponentKind.Empty) return true;
        break;
      case GenericComponentKind.Scope:
        if (rhs.kind === GenericComponentKind.Scope) return true;
        break;
      case GenericComponentKind.Nesting:
        if (rhs.kind === GenericComponentKind.Nesting) return true;
        break;
      case GenericComponentKind.DefaultNamespace:
        if (rhs.kind === GenericComponentKind.DefaultNamespace) return isSame(self.value, rhs.value);
        break;
      case GenericComponentKind.Namespace:
        if (rhs.kind === GenericComponentKind.Namespace) {
          const { prefix: ap, url: au } = self;
          const { prefix: bp, url: bu } = rhs;
          return genericsEqlCssEql_U8s(ap, bp) && isSame(au, bu);
        }
        break;
      case GenericComponentKind.LocalName:
        if (rhs.kind === GenericComponentKind.LocalName) return self.value.eql(rhs.value);
        break;
      case GenericComponentKind.Id:
        if (rhs.kind === GenericComponentKind.Id) return identOrRefEql(self.value, rhs.value);
        break;
      case GenericComponentKind.Class:
        if (rhs.kind === GenericComponentKind.Class) return identOrRefEql(self.value, rhs.value);
        break;
      case GenericComponentKind.AttributeInNoNamespaceExists:
        if (rhs.kind === GenericComponentKind.AttributeInNoNamespaceExists) {
          const { localName: an, localNameLower: al } = self;
          const { localName: bn, localNameLower: bl } = rhs;
          return genericsEqlCssEql_U8s(an, bn) && genericsEqlCssEql_U8s(al, bl);
        }
        break;
      case GenericComponentKind.AttributeInNoNamespace:
        if (rhs.kind === GenericComponentKind.AttributeInNoNamespace) {
          const { localName: an, operator: ao, value: av, caseSensitivity: ac, neverMatches: am } = self;
          const { localName: bn, operator: bo, value: bv, caseSensitivity: bc, neverMatches: bm } = rhs;
          return genericsEqlCssEql_U8s(an, bn) && ao === bo && ac === bc && am === bm && isSame(av, bv);
        }
        break;
      case GenericComponentKind.AttributeOther:
        if (rhs.kind === GenericComponentKind.AttributeOther) return self.value.eql(rhs.value);
        break;
      case GenericComponentKind.Negation:
        if (rhs.kind === GenericComponentKind.Negation) {
          const a2 = self.value;
          const rhsB = rhs.value;
          a = a2;
          b = rhsB;
          break arm;
        }
        break;
      case GenericComponentKind.Where:
        if (rhs.kind === GenericComponentKind.Where) {
          const a2 = self.value;
          const rhsB = rhs.value;
          a = a2;
          b = rhsB;
          break arm;
        }
        break;
      case GenericComponentKind.Is:
        if (rhs.kind === GenericComponentKind.Is) {
          const a2 = self.value;
          const rhsB = rhs.value;
          a = a2;
          b = rhsB;
          break arm;
        }
        break;
      case GenericComponentKind.Has:
        if (rhs.kind === GenericComponentKind.Has) {
          const a2 = self.value;
          const rhsB = rhs.value;
          a = a2;
          b = rhsB;
          break arm;
        }
        break;
      case GenericComponentKind.Nth:
        if (rhs.kind === GenericComponentKind.Nth) return self.value.eql(rhs.value);
        break;
      case GenericComponentKind.NthOf:
        if (rhs.kind === GenericComponentKind.NthOf) return self.value.eql(rhs.value);
        break;
      case GenericComponentKind.NonTsPseudoClass:
        if (rhs.kind === GenericComponentKind.NonTsPseudoClass) return pseudoClassEql(self.value, rhs.value);
        break;
      case GenericComponentKind.Slotted:
        if (rhs.kind === GenericComponentKind.Slotted) return self.value.eql(rhs.value);
        break;
      case GenericComponentKind.Part:
        if (rhs.kind === GenericComponentKind.Part) {
          const a = self.value;
          const b = rhs.value;
          if (a.length !== b.length) return false;
          const count = Math.min(a.length, b.length);
          return allFrom(0, count, i => genericsEqlCssEql_U8s(a[i], b[i]));
        }
        break;
      case GenericComponentKind.Host:
        if (rhs.kind === GenericComponentKind.Host) {
          const a = self.value;
          const b = rhs.value;
          if (a === null && b === null) return true;
          if (a !== null && b !== null) return a.eql(b);
          return false;
        }
        break;
      case GenericComponentKind.Any:
        if (rhs.kind === GenericComponentKind.Any) {
          const ap = self.vendorPrefix;
          const asel = self.selectors;
          const bp = rhs.vendorPrefix;
          const bsel = rhs.selectors;
          return ap === bp && eqlSelectorSlice(asel, bsel);
        }
        break;
      case GenericComponentKind.PseudoElement:
        if (rhs.kind === GenericComponentKind.PseudoElement) return pseudoElementEql(self.value, rhs.value);
        break;
    }
    return false;
  }
  return eqlSelectorSlice(a, b);
}

export function genericComponentAsCombinator(self: GenericComponent): Combinator | null {
  "use inline";
  if (self.kind === GenericComponentKind.Combinator) return self.value;
  return null;
}

function genericComponentConvertHelperIs(s: Lasting<Pinned<GenericSelector>[]>): GenericComponent {
  return { kind: GenericComponentKind.Is, value: s };
}

function genericComponentConvertHelperWhere(s: Lasting<Pinned<GenericSelector>[]>): GenericComponent {
  return { kind: GenericComponentKind.Where, value: s };
}

function genericComponentConvertHelperAny(s: Lasting<Pinned<GenericSelector>[]>, prefix: VendorPrefix): GenericComponent {
  return { kind: GenericComponentKind.Any, vendorPrefix: prefix, selectors: s };
}

/** Returns true if this is a combinator. */
export function genericComponentIsCombinator(self: GenericComponent): boolean {
  "use inline";
  if (self.kind === GenericComponentKind.Combinator) return true;
  return false;
}

function genericComponentHash(self: GenericComponent, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case GenericComponentKind.Combinator: {
      const c = self.value;
      hasher.update(bytesOf32(0));
      combinatorHash(c, hasher);
      return;
    }
    case GenericComponentKind.ExplicitAnyNamespace:
      hasher.update(bytesOf32(1));
      return;
    case GenericComponentKind.ExplicitNoNamespace:
      hasher.update(bytesOf32(2));
      return;
    case GenericComponentKind.DefaultNamespace: {
      const u = self.value;
      hasher.update(bytesOf32(3));
      hasher.update(u);
      return;
    }
    case GenericComponentKind.Namespace: {
      const { prefix, url } = self;
      hasher.update(bytesOf32(4));
      identIdentHash(prefix, hasher);
      hasher.update(url);
      return;
    }
    case GenericComponentKind.ExplicitUniversalType:
      hasher.update(bytesOf32(5));
      return;
    case GenericComponentKind.LocalName: {
      const ln = self.value;
      hasher.update(bytesOf32(6));
      ln.hash(hasher);
      return;
    }
    case GenericComponentKind.Id: {
      const i = self.value;
      hasher.update(bytesOf32(7));
      identOrRefHash(i, hasher);
      return;
    }
    case GenericComponentKind.Class: {
      const i = self.value;
      hasher.update(bytesOf32(8));
      identOrRefHash(i, hasher);
      return;
    }
    case GenericComponentKind.AttributeInNoNamespaceExists: {
      const { localName, localNameLower } = self;
      hasher.update(bytesOf32(9));
      identIdentHash(localName, hasher);
      identIdentHash(localNameLower, hasher);
      return;
    }
    case GenericComponentKind.AttributeInNoNamespace: {
      const { localName, operator, value, caseSensitivity, neverMatches } = self;
      hasher.update(bytesOf32(10));
      identIdentHash(localName, hasher);
      attrSelectorOperatorHash(operator, hasher);
      hasher.update(value);
      parsedCaseSensitivityHash(caseSensitivity, hasher);
      hasher.update(oneByte(bitOf(neverMatches)));
      return;
    }
    case GenericComponentKind.AttributeOther: {
      const a = self.value;
      hasher.update(bytesOf32(11));
      a.hash(hasher);
      return;
    }
    case GenericComponentKind.Negation: {
      const s = self.value;
      hasher.update(bytesOf32(12));
      hashSelectorSlice(s, hasher);
      return;
    }
    case GenericComponentKind.Root:
      hasher.update(bytesOf32(13));
      return;
    case GenericComponentKind.Empty:
      hasher.update(bytesOf32(14));
      return;
    case GenericComponentKind.Scope:
      hasher.update(bytesOf32(15));
      return;
    case GenericComponentKind.Nth: {
      const n = self.value;
      hasher.update(bytesOf32(16));
      n.hash(hasher);
      return;
    }
    case GenericComponentKind.NthOf: {
      const n = self.value;
      hasher.update(bytesOf32(17));
      n.hash(hasher);
      return;
    }
    case GenericComponentKind.NonTsPseudoClass: {
      const p = self.value;
      hasher.update(bytesOf32(18));
      pseudoClassHash(p, hasher);
      return;
    }
    case GenericComponentKind.Slotted: {
      const s = self.value;
      hasher.update(bytesOf32(19));
      s.hash(hasher);
      return;
    }
    case GenericComponentKind.Part: {
      const p = self.value;
      hasher.update(bytesOf32(20));
      for (const id of p) identIdentHash(id, hasher);
      return;
    }
    case GenericComponentKind.Host: {
      const h = self.value;
      hasher.update(bytesOf32(21));
      if (h !== null) {
        h.hash(hasher);
        return;
      }
      return;
    }
    case GenericComponentKind.Where: {
      const s = self.value;
      hasher.update(bytesOf32(22));
      hashSelectorSlice(s, hasher);
      return;
    }
    case GenericComponentKind.Is: {
      const s = self.value;
      hasher.update(bytesOf32(23));
      hashSelectorSlice(s, hasher);
      return;
    }
    case GenericComponentKind.Any: {
      const vendorPrefix = self.vendorPrefix;
      const selectors = self.selectors;
      hasher.update(bytesOf32(24));
      vendorPrefixHash(vendorPrefix, hasher);
      hashSelectorSlice(selectors, hasher);
      return;
    }
    case GenericComponentKind.Has: {
      const s = self.value;
      hasher.update(bytesOf32(25));
      hashSelectorSlice(s, hasher);
      return;
    }
    case GenericComponentKind.PseudoElement: {
      const pe = self.value;
      hasher.update(bytesOf32(26));
      pseudoElementHash(pe, hasher);
      return;
    }
    case GenericComponentKind.Nesting:
      // Hash a variant tag, then the payload.
      hasher.update(bytesOf32(27));
      return;
  }
}

/**
 * The properties that comprise an :nth- pseudoclass as of Selectors 3 (e.g.,
 * nth-child(An+B)).
 * https://www.w3.org/TR/selectors-3/#nth-child-pseudo
 */
class NthSelectorData implements Value {
  constructor(
    readonly ty: NthType,
    readonly isFunction: boolean,
    readonly a: i32,
    readonly b: i32,
  ) {}

  equals(nthSelectorData: NthSelectorData): boolean {
    return (
      this.ty === nthSelectorData.ty &&
      this.isFunction === nthSelectorData.isFunction &&
      this.a === nthSelectorData.a &&
      this.b === nthSelectorData.b
    );
  }

  eql(other: NthSelectorData): boolean {
    return this.equals(other);
  }

  /** Returns selector data for :only-{child,of-type} */
  static only(ofType: boolean): NthSelectorData {
    "use inline";
    return new NthSelectorData(ofType ? NthType.OnlyOfType : NthType.OnlyChild, /* isFunction */ false, /* a */ 0, /* b */ 1);
  }

  /** Returns selector data for :first-{child,of-type} */
  static first(ofType: boolean): NthSelectorData {
    "use inline";
    return new NthSelectorData(ofType ? NthType.OfType : NthType.Child, /* isFunction */ false, /* a */ 0, /* b */ 1);
  }

  /** Returns selector data for :last-{child,of-type} */
  static last(ofType: boolean): NthSelectorData {
    "use inline";
    return new NthSelectorData(ofType ? NthType.LastOfType : NthType.LastChild, /* isFunction */ false, /* a */ 0, /* b */ 1);
  }

  writeStart(dest: Pinned<Printer>, isFunction: boolean): true | ThrownPrintErr {
    const ty = this.ty;
    let x: string;
    switch (ty) {
      case NthType.Child:
        if (isFunction) x = ":nth-child(";
        else x = ":first-child";
        break;
      case NthType.LastChild:
        if (isFunction) x = ":nth-last-child(";
        else x = ":last-child";
        break;
      case NthType.OfType:
        if (isFunction) x = ":nth-of-type(";
        else x = ":first-of-type";
        break;
      case NthType.LastOfType:
        if (isFunction) x = ":nth-last-of-type(";
        else x = ":last-of-type";
        break;
      case NthType.OnlyChild:
        x = ":only-child";
        break;
      case NthType.OnlyOfType:
        x = ":only-of-type";
        break;
      case NthType.Col:
        x = ":nth-col(";
        break;
      default:
        x = ":nth-last-col(";
        break;
    }
    return dest.writeStrString(x);
  }

  getIsFunction(): boolean {
    "use inline";
    // There is no `:first-col`.
    const ty = this.ty;
    return ty === NthType.Col || ty === NthType.LastCol || this.a !== 0 || this.b !== 1;
  }

  static numberSign(num: i32): string {
    "use inline";
    if (num >= 0) return "+";
    return "";
  }

  writeAffine(dest: Pinned<Printer>): true | ThrownPrintErr {
    // PERF: this could be made faster
    if (this.a === 0 && this.b === 0) return dest.writeChar(ch("0"));
    if (this.a === 1 && this.b === 0) return dest.writeChar(ch("n"));
    if (this.a === -1 && this.b === 0) return dest.writeStrString("-n");
    if (this.b === 0) {
      return dest.writeFmt(`${this.a}n`);
    }
    if (this.a === 2 && this.b === 1) return dest.writeStrString("odd");
    if (this.a === 0) {
      return dest.writeFmt(`${this.b}`);
    }
    if (this.a === 1) {
      return dest.writeFmt(`n${NthSelectorData.numberSign(this.b)}${this.b}`);
    }
    if (this.a === -1) {
      return dest.writeFmt(`-n${NthSelectorData.numberSign(this.b)}${this.b}`);
    }
    return dest.writeFmt(`${this.a}n${NthSelectorData.numberSign(this.b)}${this.b}`);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    hasher.update(bytesOf32(this.ty));
    hasher.update(oneByte(bitOf(this.isFunction)));
    hasher.update(bytesOf32(this.a >>> 0));
    hasher.update(bytesOf32(this.b >>> 0));
  }
}

/**
 * The properties that comprise an :nth- pseudoclass as of Selectors 4 (e.g.,
 * nth-child(An+B [of S]?)).
 * https://www.w3.org/TR/selectors-4/#nth-child-pseudo
 */
class NthOfSelectorData implements Value {
  constructor(
    readonly data: NthSelectorData,
    readonly selectors: Lasting<Pinned<GenericSelector>[]>,
  ) {}

  clone(): NthOfSelectorData {
    return new NthOfSelectorData(
      this.data,
      this.selectors.map(x => x.clone()),
    );
  }

  eql(rhs: NthOfSelectorData): boolean {
    "use inline";
    return this.data.eql(rhs.data) && eqlSelectorSlice(this.selectors, rhs.selectors);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    this.data.hash(hasher);
    hashSelectorSlice(this.selectors, hasher);
  }

  deepClone(): NthOfSelectorData {
    return new NthOfSelectorData(this.data, deepCloneSelectorSlice(this.selectors));
  }
}

/** Whether we are after any of the pseudo-like things. */
function selectorParsingStateAfterAnyPseudo(self: SelectorParsingState): boolean {
  "use inline";
  return (
    (self & (SELECTOR_PARSING_STATE_AFTER_PART | SELECTOR_PARSING_STATE_AFTER_SLOTTED | SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT)) !== 0
  );
}

function selectorParsingStateAllowsPseudos(self: SelectorParsingState): boolean {
  "use inline";
  return (
    (self & SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT) !== SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT &&
    (self & SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS) !== SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS
  );
}

function selectorParsingStateAllowsPart(self: SelectorParsingState): boolean {
  "use inline";
  return (
    (self & SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS) !== SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS &&
    !selectorParsingStateAfterAnyPseudo(self)
  );
}

function selectorParsingStateAllowsSlotted(self: SelectorParsingState): boolean {
  return selectorParsingStateAllowsPart(self);
}

function selectorParsingStateAllowsTreeStructuralPseudoClasses(self: SelectorParsingState): boolean {
  return !selectorParsingStateAfterAnyPseudo(self);
}

function selectorParsingStateAllowsNonFunctionalPseudoClasses(self: SelectorParsingState): boolean {
  "use inline";
  return (
    (self & SELECTOR_PARSING_STATE_AFTER_SLOTTED) !== SELECTOR_PARSING_STATE_AFTER_SLOTTED &&
    (self & SELECTOR_PARSING_STATE_AFTER_NON_STATEFUL_PSEUDO_ELEMENT) !== SELECTOR_PARSING_STATE_AFTER_NON_STATEFUL_PSEUDO_ELEMENT
  );
}

function selectorParsingStateAllowsCombinators(self: SelectorParsingState): boolean {
  return (self & SELECTOR_PARSING_STATE_DISALLOW_COMBINATORS) !== SELECTOR_PARSING_STATE_DISALLOW_COMBINATORS;
}

function selectorParsingStateAllowsCustomFunctionalPseudoClasses(self: SelectorParsingState, isValidAfterPart: boolean): boolean {
  "use inline";
  return (
    (self & (SELECTOR_PARSING_STATE_AFTER_SLOTTED | SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT)) === 0 &&
    (isValidAfterPart || (self & SELECTOR_PARSING_STATE_AFTER_PART) !== SELECTOR_PARSING_STATE_AFTER_PART)
  );
}

export class SpecificityAndFlags implements Value {
  constructor(
    /**
     * There are two free bits here, since we use ten bits for each specificity
     * kind (id, class, element).
     */
    readonly specificity: u32,
    /** There's padding after this field due to the size of the flags. */
    readonly flags: SelectorFlags,
  ) {}

  equals(specificityAndFlags: SpecificityAndFlags): boolean {
    return this.specificity === specificityAndFlags.specificity && this.flags === specificityAndFlags.flags;
  }

  eql(other: SpecificityAndFlags): boolean {
    return this.equals(other);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    hasher.update(bytesOf32(this.specificity));
    hasher.update(oneByte(this.flags));
  }
}

/** How to treat invalid selectors in a selector list. */
export const enum ParseErrorRecovery {
  /**
   * Discard the entire selector list, this is the default behavior for
   * almost all of CSS.
   */
  DiscardList,
  /**
   * Ignore invalid selectors, potentially creating an empty selector list.
   *
   * This is the error recovery mode of :is() and :where()
   */
  IgnoreInvalidSelector,
}

export const enum NestingRequirement {
  None,
  Prefixed,
  Contained,
  Implicit,
  /** Directly in `@scope`: a leading combinator follows `&`, and nothing else is added. */
  Scoped,
}

function combinatorHash(self: Combinator, hasher: Pinned<Wyhash>): void {
  switch (self) {
    case Combinator.Child:
      hasher.update(bytesOf32(0));
      return;
    case Combinator.Descendant:
      hasher.update(bytesOf32(1));
      return;
    case Combinator.NextSibling:
      hasher.update(bytesOf32(2));
      return;
    case Combinator.LaterSibling:
      hasher.update(bytesOf32(3));
      return;
    case Combinator.PseudoElement:
      hasher.update(bytesOf32(4));
      return;
    case Combinator.SlotAssignment:
      hasher.update(bytesOf32(5));
      return;
    case Combinator.Part:
      hasher.update(bytesOf32(6));
      return;
    case Combinator.DeepDescendant:
      hasher.update(bytesOf32(7));
      return;
    default:
      hasher.update(bytesOf32(8));
      return;
  }
}

export const enum Combinator {
  Child,
  Descendant,
  NextSibling,
  LaterSibling,
  /**
   * A dummy combinator we use to the left of pseudo-elements.
   *
   * It serializes as the empty string, and acts effectively as a child
   * combinator in most cases.  If we ever actually start using a child
   * combinator for this, we will need to fix up the way hashes are computed
   * for revalidation selectors.
   */
  PseudoElement,
  /**
   * Another combinator used for ::slotted(), which represent the jump from
   * a node to its assigned slot.
   */
  SlotAssignment,
  /**
   * Another combinator used for `::part()`, which represents the jump from
   * the part to the containing shadow host.
   */
  Part,
  /**
   * Non-standard Vue >>> combinator.
   * https://vue-loader.vuejs.org/guide/scoped-css.html#deep-selectors
   */
  DeepDescendant,
  /**
   * Non-standard /deep/ combinator.
   * Appeared in early versions of the css-scoping-1 specification:
   * https://www.w3.org/TR/2014/WD-css-scoping-1-20140403/#deep-combinator
   * And still supported as an alias for >>> by Vue.
   */
  Deep,
}

function combinatorIsTreeCombinator(self: Combinator): boolean {
  "use inline";
  if (self === Combinator.Child || self === Combinator.Descendant || self === Combinator.NextSibling || self === Combinator.LaterSibling)
    return true;
  return false;
}

const enum SelectorParseErrorKindTag {
  InvalidState,
  ClassNeedsIdent,
  PseudoElementExpectedIdent,
  UnsupportedPseudoClassOrElement,
  NoQualifiedNameInAttributeSelector,
  UnexpectedTokenInAttributeSelector,
  UnexpectedSelectorAfterPseudoElement,
  InvalidQualNameInAttr,
  ExpectedBarInAttr,
  EmptySelector,
  DanglingCombinator,
  InvalidPseudoClassAfterWebkitScrollbar,
  InvalidPseudoClassAfterPseudoElement,
  MissingNestingSelector,
  MissingNestingPrefix,
  ExpectedNamespace,
  BadValueInAttr,
  ExplicitNamespaceUnexpectedToken,
  UnexpectedIdent,
  AmbiguousCssModuleClass,
}
type SelectorParseErrorKind =
  | { readonly kind: SelectorParseErrorKindTag.InvalidState }
  | { readonly kind: SelectorParseErrorKindTag.ClassNeedsIdent; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.PseudoElementExpectedIdent; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement; readonly value: Bytes }
  | { readonly kind: SelectorParseErrorKindTag.NoQualifiedNameInAttributeSelector; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.UnexpectedTokenInAttributeSelector; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.InvalidQualNameInAttr; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.ExpectedBarInAttr; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.EmptySelector }
  | { readonly kind: SelectorParseErrorKindTag.DanglingCombinator }
  | { readonly kind: SelectorParseErrorKindTag.InvalidPseudoClassAfterWebkitScrollbar }
  | { readonly kind: SelectorParseErrorKindTag.InvalidPseudoClassAfterPseudoElement }
  | { readonly kind: SelectorParseErrorKindTag.MissingNestingSelector }
  | { readonly kind: SelectorParseErrorKindTag.MissingNestingPrefix }
  | { readonly kind: SelectorParseErrorKindTag.ExpectedNamespace; readonly value: Bytes }
  | { readonly kind: SelectorParseErrorKindTag.BadValueInAttr; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.ExplicitNamespaceUnexpectedToken; readonly value: Token }
  | { readonly kind: SelectorParseErrorKindTag.UnexpectedIdent; readonly value: Bytes }
  | { readonly kind: SelectorParseErrorKindTag.AmbiguousCssModuleClass; readonly value: Bytes };

function selectorParseErrorKindIntoDefaultParserError(self: SelectorParseErrorKind): ParserError {
  return { kind: ParserErrorTag.selector_error, value: selectorParseErrorKindIntoSelectorError(self) };
}

function selectorParseErrorKindIntoSelectorError(self: SelectorParseErrorKind): SelectorError {
  // `error.rs::SelectorError` variants are snake_case
  // (`#[allow(non_camel_case_types)]`).
  switch (self.kind) {
    case SelectorParseErrorKindTag.InvalidState:
      return { kind: SelectorErrorKind.invalid_state };
    case SelectorParseErrorKindTag.ClassNeedsIdent: {
      const token = self.value;
      return { kind: SelectorErrorKind.class_needs_ident, value: token };
    }
    case SelectorParseErrorKindTag.PseudoElementExpectedIdent: {
      const token = self.value;
      return { kind: SelectorErrorKind.pseudo_element_expected_ident, value: token };
    }
    case SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement: {
      const name = self.value;
      return { kind: SelectorErrorKind.unsupported_pseudo_class_or_element, value: name };
    }
    case SelectorParseErrorKindTag.NoQualifiedNameInAttributeSelector: {
      const token = self.value;
      return { kind: SelectorErrorKind.no_qualified_name_in_attribute_selector, value: token };
    }
    case SelectorParseErrorKindTag.UnexpectedTokenInAttributeSelector: {
      const token = self.value;
      return { kind: SelectorErrorKind.unexpected_token_in_attribute_selector, value: token };
    }
    case SelectorParseErrorKindTag.InvalidQualNameInAttr: {
      const token = self.value;
      return { kind: SelectorErrorKind.invalid_qual_name_in_attr, value: token };
    }
    case SelectorParseErrorKindTag.ExpectedBarInAttr: {
      const token = self.value;
      return { kind: SelectorErrorKind.expected_bar_in_attr, value: token };
    }
    case SelectorParseErrorKindTag.EmptySelector:
      return { kind: SelectorErrorKind.empty_selector };
    case SelectorParseErrorKindTag.DanglingCombinator:
      return { kind: SelectorErrorKind.dangling_combinator };
    case SelectorParseErrorKindTag.InvalidPseudoClassAfterWebkitScrollbar:
      return { kind: SelectorErrorKind.invalid_pseudo_class_after_webkit_scrollbar };
    case SelectorParseErrorKindTag.InvalidPseudoClassAfterPseudoElement:
      return { kind: SelectorErrorKind.invalid_pseudo_class_after_pseudo_element };
    case SelectorParseErrorKindTag.MissingNestingSelector:
      return { kind: SelectorErrorKind.missing_nesting_selector };
    case SelectorParseErrorKindTag.MissingNestingPrefix:
      return { kind: SelectorErrorKind.missing_nesting_prefix };
    case SelectorParseErrorKindTag.ExpectedNamespace: {
      const name = self.value;
      return { kind: SelectorErrorKind.expected_namespace, value: name };
    }
    case SelectorParseErrorKindTag.BadValueInAttr: {
      const token = self.value;
      return { kind: SelectorErrorKind.bad_value_in_attr, value: token };
    }
    case SelectorParseErrorKindTag.ExplicitNamespaceUnexpectedToken: {
      const token = self.value;
      return { kind: SelectorErrorKind.explicit_namespace_unexpected_token, value: token };
    }
    case SelectorParseErrorKindTag.UnexpectedIdent: {
      const ident = self.value;
      return { kind: SelectorErrorKind.unexpected_ident, value: ident };
    }
    case SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement: {
      const tok = self.value;
      return { kind: SelectorErrorKind.unexpected_selector_after_pseudo_element, value: tok };
    }
    case SelectorParseErrorKindTag.AmbiguousCssModuleClass: {
      const name = self.value;
      return { kind: SelectorErrorKind.ambiguous_css_module_class, value: name };
    }
  }
}

function selectorParseErrorKindIntoParserError(self: SelectorParseErrorKind): ParserError {
  return selectorParseErrorKindIntoDefaultParserError(self);
}

const enum SimpleSelectorParseResultKind {
  SimpleSelector,
  PseudoElement,
  SlottedPseudo,
  PartPseudo,
}
type SimpleSelectorParseResult =
  | { readonly kind: SimpleSelectorParseResultKind.SimpleSelector; readonly value: GenericComponent }
  | { readonly kind: SimpleSelectorParseResultKind.PseudoElement; readonly value: PseudoElement }
  | { readonly kind: SimpleSelectorParseResultKind.SlottedPseudo; readonly value: Pinned<GenericSelector> }
  | { readonly kind: SimpleSelectorParseResultKind.PartPseudo; readonly value: Lasting<Bytes[]> };

function pseudoElementEql(self: PseudoElement, other: PseudoElement): boolean {
  switch (self.kind) {
    case PseudoElementTag.After:
      return other.kind === PseudoElementTag.After;
    case PseudoElementTag.Before:
      return other.kind === PseudoElementTag.Before;
    case PseudoElementTag.FirstLine:
      return other.kind === PseudoElementTag.FirstLine;
    case PseudoElementTag.FirstLetter:
      return other.kind === PseudoElementTag.FirstLetter;
    case PseudoElementTag.Selection:
      return other.kind === PseudoElementTag.Selection && vendorPrefixEql(self.value, other.value);
    case PseudoElementTag.Placeholder:
      return other.kind === PseudoElementTag.Placeholder && vendorPrefixEql(self.value, other.value);
    case PseudoElementTag.Marker:
      return other.kind === PseudoElementTag.Marker;
    case PseudoElementTag.Backdrop:
      return other.kind === PseudoElementTag.Backdrop && vendorPrefixEql(self.value, other.value);
    case PseudoElementTag.FileSelectorButton:
      return other.kind === PseudoElementTag.FileSelectorButton && vendorPrefixEql(self.value, other.value);
    case PseudoElementTag.WebkitScrollbar:
      return other.kind === PseudoElementTag.WebkitScrollbar && genericsWebKitScrollbarPseudoElementEql(self.value, other.value);
    case PseudoElementTag.Cue:
      return other.kind === PseudoElementTag.Cue;
    case PseudoElementTag.CueRegion:
      return other.kind === PseudoElementTag.CueRegion;
    case PseudoElementTag.CueFunction:
      if (other.kind === PseudoElementTag.CueFunction) {
        const lSelector = self.selector;
        const rSelector = other.selector;
        return boxEql(lSelector, rSelector);
      }
      break;
    case PseudoElementTag.CueRegionFunction:
      if (other.kind === PseudoElementTag.CueRegionFunction) {
        const lSelector = self.selector;
        const rSelector = other.selector;
        return boxEql(lSelector, rSelector);
      }
      break;
    case PseudoElementTag.ViewTransition:
      return other.kind === PseudoElementTag.ViewTransition;
    case PseudoElementTag.ViewTransitionGroup:
      if (other.kind === PseudoElementTag.ViewTransitionGroup) {
        const lPart = self.part;
        const rPart = other.part;
        return lPart.eqlViewTransitionPartSelector(rPart);
      }
      break;
    case PseudoElementTag.ViewTransitionImagePair:
      if (other.kind === PseudoElementTag.ViewTransitionImagePair) {
        const lPart = self.part;
        const rPart = other.part;
        return lPart.eqlViewTransitionPartSelector(rPart);
      }
      break;
    case PseudoElementTag.ViewTransitionOld:
      if (other.kind === PseudoElementTag.ViewTransitionOld) {
        const lPart = self.part;
        const rPart = other.part;
        return lPart.eqlViewTransitionPartSelector(rPart);
      }
      break;
    case PseudoElementTag.ViewTransitionNew:
      if (other.kind === PseudoElementTag.ViewTransitionNew) {
        const lPart = self.part;
        const rPart = other.part;
        return lPart.eqlViewTransitionPartSelector(rPart);
      }
      break;
    case PseudoElementTag.ViewTransitionGroupChildren:
      if (other.kind === PseudoElementTag.ViewTransitionGroupChildren) {
        const lPart = self.part;
        const rPart = other.part;
        return lPart.eqlViewTransitionPartSelector(rPart);
      }
      break;
    case PseudoElementTag.DetailsContent:
      return other.kind === PseudoElementTag.DetailsContent;
    case PseudoElementTag.PickerIcon:
      return other.kind === PseudoElementTag.PickerIcon;
    case PseudoElementTag.Checkmark:
      return other.kind === PseudoElementTag.Checkmark;
    case PseudoElementTag.PickerFunction:
      if (other.kind === PseudoElementTag.PickerFunction) {
        const lIdentifier = self.identifier;
        const rIdentifier = other.identifier;
        return identEql(lIdentifier, rIdentifier);
      }
      break;
    case PseudoElementTag.Custom:
      if (other.kind === PseudoElementTag.Custom) {
        const lName = self.name;
        const rName = other.name;
        return genericsEqlCssEql_U8s(lName, rName);
      }
      break;
    case PseudoElementTag.CustomFunction:
      if (other.kind === PseudoElementTag.CustomFunction) {
        const { name: lName, arguments_: lArguments } = self;
        const { name: rName, arguments_: rArguments } = other;
        return genericsEqlCssEql_U8s(lName, rName) && lArguments.eql(rArguments);
      }
      break;
  }
  return false;
}

function pseudoElementHash(self: PseudoElement, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case PseudoElementTag.After:
      hasher.update(bytesOf32(0));
      return;
    case PseudoElementTag.Before:
      hasher.update(bytesOf32(1));
      return;
    case PseudoElementTag.FirstLine:
      hasher.update(bytesOf32(2));
      return;
    case PseudoElementTag.FirstLetter:
      hasher.update(bytesOf32(3));
      return;
    case PseudoElementTag.Selection: {
      const f0 = self.value;
      hasher.update(bytesOf32(4));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoElementTag.Placeholder: {
      const f0 = self.value;
      hasher.update(bytesOf32(5));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoElementTag.Marker:
      hasher.update(bytesOf32(6));
      return;
    case PseudoElementTag.Backdrop: {
      const f0 = self.value;
      hasher.update(bytesOf32(7));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoElementTag.FileSelectorButton: {
      const f0 = self.value;
      hasher.update(bytesOf32(8));
      vendorPrefixHash(f0, hasher);
      return;
    }
    case PseudoElementTag.WebkitScrollbar: {
      const f0 = self.value;
      hasher.update(bytesOf32(9));
      webKitScrollbarPseudoElementHash(f0, hasher);
      return;
    }
    case PseudoElementTag.Cue:
      hasher.update(bytesOf32(10));
      return;
    case PseudoElementTag.CueRegion:
      hasher.update(bytesOf32(11));
      return;
    case PseudoElementTag.CueFunction: {
      const selector = self.selector;
      hasher.update(bytesOf32(12));
      boxHash(selector, hasher);
      return;
    }
    case PseudoElementTag.CueRegionFunction: {
      const selector = self.selector;
      hasher.update(bytesOf32(13));
      boxHash(selector, hasher);
      return;
    }
    case PseudoElementTag.ViewTransition:
      hasher.update(bytesOf32(14));
      return;
    case PseudoElementTag.ViewTransitionGroup: {
      const part = self.part;
      hasher.update(bytesOf32(15));
      part.hashWyhash(hasher);
      return;
    }
    case PseudoElementTag.ViewTransitionImagePair: {
      const part = self.part;
      hasher.update(bytesOf32(16));
      part.hashWyhash(hasher);
      return;
    }
    case PseudoElementTag.ViewTransitionOld: {
      const part = self.part;
      hasher.update(bytesOf32(17));
      part.hashWyhash(hasher);
      return;
    }
    case PseudoElementTag.ViewTransitionNew: {
      const part = self.part;
      hasher.update(bytesOf32(18));
      part.hashWyhash(hasher);
      return;
    }
    case PseudoElementTag.ViewTransitionGroupChildren: {
      const part = self.part;
      hasher.update(bytesOf32(19));
      part.hashWyhash(hasher);
      return;
    }
    case PseudoElementTag.DetailsContent:
      hasher.update(bytesOf32(20));
      return;
    case PseudoElementTag.PickerIcon:
      hasher.update(bytesOf32(21));
      return;
    case PseudoElementTag.Checkmark:
      hasher.update(bytesOf32(22));
      return;
    case PseudoElementTag.PickerFunction: {
      const identifier = self.identifier;
      hasher.update(bytesOf32(23));
      genericsIdentHash(identifier, hasher);
      return;
    }
    case PseudoElementTag.Custom: {
      const name = self.name;
      hasher.update(bytesOf32(24));
      genericsHash_U8s(name, hasher);
      return;
    }
    case PseudoElementTag.CustomFunction: {
      const { name, arguments_ } = self;
      hasher.update(bytesOf32(25));
      genericsHash_U8s(name, hasher);
      arguments_.hash(hasher);
      return;
    }
  }
}

/** A pseudo element. */
export const enum PseudoElementTag {
  /** The [::after](https://drafts.csswg.org/css-pseudo-4/#selectordef-after) pseudo element. */
  After,
  /** The [::before](https://drafts.csswg.org/css-pseudo-4/#selectordef-before) pseudo element. */
  Before,
  /** The [::first-line](https://drafts.csswg.org/css-pseudo-4/#first-line-pseudo) pseudo element. */
  FirstLine,
  /** The [::first-letter](https://drafts.csswg.org/css-pseudo-4/#first-letter-pseudo) pseudo element. */
  FirstLetter,
  /** The [::selection](https://drafts.csswg.org/css-pseudo-4/#selectordef-selection) pseudo element. */
  Selection,
  /** The [::placeholder](https://drafts.csswg.org/css-pseudo-4/#placeholder-pseudo) pseudo element. */
  Placeholder,
  /** The [::marker](https://drafts.csswg.org/css-pseudo-4/#marker-pseudo) pseudo element. */
  Marker,
  /** The [::backdrop](https://fullscreen.spec.whatwg.org/#::backdrop-pseudo-element) pseudo element. */
  Backdrop,
  /** The [::file-selector-button](https://drafts.csswg.org/css-pseudo-4/#file-selector-button-pseudo) pseudo element. */
  FileSelectorButton,
  /** A [webkit scrollbar](https://webkit.org/blog/363/styling-scrollbars/) pseudo element. */
  WebkitScrollbar,
  /** The [::cue](https://w3c.github.io/webvtt/#the-cue-pseudo-element) pseudo element. */
  Cue,
  /** The [::cue-region](https://w3c.github.io/webvtt/#the-cue-region-pseudo-element) pseudo element. */
  CueRegion,
  /** The [::cue()](https://w3c.github.io/webvtt/#cue-selector) functional pseudo element. */
  CueFunction,
  /** The [::cue-region()](https://w3c.github.io/webvtt/#cue-region-selector) functional pseudo element. */
  CueRegionFunction,
  /** The [::view-transition](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#view-transition) pseudo element. */
  ViewTransition,
  /** The [::view-transition-group()](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#view-transition-group-pt-name-selector) functional pseudo element. */
  ViewTransitionGroup,
  /** The [::view-transition-image-pair()](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#view-transition-image-pair-pt-name-selector) functional pseudo element. */
  ViewTransitionImagePair,
  /** The [::view-transition-old()](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#view-transition-old-pt-name-selector) functional pseudo element. */
  ViewTransitionOld,
  /** The [::view-transition-new()](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#view-transition-new-pt-name-selector) functional pseudo element. */
  ViewTransitionNew,
  /** The [::view-transition-group-children()](https://drafts.csswg.org/css-view-transitions-2/#::view-transition-group-children) functional pseudo element. */
  ViewTransitionGroupChildren,
  /** The [::details-content](https://drafts.csswg.org/css-pseudo-4/#details-content-pseudo) pseudo element. */
  DetailsContent,
  /** The [::picker-icon](https://drafts.csswg.org/css-forms-1/#picker-icon-pseudo) pseudo element. */
  PickerIcon,
  /** The [::checkmark](https://drafts.csswg.org/css-forms-1/#checkmark-pseudo) pseudo element. */
  Checkmark,
  /** The [::picker()](https://drafts.csswg.org/css-forms-1/#picker-pseudo) functional pseudo element. */
  PickerFunction,
  /** An unknown pseudo element. */
  Custom,
  /** An unknown functional pseudo element. */
  CustomFunction,
}
export type PseudoElement =
  | { readonly kind: PseudoElementTag.After }
  | { readonly kind: PseudoElementTag.Before }
  | { readonly kind: PseudoElementTag.FirstLine }
  | { readonly kind: PseudoElementTag.FirstLetter }
  | { readonly kind: PseudoElementTag.Selection; readonly value: VendorPrefix }
  | { readonly kind: PseudoElementTag.Placeholder; readonly value: VendorPrefix }
  | { readonly kind: PseudoElementTag.Marker }
  | { readonly kind: PseudoElementTag.Backdrop; readonly value: VendorPrefix }
  | { readonly kind: PseudoElementTag.FileSelectorButton; readonly value: VendorPrefix }
  | { readonly kind: PseudoElementTag.WebkitScrollbar; readonly value: WebKitScrollbarPseudoElement }
  | { readonly kind: PseudoElementTag.Cue }
  | { readonly kind: PseudoElementTag.CueRegion }
  | { readonly kind: PseudoElementTag.CueFunction; readonly selector: Pinned<GenericSelector> }
  | { readonly kind: PseudoElementTag.CueRegionFunction; readonly selector: Pinned<GenericSelector> }
  | { readonly kind: PseudoElementTag.ViewTransition }
  | { readonly kind: PseudoElementTag.ViewTransitionGroup; readonly part: ViewTransitionPartSelector }
  | { readonly kind: PseudoElementTag.ViewTransitionImagePair; readonly part: ViewTransitionPartSelector }
  | { readonly kind: PseudoElementTag.ViewTransitionOld; readonly part: ViewTransitionPartSelector }
  | { readonly kind: PseudoElementTag.ViewTransitionNew; readonly part: ViewTransitionPartSelector }
  | { readonly kind: PseudoElementTag.ViewTransitionGroupChildren; readonly part: ViewTransitionPartSelector }
  | { readonly kind: PseudoElementTag.DetailsContent }
  | { readonly kind: PseudoElementTag.PickerIcon }
  | { readonly kind: PseudoElementTag.Checkmark }
  | { readonly kind: PseudoElementTag.PickerFunction; readonly identifier: Bytes }
  | { readonly kind: PseudoElementTag.Custom; readonly name: Bytes }
  | { readonly kind: PseudoElementTag.CustomFunction; readonly name: Bytes; readonly arguments_: Pinned<TokenList> };

export function pseudoElementIsEquivalent(self: PseudoElement, other: PseudoElement): boolean {
  if (self.kind === PseudoElementTag.Selection && other.kind === PseudoElementTag.Selection) return true;
  if (self.kind === PseudoElementTag.Placeholder && other.kind === PseudoElementTag.Placeholder) return true;
  if (self.kind === PseudoElementTag.Backdrop && other.kind === PseudoElementTag.Backdrop) return true;
  if (self.kind === PseudoElementTag.FileSelectorButton && other.kind === PseudoElementTag.FileSelectorButton) return true;
  return pseudoElementEql(self, other);
}

function pseudoElementDeepClone(self: PseudoElement): PseudoElement {
  return clonePseudoElement(self);
}

export function pseudoElementGetNecessaryPrefixes(self: Aim<PseudoElement>, targets: Pinned<Targets>): VendorPrefix {
  const aimed2 = aimed<PseudoElement>(self);
  let vendorPrefix: [Aim<VendorPrefix>, Feature];
  switch (aimed2.kind) {
    case PseudoElementTag.Selection: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoElement>(self, { kind: PseudoElementTag.Selection, value: p });
          },
        ),
        Feature.PseudoElementSelection,
      ];
      break;
    }
    case PseudoElementTag.Placeholder: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoElement>(self, { kind: PseudoElementTag.Placeholder, value: p });
          },
        ),
        Feature.PseudoElementPlaceholder,
      ];
      break;
    }
    case PseudoElementTag.Backdrop: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoElement>(self, { kind: PseudoElementTag.Backdrop, value: p });
          },
        ),
        Feature.PseudoElementBackdrop,
      ];
      break;
    }
    case PseudoElementTag.FileSelectorButton: {
      let p: u8 = aimed2.value;
      vendorPrefix = [
        new ToPlace<u8>(
          () => p,
          x => {
            p = x;
            aim<PseudoElement>(self, { kind: PseudoElementTag.FileSelectorButton, value: p });
          },
        ),
        Feature.PseudoElementFileSelectorButton,
      ];
      break;
    }
    default:
      return 0;
  }
  const [p, feature] = vendorPrefix;
  aim<u8>(p, targets.prefixes(aimed(p), feature));
  return aimed<u8>(p);
}

export function pseudoElementGetPrefix(self: PseudoElement): VendorPrefix {
  "use inline";
  if (
    self.kind === PseudoElementTag.Selection ||
    self.kind === PseudoElementTag.Placeholder ||
    self.kind === PseudoElementTag.Backdrop ||
    self.kind === PseudoElementTag.FileSelectorButton
  ) {
    return self.value;
  }
  return 0;
}

function pseudoElementValidAfterSlotted(self: PseudoElement): boolean {
  "use inline";
  switch (self.kind) {
    case PseudoElementTag.Before:
    case PseudoElementTag.After:
    case PseudoElementTag.Marker:
    case PseudoElementTag.Placeholder:
    case PseudoElementTag.FileSelectorButton:
      return true;
    default:
      return false;
  }
}

function pseudoElementIsUnknown(self: PseudoElement): boolean {
  "use inline";
  if (self.kind === PseudoElementTag.Custom || self.kind === PseudoElementTag.CustomFunction) return true;
  return false;
}

function pseudoElementAcceptsStatePseudoClasses(self: PseudoElement): boolean {
  "use inline";
  // Be lienient.
  return true;
}

function pseudoElementIsWebkitScrollbar(self: PseudoElement): boolean {
  "use inline";
  if (self.kind === PseudoElementTag.WebkitScrollbar) return true;
  return false;
}

function pseudoElementIsViewTransition(self: PseudoElement): boolean {
  "use inline";
  switch (self.kind) {
    case PseudoElementTag.ViewTransitionGroup:
    case PseudoElementTag.ViewTransitionImagePair:
    case PseudoElementTag.ViewTransitionNew:
    case PseudoElementTag.ViewTransitionOld:
    case PseudoElementTag.ViewTransitionGroupChildren:
      return true;
    default:
      return false;
  }
}

/** Whether pseudo-classes and pseudo-elements can follow, as after `::part()`. */
function pseudoElementIsElementBacked(self: PseudoElement): boolean {
  "use inline";
  if (self.kind === PseudoElementTag.DetailsContent || self.kind === PseudoElementTag.PickerFunction) return true;
  return false;
}

/** An enum for the different types of :nth- pseudoclasses */
export const enum NthType {
  Child,
  LastChild,
  OnlyChild,
  OfType,
  LastOfType,
  OnlyOfType,
  Col,
  LastCol,
}

function nthTypeAllowsOfSelector(self: NthType): boolean {
  "use inline";
  return self === NthType.Child || (self as NthType) === NthType.LastChild;
}

/**
 * * `Err(())`: Invalid selector, abort
 * * `Ok(false)`: Not a type selector, could be something else. `input` was not consumed.
 * * `Ok(true)`: Length 0 (`*|*`), 1 (`*|E` or `ns|*`) or 2 (`|E` or `ns|E`)
 */
function parseTypeSelector(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: SelectorParsingState,
  sink: Pinned<SelectorBuilder>,
): boolean {
  const result = caught(() => parseQualifiedName(parser, input, false), ThrownParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) {
    const e = result.error;
    const kind = e.kind;
    if (kind.kind === ParserErrorKindTag.basic && kind.value.kind === BasicParseErrorKindTag.end_of_input) return false;
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = result;
  if (result2.kind === OptionalQNameKind.None) return false;
  const { first: ns, second: ln } = result2;
  if (selectorParsingStateAfterAnyPseudo(state)) {
    throw thrownParseErrorParserError(
      input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
    );
  }
  switch (ns.kind) {
    case QNamePrefixKind.ImplicitAnyNamespace:
      break;
    case QNamePrefixKind.ImplicitDefaultNamespace: {
      const url = ns.value;
      sink.pushSimpleSelector({ kind: GenericComponentKind.DefaultNamespace, value: url });
      break;
    }
    case QNamePrefixKind.ExplicitNamespace: {
      const { first: prefix, second: url } = ns;
      const defaultUrl = parser.defaultNamespace();
      const component: GenericComponent =
        defaultUrl !== null && isSame(url, defaultUrl)
          ? { kind: GenericComponentKind.DefaultNamespace, value: url }
          : { kind: GenericComponentKind.Namespace, prefix, url };
      // Element type selectors that have no namespace
      // component (no namespace separator) represent elements
      // without regard to the element's namespace (equivalent
      // to "*|") unless a default namespace has been declared
      // for namespaced selectors (e.g. in CSS, in the style
      // sheet). If a default namespace has been declared,
      // such selectors will represent only elements in the
      // default namespace.
      // -- Selectors § 6.1.1
      // So we'll have this act the same as the
      // QNamePrefix::ImplicitAnyNamespace case.
      // For lightning css this logic was removed, should be handled when matching.
      sink.pushSimpleSelector(component);
      break;
    }
    case QNamePrefixKind.ExplicitNoNamespace:
      sink.pushSimpleSelector({ kind: GenericComponentKind.ExplicitNoNamespace });
      break;
    case QNamePrefixKind.ExplicitAnyNamespace:
      sink.pushSimpleSelector({ kind: GenericComponentKind.ExplicitAnyNamespace });
      break;
    case QNamePrefixKind.ImplicitNoNamespace:
      unreachable();
  }
  if (ln !== null) {
    // PERF: check if it's already lowercase
    const lowerName = arenaLowercase(ln);
    sink.pushSimpleSelector({ kind: GenericComponentKind.LocalName, value: new LocalName(ln, lowerName) });
  } else {
    sink.pushSimpleSelector({ kind: GenericComponentKind.ExplicitUniversalType });
  }
  return true;
}

/**
 * Parse a simple selector other than a type selector.
 *
 * * `Err(())`: Invalid selector, abort
 * * `Ok(None)`: Not a simple selector, could be something else. `input` was not consumed.
 * * `Ok(Some(_))`: Parsed a simple selector or pseudo-element
 */
function parseOneSimpleSelector(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
  builder: Pinned<SelectorBuilder>,
): SimpleSelectorParseResult | null {
  const start = input.state();
  const tokenLocation = input.currentSourceLocation();
  const tokenLoc = input.input.tokenizer.position;
  const result = caught((): Token => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) {
    input.reset(start);
    return null;
  }
  const token = result;
  switch (token.kind) {
    case CssTokenKind.IdHash: {
      const id = token.value;
      if (selectorParsingStateAfterAnyPseudo(state.value)) {
        throw thrownParseErrorParserError(
          tokenLocation.newCustomError(
            selectorParseErrorKindIntoDefaultParserError({
              kind: SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement,
              value: { kind: CssTokenKind.IdHash, value: id },
            }),
            parserErrorIntoParserError,
          ),
        );
      }
      const component: GenericComponent = {
        kind: GenericComponentKind.Id,
        value: parser.newLocalIdentifier(input, CSS_REF_TAG_ID, id, tokenLoc),
      };
      return { kind: SimpleSelectorParseResultKind.SimpleSelector, value: component };
    }
    case CssTokenKind.OpenSquare: {
      if (selectorParsingStateAfterAnyPseudo(state.value)) {
        throw thrownParseErrorParserError(
          tokenLocation.newCustomError(
            selectorParseErrorKindIntoDefaultParserError({
              kind: SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement,
              value: { kind: CssTokenKind.OpenSquare },
            }),
            parserErrorIntoParserError,
          ),
        );
      }
      const attr = input.parseNestedBlock<GenericComponent>((input: Pinned<Parser>): GenericComponent =>
        parseAttributeSelector(parser, input),
      );
      return { kind: SimpleSelectorParseResultKind.SimpleSelector, value: attr };
    }
    case CssTokenKind.Colon: {
      const location = input.currentSourceLocation();
      const t = input.nextIncludingWhitespace();
      let isSingleColon: boolean;
      let nextToken: Token;
      if (t.kind === CssTokenKind.Colon) {
        isSingleColon = false;
        nextToken = input.nextIncludingWhitespace();
      } else {
        isSingleColon = true;
        nextToken = t;
      }
      let name: Bytes;
      let isFunctional: boolean;
      if (nextToken.kind === CssTokenKind.Ident) {
        const nextTokenName = nextToken.value;
        name = nextTokenName;
        isFunctional = false;
      } else if (nextToken.kind === CssTokenKind.Function) {
        const nextTokenName = nextToken.value;
        name = nextTokenName;
        isFunctional = true;
      } else {
        const e: SelectorParseErrorKind = {
          kind: SelectorParseErrorKindTag.PseudoElementExpectedIdent,
          value: nextToken,
        };
        throw thrownParseErrorParserError(input.newCustomError(selectorParseErrorKindIntoDefaultParserError(e)));
      }
      const name2 = name;
      const isPseudoElement = !isSingleColon || isCss2PseudoElement(name2);
      if (isPseudoElement) {
        // css-pseudo-4 allows `::before::marker` and `::after::marker`.
        const isMarkerOfGeneratedContent =
          !isFunctional &&
          eqlCaseInsensitiveAsciiCheckLength(name2, letters("marker")) &&
          isSomeAnd(
            builder.lastSimpleSelector(),
            lastSimpleSelector =>
              lastSimpleSelector.kind === GenericComponentKind.PseudoElement &&
              (lastSimpleSelector.value.kind === PseudoElementTag.Before || lastSimpleSelector.value.kind === PseudoElementTag.After),
          );
        if (isMarkerOfGeneratedContent) {
          state.value |= SELECTOR_PARSING_STATE_AFTER_NON_STATEFUL_PSEUDO_ELEMENT;
        } else if (!selectorParsingStateAllowsPseudos(state.value)) {
          throw thrownParseErrorParserError(
            input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
          );
        }
        let pseudoElement: PseudoElement;
        if (isFunctional) {
          if (parser.parsePart() && eqlCaseInsensitiveAsciiCheckLength(name2, letters("part"))) {
            if (!selectorParsingStateAllowsPart(state.value)) {
              throw thrownParseErrorParserError(
                input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
              );
            }
            const names = input.parseNestedBlock((input2: Pinned<Parser>): Lasting<Bytes[]> => {
              // todo_stuff.think_about_mem_mgmt
              const roomy2 = pinned(roomy<Bytes>(1));
              roomy2.push(input2.expectIdent());
              while (!input2.isExhausted()) roomy2.push(input2.expectIdent());
              return roomy2.all();
            });
            return { kind: SimpleSelectorParseResultKind.PartPseudo, value: names };
          }
          if (parser.parseSlotted() && eqlCaseInsensitiveAsciiCheckLength(name2, letters("slotted"))) {
            if (!selectorParsingStateAllowsSlotted(state.value)) {
              throw thrownParseErrorParserError(
                input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
              );
            }
            const selector = pinned(
              input.parseNestedBlock_2((input: Pinned<Parser>): Pinned<GenericSelector> =>
                parseInnerCompoundSelector(parser, input, state),
              ),
            );
            return { kind: SimpleSelectorParseResultKind.SlottedPseudo, value: selector };
          }
          pseudoElement = input.parseNestedBlock((i: Pinned<Parser>): PseudoElement => parser.parseFunctionalPseudoElement(name2, i));
        } else {
          pseudoElement = parser.parsePseudoElement(location, name2);
        }
        if (
          (state.value & SELECTOR_PARSING_STATE_AFTER_ELEMENT_BACKED) === SELECTOR_PARSING_STATE_AFTER_ELEMENT_BACKED &&
          pseudoElementIsUnknown(pseudoElement) &&
          !startsWithText(name2, "-webkit-")
        ) {
          throw thrownParseErrorParserError(
            input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
          );
        }
        if (
          (state.value & SELECTOR_PARSING_STATE_AFTER_SLOTTED) === SELECTOR_PARSING_STATE_AFTER_SLOTTED &&
          pseudoElementValidAfterSlotted(pseudoElement)
        ) {
          return { kind: SimpleSelectorParseResultKind.PseudoElement, value: pseudoElement };
        }
        return { kind: SimpleSelectorParseResultKind.PseudoElement, value: pseudoElement };
      }
      const pseudoClass = isFunctional
        ? input.parseNestedBlock((input: Pinned<Parser>): GenericComponent => parseFunctionalPseudoClass(parser, input, name2, state))
        : parseSimplePseudoClass(parser, location, name2, state.value);
      return { kind: SimpleSelectorParseResultKind.SimpleSelector, value: pseudoClass };
    }
    case CssTokenKind.Delim: {
      const d = token.value;
      if (d <= 255 && d === ch(".")) {
        if (selectorParsingStateAfterAnyPseudo(state.value)) {
          throw thrownParseErrorParserError(
            tokenLocation.newCustomError(
              selectorParseErrorKindIntoDefaultParserError({
                kind: SelectorParseErrorKindTag.UnexpectedSelectorAfterPseudoElement,
                value: { kind: CssTokenKind.Delim, value: 46 },
              }),
              parserErrorIntoParserError,
            ),
          );
        }
        const location = input.currentSourceLocation();
        const t = input.nextIncludingWhitespace();
        if (t.kind !== CssTokenKind.Ident) {
          const e: SelectorParseErrorKind = { kind: SelectorParseErrorKindTag.ClassNeedsIdent, value: t };
          throw thrownParseErrorParserError(
            location.newCustomError(selectorParseErrorKindIntoDefaultParserError(e), parserErrorIntoParserError),
          );
        }
        const class_ = t.value;
        return {
          kind: SimpleSelectorParseResultKind.SimpleSelector,
          value: { kind: GenericComponentKind.Class, value: parser.newLocalIdentifier(input, CSS_REF_TAG_CLASS, class_, tokenLoc) },
        };
      }
      if (d <= 255 && d === ch("&") && parser.isNestingAllowed) {
        state.value = state.value | SELECTOR_PARSING_STATE_AFTER_NESTING;
        return { kind: SimpleSelectorParseResultKind.SimpleSelector, value: { kind: GenericComponentKind.Nesting } };
      }
      break;
    }
  }
  input.reset(start);
  return null;
}

function parseAttributeSelector(parser: Pinned<SelectorParser>, input: Pinned<Parser>): GenericComponent {
  input.skipWhitespace();
  const qname = parseQualifiedName(parser, input, true);
  if (qname.kind === OptionalQNameKind.None) {
    throw thrownParseErrorParserError(
      input.newCustomError(
        selectorParseErrorKindIntoDefaultParserError({
          kind: SelectorParseErrorKindTag.NoQualifiedNameInAttributeSelector,
          value: qname.value,
        }),
      ),
    );
  }
  const { first: ns, second: ln } = qname;
  if (ln === null) unreachable();
  let namespaceConstraint: [NamespaceConstraint | null, Bytes];
  let namespaceConstraint2: NamespaceConstraint | null;
  switch (ns.kind) {
    case QNamePrefixKind.ImplicitNoNamespace:
    case QNamePrefixKind.ExplicitNoNamespace:
      namespaceConstraint2 = null;
      break;
    case QNamePrefixKind.ExplicitNamespace: {
      const { first: prefix, second: url } = ns;
      namespaceConstraint2 = { kind: NamespaceConstraintKind.Specific, value: new NamespaceUrl(prefix, url) };
      break;
    }
    case QNamePrefixKind.ExplicitAnyNamespace:
      namespaceConstraint2 = { kind: NamespaceConstraintKind.Any };
      break;
    case QNamePrefixKind.ImplicitAnyNamespace:
    case QNamePrefixKind.ImplicitDefaultNamespace:
      unreachable();
  }
  namespaceConstraint = [namespaceConstraint2, ln];
  const [namespace, localName] = namespaceConstraint;
  const location = input.currentSourceLocation();
  let operator: AttrSelectorOperator;
  block2: {
    const result = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) {
      // [foo]
      const localNameLower = arenaLowercase(localName);
      if (namespace !== null) {
        const attrSelectorWithOptionalNamespace = pinned(
          new AttrSelectorWithOptionalNamespace(
            namespace,
            localName,
            localNameLower,
            { kind: ParsedAttrSelectorOperationKind.Exists },
            /* neverMatches */ false,
          ),
        );
        return { kind: GenericComponentKind.AttributeOther, value: attrSelectorWithOptionalNamespace };
      }
      return { kind: GenericComponentKind.AttributeInNoNamespaceExists, localName, localNameLower };
    }
    const tok = result;
    switch (tok.kind) {
      case CssTokenKind.Delim:
        if (tok.value === 61) {
          // [foo=bar]
          operator = AttrSelectorOperator.Equal;
          break block2;
        }
        break;
      case CssTokenKind.IncludeMatch:
        // [foo~=bar]
        operator = AttrSelectorOperator.Includes;
        break block2;
      case CssTokenKind.DashMatch:
        // [foo|=bar]
        operator = AttrSelectorOperator.DashMatch;
        break block2;
      case CssTokenKind.PrefixMatch:
        // [foo^=bar]
        operator = AttrSelectorOperator.Prefix;
        break block2;
      case CssTokenKind.SubstringMatch:
        // [foo*=bar]
        operator = AttrSelectorOperator.Substring;
        break block2;
      case CssTokenKind.SuffixMatch:
        // [foo$=bar]
        operator = AttrSelectorOperator.Suffix;
        break block2;
    }
    throw thrownParseErrorParserError(
      location.newCustomError<ParserError>(
        selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.UnexpectedTokenInAttributeSelector, value: tok }),
        parserErrorIntoParserError,
      ),
    );
  }
  const valueLoc = input.currentSourceLocation();
  const tok = input.next();
  if (!(tok.kind === CssTokenKind.Ident || tok.kind === CssTokenKind.QuotedString)) {
    throw thrownParseErrorParserError(
      valueLoc.newCustomError(
        selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.BadValueInAttr, value: tok }),
        parserErrorIntoParserError,
      ),
    );
  }
  const valueStr = tok.value;
  let neverMatches: boolean;
  switch (operator) {
    case AttrSelectorOperator.Equal:
    case AttrSelectorOperator.DashMatch:
      neverMatches = false;
      break;
    case AttrSelectorOperator.Includes:
      neverMatches = valueStr.length === 0 || indexOfAny(valueStr, SELECTOR_WHITESPACE) !== null;
      break;
    default:
      neverMatches = valueStr.length === 0;
      break;
  }
  const attributeFlags = parseAttributeFlags(input);
  let localNameLower: Bytes;
  let firstUppercase: usize | null;
  block4: {
    for (let i = 0; i < localName.length; i++) {
      const b = localName[i];
      if (b >= ch("A") && b <= ch("Z")) {
        firstUppercase = i;
        break block4;
      }
    }
    firstUppercase = null;
  }
  if (firstUppercase !== null) {
    const str_ = cut(localName, firstUppercase);
    const lowered = arenaLowercase(str_);
    localNameLower = lowered;
  } else {
    localNameLower = localName;
  }
  const caseSensitivity = attributeFlagsToCaseSensitivity(attributeFlags, localNameLower, namespace !== null);
  if (namespace !== null) {
    return {
      kind: GenericComponentKind.AttributeOther,
      value: new AttrSelectorWithOptionalNamespace(
        namespace,
        localName,
        localNameLower,
        { kind: ParsedAttrSelectorOperationKind.WithValue, operator, caseSensitivity, expectedValue: valueStr },
        neverMatches,
      ),
    };
  }
  return { kind: GenericComponentKind.AttributeInNoNamespace, localName, operator, value: valueStr, caseSensitivity, neverMatches };
}

/**
 * Returns whether the name corresponds to a CSS2 pseudo-element that
 * can be specified with the single colon syntax (in addition to the
 * double-colon syntax, which can be used for all pseudo-elements).
 */
function isCss2PseudoElement(name: Bytes): boolean {
  // ** Do not add to this list! **
  if (
    eqlCaseInsensitiveAsciiCheckLength(name, letters("before")) ||
    eqlCaseInsensitiveAsciiCheckLength(name, letters("after")) ||
    eqlCaseInsensitiveAsciiCheckLength(name, letters("first-line")) ||
    eqlCaseInsensitiveAsciiCheckLength(name, letters("first-letter"))
  )
    return true;
  return false;
}

/** Parses one compound selector suitable for nested stuff like :-moz-any, etc. */
function parseInnerCompoundSelector(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
): GenericSelector {
  let childState: SelectorParsingState = state.value;
  childState |= SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS;
  childState |= SELECTOR_PARSING_STATE_DISALLOW_COMBINATORS;
  let childState2: SelectorParsingState = childState;
  // A bare `:global` ends with its selector.
  const flags = input.flags;
  let result: Pinned<GenericSelector> | ThrownParseErrorParserError;
  try {
    const ref = new Ref<u16>(childState2);
    try {
      result = parseSelector(parser, input, ref, NestingRequirement.None);
    } finally {
      childState2 = ref.value;
    }
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e;
  }
  input.flags = flags;
  if (result instanceof ThrownParseErrorParserError) throw result;
  if ((childState2 & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING)
    state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
  return result.moved();
}

function parseFunctionalPseudoClass(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  name: Bytes,
  state: Ref<SelectorParsingState>,
): GenericComponent {
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-child"))) return parseNthPseudoClass(parser, input, state, NthType.Child);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-of-type"))) return parseNthPseudoClass(parser, input, state, NthType.OfType);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-last-child")))
    return parseNthPseudoClass(parser, input, state, NthType.LastChild);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-last-of-type")))
    return parseNthPseudoClass(parser, input, state, NthType.LastOfType);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-col"))) return parseNthPseudoClass(parser, input, state, NthType.Col);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nth-last-col"))) return parseNthPseudoClass(parser, input, state, NthType.LastCol);
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("is"))) {
    if (parser.parseIsAndWhere()) {
      // Of these, `::part()` takes `:dir()`, `:lang()` and `:state()`.
      return parseIsOrWhere(parser, input, state, s => genericComponentConvertHelperIs(s));
    }
  } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("where"))) {
    if (parser.parseIsAndWhere()) return parseIsOrWhere(parser, input, state, s => genericComponentConvertHelperWhere(s));
  } else {
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("has"))) return parseHas(parser, input, state);
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("host"))) {
      if (!selectorParsingStateAllowsTreeStructuralPseudoClasses(state.value)) {
        throw thrownParseErrorParserError(
          input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
        );
      }
      return { kind: GenericComponentKind.Host, value: parseInnerCompoundSelector(parser, input, state) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("not"))) return parseNegation(parser, input, state);
  }
  const prefix = parser.parseAnyPrefix(name);
  if (prefix !== null) return parseIsOrWhere(parser, input, state, s => genericComponentConvertHelperAny(s, prefix));
  const isValidAfterPart =
    eqlCaseInsensitiveAsciiCheckLength(name, letters("dir")) ||
    eqlCaseInsensitiveAsciiCheckLength(name, letters("lang")) ||
    eqlCaseInsensitiveAsciiCheckLength(name, letters("state"));
  if (!selectorParsingStateAllowsCustomFunctionalPseudoClasses(state.value, isValidAfterPart)) {
    throw thrownParseErrorParserError(
      input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
    );
  }
  return { kind: GenericComponentKind.NonTsPseudoClass, value: parser.parseNonTsFunctionalPseudoClass(name, input) };
}

function parseSimplePseudoClass(
  parser: Pinned<SelectorParser>,
  location: SourceLocation,
  name: Bytes,
  state: SelectorParsingState,
): GenericComponent {
  if (!selectorParsingStateAllowsNonFunctionalPseudoClasses(state)) {
    throw thrownParseErrorParserError(
      location.newCustomError(
        selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState }),
        parserErrorIntoParserError,
      ),
    );
  }
  if (selectorParsingStateAllowsTreeStructuralPseudoClasses(state)) {
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("first-child"))) {
      return { kind: GenericComponentKind.Nth, value: NthSelectorData.first(false) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("last-child"))) {
      return { kind: GenericComponentKind.Nth, value: NthSelectorData.last(false) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("only-child"))) {
      return { kind: GenericComponentKind.Nth, value: NthSelectorData.only(false) };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("root"))) return { kind: GenericComponentKind.Root };
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("empty"))) return { kind: GenericComponentKind.Empty };
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("scope"))) return { kind: GenericComponentKind.Scope };
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("host"))) {
      if (parser.parseHost()) return { kind: GenericComponentKind.Host, value: null };
    } else {
      if (eqlCaseInsensitiveAsciiCheckLength(name, letters("first-of-type"))) {
        return { kind: GenericComponentKind.Nth, value: NthSelectorData.first(true) };
      }
      if (eqlCaseInsensitiveAsciiCheckLength(name, letters("last-of-type"))) {
        return { kind: GenericComponentKind.Nth, value: NthSelectorData.last(true) };
      }
      if (eqlCaseInsensitiveAsciiCheckLength(name, letters("only-of-type"))) {
        return { kind: GenericComponentKind.Nth, value: NthSelectorData.only(true) };
      }
    }
  }
  // The view-transition pseudo elements accept the :only-child pseudo class.
  // https://w3c.github.io/csswg-drafts/css-view-transitions-1/#pseudo-root
  if (
    (state & SELECTOR_PARSING_STATE_AFTER_VIEW_TRANSITION) === SELECTOR_PARSING_STATE_AFTER_VIEW_TRANSITION &&
    eqlCaseInsensitiveAsciiCheckLength(name, letters("only-child"))
  ) {
    return { kind: GenericComponentKind.Nth, value: NthSelectorData.only(false) };
  }
  const pseudoClass = parser.parseNonTsPseudoClass(location, name);
  if ((state & SELECTOR_PARSING_STATE_AFTER_WEBKIT_SCROLLBAR) === SELECTOR_PARSING_STATE_AFTER_WEBKIT_SCROLLBAR) {
    if (!pseudoClassIsValidAfterWebkitScrollbar(pseudoClass)) {
      throw thrownParseErrorParserError(
        location.newCustomError(
          selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidPseudoClassAfterWebkitScrollbar }),
          parserErrorIntoParserError,
        ),
      );
    }
  } else if ((state & SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT) === SELECTOR_PARSING_STATE_AFTER_PSEUDO_ELEMENT) {
    // WebKit and Blink take `:window-inactive` after `::selection`.
    if (
      !pseudoClassIsUserActionState(pseudoClass) &&
      !(
        (state & SELECTOR_PARSING_STATE_AFTER_SELECTION) === SELECTOR_PARSING_STATE_AFTER_SELECTION &&
        pseudoClass.kind === PseudoClassKind.WindowInactive
      )
    ) {
      throw thrownParseErrorParserError(
        location.newCustomError(
          selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidPseudoClassAfterPseudoElement }),
          parserErrorIntoParserError,
        ),
      );
    }
  } else {
    let selectorParsingState: SelectorParsingState;
    switch (pseudoClass.kind) {
      case PseudoClassKind.WebkitScrollbar:
        // Unlike lightningcss, valid in a plain compound, as in WebKit and Blink.
        selectorParsingState = SELECTOR_PARSING_STATE_AFTER_PART | SELECTOR_PARSING_STATE_AFTER_UNKNOWN_PSEUDO_ELEMENT;
        break;
      case PseudoClassKind.WindowInactive:
        selectorParsingState = SELECTOR_PARSING_STATE_AFTER_UNKNOWN_PSEUDO_ELEMENT;
        break;
      case PseudoClassKind.Custom:
        selectorParsingState = SELECTOR_PARSING_STATE_AFTER_ELEMENT_BACKED;
        break;
      default:
        selectorParsingState = 0;
    }
    if ((state & selectorParsingState) !== 0) {
      throw thrownParseErrorParserError(
        location.newCustomError(
          selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidPseudoClassAfterPseudoElement }),
          parserErrorIntoParserError,
        ),
      );
    }
  }
  return { kind: GenericComponentKind.NonTsPseudoClass, value: pseudoClass };
}

function parseNthPseudoClass(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
  ty: NthType,
): GenericComponent {
  if (!selectorParsingStateAllowsTreeStructuralPseudoClasses(state.value)) {
    throw thrownParseErrorParserError(
      input.newCustomError(selectorParseErrorKindIntoDefaultParserError({ kind: SelectorParseErrorKindTag.InvalidState })),
    );
  }
  const [a, b]: [i32, i32] = parseNth(input);
  const nthData = new NthSelectorData(ty, /* isFunction */ true, a, b);
  if (!nthTypeAllowsOfSelector(ty)) return { kind: GenericComponentKind.Nth, value: nthData };
  // Try to parse "of <selector-list>".
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("of"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (result instanceof ThrownParseErrorParserError) return { kind: GenericComponentKind.Nth, value: nthData };
  // Whitespace between "of" and the selector list is optional
  // https://github.com/w3c/csswg-drafts/issues/8285
  let s: SelectorParsingState = state.value;
  s |= SELECTOR_PARSING_STATE_SKIP_DEFAULT_NAMESPACE;
  s |= SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS;
  let childState: SelectorParsingState = s;
  // The of-list is a <complex-real-selector-list>, which is not forgiving: one
  // invalid selector invalidates the whole pseudo-class. Forgiving recovery would
  // leave the list empty, which has no valid serialization (`:nth-child(2n of )`).
  const ref = new Ref<u16>(childState);
  let given: Pinned<GenericSelectorList>;
  try {
    given = GenericSelectorList.parseWithState(parser, input, ref, ParseErrorRecovery.DiscardList, NestingRequirement.None);
  } finally {
    childState = ref.value;
  }
  if ((childState & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING)
    state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
  return { kind: GenericComponentKind.NthOf, value: new NthOfSelectorData(nthData, given.intoBoxedSelectors()) };
}

/**
 * `func` must take `Box<[GenericSelector<Impl>]>` (plus any captured extras) and
 * return a `GenericComponent<Impl>`.
 */
function parseIsOrWhere(
  parser: Pinned<SelectorParser>,
  input: Pinned<Parser>,
  state: Ref<SelectorParsingState>,
  func: (a: Lasting<Pinned<GenericSelector>[]>) => GenericComponent,
): GenericComponent {
  // https://drafts.csswg.org/selectors/#matches-pseudo:
  //
  //     Pseudo-elements cannot be represented by the matches-any
  //     pseudo-class; they are not valid within :is().
  //
  let childState: SelectorParsingState = state.value;
  childState |= SELECTOR_PARSING_STATE_SKIP_DEFAULT_NAMESPACE;
  childState |= SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS;
  let childState2: SelectorParsingState = childState;
  const ref = new Ref<u16>(childState2);
  let given: Pinned<GenericSelectorList>;
  try {
    given = GenericSelectorList.parseWithState(parser, input, ref, parser.isAndWhereErrorRecovery(), NestingRequirement.None);
  } finally {
    childState2 = ref.value;
  }
  if ((childState2 & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING)
    state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
  const selectorSlice = given.intoBoxedSelectors();
  // The closure captures extra args directly (e.g. `prefix` for `:any()`).
  return func(selectorSlice);
}

function parseHas(parser: Pinned<SelectorParser>, input: Pinned<Parser>, state: Ref<SelectorParsingState>): GenericComponent {
  let childState: SelectorParsingState = state.value;
  // Since https://github.com/w3c/csswg-drafts/issues/7676, :has() takes a
  // <relative-selector-list>, which is not forgiving. Forgiving recovery would
  // leave the list empty, which has no valid serialization (`:has()`).
  const ref = new Ref<u16>(childState);
  let given: Pinned<GenericSelectorList>;
  try {
    given = GenericSelectorList.parseRelativeWithState(parser, input, ref, ParseErrorRecovery.DiscardList, NestingRequirement.None);
  } finally {
    childState = ref.value;
  }
  if ((childState & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING)
    state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
  return { kind: GenericComponentKind.Has, value: given.intoBoxedSelectors() };
}

/**
 * Level 3: Parse **one** simple_selector.  (Though we might insert a second
 * implied "<defaultns>|*" type selector.)
 */
function parseNegation(parser: Pinned<SelectorParser>, input: Pinned<Parser>, state: Ref<SelectorParsingState>): GenericComponent {
  let childState: SelectorParsingState = state.value;
  childState |= SELECTOR_PARSING_STATE_SKIP_DEFAULT_NAMESPACE;
  childState |= SELECTOR_PARSING_STATE_DISALLOW_PSEUDOS;
  const ref = new Ref<u16>(childState);
  let given: Pinned<GenericSelectorList>;
  try {
    given = GenericSelectorList.parseWithState(parser, input, ref, ParseErrorRecovery.DiscardList, NestingRequirement.None);
  } finally {
    childState = ref.value;
  }
  if ((childState & SELECTOR_PARSING_STATE_AFTER_NESTING) === SELECTOR_PARSING_STATE_AFTER_NESTING)
    state.value |= SELECTOR_PARSING_STATE_AFTER_NESTING;
  return { kind: GenericComponentKind.Negation, value: given.intoBoxedSelectors() };
}

const enum OptionalQNameKind {
  Some,
  None,
}
type OptionalQName =
  | { readonly kind: OptionalQNameKind.Some; readonly first: QNamePrefix; readonly second: Bytes | null }
  | { readonly kind: OptionalQNameKind.None; readonly value: Token };

const enum QNamePrefixKind {
  ImplicitNoNamespace,
  ImplicitAnyNamespace,
  ImplicitDefaultNamespace,
  ExplicitNoNamespace,
  ExplicitAnyNamespace,
  ExplicitNamespace,
}
type QNamePrefix =
  | { readonly kind: QNamePrefixKind.ImplicitNoNamespace }
  | { readonly kind: QNamePrefixKind.ImplicitAnyNamespace }
  | { readonly kind: QNamePrefixKind.ImplicitDefaultNamespace; readonly value: Bytes }
  | { readonly kind: QNamePrefixKind.ExplicitNoNamespace }
  | { readonly kind: QNamePrefixKind.ExplicitAnyNamespace }
  | { readonly kind: QNamePrefixKind.ExplicitNamespace; readonly first: Bytes; readonly second: Bytes };

/**
 * * `Err(())`: Invalid selector, abort
 * * `Ok(None(token))`: Not a simple selector, could be something else. `input` was not consumed,
 *                      but the token is still returned.
 * * `Ok(Some(namespace, localName))`: `null` for the local name means a `*` universal selector
 */
function parseQualifiedName(parser: Pinned<SelectorParser>, input: Pinned<Parser>, inAttrSelector: boolean): OptionalQName {
  const start = input.state();
  const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) {
    const e = result.error;
    input.reset(start);
    throw new ThrownParseErrorParserError(e);
  }
  const tok = result;
  if (tok.kind === CssTokenKind.Ident) {
    const localName2 = tok.value;
    const afterIdent = input.state();
    const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) {
      const t = result;
      if (t.kind === CssTokenKind.Delim && t.value === 124) {
        const namespaceForPrefix = parser.namespaceForPrefix(localName2);
        if (namespaceForPrefix === null) {
          throw thrownParseErrorParserError(
            input.newCustomError(
              selectorParseErrorKindIntoDefaultParserError({
                kind: SelectorParseErrorKindTag.UnsupportedPseudoClassOrElement,
                value: localName2,
              }),
            ),
          );
        }
        return parseQualifiedNameEplicitNamespaceHelper(
          input,
          { kind: QNamePrefixKind.ExplicitNamespace, first: localName2, second: namespaceForPrefix },
          inAttrSelector,
        );
      }
    }
    input.reset(afterIdent);
    if (inAttrSelector) return { kind: OptionalQNameKind.Some, first: { kind: QNamePrefixKind.ImplicitNoNamespace }, second: localName2 };
    return parseQualifiedNameDefaultNamespaceHelper(parser, localName2);
  }
  if (tok.kind === CssTokenKind.Delim) {
    const c = tok.value;
    if (c <= 255 && c === ch("*")) {
      const afterStar = input.state();
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        const t = result;
        if (t.kind === CssTokenKind.Delim && t.value === 124) {
          return parseQualifiedNameEplicitNamespaceHelper(input, { kind: QNamePrefixKind.ExplicitAnyNamespace }, inAttrSelector);
        }
      }
      let resultCloned: Token | ThrownParseErrorParserError;
      try {
        if (result instanceof ThrownParseErrorParserError) throw result;
        resultCloned = result;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        resultCloned = e;
      }
      input.reset(afterStar);
      if (inAttrSelector) {
        if (resultCloned instanceof ThrownParseErrorParserError) throw resultCloned;
        throw thrownParseErrorParserError(
          afterStar
            .sourceLocation()
            .newCustomError<SelectorParseErrorKind>(
              { kind: SelectorParseErrorKindTag.ExpectedBarInAttr, value: resultCloned },
              selectorParseErrorKindIntoParserError,
            ),
        );
      }
      return parseQualifiedNameDefaultNamespaceHelper(parser, null);
    }
    if (c <= 255 && c === ch("|")) {
      return parseQualifiedNameEplicitNamespaceHelper(input, { kind: QNamePrefixKind.ExplicitNoNamespace }, inAttrSelector);
    }
  }
  input.reset(start);
  return { kind: OptionalQNameKind.None, value: tok };
}

function parseQualifiedNameDefaultNamespaceHelper(parser: Pinned<SelectorParser>, localName: Bytes | null): OptionalQName {
  "use inline";
  const url = parser.defaultNamespace();
  const namespace: QNamePrefix =
    url !== null ? { kind: QNamePrefixKind.ImplicitDefaultNamespace, value: url } : { kind: QNamePrefixKind.ImplicitAnyNamespace };
  return { kind: OptionalQNameKind.Some, first: namespace, second: localName };
}

function parseQualifiedNameEplicitNamespaceHelper(input: Pinned<Parser>, namespace: QNamePrefix, inAttrSelector: boolean): OptionalQName {
  const location = input.currentSourceLocation();
  const t = input.nextIncludingWhitespace();
  if (t.kind === CssTokenKind.Ident) {
    const localName = t.value;
    // `*` is only a valid local name outside of attribute selectors;
    // `[ns|*]` must fall through to the `InvalidQualNameInAttr` error below.
    return { kind: OptionalQNameKind.Some, first: namespace, second: localName };
  }
  if (t.kind === CssTokenKind.Delim && t.value === 42 && !inAttrSelector)
    return { kind: OptionalQNameKind.Some, first: namespace, second: null };
  if (inAttrSelector) {
    const e: SelectorParseErrorKind = { kind: SelectorParseErrorKindTag.InvalidQualNameInAttr, value: t };
    throw thrownParseErrorParserError(location.newCustomError(e, selectorParseErrorKindIntoParserError));
  }
  throw thrownParseErrorParserError(
    location.newCustomError<SelectorParseErrorKind>(
      { kind: SelectorParseErrorKindTag.ExplicitNamespaceUnexpectedToken, value: t },
      selectorParseErrorKindIntoParserError,
    ),
  );
}

class LocalName implements Value {
  constructor(
    readonly name: Bytes,
    readonly lowerName: Bytes,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    return identToCss(this.name, dest);
  }

  eql(rhs: LocalName): boolean {
    "use inline";
    return genericsEqlCssEql_U8s(this.name, rhs.name) && genericsEqlCssEql_U8s(this.lowerName, rhs.lowerName);
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    identIdentHash(this.name, hasher);
    identIdentHash(this.lowerName, hasher);
  }

  deepClone(): LocalName {
    return new LocalName(this.name, this.lowerName);
  }
}

/** An attribute selector can have 's' or 'i' as flags, or no flags at all. */
const enum AttributeFlags {
  CaseSensitive,
  AsciiCaseInsensitive,
  CaseSensitivityDependsOnName,
}

function attributeFlagsToCaseSensitivity(self: AttributeFlags, localName: Bytes, haveNamespace: boolean): ParsedCaseSensitivity {
  "use inline";
  switch (self) {
    case AttributeFlags.CaseSensitive:
      return ParsedCaseSensitivity.ExplicitCaseSensitive;
    case AttributeFlags.AsciiCaseInsensitive:
      return ParsedCaseSensitivity.AsciiCaseInsensitive;
    default:
      // <https://html.spec.whatwg.org/multipage/#selectors>
      if (!haveNamespace && htmlcaseinsensitiveattributesContains(localName))
        return ParsedCaseSensitivity.AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument;
      return ParsedCaseSensitivity.CaseSensitive;
  }
}

/** A [view transition part name](https://w3c.github.io/csswg-drafts/css-view-transitions-1/#typedef-pt-name-selector). */
const enum ViewTransitionPartNameKind {
  /** * */
  All,
  /** <custom-ident> */
  Name,
}
type ViewTransitionPartName =
  { readonly kind: ViewTransitionPartNameKind.All } | { readonly kind: ViewTransitionPartNameKind.Name; readonly value: Bytes };

function viewTransitionPartNameToCss(self: ViewTransitionPartName, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === ViewTransitionPartNameKind.All) return dest.writeStrString("*");
  const name = self.value;
  return customIdentToCss(name, dest);
}

function viewTransitionPartNameParse(input: Pinned<Parser>): ViewTransitionPartName {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectDelim(ch("*"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: ViewTransitionPartNameKind.All };
  return { kind: ViewTransitionPartNameKind.Name, value: customIdentParse(input) };
}

function viewTransitionPartNameEql(self: ViewTransitionPartName, rhs: ViewTransitionPartName): boolean {
  if (self.kind === ViewTransitionPartNameKind.All && rhs.kind === ViewTransitionPartNameKind.All) return true;
  if (self.kind === ViewTransitionPartNameKind.Name && rhs.kind === ViewTransitionPartNameKind.Name) {
    return customIdentEql(self.value, rhs.value);
  }
  return false;
}

function viewTransitionPartNameHash(self: ViewTransitionPartName, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self.kind === ViewTransitionPartNameKind.All) {
    hasher.update(bytesOf32(0));
    return;
  }
  const n = self.value;
  hasher.update(bytesOf32(1));
  customIdentHash(n, hasher);
}

/** A [view transition part selector](https://w3c.github.io/csswg-drafts/css-view-transitions-2/#typedef-pt-name-and-class-selector). */
class ViewTransitionPartSelector implements Value {
  constructor(
    /** The view transition part name. */
    readonly name: ViewTransitionPartName | null,
    /** The view transition classes, each written as `.<custom-ident>`. */
    readonly classes: Lasting<IdentOrRef[]>,
  ) {}

  clone(): ViewTransitionPartSelector {
    return new ViewTransitionPartSelector(this.name, this.classes.slice());
  }

  eqlViewTransitionPartSelector(other: ViewTransitionPartSelector): boolean {
    return this.eql(other);
  }

  hashWyhash(hasher: Pinned<Wyhash>): void {
    this.hash(hasher);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const name = this.name;
    if (name !== null) {
      const result = viewTransitionPartNameToCss(name, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    for (const class_ of this.classes) {
      const result = dest.writeChar(ch("."));
      if (result instanceof ThrownPrintErr) return result;
      const writeIdentOrRef = dest.writeIdentOrRef(class_);
      if (writeIdentOrRef instanceof ThrownPrintErr) return writeIdentOrRef;
    }
    return true;
  }

  static parse(parser: Pinned<SelectorParser>, input: Pinned<Parser>): ViewTransitionPartSelector {
    input.skipWhitespace();
    const name2 = caught(() => input.tryParse<ViewTransitionPartName>(viewTransitionPartNameParse), ThrownParseErrorParserError);
    // White space is not allowed between the name and a class, or inside the classes.
    const classes = pinned(new Vec<IdentOrRef>());
    for (;;) {
      const start = input.state();
      const loc = input.input.tokenizer.position;
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(!(result instanceof ThrownParseErrorParserError) && result.kind === CssTokenKind.Delim && result.value === 46)) {
        input.reset(start);
        break;
      }
      const location = input.currentSourceLocation();
      const t = input.nextIncludingWhitespace();
      if (t.kind !== CssTokenKind.Ident) {
        const e: SelectorParseErrorKind = { kind: SelectorParseErrorKindTag.ClassNeedsIdent, value: t };
        throw thrownParseErrorParserError(
          location.newCustomError(selectorParseErrorKindIntoDefaultParserError(e), parserErrorIntoParserError),
        );
      }
      const class_ = t.value;
      if (isReservedCustomIdent(class_)) {
        throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: class_ }));
      }
      classes.push(parser.newLocalIdentifier(input, CSS_REF_TAG_CLASS, class_, loc));
    }
    let name: ViewTransitionPartName | null;
    if (!(name2 instanceof ThrownParseErrorParserError)) {
      name = name2;
    } else {
      if (name2 instanceof ThrownParseErrorParserError) {
        const e = name2.error;
        if (classes.length === 0) throw new ThrownParseErrorParserError(e);
      }
      name = null;
    }
    return new ViewTransitionPartSelector(name, classes.all());
  }

  eql(rhs: ViewTransitionPartSelector): boolean {
    const a = this.name;
    const b = rhs.name;
    const namesEql = (a === null && b === null) || (a !== null && b !== null && viewTransitionPartNameEql(a, b));
    if (!(namesEql && this.classes.length === rhs.classes.length)) return false;
    const all = this.classes;
    const classes = rhs.classes;
    const count = Math.min(all.length, classes.length);
    return allFrom(0, count, i => identOrRefEql(all[i], classes[i]));
  }

  hash(hasher: Pinned<Wyhash>): void {
    const name = this.name;
    if (name !== null) viewTransitionPartNameHash(name, hasher);
    for (const class_ of this.classes) {
      hasher.update(bytesOf32(2));
      identOrRefHash(class_, hasher);
    }
  }
}

function parseAttributeFlags(input: Pinned<Parser>): AttributeFlags {
  const location = input.currentSourceLocation();
  const result = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) {
    // Selectors spec says language-defined; HTML says it depends on the
    // exact attribute name.
    return AttributeFlags.CaseSensitivityDependsOnName;
  }
  const token = result;
  if (token.kind !== CssTokenKind.Ident) throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
  const ident = token.value;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("i"))) return AttributeFlags.AsciiCaseInsensitive;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("s"))) return AttributeFlags.CaseSensitive;
  throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
}

class ThrownSmallVecGenericSelectorSelectorss1 {
  constructor(readonly error: Pinned<Vec<Pinned<GenericSelector>>>) {}
}

// From src/css/selectors/parser.rs:
// CSS selector parser.
// Originally derived from servo/lightningcss selector parsing.
