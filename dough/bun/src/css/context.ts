"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { boxed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, copyOver, letters, subarray } from "dough";
import type { ArrayHashMap } from "../collections/array-hash-map.ts";
import { smallListSliceMut } from "../collections/index.ts";
import type { Feature } from "./compat.ts";
import { DeclarationBlock } from "./declaration.ts";
import { type Location, VENDOR_PREFIX_NONE } from "./index.ts";
import {
  MediaConditionKind,
  MediaFeatureId,
  MediaFeatureNameKind,
  MediaFeatureValueKind,
  MediaList,
  MediaQuery,
  MediaTypeKind,
  type QueryFeature,
  QueryFeatureKind,
} from "./media-query.ts";
import { type TokenList, UnparsedProperty } from "./properties/custom.ts";
import {
  type PropertyId,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyDeepClone,
  propertyPropertyId,
} from "./properties/property-table.ts";
import { Direction } from "./properties/text.ts";
import { type CssRule, CssRuleKind, CssRuleList, MediaRule } from "./rules/index.ts";
import { NestedDeclarationsRule } from "./rules/nesting.ts";
import { StyleRule } from "./rules/style.ts";
import { type SupportsCondition, SupportsRule, supportsConditionDeepClone } from "./rules/supports.ts";
import { GenericComponentKind, type GenericSelector, type GenericSelectorList, PseudoClassKind } from "./selectors/parser.ts";
import type { Targets } from "./targets.ts";
import type { Longhands } from "./properties/longhands.ts";
import { COLOR_FALLBACK_KIND_LAB, COLOR_FALLBACK_KIND_P3, colorFallbackKindSupportsCondition } from "./values/color.ts";
import {
  longhandsAlwaysSetBy,
  longhandsContains,
  longhandsInAnyWritingMode,
  longhandsInsert,
  longhandsIntersects,
  longhandsOf,
} from "../ahead.ts";

/** The declarations of a rule that is generated next to the style rule in hand. */
class StagedDeclarations implements Value {
  constructor(
    readonly declarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
    readonly importantDeclarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
  ) {}

  moved(): StagedDeclarations {
    return new StagedDeclarations(this.declarations.moved(), this.importantDeclarations.moved());
  }

  become(this: Pinned<StagedDeclarations>, other: StagedDeclarations): void {
    this.declarations.become(other.declarations);
    this.importantDeclarations.become(other.importantDeclarations);
  }

  static default(): StagedDeclarations {
    "use inline";
    return new StagedDeclarations(new Vec<PropertyTableProperty>(), new Vec<PropertyTableProperty>());
  }

  list(this: Pinned<StagedDeclarations>, important: boolean): Pinned<Vec<PropertyTableProperty>> {
    "use inline";
    if (important) return this.importantDeclarations;
    return this.declarations;
  }

  isEmpty(this: Pinned<StagedDeclarations>): boolean {
    "use inline";
    return this.declarations.length === 0 && this.importantDeclarations.length === 0;
  }

  clear(this: Pinned<StagedDeclarations>): void {
    "use inline";
    this.declarations.length = 0;
    this.importantDeclarations.length = 0;
  }

  append(this: Pinned<StagedDeclarations>, other: Pinned<StagedDeclarations>): void {
    "use inline";
    this.declarations.add(other.declarations.all());
    other.declarations.length = 0;
    this.importantDeclarations.add(other.importantDeclarations.all());
    other.importantDeclarations.length = 0;
  }
}

class SupportsEntry implements Value {
  constructor(
    public condition: SupportsCondition,
    readonly declarations: Inline<Pinned<StagedDeclarations>>,
  ) {}

  moved(): SupportsEntry {
    return new SupportsEntry(this.condition, this.declarations.moved());
  }

  become(this: Pinned<SupportsEntry>, other: SupportsEntry): void {
    this.condition = other.condition;
    this.declarations.become(other.declarations);
  }
}

export const enum DeclarationContext {
  None,
  StyleRule,
  StyleAttribute,
}

