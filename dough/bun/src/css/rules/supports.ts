"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { newArenaPtr } from "../../bun-alloc/stack-fallback.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ArrayHashMap, AutoContext, hashString } from "../../collections/array-hash-map.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownEq2, throughhash2_void } from "../../common/traits.ts";
import { CssTokenKind, type Parser, parseString, vendorPrefixToCss } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_NONE, type VendorPrefix, vendorPrefixOrNone } from "../index.ts";
import { VENDOR_PREFIX_FIELDS } from "../index-tables.ts";
import type { Printer } from "../printer.ts";
import {
  type PropertyId,
  PropertyIdKind,
  propertyIdAddPrefix,
  propertyIdEq,
  propertyIdName,
  propertyIdParse,
  propertyIdPrefix,
  propertyIdTag,
  propertyIdWithPrefix,
} from "../properties/property-table.ts";
import { ThrownMinifyErr } from "../records.ts";
import type { CssRuleList, MinifyContext, StyleContext } from "./index.ts";
import { FEATURES_COLOR_FUNCTION, FEATURES_LAB_COLORS, FEATURES_OKLAB_COLORS, FEATURES_P3_COLORS, type Features } from "../targets.ts";
import { type CssColor, CssColorKind, LABColorKind, PredefinedColorKind, cssColorParse } from "../values/color.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";

/**
 * A [`<supports-condition>`](https://drafts.csswg.org/css-conditional-3/#typedef-supports-condition),
 * as used in the `@supports` and `@import` rules.
 */
export const enum SupportsConditionKind {
  /** A `not` expression. */
  Not,
  /** An `and` expression. */
  And,
  /** An `or` expression. */
  Or,
  /** A declaration to evaluate. */
  Declaration,
  /** A selector to evaluate. */
  Selector,
  /** An unknown condition. */
  Unknown,
}
export type SupportsCondition =
  | { readonly kind: SupportsConditionKind.Not; readonly value: Gc<Ref<SupportsCondition>> }
  | { readonly kind: SupportsConditionKind.And; readonly value: Pinned<Vec<SupportsCondition>> }
  | { readonly kind: SupportsConditionKind.Or; readonly value: Pinned<Vec<SupportsCondition>> }
  | { readonly kind: SupportsConditionKind.Declaration; readonly value: Declaration }
  | { readonly kind: SupportsConditionKind.Selector; readonly value: Bytes }
  | { readonly kind: SupportsConditionKind.Unknown; readonly value: Bytes };

export class Declaration implements Value {
  constructor(
    /** The property id for the declaration. */
    readonly propertyId: PropertyId,
    /**
     * The raw value of the declaration.
     *
     * What happens if the value is a URL? A URL in this context does nothing
     * e.g. `@supports (background-image: url('example.png'))`
     */
    readonly value: Bytes,
  ) {}

  withPropertyId(value: PropertyId): Declaration {
    "use inline";
    return new Declaration(value, this.value);
  }

  deepClone(): Declaration {
    // `PropertyId` is `Copy`; `value` is an arena-owned slice → identity copy.
    return new Declaration(this.propertyId, this.value);
  }

  eql(other: Declaration): boolean {
    return propertyIdEq(this.propertyId, other.propertyId) && isSame(this.value, other.value);
  }
}

export function supportsConditionDeepClone(self: SupportsCondition): SupportsCondition {
  const alloc = newArenaPtr();
  switch (self.kind) {
    case SupportsConditionKind.Not:
      return { kind: SupportsConditionKind.Not, value: boxed<SupportsCondition>(supportsConditionDeepClone(self.value.value)) };
    case SupportsConditionKind.And:
      return { kind: SupportsConditionKind.And, value: supportsConditionCloneVecIn(self.value.all(), alloc) };
    case SupportsConditionKind.Or:
      return { kind: SupportsConditionKind.Or, value: supportsConditionCloneVecIn(self.value.all(), alloc) };
    case SupportsConditionKind.Declaration:
      return { kind: SupportsConditionKind.Declaration, value: self.value.deepClone() };
    case SupportsConditionKind.Selector:
      return { kind: SupportsConditionKind.Selector, value: self.value };
    case SupportsConditionKind.Unknown:
      return { kind: SupportsConditionKind.Unknown, value: self.value };
  }
}

function supportsConditionCloneVecIn(v: Lasting<SupportsCondition[]>, alloc: true | null): Vec<SupportsCondition> {
  "use inline";
  const out = pinned(roomy<SupportsCondition>(v.length));
  for (const item of v) out.push(supportsConditionDeepClone(item));
  return out.moved();
}

