"use on demand";
"use among threads";
import { failureOf } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { saturatingMulU32 } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, u64 } from "dough";
import { smallListIsEmpty, smallListLen, smallListSlice, smallListSliceMut } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import { DeclarationContext, type PropertyHandlerContext } from "../context.ts";
import type { DeclarationBlock } from "../declaration.ts";
import { PrinterErrorKind } from "../error.ts";
import { type Location, VENDOR_PREFIX_NONE, type VendorPrefix } from "../index.ts";
import { VENDOR_PREFIX_FIELDS } from "../index-tables.ts";
import type { Printer } from "../printer.ts";
import {
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdEq,
  propertyIdHash,
  propertyPropertyId,
  propertyToCss,
} from "../properties/property-table.ts";
import { ThrownMinifyErr } from "../records.ts";
import { CssRuleKind, type CssRuleList, type MinifyContext, StyleContext, cssRuleIsDeferredToFinalPrefixPass, declBlock } from "./index.ts";
import type { GenericSelector, GenericSelectorList } from "../selectors/parser.ts";
import {
  downlevelSelectors,
  getPrefix,
  isCompatible,
  isListWithVendorPrefix,
  isUnused,
  serializeSelectorList,
} from "../selectors/selector.ts";
import type { Targets } from "../targets.ts";
import { Wyhash } from "../../wyhash/index.ts";

export class StyleRule implements Value {
  constructor(
    /** The selectors for the style rule. */
    readonly selectors: Inline<Pinned<GenericSelectorList>>,
    /** A vendor prefix override, used during selector printing. */
    public vendorPrefix: VendorPrefix,
    /** The declarations within the style rule. */
    readonly declarations: Inline<Pinned<DeclarationBlock>>,
    /** Nested rules within the style rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
    /** The location of the rule in the source file. */
    readonly loc: Location,
  ) {}

  /** Returns whether the rule is empty. */
  isEmpty(this: Pinned<StyleRule>): boolean {
    "use inline";
    return smallListIsEmpty(this.selectors.v) || (this.declarations.isEmpty() && this.rules.v.length === 0);
  }

  /**
   * Returns a hash of this rule for use when deduplicating.
   * Includes the selectors and properties.
   */
  hashKey(this: Pinned<StyleRule>): u64 {
    // Wyhash seeded with 0 — same algorithm as bun.hash
    const hasher = Wyhash.init(0n);
    this.selectors.hash(hasher);
    for (const decl of this.declarations.declarations.all()) propertyIdHash(propertyPropertyId(decl), hasher);
    for (const decl of this.declarations.importantDeclarations.all()) propertyIdHash(propertyPropertyId(decl), hasher);
    return hasher.final();
  }