export class PropertyHandlerContext implements Value {
  constructor(
    readonly targets: Inline<Pinned<Targets>>,
    public isImportant: boolean,
    readonly supports: Inline<Pinned<Records<SupportsEntry>>>,
    /** By importance, then by the index of the declaration in the block being minified. */
    readonly colorFallbacks: Inline<Lasting<Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>[]>, 2>,
    readonly ltr: Inline<Pinned<StagedDeclarations>>,
    readonly rtl: Inline<Pinned<StagedDeclarations>>,
    readonly dark: Inline<Pinned<StagedDeclarations>>,
    public context: DeclarationContext,
  ) {}

  moved(): PropertyHandlerContext {
    return new PropertyHandlerContext(
      this.targets.copy(),
      this.isImportant,
      this.supports.moved(),
      this.colorFallbacks.slice(),
      this.ltr.moved(),
      this.rtl.moved(),
      this.dark.moved(),
      this.context,
    );
  }

  swapWith(this: Pinned<PropertyHandlerContext>, other: Pinned<PropertyHandlerContext>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<PropertyHandlerContext>, other: PropertyHandlerContext): void {
    this.targets.become(other.targets);
    this.isImportant = other.isImportant;
    this.supports.become(other.supports);
    copyOver(this.colorFallbacks, 0, other.colorFallbacks);
    this.ltr.become(other.ltr);
    this.rtl.become(other.rtl);
    this.dark.become(other.dark);
    this.context = other.context;
  }

  static new(targets: Pinned<Targets>, unusedSymbols: Pinned<ArrayHashMap<Bytes, true>>): PropertyHandlerContext {
    const tokenLists: [
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
    ] = [
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
    ];
    return new PropertyHandlerContext(
      targets.copy(),
      /* isImportant */ false,
      new Records<SupportsEntry>(),
      /* colorFallbacks */ [tokenLists[0], tokenLists[1]],
      /* ltr */ StagedDeclarations.default(),
      /* rtl */ StagedDeclarations.default(),
      /* dark */ StagedDeclarations.default(),
      DeclarationContext.None,
    );
  }

  child(this: Pinned<PropertyHandlerContext>, context: DeclarationContext): PropertyHandlerContext {
    const tokenLists: [
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
    ] = [
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
    ];
    return new PropertyHandlerContext(
      this.targets.copy(),
      /* isImportant */ false,
      new Records<SupportsEntry>(),
      /* colorFallbacks */ [tokenLists[0], tokenLists[1]],
      /* ltr */ StagedDeclarations.default(),
      /* rtl */ StagedDeclarations.default(),
      /* dark */ StagedDeclarations.default(),
      context,
    );
  }

  addDarkRule(this: Pinned<PropertyHandlerContext>, property: PropertyTableProperty): void {
    this.dark.list(this.isImportant).push(property);
  }

  addLogicalRule(this: Pinned<PropertyHandlerContext>, ltr: PropertyTableProperty, rtl: PropertyTableProperty): void {
    "use inline";
    this.ltr.list(this.isImportant).push(ltr);
    this.rtl.list(this.isImportant).push(rtl);
  }

  /** Whether `getSupportsRules` or `getAdditionalRules` would build a rule. */
  hasStagedRules(this: Pinned<PropertyHandlerContext>): boolean {
    return !(this.supports.length === 0 && this.ltr.isEmpty() && this.rtl.isEmpty() && this.dark.isEmpty());
  }

  shouldCompileLogical(this: Pinned<PropertyHandlerContext>, feature: Feature): boolean {
    // Don't convert logical properties in style attributes because
    // our fallbacks rely on extra rules to define --ltr and --rtl.
    if (this.context === DeclarationContext.StyleAttribute) return false;
    return this.targets.shouldCompileLogical(feature);
  }

