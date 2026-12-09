"use on demand";
"use among threads";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { newArenaPtr } from "../../bun-alloc/stack-fallback.ts";
import { smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import { DeclarationContext, type PropertyHandlerContext } from "../context.ts";
import type { DeclarationBlock } from "../declaration.ts";
import type { Location } from "../index.ts";
import type { Printer } from "../printer.ts";
import { type PropertyTableProperty, propertyToCss } from "../properties/property-table.ts";
import { type CssRule, CssRuleList, type MinifyContext, type StyleContext, declBlock as rulesDeclBlock, declBlockToCss } from "./index.ts";
import type { StyleRule } from "./style.ts";
import { GenericComponentKind, GenericSelector, GenericSelectorList } from "../selectors/parser.ts";
import { NestingPosition, serializeNesting, serializeSelectorList } from "../selectors/selector.ts";

/** A [@nest](https://www.w3.org/TR/css-nesting-1/#at-nest) rule. */
export class NestingRule implements Value {
  constructor(
    /** The style rule that defines the selector and declarations for the `@nest` rule. */
    readonly style: Inline<Pinned<StyleRule>>,
  ) {}

  toCss(this: Pinned<NestingRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    "use inline";
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    if (ctx === null) {
      const result = dest.writeStrString("@nest ");
      if (result instanceof ThrownPrintErr) return result;
    }
    return this.style.toCss(dest, ctx);
  }

  deepClone(this: Pinned<NestingRule>): NestingRule {
    return new NestingRule(this.style.deepClone());
  }
}

/** A [nested declarations rule](https://drafts.csswg.org/css-nesting-1/#nested-declarations-rule). */
export class NestedDeclarationsRule implements Value {
  constructor(
    readonly declarations: Inline<Pinned<DeclarationBlock>>,
    public loc: Location,
  ) {}

  swapWith(this: Pinned<NestedDeclarationsRule>, other: Pinned<NestedDeclarationsRule>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): NestedDeclarationsRule {
    return new NestedDeclarationsRule(this.declarations.moved(), this.loc);
  }

  become(this: Pinned<NestedDeclarationsRule>, other: NestedDeclarationsRule): void {
    this.declarations.become(other.declarations);
    this.loc = other.loc;
  }

  toCss(this: Pinned<NestedDeclarationsRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    const result = enclosingSelectorsToCss(dest, ctx);
    if (result instanceof ThrownPrintErr) return result;
    if (result) return declBlockToCss(this.declarations, dest);
    if (dest.targets.shouldCompileSame(Feature.Nesting)) {
      // `@scope` clears the context: what `&` prints there stands in.
      const nesting = serializeNesting(dest, null, NestingPosition.SelectorStart);
      if (nesting instanceof ThrownPrintErr) return nesting;
      return declBlockToCss(this.declarations, dest);
    }
    const len = this.declarations.len();
    let i: usize = 0;
    const all: Lasting<[Pinned<Vec<PropertyTableProperty>>, boolean][]> = [
      [this.declarations.declarations, false],
      [this.declarations.importantDeclarations, true],
    ];
    for (const [decls, important] of all) {
      for (const decl of decls.all()) {
        if (i > 0) {
          const newline = dest.newline();
          if (newline instanceof ThrownPrintErr) return newline;
        }
        const css = propertyToCss(decl, dest, important);
        if (css instanceof ThrownPrintErr) return css;
        i++;
        if (i < len || !dest.minify) {
          const writeChar = dest.writeChar(ch(";"));
          if (writeChar instanceof ThrownPrintErr) return writeChar;
        }
      }
    }
    dest.pendingSemicolon = dest.minify && len > 0;
    return true;
  }

  /** Returns the `:dir()` rules of the declarations, then their other fallback rules. */
  minify(
    this: Pinned<NestedDeclarationsRule>,
    context: Pinned<MinifyContext>,
    enclosing: Pinned<PropertyHandlerContext> | null,
  ): [Pinned<Vec<CssRule>>, Pinned<Vec<CssRule>>] {
    // With nesting compiled away, this rule prints the enclosing selector list once more.
    context.chargeSelectorExpansion(1, this.loc);
    context.handlerContext.context = DeclarationContext.StyleRule;
    this.declarations.minify(context.handler, context.importantHandler, context.handlerContext);
    context.handlerContext.context = DeclarationContext.None;
    if (!context.handlerContext.hasStagedRules()) return [new Vec<CssRule>(), new Vec<CssRule>()];
    const dirRules = pinned(new CssRuleList(new Vec<CssRule>()));
    if (enclosing !== null) {
      // The style rule prints them with its own `:dir()` rules, before its nested rules.
      enclosing.ltr.append(context.handlerContext.ltr);
      enclosing.rtl.append(context.handlerContext.rtl);
    } else {
      const nesting = pinned(
        GenericSelectorList.fromSelector(GenericSelector.fromComponentIn({ kind: GenericComponentKind.Nesting }, newArenaPtr())),
      );
      context.handlerContext.getLogicalRules(nesting, this.loc, dirRules.v);
    }
    const fallbacks = pinned(new Vec<CssRule>());
    context.handlerContext.getDarkRule(null, this.loc, fallbacks);
    fallbacks.add(context.handlerContext.getSupportsRules(null, this.loc).all());
    context.handlerContext.reset();
    // Lowers `:dir()` for the targets. After the reset: this drains the context.
    dirRules.minify(context, false);
    return [dirRules.v, fallbacks];
  }

  deepClone(this: Pinned<NestedDeclarationsRule>): NestedDeclarationsRule {
    return new NestedDeclarationsRule(rulesDeclBlock(this.declarations), this.loc);
  }
}

/**
 * Where nesting is compiled away, prints the selectors of the enclosing style rule, for the
 * block of a rule that has none of its own. False where there is no such style rule.
 */
export function enclosingSelectorsToCss(dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): boolean | ThrownPrintErr {
  if (ctx === null) return false;
  const vendorPrefix = dest.vendorPrefix;
  dest.vendorPrefix = ctx.vendorPrefix;
  dest.nestingExpansions = 0;
  const result = serializeSelectorList(
    smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(ctx.selectors.v),
    dest,
    ctx.parent,
    false,
  );
  dest.vendorPrefix = vendorPrefix;
  if (result instanceof ThrownPrintErr) return result;
  return true;
}