export function supportsConditionEql(self: SupportsCondition, other: SupportsCondition): boolean {
  let a: Pinned<Vec<SupportsCondition>>;
  let b: Pinned<Vec<SupportsCondition>>;
  arm: {
    switch (self.kind) {
      case SupportsConditionKind.Not:
        if (other.kind === SupportsConditionKind.Not) {
          const a = self.value;
          const b = other.value;
          return supportsConditionEql(a.value, b.value);
        }
        break;
      case SupportsConditionKind.And:
        if (other.kind === SupportsConditionKind.And) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case SupportsConditionKind.Or:
        if (other.kind === SupportsConditionKind.Or) {
          const a2 = self.value;
          const otherB = other.value;
          a = a2;
          b = otherB;
          break arm;
        }
        break;
      case SupportsConditionKind.Declaration:
        if (other.kind === SupportsConditionKind.Declaration) return self.value.eql(other.value);
        break;
      case SupportsConditionKind.Selector:
        if (other.kind === SupportsConditionKind.Selector) return isSame(self.value, other.value);
        break;
      case SupportsConditionKind.Unknown:
        if (other.kind === SupportsConditionKind.Unknown) return isSame(self.value, other.value);
        break;
    }
    return false;
  }
  if (a.length !== b.length) return false;
  const all = a.all();
  const supportsConditions = b.all();
  const count = Math.min(all.length, supportsConditions.length);
  return allFrom(0, count, i => supportsConditionEql(all[i], supportsConditions[i]));
}