  /** Clone a std-Vec property list into a bump-allocated `DeclarationList`. */
  cloneDecls(this: Pinned<PropertyHandlerContext>, list: Lasting<PropertyTableProperty[]>): Vec<PropertyTableProperty> {
    "use inline";
    return mappedList<PropertyTableProperty, PropertyTableProperty>(list, item => propertyDeepClone(item)).moved();
  }

  /** A style rule for the staged declarations, or with no selectors a nested declarations rule. */
  stagedRule(
    this: Pinned<PropertyHandlerContext>,
    selectors: Pinned<GenericSelectorList> | null,
    staged: Pinned<StagedDeclarations>,
    loc: Location,
  ): CssRule {
    const declarations = pinned(this.cloneDecls(staged.declarations.all()));
    const importantDeclarations = pinned(this.cloneDecls(staged.importantDeclarations.all()));
    const declarations2 = pinned(new DeclarationBlock(importantDeclarations.moved(), declarations.moved()));
    if (selectors !== null) {
      return {
        kind: CssRuleKind.Style,
        value: new StyleRule(selectors.moved(), VENDOR_PREFIX_NONE, declarations2.moved(), /* rules */ CssRuleList.default(), loc),
      };
    }
    return { kind: CssRuleKind.NestedDeclarations, value: new NestedDeclarationsRule(declarations2.moved(), loc) };
  }

  getSupportsRules(this: Pinned<PropertyHandlerContext>, selectors: Pinned<GenericSelectorList> | null, loc: Location): Vec<CssRule> {
    const dest = pinned(roomy<CssRule>(this.supports.length));
    for (const support of this.supports.all()) {
      dest.push({
        kind: CssRuleKind.Supports,
        value: pinned(
          new SupportsRule(
            supportsConditionDeepClone(support.condition),
            new CssRuleList(vecOf([this.stagedRule(selectors !== null ? selectors.deepClone() : null, support.declarations, loc)])),
          ),
        ),
      });
    }
    return dest.moved();
  }

  getAdditionalRules(this: Pinned<PropertyHandlerContext>, selectors: Pinned<GenericSelectorList>, loc: Location): Vec<CssRule> {
    "use inline";
    // TODO: :dir/:lang raises the specificity of the selector. Use :where to lower it?
    const dest = pinned(new Vec<CssRule>());
    this.getLogicalRules(selectors, loc, dest);
    this.getDarkRule(selectors, loc, dest);
    return dest.moved();
  }

  /** The `:dir(ltr)` and `:dir(rtl)` rules for the staged logical properties. */
  getLogicalRules(
    this: Pinned<PropertyHandlerContext>,
    selectors: Pinned<GenericSelectorList>,
    loc: Location,
    dest: Pinned<Vec<CssRule>>,
  ): void {
    if (!this.ltr.isEmpty()) this.getAdditionalRulesHelper(Direction.Ltr, this.ltr, selectors, loc, dest);
    if (!this.rtl.isEmpty()) this.getAdditionalRulesHelper(Direction.Rtl, this.rtl, selectors, loc, dest);
  }

  /** The `prefers-color-scheme: dark` rule for the staged `color-scheme` variables. */
  getDarkRule(
    this: Pinned<PropertyHandlerContext>,
    selectors: Pinned<GenericSelectorList> | null,
    loc: Location,
    dest: Pinned<Vec<CssRule>>,
  ): void {
    if (!this.dark.isEmpty()) {
      // Arena-backed to match `MediaList.mediaQueries: Vec<_, ArenaPtr>`.
      const list = pinned(roomy<MediaQuery>(1));
      list.push(
        new MediaQuery(
          null,
          { kind: MediaTypeKind.All },
          {
            kind: MediaConditionKind.Feature,
            value: boxed<QueryFeature<MediaFeatureId>>({
              kind: QueryFeatureKind.Plain,
              name: { kind: MediaFeatureNameKind.Standard, value: MediaFeatureId.PrefersColorScheme },
              value: { kind: MediaFeatureValueKind.Ident, value: letters("dark") },
            }),
          },
        ),
      );
      dest.push({
        kind: CssRuleKind.Media,
        value: pinned(
          new MediaRule(
            new MediaList(list.moved()),
            new CssRuleList(vecOf([this.stagedRule(selectors !== null ? selectors.deepClone() : null, this.dark, loc)])),
          ),
        ),
      });
    }
  }