  /** Not with nested rules: the `:is(list)` that their `&` compiles to forgives the unknown prefix. */
  printsSelectorsAsWritten(this: Pinned<StyleRule>): boolean {
    "use inline";
    return (
      this.rules.v.length === 0 &&
      isListWithVendorPrefix(smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v))
    );
  }

  updatePrefix(this: Pinned<StyleRule>, context: Pinned<MinifyContext>): void {
    if (this.printsSelectorsAsWritten()) {
      this.vendorPrefix = 0;
      return;
    }
    this.vendorPrefix = getPrefix(this.selectors);
    if ((this.vendorPrefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE && context.targets.shouldCompileSelectors()) {
      this.vendorPrefix = downlevelSelectors(
        smallListSliceMut<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v),
        context.targets,
      );
    }
  }

  isCompatible(this: Pinned<StyleRule>, targets: Pinned<Targets>): boolean {
    "use inline";
    return isCompatible(smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v), targets);
  }

  /** How many rules this rule prints as: a selector that a target cannot parse gets its own copy. */
  splitRuleCount(this: Pinned<StyleRule>, targets: Pinned<Targets>): u32 {
    const selectors = smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v);
    if (selectors.length <= 1 || !targets.shouldCompileSelectors() || this.printsSelectorsAsWritten()) return 1;
    let count = 0;
    for (const selector of selectors) {
      if (isCompatible([selector], targets)) continue;
      count++;
    }
    return (count + bitOf(count < selectors.length)) >>> 0;
  }

  toCss(this: Pinned<StyleRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    if (this.vendorPrefix === 0) {
      const result = this.toCssBase(dest, ctx, true);
      if (result instanceof ThrownPrintErr) return result;
    } else {
      let firstRule: boolean = true;
      let emittedFirstPass: boolean = false;
      let remainingPrefixes: VendorPrefix = this.vendorPrefix;
      // `inline for (css.VendorPrefix.FIELDS) |field|` — iterate the bool fields of the
      // packed struct in declared order. In Rust the bitflags type exposes the same
      // ordered single-bit table directly.
      for (const prefix of VENDOR_PREFIX_FIELDS) {
        if ((this.vendorPrefix & prefix) === prefix) {
          remainingPrefixes &= ~prefix & 255;
          if (!firstRule) {
            if (!dest.minify) {
              // no indent
              const result = dest.writeChar(10);
              if (result instanceof ThrownPrintErr) return result;
            }
            const result = dest.newline();
            if (result instanceof ThrownPrintErr) return result;
          }
          dest.vendorPrefix = prefix;
          const line = dest.line;
          const col = dest.col;
          // The first prefix pass is the original; every later pass
          // re-serializes the same body (declarations + nested rules),
          // so its output is a duplicate produced by the fan-out.
          // Measure how much it emits and charge it against the
          // expansion-byte budget so nesting fanning-out rules can't
          // expand a few kilobytes into gigabytes. The first pass
          // (and a single-prefix rule, which has no later pass) does
          // not charge; a flat multi-prefix rule's later passes do,
          // but without nesting to compound them that stays linear.
          const bytesBefore = emittedFirstPass ? dest.bytesWritten() : 0;
          const result = this.toCssBase(dest, ctx, remainingPrefixes === 0);
          if (result instanceof ThrownPrintErr) return result;
          if (emittedFirstPass) {
            const emitted = Math.max(dest.bytesWritten() - bytesBefore, 0);
            dest.prefixExpansionBytes = saturatingAddUsize(dest.prefixExpansionBytes, emitted);
            if (dest.prefixExpansionBytes > MAX_PREFIX_EXPANSION_BYTES) {
              return dest.newError(PrinterErrorKind.maximum_vendor_prefix_expansion);
            }
          }
          // A non-final pass emits nothing when the rule has no
          // declarations of its own and all of its nested rules are
          // deferred to the final pass; don't write a separator
          // after such a pass.
          if (dest.line !== line || dest.col !== col) {
            firstRule = false;
            emittedFirstPass = true;
          }
        }
      }
      dest.vendorPrefix = 0;
    }
    return true;
  }

  toCssBase(
    this: Pinned<StyleRule>,
    dest: Pinned<Printer>,
    ctx: Pinned<StyleContext> | null,
    isFinalPrefixPass: boolean,
  ): true | ThrownPrintErr {
    // If supported, or there are no targets, preserve nesting. Otherwise, write nested rules after parent.
    const supportsNesting = this.rules.v.length === 0 || !dest.targets.shouldCompileSame(Feature.Nesting);
    const len = this.declarations.declarations.length + this.declarations.importantDeclarations.length;
    const hasDeclarations = supportsNesting || len > 0 || this.rules.v.length === 0;
    if (hasDeclarations) {
      //   #[cfg(feature = "sourcemap")]
      //   dest.add_mapping(self.loc);
      // Each rule prelude gets its own budget for `&` substitutions when
      // compiling nesting (see `serialize::serializeNesting`).
      dest.nestingExpansions = 0;
      const result = serializeSelectorList(
        smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v),
        dest,
        ctx,
        false,
      );
      if (result instanceof ThrownPrintErr) return result;
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
      const writeChar = dest.writeChar(ch("{"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      dest.indent();
      let i: usize = 0;
      // A pair of (slice, important) tuples; declarations first, then
      // important declarations.
      const declsGroups: [[Lasting<PropertyTableProperty[]>, boolean], [Lasting<PropertyTableProperty[]>, boolean]] = [
        [this.declarations.declarations.all(), false],
        [this.declarations.importantDeclarations.all(), true],
      ];
      const all: Lasting<[Lasting<PropertyTableProperty[]>, boolean][]> = [declsGroups[0], declsGroups[1]];
      for (const [decls, important] of all) {
        for (const decl of decls) {
          // The parser checked it and recorded it in `StyleSheet.composes`.
          if (decl.kind === PropertyTablePropertyKind.Composes) continue;
          const newline = dest.newline();
          if (newline instanceof ThrownPrintErr) return newline;
          const css = propertyToCss(decl, dest, important);
          if (css instanceof ThrownPrintErr) return css;
          if (i !== len - 1 || !dest.minify || (supportsNesting && this.rules.v.length > 0)) {
            const writeChar = dest.writeChar(ch(";"));
            if (writeChar instanceof ThrownPrintErr) return writeChar;
          }
          i++;
        }
      }
    }
    // Write nested rules after the parent.
    if (supportsNesting) {
      const result = helpersNewline(this, dest, supportsNesting, len);
      if (result instanceof ThrownPrintErr) return result;
      const css = this.rules.toCss(dest, ctx);
      if (css instanceof ThrownPrintErr) return css;
      dest.pendingSemicolon = false;
      const end = helpersEnd(dest, hasDeclarations);
      if (end instanceof ThrownPrintErr) return end;
    } else {
      // This rule is serialized once per vendor prefix, and each pass
      // re-serializes the nested rules. Nested style rules that carry
      // their own vendor prefixes override `dest.vendorPrefix`, so they
      // produce identical output in every pass; mark non-final passes so
      // they are skipped and emitted only in the final pass. Otherwise
      // they would be duplicated once per ancestor prefix, which grows
      // exponentially with nesting depth.
      const savedSkip = dest.skipPrefixedNestedRules;
      const skipPrefixedNested = savedSkip || !isFinalPrefixPass;
      // Whether any nested rule is emitted in this pass; if not, don't
      // write the separator between the declarations and the nested
      // rules (nothing would follow it).
      const hasNestedOutput =
        !skipPrefixedNested || this.rules.v.all().some(x => x.kind !== CssRuleKind.Ignored && !cssRuleIsDeferredToFinalPrefixPass(x));
      const result = helpersEnd(dest, hasDeclarations);
      if (result instanceof ThrownPrintErr) return result;
      if (hasNestedOutput) {
        const newline = helpersNewline(this, dest, supportsNesting, len);
        if (newline instanceof ThrownPrintErr) return newline;
      }
      dest.skipPrefixedNestedRules = skipPrefixedNested;
      const nested = pinned(new StyleContext(this.selectors, ctx, dest.vendorPrefix));
      const css = this.rules.toCss(dest, nested);
      dest.skipPrefixedNestedRules = savedSkip;
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  minify(this: Pinned<StyleRule>, context: Pinned<MinifyContext>, parentIsUnused: boolean, splitRuleCount: u32): boolean {
    let unused: boolean = false;
    if (context.unusedSymbols.count() > 0) {
      if (
        isUnused(
          smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(this.selectors.v),
          context.unusedSymbols,
          context.extra.symbols,
          parentIsUnused,
        )
      ) {
        if (this.rules.v.length === 0) return true;
        this.declarations.declarations.length = 0;
        this.declarations.importantDeclarations.length = 0;
        unused = true;
      }
    }
    this.chargeSelectorExpansion(context);
    // TODO: this
    // let pure_css_modules = context.pure_css_modules;
    // if context.pure_css_modules {
    //   if !self.selectors.0.iter().all(is_pure_css_modules_selector) {
    //     return Err(MinifyError {
    //       kind: crate::error::MinifyErrorKind::ImpureCSSModuleSelector,
    //       loc: self.loc,
    //     });
    //   }
    //
    //   // Parent rule contained id or class, so child rules don't need to.
    //   context.pure_css_modules = false;
    // }
    context.handlerContext.context = DeclarationContext.StyleRule;
    this.declarations.minify(context.handler, context.importantHandler, context.handlerContext);
    context.handlerContext.context = DeclarationContext.None;
    if (this.rules.v.length > 0) {
      this.minifyNestedRules(context, unused, splitRuleCount);
      if (unused && this.rules.v.length === 0) return true;
    }
    return false;
  }

  /**
   * Charge this rule's selectors against the selector-expansion budget.
   *
   * Compiling the enclosing nesting away for the targets repeats this rule's
   * selectors once per combination of the enclosing style rules' selectors.
   * That expansion is multiplicative across nesting levels, so bound it —
   * otherwise a few hundred bytes of deeply nested multi-selector rules
   * expand into gigabytes of cloned rules and output. See
   * `cssRules::MAX_SELECTOR_EXPANSION`.
   */
  chargeSelectorExpansion(this: Pinned<StyleRule>, context: Pinned<MinifyContext>): void {
    context.chargeSelectorExpansion(smallListLen(this.selectors.v), this.loc);
  }

  /**
   * Minify this rule's nested rules, bumping the selector-expansion
   * multiplier by this rule's selector count first (and restoring it after)
   * so the nested rules are charged for the combinations they expand into.
   */
  minifyNestedRules(this: Pinned<StyleRule>, context: Pinned<MinifyContext>, parentIsUnused: boolean, splitRuleCount: u32): void {
    // Native nesting repeats the nested rules only once per rule this list is split into.
    const savedExpansionMultiplier = context.selectorExpansionMultiplier;
    const copies = context.targets.shouldCompileSame(Feature.Nesting) ? Math.max(smallListLen(this.selectors.v), 1) : splitRuleCount;
    context.selectorExpansionMultiplier = saturatingMulU32(context.selectorExpansionMultiplier, copies);
    const handlerContext: Pinned<PropertyHandlerContext> = context.handlerContext.child(DeclarationContext.StyleRule);
    context.handlerContext.swapWith(handlerContext);
    // After the swap `handlerContext` is this rule's own.
    const result = failureOf(() => this.rules.minifyNested(context, parentIsUnused, handlerContext), ThrownMinifyErr);
    context.handlerContext.swapWith(handlerContext);
    context.selectorExpansionMultiplier = savedExpansionMultiplier;
    if (result instanceof ThrownMinifyErr) throw result;
  }

  /**
   * Returns whether this rule is a duplicate of another rule.
   * This means it has the same selectors, properties, and importance.
   */
  isDuplicate(this: Pinned<StyleRule>, other: Pinned<StyleRule>): boolean {
    const a = this.declarations;
    const b = other.declarations;
    const a2 = a.declarations;
    const b2 = b.declarations;
    let holds = a2.length === b2.length;
    if (holds) {
      const all = a2.all();
      const propertys = b2.all();
      const count = Math.min(all.length, propertys.length);
      holds = allFrom(0, count, i => propertyIdEq(propertyPropertyId(all[i]), propertyPropertyId(propertys[i])));
    }
    let holds2 = holds;
    if (holds2) {
      const a2 = a.importantDeclarations;
      const b2 = b.importantDeclarations;
      holds2 = a2.length === b2.length;
      if (holds2) {
        const all = a2.all();
        const propertys = b2.all();
        const count = Math.min(all.length, propertys.length);
        holds2 = allFrom(0, count, i => propertyIdEq(propertyPropertyId(all[i]), propertyPropertyId(propertys[i])));
      }
    }
    return holds2 && this.selectors.eql(other.selectors);
  }

  deepClone(this: Pinned<StyleRule>): StyleRule {
    "use inline";
    // css is an AST crate (PORTING.md §Allocators): the allocator is &'bump Bump, threaded.
    return new StyleRule(this.selectors.deepClone(), this.vendorPrefix, declBlock(this.declarations), this.rules.deepClone(), this.loc);
  }
}

/**
 * Maximum number of bytes the per-vendor-prefix serialization may emit from
 * duplicate passes across a whole stylesheet.
 *
 * When a style rule's selector list carries more than one vendor prefix (e.g.
 * a list mixing `:-webkit-autofill` with an unprefixed pseudo-class, or a
 * single pseudo downleveled to several prefixes), `StyleRule.toCss`
 * serializes the rule once per prefix, and every pass after the first
 * re-serializes the rule's whole body — declarations, nested rules, and
 * everything under them. Nesting such rules repeats that body once per prefix
 * at every level, so the output grows by (prefix count)^depth. The bytes
 * emitted by each duplicate pass are measured and bounded, so a few kilobytes
 * of deeply nested input cannot expand into gigabytes — whatever the
 * duplicated payload is (nested rules, a large declaration block, etc.). Real
 * stylesheets repeat only a little output across prefixes; anything past this
 * limit is a runaway expansion, so bail out with an error instead of
 * allocating gigabytes. Complements `MAX_NESTING_EXPANSIONS`
 * (`selectors/selector.rs`) and `MAX_SELECTOR_EXPANSION` (`rules/mod.rs`).
 */
const MAX_PREFIX_EXPANSION_BYTES: usize = 64 << 20;

function helpersNewline(self_: Pinned<StyleRule>, d: Pinned<Printer>, supportsNesting: boolean, len: usize): true | ThrownPrintErr {
  if (!d.minify && (supportsNesting || len > 0) && self_.rules.v.length > 0) {
    if (len > 0) {
      const result = d.writeChar(10);
      if (result instanceof ThrownPrintErr) return result;
    }
    const result = d.newline();
    if (result instanceof ThrownPrintErr) return result;
  }
  return true;
}

function helpersEnd(d: Pinned<Printer>, hasDecls: boolean): true | ThrownPrintErr {
  if (hasDecls) {
    d.dedent();
    const result = d.newline();
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = d.writeChar(ch("}"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
  }
  return true;
}