/** The color features that every browser in which the condition holds has. */
function supportsConditionTestedColorFeatures(self: SupportsCondition): Features {
  let color: CssColor | ThrownParseErrorParserError;
  switch (self.kind) {
    case SupportsConditionKind.And: {
      const conditions = self.value;
      const all = conditions.all();
      let sum: u32 = 0;
      for (const item of all) sum = (sum | supportsConditionTestedColorFeatures(item)) >>> 0;
      return sum;
    }
    case SupportsConditionKind.Declaration: {
      const declaration = self.value;
      if (declaration.propertyId.kind === PropertyIdKind.Custom) return 0;
      const declaration2 = self.value;
      // `parse_in_parens` keeps `(property: value)` as raw text.
      color = caught((): CssColor => parseString(declaration2.value, cssColorParse), ThrownParseErrorParserError);
      break;
    }
    case SupportsConditionKind.Unknown: {
      const group = self.value;
      let result: CssColor | ThrownParseErrorParserError;
      try {
        result = parseString<CssColor>(group, input => {
          input.expectParenthesisBlock();
          return input.parseNestedBlock(input2 => {
            if (startsWithText(input2.expectIdent(), "--")) {
              throw thrownParseErrorParserError(input2.newCustomError({ kind: ParserErrorTag.invalid_value }));
            }
            input2.expectColon();
            return cssColorParse(input2);
          });
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        result = e;
      }
      color = result;
      break;
    }
    case SupportsConditionKind.Not:
    case SupportsConditionKind.Or:
    case SupportsConditionKind.Selector:
      // Any value is valid for a custom property, so that tests nothing.
      return 0;
  }
  if (!(color instanceof ThrownParseErrorParserError) && color.kind === CssColorKind.Lab) {
    const lab = color.value;
    // No browser has `lab()` without P3.
    const x = lab.value;
    if (x.kind === LABColorKind.Lab || x.kind === LABColorKind.Lch) return FEATURES_LAB_COLORS | FEATURES_P3_COLORS;
    return FEATURES_OKLAB_COLORS;
  }
  if (!(color instanceof ThrownParseErrorParserError) && color.kind === CssColorKind.Predefined) {
    const color2 = color.value;
    // Safari 10.1 to 14 has `color(display-p3 ..)` and no other space.
    if (color2.value.kind === PredefinedColorKind.DisplayP3) return FEATURES_P3_COLORS;
    return FEATURES_COLOR_FUNCTION;
  }
  return 0;
}

function supportsConditionNeedsParens(self: SupportsCondition, parent: SupportsCondition): boolean {
  switch (self.kind) {
    case SupportsConditionKind.Not:
      return true;
    case SupportsConditionKind.And:
      return parent.kind !== SupportsConditionKind.And;
    case SupportsConditionKind.Or:
      return parent.kind !== SupportsConditionKind.Or;
    default:
      return false;
  }
}

function supportsConditionToCssWithParensIfNeeded(
  self: SupportsCondition,
  dest: Pinned<Printer>,
  needsParens: boolean,
): true | ThrownPrintErr {
  if (needsParens) {
    const result = dest.writeStr(letters("("));
    if (result instanceof ThrownPrintErr) return result;
  }
  const result = supportsConditionToCss(self, dest);
  if (result instanceof ThrownPrintErr) return result;
  if (needsParens) {
    const writeStr = dest.writeStr(letters(")"));
    if (writeStr instanceof ThrownPrintErr) return writeStr;
  }
  return true;
}

export function supportsConditionToCss(self: SupportsCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case SupportsConditionKind.Not: {
      const condition = self.value;
      const result = dest.writeStr(letters("not "));
      if (result instanceof ThrownPrintErr) return result;
      const cssWithParensIfNeeded = supportsConditionToCssWithParensIfNeeded(
        condition.value,
        dest,
        supportsConditionNeedsParens(condition.value, self),
      );
      if (cssWithParensIfNeeded instanceof ThrownPrintErr) return cssWithParensIfNeeded;
      break;
    }
    case SupportsConditionKind.And: {
      const conditions = self.value;
      const all = conditions.all();
      const result = dest.writeSeparated(
        all,
        d => {
          const writeStr = d.writeStr(letters(" and "));
          if (writeStr instanceof ThrownPrintErr) return writeStr;
          return true;
        },
        (d: Pinned<Printer>, cond: SupportsCondition): true | ThrownPrintErr => {
          return supportsConditionToCssWithParensIfNeeded(cond, d, supportsConditionNeedsParens(cond, self));
        },
      );
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case SupportsConditionKind.Or: {
      const conditions = self.value;
      const all = conditions.all();
      const result = dest.writeSeparated(
        all,
        d => {
          const writeStr = d.writeStr(letters(" or "));
          if (writeStr instanceof ThrownPrintErr) return writeStr;
          return true;
        },
        (d: Pinned<Printer>, cond: SupportsCondition): true | ThrownPrintErr => {
          return supportsConditionToCssWithParensIfNeeded(cond, d, supportsConditionNeedsParens(cond, self));
        },
      );
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case SupportsConditionKind.Declaration: {
      const decl = self.value;
      const result = supportsConditionDeclarationToCss(decl, dest);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
    case SupportsConditionKind.Selector: {
      const sel = self.value;
      const result = dest.writeStr(letters("selector("));
      if (result instanceof ThrownPrintErr) return result;
      // Raw parser-input slice: may span newlines. `writeBytes`
      // tracks line/col across them; `writeStr` would assert.
      const writeBytes = dest.writeBytes(sel);
      if (writeBytes instanceof ThrownPrintErr) return writeBytes;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      break;
    }
    case SupportsConditionKind.Unknown: {
      const unk = self.value;
      // Raw parser-input slice (see above).
      const result = dest.writeBytes(unk);
      if (result instanceof ThrownPrintErr) return result;
      break;
    }
  }
  return true;
}

function supportsConditionDeclarationToCss(decl: Declaration, dest: Pinned<Printer>): true | ThrownPrintErr {
  const { propertyId, value } = decl;
  const result = dest.writeChar(ch("("));
  if (result instanceof ThrownPrintErr) return result;
  const prefix = vendorPrefixOrNone(propertyIdPrefix(propertyId));
  if (prefix !== VENDOR_PREFIX_NONE) {
    const writeChar = dest.writeChar(ch("("));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
  }
  const name = propertyIdName(propertyId);
  // Iterate the ordered single-bit VendorPrefix table directly (same
  // pattern as rules/style.rs).
  const all = pinned(new Buf());
  for (const item of VENDOR_PREFIX_FIELDS) {
    if ((prefix & item) !== item) continue;
    all.push(item);
  }
  const destResult = dest.writeSeparated(
    all.bytes(),
    d => {
      const writeStr = d.writeStr(letters(") or ("));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      return true;
    },
    (d: Pinned<Printer>, flag: VendorPrefix): true | ThrownPrintErr => {
      const css = vendorPrefixToCss(flag, d);
      if (css instanceof ThrownPrintErr) return css;
      const serializeName = d.serializeName(name);
      if (serializeName instanceof ThrownPrintErr) return serializeName;
      const delim = d.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      // Raw parser-input slice: may span newlines.
      return d.writeBytes(value);
    },
  );
  if (destResult instanceof ThrownPrintErr) return destResult;
  if (prefix !== VENDOR_PREFIX_NONE) {
    const writeChar = dest.writeChar(ch(")"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
  }
  return dest.writeChar(ch(")"));
}

export function supportsConditionParse(input: Pinned<Parser>): SupportsCondition {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("not"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) {
    const inParens = supportsConditionParseInParens(input);
    return { kind: SupportsConditionKind.Not, value: boxed<SupportsCondition>(inParens) };
  }
  const inParens = supportsConditionParseInParens(input);
  let expectedType: i32 | null = null as i32 | null;
  const conditions = pinned(new Vec<SupportsCondition>());
  // `SeenDeclKey` below carries the custom Hash/Eq impls for this map.
  const seenDeclarations = pinned(ArrayHashMap.new<SeenDeclKey, usize, AutoContext, typeof AutoContext>(AutoContext));
  for (;;) {
    // A closure capturing `&mut expectedType` threads the expected
    // type through the parse attempt.
    let supportsCondition: SupportsCondition | ThrownParseErrorParserError;
    try {
      supportsCondition = input.tryParse<SupportsCondition>(i => {
        const location = i.currentSourceLocation();
        const s = i.expectIdent();
        let foundType: i32;
        if (eqlCaseInsensitiveAsciiCheckLength(s, letters("and"))) foundType = 1;
        else if (eqlCaseInsensitiveAsciiCheckLength(s, letters("or"))) foundType = 2;
        else throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: s }));
        const expected = expectedType;
        if (expected !== null) {
          if (foundType !== expected) {
            throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: s }));
          }
        } else {
          expectedType = foundType;
        }
        return supportsConditionParseInParens(i);
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      supportsCondition = e;
    }
    if (!(supportsCondition instanceof ThrownParseErrorParserError)) {
      const condition = supportsCondition;
      if (conditions.length === 0) {
        conditions.push(supportsConditionDeepClone(inParens));
        if (inParens.kind === SupportsConditionKind.Declaration) {
          const decl = inParens.value;
          const { propertyId, value } = decl;
          seenDeclarations.putSeenDeclKey(new SeenDeclKey(propertyIdWithPrefix(propertyId, VENDOR_PREFIX_NONE), value), 0);
        }
      }
      if (condition.kind === SupportsConditionKind.Declaration) {
        const decl = condition.value;
        // Merge multiple declarations with the same property id (minus prefix) and value together.
        const { propertyId: propertyId_, value } = decl;
        const propertyId = propertyIdWithPrefix(propertyId_, VENDOR_PREFIX_NONE);
        const key: SeenDeclKey = new SeenDeclKey(propertyId, value);
        const index = seenDeclarations.get(key, throughhash2_void, ownEq2);
        if (index !== null) {
          const condition = conditions.room[index];
          if (condition.kind === SupportsConditionKind.Declaration) {
            let d = condition.value;
            const ref = new Ref<PropertyId>(d.propertyId);
            propertyIdAddPrefix(ref, propertyIdPrefix(propertyId));
            d = d.withPropertyId(ref.value);
            conditions.room[index] = { kind: SupportsConditionKind.Declaration, value: d } as SupportsCondition;
          }
        } else {
          seenDeclarations.putSeenDeclKey(key, conditions.length);
          conditions.push({ kind: SupportsConditionKind.Declaration, value: new Declaration(propertyId, value) });
        }
      } else {
        conditions.push(condition);
      }
    } else {
      break;
    }
  }
  if (conditions.length === 1) {
    const ret = (conditions.length > 0 ? conditions.pop() : null)!;
    return ret;
  }
  if (expectedType === 1) return { kind: SupportsConditionKind.And, value: conditions };
  if (expectedType === 2) return { kind: SupportsConditionKind.Or, value: conditions };
  return inParens;
}

export function supportsConditionParseDeclaration(input: Pinned<Parser>): SupportsCondition {
  const propertyId = propertyIdParse(input);
  input.expectColon();
  input.skipWhitespace();
  const pos = input.input.tokenizer.position;
  input.expectNoErrorToken();
  return { kind: SupportsConditionKind.Declaration, value: new Declaration(propertyId, input.sliceFrom(pos)) };
}

function supportsConditionParseInParens(input: Pinned<Parser>): SupportsCondition {
  input.skipWhitespace();
  const location = input.currentSourceLocation();
  const pos = input.input.tokenizer.position;
  const tok = input.next();
  if (tok.kind === CssTokenKind.Function) {
    const f = tok.value;
    if (eqlCaseInsensitiveAsciiCheckLength(letters("selector"), f)) {
      let res: SupportsCondition | ThrownParseErrorParserError;
      try {
        res = input.tryParse<SupportsCondition>(i =>
          i.parseNestedBlock(i2 => {
            const p = i2.input.tokenizer.position;
            i2.expectNoErrorToken();
            const s = i2.sliceFrom(p);
            return { kind: SupportsConditionKind.Selector, value: s };
          }),
        );
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        res = e;
      }
      if (!(res instanceof ThrownParseErrorParserError)) {
        const supportsCondition = res as SupportsCondition | ThrownParseErrorParserError;
        if (supportsCondition instanceof ThrownParseErrorParserError) throw supportsCondition;
        return supportsCondition;
      }
    }
  } else if (tok.kind === CssTokenKind.OpenParen) {
    const res = caught(
      () => input.tryParse<SupportsCondition>(i => i.parseNestedBlock(supportsConditionParse)),
      ThrownParseErrorParserError,
    );
    if (!(res instanceof ThrownParseErrorParserError)) {
      if (res instanceof ThrownParseErrorParserError) throw res;
      return res;
    }
  } else {
    throw thrownParseErrorParserError(location.newUnexpectedTokenError(tok));
  }
  input.parseNestedBlockAParserVoid(i => {
    i.expectNoErrorToken();
  });
  const s = input.sliceFrom(pos);
  return { kind: SupportsConditionKind.Unknown, value: s };
}

export class SeenDeclKey implements Value {
  constructor(
    readonly first: PropertyId,
    readonly second: Bytes,
  ) {}

  eq(other: SeenDeclKey): boolean {
    return this.eq2(other);
  }

  hash(state: Pinned<FxHasher>): void {
    "use inline";
    // wyhash of the value bytes +% the property-id tag.
    // `hashString` returns u32 directly — no narrowing cast.
    const h = hashString(this.second);
    state.writeU32((h + propertyIdTag(this.first)) >>> 0);
  }

  eq2(other: SeenDeclKey): boolean {
    "use inline";
    // Tag-only equality + slice byte equality.
    return propertyIdTag(this.first) === propertyIdTag(other.first) && isSame(this.second, other.second);
  }
}

/** A [@supports](https://drafts.csswg.org/css-conditional-3/#at-supports) rule. */
export class SupportsRule implements Value {
  constructor(
    /** The supports condition. */
    readonly condition: SupportsCondition,
    /** The rules within the `@supports` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  minify(this: Pinned<SupportsRule>, context: Pinned<MinifyContext>, parentIsUnused: boolean): void {
    // The condition-merge/dedup port is still pending, but the nested rules
    // must be minified so compiling nesting away for the targets stays
    // bounded by `MAX_SELECTOR_EXPANSION`. `@supports` preserves the `&`
    // resolution context at print time (`toCss` below recurses into
    // `this.rules` without clearing the style context), so style rules nested
    // behind it multiply against the enclosing nesting levels exactly like
    // plain nested rules — leaving them unvisited here lets the printer
    // expand them exponentially.
    const exclude = context.handlerContext.targets.exclude;
    const tested = supportsConditionTestedColorFeatures(this.condition);
    context.handlerContext.targets.exclude = (context.handlerContext.targets.exclude | tested) >>> 0;
    const result = failureOf(() => this.rules.minify(context, parentIsUnused), ThrownMinifyErr);
    context.handlerContext.targets.exclude = exclude;
    if (result instanceof ThrownMinifyErr) throw result;
  }

  toCss(this: Pinned<SupportsRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    return blockToCss(this.condition, dest, d => {
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  deepClone(this: Pinned<SupportsRule>): SupportsRule {
    "use inline";
    return new SupportsRule(supportsConditionDeepClone(this.condition), this.rules.deepClone());
  }
}

export function blockToCss(
  condition: SupportsCondition,
  dest: Pinned<Printer>,
  body: (a: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  const result = dest.writeStr(letters("@supports "));
  if (result instanceof ThrownPrintErr) return result;
  const css = supportsConditionToCss(condition, dest);
  if (css instanceof ThrownPrintErr) return css;
  return dest.block((d): true | ThrownPrintErr => {
    const newline = d.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const body2 = body(d);
    if (body2 instanceof ThrownPrintErr) return body2;
    return true;
  });
}