  getAdditionalRulesHelper(
    this: Pinned<PropertyHandlerContext>,
    dir: Direction,
    decls: Pinned<StagedDeclarations>,
    selectors: Pinned<GenericSelectorList>,
    loc: Location,
    dest: Pinned<Vec<CssRule>>,
  ): void {
    const selectors2 = pinned(selectors.deepClone());
    for (const selector of smallListSliceMut<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(selectors2.v)) {
      selector.append({ kind: GenericComponentKind.NonTsPseudoClass, value: { kind: PseudoClassKind.Dir, direction: dir } });
    }
    dest.push(this.stagedRule(selectors2, decls, loc));
  }

  reset(this: Pinned<PropertyHandlerContext>): void {
    // Per-element `deinit()` calls dropped — Vec::clear drops each element,
    // and SupportsEntry / Property own their resources via Drop.
    this.supports.length = 0;
    this.ltr.clear();
    this.rtl.clear();
    this.dark.clear();
  }

  /** `index` is where `unparsed` goes in the list of declarations. */
  addUnparsedFallbacks(this: Pinned<PropertyHandlerContext>, unparsed: Pinned<UnparsedProperty>, index: usize): void {
    if (this.context !== DeclarationContext.StyleRule && (this.context as DeclarationContext) !== DeclarationContext.StyleAttribute) return;
    const fallbacks: [Pinned<TokenList> | null, Pinned<TokenList> | null] = unparsed.value.getFallbacks(this.targets);
    if ((this.context as DeclarationContext) === DeclarationContext.StyleRule) {
      const all: Lasting<(Pinned<TokenList> | null)[]> = [fallbacks[0], fallbacks[1]];
      if (all.some(x => x !== null)) {
        const at = bitOf(this.isImportant);
        const list = this.colorFallbacks[at];
        const x2 = Math.max(list.length, index + 1);
        const x3 = (): [Pinned<TokenList> | null, Pinned<TokenList> | null] => {
          return [null, null];
        };
        list.resizeWith(x2, x3);
        list.room[index] = fallbacks;
      }
    }
  }

  /** The declaration meant for index `from` replaces the earlier one at `to`. */
  moveUnparsedFallbacks(this: Pinned<PropertyHandlerContext>, from: usize, to: usize): void {
    const at = bitOf(this.isImportant);
    const list = this.colorFallbacks[at];
    let moved: [Pinned<TokenList> | null, Pinned<TokenList> | null] | null;
    if (from < list.length) {
      const old = list.room[from];
      list.room[from] = [null, null];
      moved = old;
    } else {
      moved = null;
    }
    if (to < list.length) {
      list.room[to] = moved ?? [null, null];
    }
  }

  /** The `:dir()` rules print after the rule, so they would beat the `all` that resets them. */
  removeLogicalRules(this: Pinned<PropertyHandlerContext>): void {
    // No context: a merged rule, minified again while the next rule's `:dir()` rules are staged.
    if (this.context === DeclarationContext.StyleRule) {
      this.ltr.list(this.isImportant).length = 0;
      this.rtl.list(this.isImportant).length = 0;
    }
  }

