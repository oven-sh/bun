"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../../rust/integers.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, subarray, u64 } from "dough";
import type { ArrayHashMap, AutoContext } from "../../collections/array-hash-map.ts";
import {
  smallListAppend,
  smallListAppendAssumeCapacity,
  smallListDefault,
  smallListInitCapacity,
  smallListIsEmpty,
  smallListLen,
  smallListReserve,
  smallListSlice,
  smallListWithOne,
} from "../../collections/index.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext22,
  autoHashContextCtxEql_U64,
  mapEntryOrDefault2,
} from "../../collections/zig-hash-map.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import type { PropertyHandlerContext } from "../context.ts";
import type { StylesheetExtra } from "../css-parser.ts";
import { DeclarationBlock, type DeclarationHandler } from "../declaration.ts";
import { Err, ErrorWithLocation, MinifyErrorKind, PrinterErrorKind } from "../error.ts";
import {
  type Location,
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_NONE,
  VENDOR_PREFIX_O,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
} from "../index.ts";
import { type MediaList, type QueryFeature, queryFeatureDeepClone } from "../media-query.ts";
import type { Printer } from "../printer.ts";
import { type PropertyTableProperty, propertyDeepClone, propertyToCss } from "../properties/property-table.ts";
import { ThrownMinifyErr } from "../records.ts";
import type { ContainerRule, ContainerSizeFeatureId } from "./container.ts";
import type { CounterStyleRule } from "./counter-style.ts";
import type { CustomMediaRule } from "./custom-media.ts";
import type { FontFaceRule } from "./font-face.ts";
import type { FontPaletteValuesRule } from "./font-palette-values.ts";
import type { ImportRule } from "./import.ts";
import type { KeyframesRule } from "./keyframes.ts";
import type { LayerBlockRule, LayerStatementRule } from "./layer.ts";
import type { NamespaceRule } from "./namespace.ts";
import { type NestedDeclarationsRule, type NestingRule, enclosingSelectorsToCss } from "./nesting.ts";
import type { PageRule } from "./page.ts";
import type { PropertyRule } from "./property.ts";
import { StyleRule } from "./style.ts";
import type { SupportsRule } from "./supports.ts";
import type { UnknownAtRule } from "./unknown.ts";
import type { ViewportRule } from "./viewport.ts";
import { type GenericSelector, GenericSelectorList } from "../selectors/parser.ts";
import { isCompatible, isEquivalent, serializeSelectorList } from "../selectors/selector.ts";
import type { Targets } from "../targets.ts";

function getValueOfCssRule(cssRule: CssRule): Pinned<MediaRule> {
  switch (cssRule.kind) {
    case CssRuleKind.Media:
      return cssRule.value;
    default:
      unreachable();
  }
}

function getValueOfCssRule_2(cssRule: CssRule): Pinned<NestedDeclarationsRule> {
  switch (cssRule.kind) {
    case CssRuleKind.NestedDeclarations:
      return cssRule.value;
    default:
      unreachable();
  }
}