  /** The `@supports` rules print after the rule, so they repeat what overrides a part of them. */
  stageSupportsRules(this: Pinned<PropertyHandlerContext>, block: Pinned<DeclarationBlock>): void {
    if (this.colorFallbacks.every(x => x.length === 0)) return;
    const old = [this.colorFallbacks[0], this.colorFallbacks[1]];
    const group: [
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
      Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>,
    ] = [
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
      pinned(new Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>()),
    ];
    this.colorFallbacks[0] = group[0];
    this.colorFallbacks[1] = group[1];
    const colorFallbacks: Lasting<Pinned<Vec<[Pinned<TokenList> | null, Pinned<TokenList> | null]>>[]> = [old[0], old[1]];
    const propertys: Lasting<Pinned<Vec<PropertyTableProperty>>[]> = [block.declarations, block.importantDeclarations];
    for (let i = 0; i < 2; i++) {
      const list = propertys[i];
      const fallbacks = colorFallbacks[i];
      let overridden: Longhands = 0n;
      const listPropertys: Lasting<PropertyTableProperty[]> = list.all();
      for (let i2 = listPropertys.length - 1; i2 >= 0; i2--) {
        const declaration = listPropertys[i2];
        if (longhandsContains(overridden, longhandsOf(propertyPropertyId(declaration))) && i2 < fallbacks.length)
          fallbacks.room[i2] = [null, null];
        overridden = longhandsInsert(overridden, longhandsAlwaysSetBy(declaration));
      }
    }
    const all: Lasting<u8[]> = [COLOR_FALLBACK_KIND_P3, COLOR_FALLBACK_KIND_LAB];
    for (let level = 0; level < 2; level++) {
      const kind = all[level];
      const importance = 0 as usize;
      const declarations2 = pinned(
        this.supportsDeclarations(
          [block.declarations, block.importantDeclarations][importance].all(),
          colorFallbacks[importance].all(),
          level,
        ),
      );
      const importance2 = 1 as usize;
      const importantDeclarations = pinned(
        this.supportsDeclarations(
          [block.declarations, block.importantDeclarations][importance2].all(),
          colorFallbacks[importance2].all(),
          level,
        ),
      );
      const declarations = pinned(new StagedDeclarations(declarations2.moved(), importantDeclarations.moved()));
      if (!declarations.isEmpty()) this.supports.push(new SupportsEntry(colorFallbackKindSupportsCondition(kind), declarations.moved()));
    }
  }

  supportsDeclarations(
    this: Pinned<PropertyHandlerContext>,
    list: Lasting<PropertyTableProperty[]>,
    fallbacks: Lasting<[Pinned<TokenList> | null, Pinned<TokenList> | null][]>,
    level: usize,
  ): Vec<PropertyTableProperty> {
    const staged = pinned(new Vec<PropertyTableProperty>());
    let stagedLonghands: Longhands = 0n;
    for (let index = 0; index < list.length; index++) {
      const declaration = list[index];
      const propertyId: PropertyId = propertyPropertyId(declaration);
      const longhands: Longhands = longhandsInAnyWritingMode(longhandsOf(propertyId));
      let fallbacks2: Lasting<(Pinned<TokenList> | null)[]>;
      if (index < fallbacks.length) {
        const parts: [Pinned<TokenList> | null, Pinned<TokenList> | null] = fallbacks[index];
        fallbacks2 = subarray([parts[0], parts[1]], 0, level + 1);
      } else {
        fallbacks2 = [];
      }
      const tokenList: Pinned<TokenList> | null | undefined = fallbacks2.length > 0 ? fallbacks2[fallbacks2.length - 1] : undefined;
      if (!(tokenList !== undefined && tokenList !== null) && !longhandsIntersects(stagedLonghands, longhands)) continue;
      stagedLonghands = longhandsInsert(stagedLonghands, longhands);
      // No browser has `lab()` without P3.
      const all: Pinned<Vec<Pinned<TokenList>>> = new Vec<Pinned<TokenList>>();
      for (const item of fallbacks2) {
        if (item === null) continue;
        all.push(item);
      }
      const tokenLists: Lasting<Pinned<TokenList>[]> = all.all();
      const property: PropertyTableProperty =
        0 < tokenLists.length
          ? {
              kind: PropertyTablePropertyKind.Unparsed,
              value: pinned(new UnparsedProperty(propertyId, tokenLists[tokenLists.length - 1 - 0].deepClone())),
            }
          : propertyDeepClone(declaration);
      staged.push(property);
    }
    return staged.moved();
  }
}