/** A [@starting-style](https://drafts.csswg.org/css-transitions-2/#defining-before-change-style-the-starting-style-rule) rule. */
export class StartingStyleRule implements Value {
  constructor(
    /** Nested rules within the `@starting-style` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  toCss(this: Pinned<StartingStyleRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@starting-style");
    if (result instanceof ThrownPrintErr) return result;
    return dest.block(d => {
      const newline = d.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  deepClone(this: Pinned<StartingStyleRule>): StartingStyleRule {
    return new StartingStyleRule(this.rules.deepClone());
  }
}

/** A `@media` rule. */
export class MediaRule implements Value {
  constructor(
    /** The media query list. */
    readonly query: Inline<Pinned<MediaList>>,
    /** The rules within the `@media` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  toCss(this: Pinned<MediaRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    return blockToCss(this.query, dest, d => {
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  deepClone(this: Pinned<MediaRule>): MediaRule {
    "use inline";
    return new MediaRule(mediaList(this.query), this.rules.deepClone());
  }

  minify(this: Pinned<MediaRule>, context: Pinned<MinifyContext>, parentIsUnused: boolean): boolean {
    "use inline";
    this.rules.minify(context, parentIsUnused);
    return this.rules.v.length === 0 || this.query.neverMatches();
  }
}

/**
 * A [@-moz-document](https://www.w3.org/TR/2012/WD-css3-conditional-20120911/#at-document) rule.
 *
 * Note that only the `url-prefix()` function with no arguments is supported, and only the `-moz` prefix
 * is allowed since Firefox was the only browser that ever implemented this rule.
 */
export class MozDocumentRule implements Value {
  constructor(
    /** Nested rules within the `@-moz-document` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  toCss(this: Pinned<MozDocumentRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@-moz-document url-prefix()");
    if (result instanceof ThrownPrintErr) return result;
    return dest.block(d => {
      const newline = d.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  deepClone(this: Pinned<MozDocumentRule>): MozDocumentRule {
    return new MozDocumentRule(this.rules.deepClone());
  }
}

/**
 * A [@scope](https://drafts.csswg.org/css-cascade-6/#scope-atrule) rule.
 *
 * @scope (<scope-start>) [to (<scope-end>)]? {
 *  <stylesheet>
 * }
 */
export class ScopeRule implements Value {
  constructor(
    /** A selector list used to identify the scoping root(s). */
    readonly scopeStart: Pinned<GenericSelectorList> | null,
    /** A selector list used to identify any scoping limits. */
    readonly scopeEnd: Pinned<GenericSelectorList> | null,
    /** Nested rules within the `@scope` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  toCss(this: Pinned<ScopeRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@scope");
    if (result instanceof ThrownPrintErr) return result;
    const whitespace = dest.whitespace();
    if (whitespace instanceof ThrownPrintErr) return whitespace;
    // The scope preludes get their own budget for `&` substitutions when
    // compiling nesting, like style rule preludes do (see
    // `serialize::serializeNesting`).
    dest.nestingExpansions = 0;
    const scopeStart = this.scopeStart;
    if (scopeStart !== null) {
      const writeChar = dest.writeChar(ch("("));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      // scope_start.to_css(dest)?;
      const selectorList = serializeSelectorList(
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(scopeStart.v),
        dest,
        ctx,
        false,
      );
      if (selectorList instanceof ThrownPrintErr) return selectorList;
      const destWriteChar = dest.writeChar(ch(")"));
      if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
    }
    const wasInScopeRule = dest.inScopeRule;
    dest.inScopeRule = true;
    const scopeEnd = this.scopeEnd;
    if (scopeEnd !== null) {
      if (dest.minify) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const writeStrString = dest.writeStrString("to (");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      // `&` in <scope-end> is the scoping root, not <scope-start>.
      const selectorList = serializeSelectorList(
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(scopeEnd.v),
        dest,
        null,
        false,
      );
      if (selectorList instanceof ThrownPrintErr) return selectorList;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
    }
    const writeChar = dest.writeChar(ch("{"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    dest.indent();
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    // Nested style rules within @scope are implicitly relative to the <scope-start>
    // so clear our style context while printing them to avoid replacing & ourselves.
    // https://drafts.csswg.org/css-cascade-6/#scoped-rules
    const css = this.rules.toCss(dest, null);
    if (css instanceof ThrownPrintErr) return css;
    dest.inScopeRule = wasInScopeRule;
    dest.pendingSemicolon = false;
    dest.dedent();
    const destNewline = dest.newline();
    if (destNewline instanceof ThrownPrintErr) return destNewline;
    return dest.writeChar(ch("}"));
  }

  deepClone(this: Pinned<ScopeRule>): ScopeRule {
    const this_ = this.scopeStart;
    const scopeStart: Pinned<GenericSelectorList> | null = this_ !== null ? selectorList(this_) : null;
    const scopeEnd = this.scopeEnd;
    return new ScopeRule(scopeStart, scopeEnd !== null ? selectorList(scopeEnd) : null, this.rules.deepClone());
  }
}

export function blockToCss(
  query: Pinned<MediaList>,
  dest: Pinned<Printer>,
  body: (a: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  if (dest.minify && query.alwaysMatches()) return body(dest);
  const result = dest.writeStrString("@media ");
  if (result instanceof ThrownPrintErr) return result;
  const css = query.toCss(dest);
  if (css instanceof ThrownPrintErr) return css;
  return dest.block(d => {
    const newline = d.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const body2 = body(d);
    if (body2 instanceof ThrownPrintErr) return body2;
    return true;
  });
}

/** A single CSS rule (at-rule or style rule). */
export const enum CssRuleKind {
  /** A `@media` rule. */
  Media,
  /** An `@import` rule. */
  Import,
  /** A style rule. */
  Style,
  /** A `@keyframes` rule. */
  Keyframes,
  /** A `@font-face` rule. */
  FontFace,
  /** A `@font-palette-values` rule. */
  FontPaletteValues,
  /** A `@page` rule. */
  Page,
  /** A `@supports` rule. */
  Supports,
  /** A `@counter-style` rule. */
  CounterStyle,
  /** A `@namespace` rule. */
  Namespace,
  /** A `@-moz-document` rule. */
  MozDocument,
  /** A `@nest` rule. */
  Nesting,
  /** A nested declarations rule. */
  NestedDeclarations,
  /** A `@viewport` rule. */
  Viewport,
  /** A `@custom-media` rule. */
  CustomMedia,
  /** A `@layer` statement rule. */
  LayerStatement,
  /** A `@layer` block rule. */
  LayerBlock,
  /** A `@property` rule. */
  Property,
  /** A `@container` rule. */
  Container,
  /** A `@scope` rule. */
  Scope,
  /** A `@starting-style` rule. */
  StartingStyle,
  /** A placeholder for a rule that was removed. */
  Ignored,
  /** An unknown at-rule. */
  Unknown,
  /** A custom at-rule. */
  Custom,
}
export type CssRule =
  | { readonly kind: CssRuleKind.Media; readonly value: Pinned<MediaRule> }
  | { readonly kind: CssRuleKind.Import; readonly value: Pinned<ImportRule> }
  | { readonly kind: CssRuleKind.Style; readonly value: Pinned<StyleRule> }
  | { readonly kind: CssRuleKind.Keyframes; readonly value: Pinned<KeyframesRule> }
  | { readonly kind: CssRuleKind.FontFace; readonly value: FontFaceRule }
  | { readonly kind: CssRuleKind.FontPaletteValues; readonly value: FontPaletteValuesRule }
  | { readonly kind: CssRuleKind.Page; readonly value: PageRule }
  | { readonly kind: CssRuleKind.Supports; readonly value: Pinned<SupportsRule> }
  | { readonly kind: CssRuleKind.CounterStyle; readonly value: CounterStyleRule }
  | { readonly kind: CssRuleKind.Namespace; readonly value: NamespaceRule }
  | { readonly kind: CssRuleKind.MozDocument; readonly value: Pinned<MozDocumentRule> }
  | { readonly kind: CssRuleKind.Nesting; readonly value: Pinned<NestingRule> }
  | { readonly kind: CssRuleKind.NestedDeclarations; readonly value: Pinned<NestedDeclarationsRule> }
  | { readonly kind: CssRuleKind.Viewport; readonly value: ViewportRule }
  | { readonly kind: CssRuleKind.CustomMedia; readonly value: Pinned<CustomMediaRule> }
  | { readonly kind: CssRuleKind.LayerStatement; readonly value: Pinned<LayerStatementRule> }
  | { readonly kind: CssRuleKind.LayerBlock; readonly value: Pinned<LayerBlockRule> }
  | { readonly kind: CssRuleKind.Property; readonly value: Pinned<PropertyRule> }
  | { readonly kind: CssRuleKind.Container; readonly value: Pinned<ContainerRule> }
  | { readonly kind: CssRuleKind.Scope; readonly value: Pinned<ScopeRule> }
  | { readonly kind: CssRuleKind.StartingStyle; readonly value: Pinned<StartingStyleRule> }
  | { readonly kind: CssRuleKind.Ignored }
  | { readonly kind: CssRuleKind.Unknown; readonly value: Pinned<UnknownAtRule> }
  | { readonly kind: CssRuleKind.Custom };

function cssRuleToCss(self: CssRule, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
  switch (self.kind) {
    case CssRuleKind.Media:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Import:
      return self.value.toCss(dest);
    case CssRuleKind.Style:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Keyframes:
      return self.value.toCss(dest);
    case CssRuleKind.FontFace:
      return self.value.toCss(dest);
    case CssRuleKind.FontPaletteValues:
      return self.value.toCss(dest);
    case CssRuleKind.Page:
      return self.value.toCss(dest);
    case CssRuleKind.Supports:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.CounterStyle:
      return self.value.toCss(dest);
    case CssRuleKind.Namespace:
      return self.value.toCss(dest);
    case CssRuleKind.MozDocument:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Nesting:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.NestedDeclarations:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Viewport:
      return self.value.toCss(dest);
    case CssRuleKind.CustomMedia:
      return self.value.toCss(dest);
    case CssRuleKind.LayerStatement:
      return self.value.toCss(dest);
    case CssRuleKind.LayerBlock:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Property:
      return self.value.toCss(dest);
    case CssRuleKind.Container:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Scope:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.StartingStyle:
      return self.value.toCss(dest, ctx);
    case CssRuleKind.Unknown: {
      const x = self.value;
      // `.a { @apply x }`: outside of its style rule it would apply to nothing.
      const result = enclosingSelectorsToCss(dest, ctx);
      if (result instanceof ThrownPrintErr) return result;
      if (result) {
        return dest.block(d => {
          const newline = d.newline();
          if (newline instanceof ThrownPrintErr) return newline;
          const css = x.toCss(d);
          if (css instanceof ThrownPrintErr) return css;
          return true;
        });
      }
      return x.toCss(dest);
    }
    case CssRuleKind.Custom:
      // The only concrete `R` is `DefaultAtRule`, so erroring here
      // is correct for every `R` that is actually instantiated. If
      // another `R` is ever added, thread a `ToCss`-style bound
      // (or per-`R` vtable) so `Custom(x)` dispatches to
      // `x.toCss(dest)` and only the error path maps through
      // `add_fmt_error()`; that bound cascades through every nested
      // `CssRuleList<R>` printer (media, supports, layer, document,
      // nesting, starting_style, style, scope, container).
      dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    case CssRuleKind.Ignored:
      return true;
  }
}

/**
 * Variant-wise dispatch to each leaf rule's `deepClone`. Hand-written (not
 * `#[derive(DeepClone)]`) because the leaf payloads expose `deepClone`
 * as **inherent** methods rather than `DeepClone` trait impls;
 * method-syntax dispatch here picks up either.
 */
function cssRuleDeepClone(self: CssRule): CssRule {
  switch (self.kind) {
    case CssRuleKind.Media:
      return { kind: CssRuleKind.Media, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Import:
      return { kind: CssRuleKind.Import, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Style:
      return { kind: CssRuleKind.Style, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Keyframes:
      return { kind: CssRuleKind.Keyframes, value: pinned(self.value.deepClone()) };
    case CssRuleKind.FontFace:
      return { kind: CssRuleKind.FontFace, value: self.value.deepClone() };
    case CssRuleKind.FontPaletteValues:
      return { kind: CssRuleKind.FontPaletteValues, value: self.value.deepClone() };
    case CssRuleKind.Page:
      return { kind: CssRuleKind.Page, value: self.value.deepClone() };
    case CssRuleKind.Supports:
      return { kind: CssRuleKind.Supports, value: pinned(self.value.deepClone()) };
    case CssRuleKind.CounterStyle:
      return { kind: CssRuleKind.CounterStyle, value: self.value.deepClone() };
    case CssRuleKind.Namespace:
      return { kind: CssRuleKind.Namespace, value: self.value.deepClone() };
    case CssRuleKind.MozDocument:
      return { kind: CssRuleKind.MozDocument, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Nesting:
      return { kind: CssRuleKind.Nesting, value: pinned(self.value.deepClone()) };
    case CssRuleKind.NestedDeclarations:
      return { kind: CssRuleKind.NestedDeclarations, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Viewport:
      return { kind: CssRuleKind.Viewport, value: self.value.deepClone() };
    case CssRuleKind.CustomMedia:
      return { kind: CssRuleKind.CustomMedia, value: pinned(self.value.deepClone()) };
    case CssRuleKind.LayerStatement:
      return { kind: CssRuleKind.LayerStatement, value: pinned(self.value.deepClone()) };
    case CssRuleKind.LayerBlock:
      return { kind: CssRuleKind.LayerBlock, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Property:
      return { kind: CssRuleKind.Property, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Container:
      return { kind: CssRuleKind.Container, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Scope:
      return { kind: CssRuleKind.Scope, value: pinned(self.value.deepClone()) };
    case CssRuleKind.StartingStyle:
      return { kind: CssRuleKind.StartingStyle, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Unknown:
      return { kind: CssRuleKind.Unknown, value: pinned(self.value.deepClone()) };
    case CssRuleKind.Custom:
      return { kind: CssRuleKind.Custom };
    case CssRuleKind.Ignored:
      return { kind: CssRuleKind.Ignored };
  }
}

/** Ordered list of CSS rules, generic over the custom at-rule type `R`. */
export class CssRuleList implements Value {
  constructor(readonly v: Inline<Pinned<Vec<CssRule>>>) {}

  moved(): CssRuleList {
    return new CssRuleList(this.v.moved());
  }

  become(this: Pinned<CssRuleList>, other: CssRuleList): void {
    this.v.become(other.v);
  }

  static default(): CssRuleList {
    return new CssRuleList(new Vec<CssRule>());
  }

  toCss(this: Pinned<CssRuleList>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    "use inline";
    const outcome = CssRuleList.rulesToCss(this.v.all(), PreviousRule.None, dest, ctx);
    if (outcome instanceof ThrownPrintErr) return outcome;
    return true;
  }

  /** Prints `rules` as the part of a list that comes after `previous`. */
  static rulesToCss(
    rules: Lasting<CssRule[]>,
    previous: PreviousRule,
    dest: Pinned<Printer>,
    ctx: Pinned<StyleContext> | null,
  ): PreviousRule | ThrownPrintErr {
    for (const rule of rules) {
      if (rule.kind === CssRuleKind.Ignored) continue;
      // While re-serializing nested rules for a non-final vendor prefix
      // pass of an ancestor style rule, skip style rules that carry
      // their own vendor prefixes: they override `dest.vendorPrefix`,
      // so this pass would emit an exact duplicate of what the final
      // pass emits.
      if (dest.skipPrefixedNestedRules && cssRuleIsDeferredToFinalPrefixPass(rule)) continue;
      const cssRule = rule as CssRule;
      const isStatement =
        cssRule.kind === CssRuleKind.Import || cssRule.kind === CssRuleKind.Namespace || cssRule.kind === CssRuleKind.LayerStatement;
      if (previous !== PreviousRule.None) {
        if (!dest.minify && !((previous as PreviousRule) === PreviousRule.Statement && isStatement)) {
          const result = dest.writeChar(10);
          if (result instanceof ThrownPrintErr) return result;
        }
        const result = dest.newline();
        if (result instanceof ThrownPrintErr) return result;
      }
      // After nested declarations: see `Printer.pendingSemicolon`.
      const old = dest.pendingSemicolon;
      dest.pendingSemicolon = false;
      if (old) {
        const result = dest.writeChar(ch(";"));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = cssRuleToCss(rule, dest, ctx);
      if (result instanceof ThrownPrintErr) return result;
      previous = isStatement ? PreviousRule.Statement : PreviousRule.Block;
    }
    return previous;
  }

  minify(this: Pinned<CssRuleList>, context: Pinned<MinifyContext>, parentIsUnused: boolean): void {
    this.minifyNested(context, parentIsUnused, null);
  }

  /** `enclosing`: the handler context of the style rule that owns this list. */
  minifyNested(
    this: Pinned<CssRuleList>,
    context: Pinned<MinifyContext>,
    parentIsUnused: boolean,
    enclosing: Pinned<PropertyHandlerContext> | null,
  ): void {
    const styleRules = pinned(StyleRuleKeyMap.default());
    const mergeState = pinned(StyleRuleMergeState.default());
    // The `:dir()` rules of later nested declarations go before the nested rules.
    const dirRules = pinned(new Vec<CssRule>());
    let dirSlot: usize = 0;
    const rules = pinned(new Vec<CssRule>());
    let source = this.v.all();
    for (;;) {
      const left = source;
      if (left.length > 0) source = subarray(left, 1);
      if (left.length === 0) break;
      // NOTE Anytime you push `rule` into `rules`, set `moved_rule = true`
      // so the source slot is replaced with `Ignored`.
      let movedRule: boolean = false;
      block: {
        const x = left[0];
        switch (x.kind) {
          case CssRuleKind.Keyframes:
            break;
          case CssRuleKind.CustomMedia:
            // KeyframesRule minify (unused-symbol drop + same-name
            // merge + vendor-prefix downlevel + fallbacks) is
            // not implemented; fall through.
            if (context.customMedia !== null) break block;
            break;
          case CssRuleKind.Media: {
            const med = x.value;
            for (;;) {
              const left = source;
              const x = left.length > 0 && holdsFor(left[0], it => it.kind === CssRuleKind.Media && it.value.query.eql(med.query));
              let one: One<CssRule> | null;
              if (x) {
                source = subarray(left, 1);
                one = oneOf(left, 0);
              } else {
                one = null;
              }
              if (!(one !== null && one[0].kind === CssRuleKind.Media)) break;
              const next = getValueOfCssRule(one[0]);
              med.rules.v.add(next.rules.v.all());
              next.rules.v.length = 0;
            }
            // Consecutive declarations are one rule, also across a dropped rule.
            const last = rules.length - 1;
            const rulesX = rules.length > 0 ? rules.room[last] : null;
            if (rulesX !== null && rulesX.kind === CssRuleKind.Media) {
              const lastRule = rulesX.value;
              if (lastRule.query.eql(med.query)) {
                lastRule.rules.v.add(med.rules.v.all());
                med.rules.v.length = 0;
                lastRule.minify(context, parentIsUnused);
                break block;
              }
            }
            if (med.minify(context, parentIsUnused)) break block;
            break;
          }
          case CssRuleKind.Supports: {
            const supp = x.value;
            supp.minify(context, parentIsUnused);
            if (supp.rules.v.length === 0) break block;
            break;
          }
          case CssRuleKind.Container:
            // The condition-merge/dedup port is still pending, but the
            // nested rules must be minified so the nesting-away
            // selector expansion stays bounded by
            // `MAX_SELECTOR_EXPANSION` — otherwise an at-rule between
            // two nesting levels hides the inner levels from the cap
            // and the printer expands them exponentially.
            x.value.rules.minify(context, parentIsUnused);
            break;
          case CssRuleKind.LayerBlock: {
            const lay = x.value;
            lay.rules.minify(context, parentIsUnused);
            // An empty named block still declares its layer's place in the order.
            if (lay.rules.v.length === 0 && lay.name === null) break block;
            break;
          }
          case CssRuleKind.LayerStatement:
            break;
          case CssRuleKind.MozDocument:
            // LayerStatementRule minify is not implemented; fall through.
            // See `Container` above: recurse so nested style rules
            // count against the selector-expansion cap.
            x.value.rules.minify(context, parentIsUnused);
            break;
          case CssRuleKind.Style: {
            const ref = new Ref<CssRule>(left[0]);
            try {
              minifyStyleArm(ref, rules, styleRules, mergeState, context, parentIsUnused);
            } finally {
              left[0] = ref.value;
            }
            break block;
          }
          case CssRuleKind.NestedDeclarations: {
            const nested = x.value;
            if (parentIsUnused) break block;
            flushPendingStyleMerge(rules, styleRules, mergeState, context);
            const last = rules.length - 1;
            const rulesX = rules.length > 0 ? rules.room[last] : null;
            if (rulesX !== null && rulesX.kind === CssRuleKind.NestedDeclarations) {
              const last = rulesX.value;
              last.swapWith(nested);
              nested.declarations.append(last.declarations);
              if (rules.length > 0) rules.pop();
            }
            // A run of rules with the same query is one rule, minified once.
            for (;;) {
              const left = source;
              const x = left.length > 0 && left[0].kind === CssRuleKind.NestedDeclarations;
              let one: One<CssRule> | null;
              if (x) {
                source = subarray(left, 1);
                one = oneOf(left, 0);
              } else {
                one = null;
              }
              if (!(one !== null && one[0].kind === CssRuleKind.NestedDeclarations)) break;
              const next = getValueOfCssRule_2(one[0]);
              nested.declarations.append(next.declarations);
            }
            const isFirst = rules.length === 0;
            const [dir, fallbacks]: [Pinned<Vec<CssRule>>, Pinned<Vec<CssRule>>] = nested.minify(context, enclosing);
            mergeState.lastCompat = null as boolean | null;
            styleRules.clear();
            if (!nested.declarations.isEmpty()) {
              const old = left[0];
              left[0] = { kind: CssRuleKind.Ignored } as CssRule;
              rules.push(old);
            }
            if (isFirst) rules.add(dir.all());
            else dirRules.add(dir.all());
            rules.add(fallbacks.all());
            if (isFirst) dirSlot = rules.length;
            break block;
          }
          case CssRuleKind.CounterStyle:
            break;
          case CssRuleKind.Scope:
            // See `Container` above: recurse so nested style rules
            // count against the selector-expansion cap.
            x.value.rules.minify(context, parentIsUnused);
            break;
          case CssRuleKind.Nesting: {
            const nst = x.value;
            // See `Container` above. `@nest` wraps a single style
            // rule whose own selectors also form a nesting level, so
            // charge them against the cap and recurse into its nested
            // rules with the multiplier bumped accordingly.
            //
            // Deliberately does NOT run `StyleRule.minify` on the
            // wrapped rule: that would feed its declarations through
            // the property handlers, which consume logical properties
            // (staging LTR/RTL fallbacks in the handler context) that
            // the `@nest` minify port does not yet drain — silently
            // dropping the declaration. Leaving the declarations
            // untouched preserves them verbatim, matching the
            // pre-port behavior.
            nst.style.chargeSelectorExpansion(context);
            // 1: its selector list is never split.
            nst.style.minifyNestedRules(context, parentIsUnused, 1);
            break;
          }
          case CssRuleKind.StartingStyle:
            // See `Container` above: recurse so nested style rules
            // count against the selector-expansion cap.
            x.value.rules.minify(context, parentIsUnused);
            break;
          case CssRuleKind.Unknown: {
            const unknown_ = x.value;
            // Like nested declarations, it prints the enclosing selector list.
            context.chargeSelectorExpansion(1, unknown_.loc);
            break;
          }
          case CssRuleKind.FontPaletteValues:
          case CssRuleKind.Property:
            break;
        }
        // A later flush would find the rules staged below.
        // Appending a non-style rule ends the current style-rule merge
        // run, so settle any pending declaration merge first.
        flushPendingStyleMerge(rules, styleRules, mergeState, context);
        mergeState.lastCompat = null;
        const old = left[0];
        left[0] = { kind: CssRuleKind.Ignored } as CssRule;
        rules.push(old);
        movedRule = true;
        // Non-style rules act as a barrier for style-rule dedup —
        // an intervening at-rule may change how declarations are
        // interpreted, so identical selectors on either side aren't
        // safely mergeable.
        styleRules.clear();
      }
      if (movedRule) {
        // PERF: leave the source slot as `Ignored` so any borrowed
        // sub-allocations can be reclaimed by the arena reset.
        left[0] = { kind: CssRuleKind.Ignored } as CssRule;
      }
    }
    // The last merge run may still have a pending declaration merge.
    flushPendingStyleMerge(rules, styleRules, mergeState, context);
    const dirSlot2 = Math.min(dirSlot, rules.length);
    rules.splice(dirSlot2, dirSlot2, vecOf(dirRules.all().slice()));
    // The old Vec is dropped on assignment.
    this.v.become(rules);
  }

  deepClone(this: Pinned<CssRuleList>): CssRuleList {
    return new CssRuleList(mappedList<CssRule, CssRule>(this.v.all(), item => cssRuleDeepClone(item)).moved());
  }
}

export function declBlock(this_: Pinned<DeclarationBlock>): DeclarationBlock {
  const list = mappedList<PropertyTableProperty, PropertyTableProperty>(this_.importantDeclarations.all(), item => propertyDeepClone(item));
  const mappedList2 = mappedList<PropertyTableProperty, PropertyTableProperty>(this_.declarations.all(), item => propertyDeepClone(item));
  return new DeclarationBlock(list.moved(), mappedList2.moved());
}

/**
 * `MediaList.deepClone` — routes to the real arena-aware impl in
 * media_query.rs (element-wise walk of `mediaQueries`).
 */
function mediaList(this_: Pinned<MediaList>): MediaList {
  return this_.deepClone();
}

/**
 * `SelectorList::deepClone` re-derives the source `ArenaPtr` instead of
 * taking `bump`; intra-arena only (footgun if a cross-arena clone is added).
 */
function selectorList(this_: Pinned<GenericSelectorList>): GenericSelectorList {
  return this_.deepClone();
}

/**
 * `QueryFeature<F>::deepClone` — routes to the real arena-aware impl in
 * media_query.rs (variant-wise walk recursing into `MediaFeatureValue`).
 */
export function queryFeature(this_: QueryFeature<ContainerSizeFeatureId>): QueryFeature<ContainerSizeFeatureId> {
  return queryFeatureDeepClone<ContainerSizeFeatureId>(this_);
}

/** `DeclarationBlock` block serialization. */
export function declBlockToCss(decls: Pinned<DeclarationBlock>, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.whitespace();
  if (result instanceof ThrownPrintErr) return result;
  const writeChar = dest.writeChar(ch("{"));
  if (writeChar instanceof ThrownPrintErr) return writeChar;
  dest.indent();
  const length = decls.len();
  let i: usize = 0;
  for (const decl of decls.declarations.all()) {
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const css = propertyToCss(decl, dest, false);
    if (css instanceof ThrownPrintErr) return css;
    if (i !== length - 1 || !dest.minify) {
      const writeChar = dest.writeChar(ch(";"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    i++;
  }
  for (const decl of decls.importantDeclarations.all()) {
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const css = propertyToCss(decl, dest, true);
    if (css instanceof ThrownPrintErr) return css;
    if (i !== length - 1 || !dest.minify) {
      const writeChar = dest.writeChar(ch(";"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    i++;
  }
  dest.dedent();
  const newline = dest.newline();
  if (newline instanceof ThrownPrintErr) return newline;
  return dest.writeChar(ch("}"));
}

/**
 * `VendorPrefix` serialization. Lives here because the
 * canonical `impl VendorPrefix` block in lib.rs hasn't grown a `toCss`
 * yet and `rules/` is the only caller.
 */
export function vendorPrefixToCss(prefix: VendorPrefix, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (prefix === VENDOR_PREFIX_WEBKIT) return dest.writeStrString("-webkit-");
  if (prefix === VENDOR_PREFIX_MOZ) return dest.writeStrString("-moz-");
  if (prefix === VENDOR_PREFIX_MS) return dest.writeStrString("-ms-");
  if (prefix === VENDOR_PREFIX_O) return dest.writeStrString("-o-");
  return true;
}

/**
 * Port of `DashedIdentFns.toCss` → `Printer.writeDashedIdent`. The
 * non-css-module path (the only one any current rule reaches) is
 * `--` + `serializeName(rest)`.
 */
export function dashedIdentToCss(ident: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  const result = dest.writeStrString("--");
  if (result instanceof ThrownPrintErr) return result;
  return dest.serializeName(cut(ident, 2));
}

/**
 * Whether this rule is skipped while `Printer.skipPrefixedNestedRules`
 * is set (a non-final vendor prefix pass of an ancestor style rule) and
 * emitted only in the ancestor's final pass: a style rule with its own
 * vendor prefixes overrides `Printer.vendorPrefix`, so its output is
 * identical in every ancestor pass.
 */
export function cssRuleIsDeferredToFinalPrefixPass(self: CssRule): boolean {
  "use inline";
  if (self.kind === CssRuleKind.Style) {
    const style = self.value;
    return style.vendorPrefix !== 0;
  }
  if (self.kind === CssRuleKind.Nesting) {
    const nesting = self.value;
    return nesting.style.vendorPrefix !== 0;
  }
  return false;
}

/** The rule that a list printed last. */
export const enum PreviousRule {
  None,
  Block,
  Statement,
}

function minifyStyleArm(
  rule: Ref<CssRule>,
  rules: Pinned<Vec<CssRule>>,
  styleRules: Pinned<StyleRuleKeyMap>,
  mergeState: Pinned<StyleRuleMergeState>,
  context: Pinned<MinifyContext>,
  parentIsUnused: boolean,
): void {
  const x = rule.value;
  if (x.kind !== CssRuleKind.Style) unreachable();
  const sty = x.value;
  if (parentIsUnused) return;
  const splitRuleCount = sty.splitRuleCount(context.targets);
  if (sty.minify(context, parentIsUnused, splitRuleCount)) return;
  // If some of the selectors in this rule are not compatible with the targets,
  // we need to split them into multiple rules.
  const incompatible = pinned(smallListDefault<Pinned<GenericSelector>>());
  if (splitRuleCount > 1) {
    const old = pinned(sty.selectors.v.moved());
    sty.selectors.v.become(smallListDefault<Pinned<GenericSelector>>());
    for (const sel of old.all()) {
      if (isCompatible([sel], context.targets)) smallListAppend(sty.selectors.v, sel);
      else smallListAppend(incompatible, sel);
    }
  }
  sty.updatePrefix(context);
  // The declaration merge below drains `sty.declarations`, but the rules
  // built for the partitioned-out incompatible selectors clone it after the
  // merge. Snapshot it first, or a merge would silently drop the
  // incompatible selectors' styling.
  const incompatibleDecls: Pinned<DeclarationBlock> | null = smallListLen(incompatible) > 0 ? declBlock(sty.declarations) : null;
  // Attempt to merge the new rule with the last rule we added.
  let merged: boolean = false;
  let styCompat: boolean | null = null;
  const hadPending = mergeState.pendingMinify;
  const last = rules.length - 1;
  const rulesX = rules.length > 0 ? rules.room[last] : null;
  if (rulesX !== null && rulesX.kind === CssRuleKind.Style) {
    const lastStyleRule = rulesX.value;
    const ref = new Ref<boolean>(mergeState.pendingMinify);
    const ref2 = new Ref<boolean | null>(styCompat);
    const ref3 = new Ref<boolean | null>(mergeState.lastCompat);
    const result = mergeStyleRules(sty, lastStyleRule, context, ref, ref2, ref3);
    mergeState.pendingMinify = ref.value;
    styCompat = ref2.value;
    mergeState.lastCompat = ref3.value;
    if (result) {
      // If that was successful, then the last rule has been updated to include the
      // selectors/declarations of the new rule. This might mean that we can merge it
      // with the previous rule, so continue trying while we have style rules available.
      // A declaration merge defers both the re-minify and this cascade to
      // the end of the merge run (see `flushPendingStyleMerge`).
      if (!mergeState.pendingMinify) cascadeMergeWithPrevious(rules, styleRules, mergeState, context);
      merged = true;
    }
  }
  if (!merged && hadPending) {
    // The failed merge settled the previous run's pending declarations
    // (merge_style_rules re-minifies before its declaration comparison);
    // run the merge-with-previous cascade that settling enables, which the
    // per-merge re-minify used to drive at the end of that run.
    cascadeMergeWithPrevious(rules, styleRules, mergeState, context);
    // A selector merge in the cascade can make the next pair's selectors
    // equal and start a new declaration merge, which the cascade returns
    // on. Settle it now: `sty` is pushed below, which would bury the
    // pending rule one slot down where no later flush can find it.
    flushPendingStyleMerge(rules, styleRules, mergeState, context);
  }
  // If this iteration staged handler-context rules (e.g. the merged-in rule
  // carried a `color-scheme` declaration needing dark-mode fallback vars),
  // settle the pending merge before collecting those rules below: the
  // re-minify re-runs the staging declarations and stages their rules
  // again, and the per-merge re-minify this replaces also ran before
  // collection, so the re-staged entries belong in this rule's extras.
  if (mergeState.pendingMinify && context.handlerContext.hasStagedRules()) flushPendingStyleMerge(rules, styleRules, mergeState, context);
  // Create additional rules for logical properties, @supports overrides, and incompatible selectors.
  // With no compatible selector this rule is left without one, and only the rules below get them.
  let supps: Pinned<Vec<CssRule>>;
  let logical: Pinned<Vec<CssRule>>;
  if (smallListIsEmpty(sty.selectors.v)) {
    const cssRules: [Pinned<Vec<CssRule>>, Pinned<Vec<CssRule>>] = [pinned(new Vec<CssRule>()), pinned(new Vec<CssRule>())];
    supps = cssRules[0];
    logical = cssRules[1];
  } else {
    const staged = context.handlerContext;
    supps = staged.getSupportsRules(sty.selectors, sty.loc);
    logical = staged.getAdditionalRules(sty.selectors, sty.loc);
  }
  const incompatibleRules = pinned(smallListInitCapacity<IncompatibleRuleEntry>(smallListLen(incompatible)));
  for (const sel of incompatible.all()) {
    const list = pinned(new GenericSelectorList(smallListWithOne(sel)));
    const clone = pinned(
      new StyleRule(
        /* selectors */ list.moved(),
        sty.vendorPrefix,
        declBlock(incompatibleDecls ?? sty.declarations),
        sty.rules.deepClone(),
        sty.loc,
      ),
    );
    clone.updatePrefix(context);
    const staged = context.handlerContext;
    const s = pinned(staged.getSupportsRules(clone.selectors, clone.loc));
    const l = pinned(staged.getAdditionalRules(clone.selectors, clone.loc));
    smallListAppend(incompatibleRules, new IncompatibleRuleEntry(clone, s, l));
  }
  context.handlerContext.reset();
  // If the rule has nested rules, and we have extra rules to insert such as for logical properties,
  // we need to split the rule in two so we can insert the extra rules in between the declarations from
  // the main rule and the nested rules.
  const nestedRule: Pinned<StyleRule> | null =
    sty.rules.v.length !== 0 &&
    smallListLen(sty.selectors.v) > 0 &&
    (logical.length !== 0 || supps.length !== 0 || !smallListIsEmpty(incompatibleRules))
      ? splitOffNestedRules(sty)
      : null;
  if (!merged && !sty.isEmpty()) {
    const sourceIndex = sty.loc.sourceIndex;
    const hasNoRules = sty.rules.v.length === 0;
    const idx = rules.length;
    // A failed merge settles any pending declaration merge on the previous
    // last rule (and an unattempted one means it was never pending), so
    // every rule already in the list is fully minified here, which the
    // duplicate check below relies on.
    const old = rule.value;
    rule.value = { kind: CssRuleKind.Ignored } as CssRule;
    rules.push(old);
    mergeState.lastCompat = styCompat;
    // Check if this rule is a duplicate of an earlier rule, meaning it has
    // the same selectors and declarations. If so, remove the earlier rule.
    if (hasNoRules) {
      const key = StyleRuleKey.new(rules.all(), idx);
      if (idx > 0) {
        const i = styleRules.removeDuplicate(rules.all(), key);
        if (i !== null && i < rules.length) {
          const rule = rules.room[i];
          if (rule.kind === CssRuleKind.Style) {
            const other = rule.value;
            if (!context.cssModules || sourceIndex === other.loc.sourceIndex) {
              const rule = rules.room[idx];
              if (rule.kind === CssRuleKind.Style) {
                const later = rule.value;
                if (later.declarations.eql(other.declarations)) {
                  // A browser that cannot parse a value of this rule falls back to `other`.
                  rules.room[i] = { kind: CssRuleKind.Ignored } as CssRule;
                }
              }
            }
          }
        }
      }
      styleRules.insert(key);
    }
  }
  // Appending anything below ends the current merge run, so settle any
  // pending declaration merge on the last rule first.
  if (logical.length !== 0 || supps.length !== 0 || smallListLen(incompatibleRules) > 0 || nestedRule !== null) {
    flushPendingStyleMerge(rules, styleRules, mergeState, context);
    mergeState.lastCompat = null;
  }
  if (logical.length !== 0) {
    const log = pinned(new CssRuleList(logical.moved()));
    log.minify(context, parentIsUnused);
    rules.add(log.v.all());
    log.v.length = 0;
  }
  rules.add(supps.all());
  for (const entry of incompatibleRules.all()) {
    // The same split as for `sty` above: the extra rules go before the nested rules.
    const nested: Pinned<StyleRule> | null =
      entry.rule.rules.v.length !== 0 && (entry.logical.length !== 0 || entry.supports.length !== 0)
        ? splitOffNestedRules(entry.rule)
        : null;
    if (!entry.rule.isEmpty()) rules.push({ kind: CssRuleKind.Style, value: entry.rule });
    if (entry.logical.length !== 0) {
      const log = pinned(new CssRuleList(entry.logical.moved()));
      log.minify(context, parentIsUnused);
      rules.add(log.v.all());
      log.v.length = 0;
    }
    rules.add(entry.supports.all());
    if (nested !== null) rules.push({ kind: CssRuleKind.Style, value: nested });
  }
  if (nestedRule !== null) rules.push({ kind: CssRuleKind.Style, value: nestedRule });
}

class IncompatibleRuleEntry implements Value {
  constructor(
    readonly rule: Pinned<StyleRule>,
    readonly supports: Pinned<Vec<CssRule>>,
    readonly logical: Pinned<Vec<CssRule>>,
  ) {}
}

/** Moves the nested rules of `rule` into a second rule with the same selectors and no declarations. */
function splitOffNestedRules(rule: Pinned<StyleRule>): StyleRule {
  const deepClone = pinned(rule.selectors.deepClone());
  const in2 = pinned(DeclarationBlock.newIn());
  const old = pinned(rule.rules.moved());
  rule.rules.become(CssRuleList.default());
  return new StyleRule(
    /* selectors */ deepClone.moved(),
    rule.vendorPrefix,
    /* declarations */ in2.moved(),
    /* rules */ old.moved(),
    rule.loc,
  );
}

/**
 * A key to a `StyleRule` meant for use in a hash map for quickly detecting
 * duplicates. It stores an index into the live `rules` Vec plus a
 * pre-computed hash for fast lookups.
 *
 * NOTE: storing a `*const Vec<CssRule<R>>` in the key and dereferencing it
 * during equality would be unsound under Stacked/Tree Borrows — keys persist
 * in the dedup map across iterations of `minifyStyleArm`, and between
 * iterations the same `Vec` is written through fresh `&mut` reborrows
 * (`rules.push`, `rules[i] = Ignored`), invalidating any previously-derived
 * `*const Vec` provenance. Instead we keep only `(index, hash)` here and do
 * the equality check in `StyleRuleKeyMap.removeDuplicate`, which receives
 * the live `&[CssRule<R>]` slice explicitly at the call site.
 */
class StyleRuleKey implements Value {
  constructor(
    readonly index: usize,
    readonly hash: u64,
  ) {}

  static new(list: Lasting<CssRule[]>, index: usize): StyleRuleKey {
    "use inline";
    const item = list[index];
    const hash = item.kind === CssRuleKind.Style ? item.value.hashKey() : 0n;
    return new StyleRuleKey(index, hash);
  }
}

/**
 * Dedup table for `StyleRuleKey`s.
 *
 * Buckets keyed by the pre-computed `StyleRule.hashKey()` hold indices into
 * the caller's `rules` Vec; equality (`StyleRule.isDuplicate`) is evaluated
 * against an explicitly-passed `&[CssRule<R>]` so we never smuggle a stale
 * raw pointer across `&mut rules` writes (see the note on `StyleRuleKey`).
 */
class StyleRuleKeyMap implements Value {
  constructor(
    readonly buckets: Inline<Pinned<HashMap<u64, Pinned<Vec<usize>>, AutoHashContext, typeof OfAutoHashContext22>>>,
    /** Inserted keys in index order. A popped rule may no longer hash to the bucket that holds it. */
    readonly keys: Inline<Pinned<Vec<StyleRuleKey>>>,
  ) {}

  static default(): StyleRuleKeyMap {
    "use inline";
    return new StyleRuleKeyMap(HashMap.default2(OfAutoHashContext22), new Vec<StyleRuleKey>());
  }

  /**
   * Find and remove an earlier index whose rule `isDuplicate` of
   * `rules[key.index]`.
   */
  removeDuplicate(this: Pinned<StyleRuleKeyMap>, rules: Lasting<CssRule[]>, key: StyleRuleKey): usize | null {
    const bucket = this.buckets.getMut(key.hash);
    if (bucket === null) return null;
    const rulesRule = rules[key.index];
    if (rulesRule.kind !== CssRuleKind.Style) return null;
    const rule = rulesRule.value;
    const all = bucket.all();
    let pos: usize | null = null;
    let count = 0;
    for (const item of all) {
      const cssRule = item < rules.length ? rules[item] : null;
      if (cssRule !== null && cssRule.kind === CssRuleKind.Style) {
        const otherRule = cssRule.value;
        // Bounds-check + Style tag-check + `isDuplicate`.
        if (rule.isDuplicate(otherRule)) {
          pos = count;
          break;
        }
      }
      count++;
    }
    if (pos === null) return null;
    return bucket.swapRemoveNumber(pos);
  }

  /** Record the rule's index under its style-rule key for later dedup lookups. */
  insert(this: Pinned<StyleRuleKeyMap>, key: StyleRuleKey): void {
    mapEntryOrDefault2<u64, usize, typeof OfAutoHashContext22>(this.buckets.entry(key.hash, autoHashContextCtxEql_U64)).push(key.index);
    this.keys.push(key);
  }

  /** Forget the rules at `len..`: the caller popped them, and other rules can take their slots. */
  truncate(this: Pinned<StyleRuleKeyMap>, len: usize): void {
    for (;;) {
      const key = this.keys.length > 0 && this.keys.room[this.keys.length - 1].index >= len ? (() => this.keys.pop())() : null;
      if (key === null) break;
      const bucket = this.buckets.getMut(key.hash);
      if (bucket !== null) {
        const all = bucket.all();
        const pos = lastPositionFrom(0, all.length, i => all[i] === key.index);
        if (pos !== null) bucket.swapRemoveNumber(pos);
      }
    }
  }

  clear(this: Pinned<StyleRuleKeyMap>): void {
    "use inline";
    this.buckets.clear();
    this.keys.length = 0;
  }
}

/**
 * Cross-iteration state for the style-rule merge fast path in
 * `CssRuleList.minify`.
 *
 * `pendingMinify` marks the last rule in the output list as a style rule
 * whose declarations were concatenated by one or more declaration merges but
 * not yet re-run through the property handlers. Re-minifying after every
 * single merge made a run of n same-selector rules re-feed the accumulated
 * declaration list through the handlers n times; handlers that emit one
 * output declaration per input declaration (custom properties, color-scheme,
 * prefixed background images, ...) keep that list O(n) long, so the total
 * work was O(n^2), and worse for handlers whose re-processing re-expands
 * their own output. Deferring to one re-minify per merge run keeps it O(n).
 * The flag must be cleared (via `flushPendingStyleMerge`) before
 * anything reads the merged declarations or appends another rule.
 *
 * `lastCompat` caches `StyleRule.isCompatible` for the current last rule.
 * Selector merges grow the last rule's selector list by one selector per
 * merged rule, and re-walking every accumulated selector on each merge was
 * the same O(n^2) shape on the selector side. The cache is invalidated
 * whenever the last rule changes and updated incrementally on selector
 * merges (the merged result is compatible iff both inputs were).
 */
class StyleRuleMergeState implements Value {
  constructor(
    public pendingMinify: boolean,
    public lastCompat: boolean | null,
  ) {}

  static default(): StyleRuleMergeState {
    return new StyleRuleMergeState(false, null);
  }
}

/**
 * Re-run the declaration minifier on the last rule if it has pending merged
 * declarations, then attempt the merge-with-previous cascade that a
 * declaration merge enables (the re-minified declarations may now equal the
 * previous rule's, allowing a selector merge, and so on).
 */
function flushPendingStyleMerge(
  rules: Pinned<Vec<CssRule>>,
  styleRules: Pinned<StyleRuleKeyMap>,
  state: Pinned<StyleRuleMergeState>,
  context: Pinned<MinifyContext>,
): void {
  while (state.pendingMinify) {
    state.pendingMinify = false;
    const last = rules.length - 1;
    const x = rules.length > 0 ? rules.room[last] : null;
    if (!(x !== null && x.kind === CssRuleKind.Style)) return;
    const last2 = x.value;
    // The re-minify can re-stage handler-context rules: `color-scheme`
    // re-emits itself and pushes its dark-mode fallback vars on every
    // pass. `minifyStyleArm` therefore settles a pending merge before
    // collecting extras whenever the handler context has staged entries,
    // so re-staged entries land in the same iteration's extras exactly as
    // the per-merge re-minify produced. At every other flush point the
    // handler context has already been drained and the merged block
    // cannot contain a staging declaration (its own iteration's extras
    // would have ended the merge run right after it).
    last2.declarations.minify(context.handler, context.importantHandler, context.handlerContext);
    cascadeMergeWithPrevious(rules, styleRules, state, context);
  }
}

/**
 * Try to merge the last style rule into the one before it, repeatedly, while
 * merges keep succeeding. A declaration merge leaves `state.pendingMinify`
 * set, in which case the caller (`flushPendingStyleMerge`) re-minifies
 * before cascading further.
 */
function cascadeMergeWithPrevious(
  rules: Pinned<Vec<CssRule>>,
  styleRules: Pinned<StyleRuleKeyMap>,
  state: Pinned<StyleRuleMergeState>,
  context: Pinned<MinifyContext>,
): void {
  // The last rule was settled before cascading, so `mergeStyleRules`'s
  // pending flush (which re-minifies `dst`, i.e. `prev` here) can't fire.
  while (rules.length >= 2) {
    const len = rules.length;
    const at = len - 1;
    const a = subarray(rules.room, 0, at);
    const b = subarray(rules.room, at, rules.length);
    const item = a[len - 2];
    const x = b[0];
    if (item.kind === CssRuleKind.Style && x.kind === CssRuleKind.Style) {
      const prev = item.value;
      const last = x.value;
      let prevCompat: boolean | null = null;
      const ref = new Ref<boolean>(state.pendingMinify);
      const ref2 = new Ref<boolean | null>(state.lastCompat);
      const ref3 = new Ref<boolean | null>(prevCompat);
      const result = mergeStyleRules(last, prev, context, ref, ref2, ref3);
      state.pendingMinify = ref.value;
      state.lastCompat = ref2.value;
      prevCompat = ref3.value;
      if (result) {
        if (rules.length > 0) rules.pop();
        styleRules.truncate(rules.length);
        // `prev` is the last rule now.
        state.lastCompat = prevCompat;
        if (state.pendingMinify) return;
        continue;
      }
    }
    break;
  }
}

/**
 * Compute (or reuse) `rule.isCompatible(targets)` through the merge-state
 * cache.
 */
function cachedIsCompatible(rule: Pinned<StyleRule>, cache: Ref<boolean | null>, targets: Pinned<Targets>): boolean {
  "use inline";
  if (cache.value === null) cache.value = rule.isCompatible(targets);
  return cache.value;
}

/**
 * Merge `src` into `dst` if their selectors/declarations allow. Returns
 * `true` if merged (caller should drop `src`).
 *
 * `dst` is the rule that precedes `src` in the output: the forward merge in
 * `minifyStyleArm` merges the incoming rule into the last emitted one, and
 * `cascadeMergeWithPrevious` merges the last emitted rule into the one
 * before it.
 *
 * A declaration merge only concatenates the declaration lists and sets
 * `pendingMinify`; the re-minify is deferred to the end of the merge run
 * (see `StyleRuleMergeState`). `pendingMinify` may only be set on entry
 * when `dst` is the rule it tracks (the forward merge); the cascade always
 * settles it first. `srcCompat` / `dstCompat` cache `isCompatible` for
 * `src` / `dst`.
 */
function mergeStyleRules(
  src: Pinned<StyleRule>,
  dst: Pinned<StyleRule>,
  context: Pinned<MinifyContext>,
  pendingMinify: Ref<boolean>,
  srcCompat: Ref<boolean | null>,
  dstCompat: Ref<boolean | null>,
): boolean {
  // See `StylesheetExtra.mayRevertRule`.
  if (context.extra.mayRevertRule) return false;
  // Merge declarations if the selectors are equivalent, and both are compatible with all targets.
  // Does not apply if css modules are enabled.
  if (
    src.selectors.eql(dst.selectors) &&
    cachedIsCompatible(src, srcCompat, context.targets) &&
    cachedIsCompatible(dst, dstCompat, context.targets) &&
    src.rules.v.length === 0 &&
    dst.rules.v.length === 0 &&
    (!context.cssModules || src.loc.sourceIndex === dst.loc.sourceIndex)
  ) {
    const all = src.declarations.declarations.drainFrom(0);
    dst.declarations.declarations.add(all);
    const drainFrom = src.declarations.importantDeclarations.drainFrom(0);
    dst.declarations.importantDeclarations.add(drainFrom);
    pendingMinify.value = true;
    return true;
  }
  // The declaration comparison below must see the canonical (minified)
  // form, so settle any pending merged declarations first.
  if (pendingMinify.value) {
    pendingMinify.value = false;
    dst.declarations.minify(context.handler, context.importantHandler, context.handlerContext);
  }
  if (src.declarations.eql(dst.declarations) && src.rules.v.length === 0 && dst.rules.v.length === 0) {
    // If both selectors are potentially vendor prefixable, and they are
    // equivalent minus prefixes, add the prefix to the last rule.
    if (
      src.vendorPrefix !== 0 &&
      dst.vendorPrefix !== 0 &&
      isEquivalent(
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(src.selectors.v),
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(dst.selectors.v),
      )
    ) {
      if ((src.vendorPrefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE && context.targets.shouldCompileSelectors()) {
        dst.vendorPrefix = src.vendorPrefix;
      } else {
        dst.vendorPrefix |= src.vendorPrefix;
      }
      return true;
    }
    // Append the selectors to the last rule if the declarations are the same, and all selectors are compatible.
    // The rules staged for `src` still need its selectors.
    if (
      !context.handlerContext.hasStagedRules() &&
      cachedIsCompatible(src, srcCompat, context.targets) &&
      cachedIsCompatible(dst, dstCompat, context.targets)
    ) {
      const moved = pinned(src.selectors.v.moved());
      src.selectors.v.become(smallListDefault<Pinned<GenericSelector>>());
      // `reserve` (not `ensureTotalCapacity`) so capacity grows
      // super-linearly across repeated merges, keeping the N-way merge
      // amortized O(N).
      smallListReserve(dst.selectors.v, smallListLen(moved));
      for (const sel of moved.all()) smallListAppendAssumeCapacity(dst.selectors.v, sel);
      // Both sides were just proven compatible, so the combined selector
      // list is too.
      dstCompat.value = true;
      if ((src.vendorPrefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE && context.targets.shouldCompileSelectors()) {
        dst.vendorPrefix = src.vendorPrefix;
      } else {
        dst.vendorPrefix |= src.vendorPrefix;
      }
      return true;
    }
  }
  return false;
}

/**
 * Nesting cursor of the rule printers — linked list of parent selector lists used to
 * resolve `&` during serialization.
 */
export class StyleContext implements Value {
  constructor(
    public selectors: Pinned<GenericSelectorList>,
    readonly parent: Pinned<StyleContext> | null,
    /** The vendor prefix pass in which the rule of `selectors` prints its block. */
    readonly vendorPrefix: VendorPrefix,
  ) {}
}

/**
 * Upper bound on the number of selectors that compiling nested rules away for
 * the configured targets may expand a stylesheet into.
 *
 * When the targets don't support CSS nesting (or a rule's selectors need to be
 * split for compatibility), every nesting level multiplies the parent
 * selector list into its nested rules. That expansion is exponential in the
 * nesting depth, so a few hundred bytes of adversarial input (e.g. 20+ levels
 * of two-selector rules) would otherwise balloon into gigabytes of cloned
 * rules and output. Real-world stylesheets stay far below this limit — 65,536
 * expanded selectors already corresponds to megabytes of output — so exceeding
 * it is reported as a `selector_expansion_limit_exceeded` minify error
 * instead.
 */
export const MAX_SELECTOR_EXPANSION: u32 = 0x10000;

/**
 * Per-stylesheet minification state threaded through `CssRuleList.minify`
 * and every leaf rule's `minify`.
 *
 * All sub-allocations during minify go
 * through it so the whole transformed tree is bulk-freed with the arena.
 */
export class MinifyContext implements Value {
  constructor(
    readonly targets: Pinned<Targets>,
    readonly handler: DeclarationHandler,
    readonly importantHandler: DeclarationHandler,
    readonly handlerContext: Inline<Pinned<PropertyHandlerContext>>,
    /** Class/id names known to be unused (tree-shaking input). */
    readonly unusedSymbols: Pinned<ArrayHashMap<Bytes, true>>,
    /** Pre-scanned `@custom-media` definitions, if the feature is enabled. */
    readonly customMedia: Pinned<ArrayHashMap<Bytes, Pinned<CustomMediaRule>, AutoContext, Records<CustomMediaRule>>> | null,
    readonly extra: StylesheetExtra,
    readonly cssModules: boolean,
    /** First minification error encountered (surfaced out-of-band). */
    public err: ErrorWithLocation | null,
    /**
     * How many copies of the current rule's selectors compiling the enclosing
     * nesting for the targets will produce — the product of the enclosing
     * style rules' selector-list lengths. `1` at the top level.
     */
    public selectorExpansionMultiplier: u32,
    /**
     * Running total of selectors that compiling nested rules for the targets
     * will expand to, checked against `MAX_SELECTOR_EXPANSION`.
     */
    public selectorExpansionTotal: u32,
  ) {}

  /** See `StyleRule.chargeSelectorExpansion`. The rule at `loc` prints `selectors` selectors. */
  chargeSelectorExpansion(this: Pinned<MinifyContext>, selectors: u32, loc: Location): void {
    if (this.selectorExpansionMultiplier > 1) {
      this.selectorExpansionTotal = saturatingAddU32(
        this.selectorExpansionTotal,
        saturatingMulU32(this.selectorExpansionMultiplier, Math.max(selectors, 1)),
      );
      if (this.selectorExpansionTotal > MAX_SELECTOR_EXPANSION) {
        this.err = new ErrorWithLocation(MinifyErrorKind.selector_expansion_limit_exceeded, loc);
        throw new ThrownMinifyErr(true);
      }
    }
  }
}
