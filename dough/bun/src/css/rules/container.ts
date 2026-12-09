"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlAnyCaseInsensitiveAscii } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, ParserOptions, enumPropertyUtilToCss, parseImportant } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  GENERAL_ENCLOSED_StyleQuery,
  type MediaFeatureType,
  type Operator,
  QUERY_CONDITION_FLAGS_ALLOW_OR,
  QUERY_CONDITION_FLAGS_ALLOW_STYLE,
  type QueryFeature,
  conditionToCss,
  createNegationIn,
  createOperationIn,
  extraToCss,
  parseFeatureWithOptions,
  parseFeatureWithOptions_StyleQuery,
  parseQueryCondition,
  parseStyleQueryWithOptions,
  queryFeatureNeedsParens,
  queryFeatureParse,
  queryFeatureToCss,
  toCssWithPrefix,
} from "../media-query.ts";
import type { Printer } from "../printer.ts";
import {
  type PropertyTableProperty,
  propertyDeepClone,
  propertyIdParse,
  propertyParse,
  propertyToCss,
} from "../properties/property-table.ts";
import { type CssRuleList, type StyleContext, queryFeature } from "./index.ts";
import { FEATURES_MEDIA_QUERIES, type Targets } from "../targets.ts";
import { customIdentParse, customIdentToCssWithOptions } from "../values/ident.ts";

export const enum ContainerSizeFeatureId {
  /** The [width](https://w3c.github.io/csswg-drafts/css-contain-3/#width) size container feature. */
  Width,
  /** The [height](https://w3c.github.io/csswg-drafts/css-contain-3/#height) size container feature. */
  Height,
  /** The [inline-size](https://w3c.github.io/csswg-drafts/css-contain-3/#inline-size) size container feature. */
  InlineSize,
  /** The [block-size](https://w3c.github.io/csswg-drafts/css-contain-3/#block-size) size container feature. */
  BlockSize,
  /** The [aspect-ratio](https://w3c.github.io/csswg-drafts/css-contain-3/#aspect-ratio) size container feature. */
  AspectRatio,
  /** The [orientation](https://w3c.github.io/csswg-drafts/css-contain-3/#orientation) size container feature. */
  Orientation,
}

const PARSE_NONE_ETC: Lasting<Bytes[]> = [letters("none"), letters("and"), letters("not"), letters("or")];

const VALUE_TYPE_TABLE_2: Inline<Lasting<MediaFeatureType[]>, 6> = [0, 0, 0, 0, 5, 6];

function containerConditionGENERALENCLOSED(): ((a: Bytes) => ContainerCondition) | null {
  return CONTAINER_CONDITION_GENERAL_ENCLOSED;
}

function styleQueryGENERALENCLOSED(): ((a: Bytes) => StyleQuery) | null {
  return GENERAL_ENCLOSED_StyleQuery;
}

/** A [`<container-name>`](https://drafts.csswg.org/css-contain-3/#typedef-container-name). */
export class ContainerName implements Value {
  constructor(readonly v: Bytes) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    // Global in a CSS module, like the name in `container` and `container-name`.
    return customIdentToCssWithOptions(this.v, dest, false);
  }

  deepClone(): ContainerName {
    return new ContainerName(this.v);
  }
}

export function containerNameParse(input: Pinned<Parser>): ContainerName {
  const ident = customIdentParse(input);
  // todo_stuff.match_ignore_ascii_case;
  if (eqlAnyCaseInsensitiveAscii(ident, PARSE_NONE_ETC)) {
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  }
  return new ContainerName(ident);
}

function containerSizeFeatureIdFromAsciiCaseInsensitive(ident: Bytes): ContainerSizeFeatureId | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

export function FromFrom(v: ContainerSizeFeatureId): string {
  "use inline";
  switch (v) {
    case ContainerSizeFeatureId.Width:
      return "width";
    case ContainerSizeFeatureId.Height:
      return "height";
    case ContainerSizeFeatureId.InlineSize:
      return "inline-size";
    case ContainerSizeFeatureId.BlockSize:
      return "block-size";
    case ContainerSizeFeatureId.AspectRatio:
      return "aspect-ratio";
    default:
      return "orientation";
  }
}

export function containerSizeFeatureIdValueType(self: ContainerSizeFeatureId): MediaFeatureType {
  return VALUE_TYPE_TABLE_2[self];
}

export function containerSizeFeatureIdToCss(self: ContainerSizeFeatureId, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return enumPropertyUtilToCss(self, dest);
}

export function containerSizeFeatureIdFromStr(s: Bytes): ContainerSizeFeatureId | null {
  return containerSizeFeatureIdFromAsciiCaseInsensitive(s);
}

/** Represents a style query within a container condition. */
export const enum StyleQueryKind {
  /** A style feature, implicitly parenthesized. */
  Feature,
  /** A negation of a condition. */
  Not,
  /** A set of joint operations. */
  Operation,
}
export type StyleQuery =
  | { readonly kind: StyleQueryKind.Feature; readonly value: Gc<Ref<PropertyTableProperty>> }
  | { readonly kind: StyleQueryKind.Not; readonly value: Gc<Ref<StyleQuery>> }
  | { readonly kind: StyleQueryKind.Operation; readonly operator: Operator; readonly conditions: Pinned<Vec<StyleQuery>> };

function styleQueryToCss(self: StyleQuery, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return conditionToCss<StyleQuery, typeof OfStyleQuery, PropertyTableProperty>(self, dest, OfStyleQuery);
}

function styleQueryAsFeature(self: StyleQuery): PropertyTableProperty | null {
  "use inline";
  if (self.kind === StyleQueryKind.Feature) return self.value.value;
  return null;
}

function styleQueryAsNot(self: StyleQuery): StyleQuery | null {
  "use inline";
  if (self.kind === StyleQueryKind.Not) return self.value.value;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): ContainerSizeFeatureId | null {
  switch (key.length) {
    case 5:
      if (isTextInAnyCase(key, "width")) return ContainerSizeFeatureId.Width;
      break;
    case 6:
      if (isTextInAnyCase(key, "height")) return ContainerSizeFeatureId.Height;
      break;
    case 10:
      if (isTextInAnyCase(key, "block-size")) return ContainerSizeFeatureId.BlockSize;
      break;
    case 11:
      if (isTextInAnyCase(key, "inline-size")) return ContainerSizeFeatureId.InlineSize;
      if (isTextInAnyCase(key, "orientation")) return ContainerSizeFeatureId.Orientation;
      break;
    case 12:
      if (isTextInAnyCase(key, "aspect-ratio")) return ContainerSizeFeatureId.AspectRatio;
      break;
  }
  return null;
}

function styleQueryAsOperation(self: StyleQuery): [Operator, Lasting<StyleQuery[]>] | null {
  "use inline";
  if (self.kind === StyleQueryKind.Operation) return [self.operator, self.conditions.all()];
  return null;
}

function styleQueryFeatureToCss(f: PropertyTableProperty, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return propertyToCss(f, dest, false);
}

export function styleQueryParseFeature(input: Pinned<Parser>): StyleQuery {
  const propertyId = propertyIdParse(input);
  input.expectColon();
  input.skipWhitespace();
  const opts = pinned(ParserOptions.default(null));
  const feature: StyleQuery = {
    kind: StyleQueryKind.Feature,
    value: boxed<PropertyTableProperty>(propertyParse(propertyId, input, opts)),
  };
  failureOf(() => input.tryParseAParserVoid(parseImportant), ThrownParseErrorParserError, spareParseErrorParserError);
  return feature;
}

function styleQueryCreateNegation(condition: Gc<Ref<StyleQuery>>): StyleQuery {
  return { kind: StyleQueryKind.Not, value: condition };
}

function styleQueryCreateOperation(operator: Operator, conditions: Pinned<Vec<StyleQuery>>): StyleQuery {
  return { kind: StyleQueryKind.Operation, operator, conditions };
}

function styleQueryParseStyleQuery(input: Pinned<Parser>): StyleQuery {
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

function styleQueryNeedsParens(self: StyleQuery, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
  "use inline";
  switch (self.kind) {
    case StyleQueryKind.Not:
      return true;
    case StyleQueryKind.Operation:
      return parentOperator !== self.operator;
    case StyleQueryKind.Feature:
      return true;
  }
}

function styleQueryDeepClone(self: StyleQuery): StyleQuery {
  switch (self.kind) {
    case StyleQueryKind.Feature:
      return { kind: StyleQueryKind.Feature, value: boxed<PropertyTableProperty>(propertyDeepClone(self.value.value)) };
    case StyleQueryKind.Not:
      return { kind: StyleQueryKind.Not, value: boxed<StyleQuery>(styleQueryDeepClone(self.value.value)) };
    case StyleQueryKind.Operation:
      return {
        kind: StyleQueryKind.Operation,
        operator: self.operator,
        conditions: mappedList<StyleQuery, StyleQuery>(self.conditions.all(), item => styleQueryDeepClone(item)),
      };
  }
}

export const enum ContainerConditionKind {
  /** A size container feature, implicitly parenthesized. */
  Feature,
  /** A negation of a condition. */
  Not,
  /** A set of joint operations. */
  Operation,
  /** A style query. */
  Style,
  /** `<general-enclosed>`, as its source text. */
  Unknown,
}
export type ContainerCondition =
  | { readonly kind: ContainerConditionKind.Feature; readonly value: Gc<Ref<QueryFeature<ContainerSizeFeatureId>>> }
  | { readonly kind: ContainerConditionKind.Not; readonly value: Gc<Ref<ContainerCondition>> }
  | { readonly kind: ContainerConditionKind.Operation; readonly operator: Operator; readonly conditions: Pinned<Vec<ContainerCondition>> }
  | { readonly kind: ContainerConditionKind.Style; readonly value: StyleQuery }
  | { readonly kind: ContainerConditionKind.Unknown; readonly value: Bytes };

function containerConditionToCss(self: ContainerCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return conditionToCss<ContainerCondition, typeof OfContainerCondition, QueryFeature<ContainerSizeFeatureId>>(
    self,
    dest,
    OfContainerCondition,
  );
}

function containerConditionAsFeature(self: ContainerCondition): QueryFeature<ContainerSizeFeatureId> | null {
  "use inline";
  if (self.kind === ContainerConditionKind.Feature) return self.value.value;
  return null;
}

function containerConditionAsNot(self: ContainerCondition): ContainerCondition | null {
  "use inline";
  if (self.kind === ContainerConditionKind.Not) return self.value.value;
  return null;
}

function containerConditionAsOperation(self: ContainerCondition): [Operator, Lasting<ContainerCondition[]>] | null {
  "use inline";
  if (self.kind === ContainerConditionKind.Operation) return [self.operator, self.conditions.all()];
  return null;
}

function containerConditionFeatureToCss(f: QueryFeature<ContainerSizeFeatureId>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return queryFeatureToCss(f, dest, containerSizeFeatureIdToCss, toCssWithPrefix);
}

const CONTAINER_CONDITION_GENERAL_ENCLOSED: ((a: Bytes) => ContainerCondition) | null = (a: Bytes): ContainerCondition => {
  return { kind: ContainerConditionKind.Unknown, value: a };
};

function containerConditionExtraToCss(self: ContainerCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === ContainerConditionKind.Style) {
    const query = self.value;
    const result = dest.writeStrString("style(");
    if (result instanceof ThrownPrintErr) return result;
    const css = styleQueryToCss(query, dest);
    if (css instanceof ThrownPrintErr) return css;
    return dest.writeChar(ch(")"));
  }
  if (self.kind === ContainerConditionKind.Unknown) {
    const raw = self.value;
    return dest.writeBytes(raw);
  }
  unreachable();
}

export function containerConditionParseFeature(input: Pinned<Parser>): ContainerCondition {
  "use inline";
  const feature = queryFeatureParse(input);
  return { kind: ContainerConditionKind.Feature, value: boxed<QueryFeature<ContainerSizeFeatureId>>(feature) };
}

function containerConditionCreateNegation(condition: Gc<Ref<ContainerCondition>>): ContainerCondition {
  return { kind: ContainerConditionKind.Not, value: condition };
}

function containerConditionCreateOperation(operator: Operator, conditions: Pinned<Vec<ContainerCondition>>): ContainerCondition {
  return { kind: ContainerConditionKind.Operation, operator, conditions };
}

function containerConditionParseStyleQuery(input: Pinned<Parser>): ContainerCondition {
  return input.parseNestedBlock<ContainerCondition>(i => {
    const res = caught(
      () =>
        i.tryParse<StyleQuery>(i2 =>
          parseQueryCondition<StyleQuery, typeof OfStyleQuery>(i2, QUERY_CONDITION_FLAGS_ALLOW_OR, OfStyleQuery),
        ),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(res instanceof ThrownParseErrorParserError)) return { kind: ContainerConditionKind.Style, value: res };
    return { kind: ContainerConditionKind.Style, value: styleQueryParseFeature(i) };
  });
}

function containerConditionNeedsParens(self: ContainerCondition, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
  switch (self.kind) {
    case ContainerConditionKind.Not:
      return true;
    case ContainerConditionKind.Operation:
      return parentOperator !== self.operator;
    case ContainerConditionKind.Feature:
      return queryFeatureNeedsParens<ContainerSizeFeatureId>(self.value.value, parentOperator, targets);
    case ContainerConditionKind.Style:
    case ContainerConditionKind.Unknown:
      return false;
  }
}

function containerConditionDeepClone(self: ContainerCondition): ContainerCondition {
  // `QueryFeature<F>` routes through `dc::queryFeature` (Clone is
  // faithful — see note there); `Operator` is `Copy`.
  switch (self.kind) {
    case ContainerConditionKind.Feature:
      return { kind: ContainerConditionKind.Feature, value: boxed<QueryFeature<ContainerSizeFeatureId>>(queryFeature(self.value.value)) };
    case ContainerConditionKind.Not:
      return { kind: ContainerConditionKind.Not, value: boxed<ContainerCondition>(containerConditionDeepClone(self.value.value)) };
    case ContainerConditionKind.Operation: {
      const operator = self.operator;
      const all = self.conditions.all();
      return {
        kind: ContainerConditionKind.Operation,
        operator,
        conditions: mappedList<ContainerCondition, ContainerCondition>(all, item => containerConditionDeepClone(item)),
      };
    }
    case ContainerConditionKind.Style:
      return { kind: ContainerConditionKind.Style, value: styleQueryDeepClone(self.value) };
    case ContainerConditionKind.Unknown: {
      const raw = self.value;
      return { kind: ContainerConditionKind.Unknown, value: raw };
    }
  }
}

export function containerConditionParse(input: Pinned<Parser>): ContainerCondition {
  return parseQueryCondition<ContainerCondition, typeof OfContainerCondition>(
    input,
    QUERY_CONDITION_FLAGS_ALLOW_OR | QUERY_CONDITION_FLAGS_ALLOW_STYLE,
    OfContainerCondition,
  );
}

/** A [@container](https://drafts.csswg.org/css-contain-3/#container-rule) rule. */
export class ContainerRule implements Value {
  constructor(
    /** The name of the container. */
    readonly name: ContainerName | null,
    /** The container condition. `null` when the rule has only a name. */
    readonly condition: ContainerCondition | null,
    /** The rules within the `@container` rule. */
    readonly rules: Inline<Pinned<CssRuleList>>,
  ) {}

  toCss(this: Pinned<ContainerRule>, dest: Pinned<Printer>, ctx: Pinned<StyleContext> | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@container ");
    if (result instanceof ThrownPrintErr) return result;
    const name = this.name;
    if (name !== null) {
      const css = name.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      if (this.condition !== null) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    const condition = this.condition;
    if (condition !== null) {
      // Don't downlevel range syntax in container queries.
      const exclude = dest.targets.exclude;
      dest.targets.exclude = (dest.targets.exclude | FEATURES_MEDIA_QUERIES) >>> 0;
      const css = containerConditionToCss(condition, dest);
      if (css instanceof ThrownPrintErr) return css;
      dest.targets.exclude = exclude;
    }
    return dest.block(d => {
      const newline = d.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const css = this.rules.toCss(d, ctx);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  deepClone(this: Pinned<ContainerRule>): ContainerRule {
    const name = this.name;
    const containerCondition = this.condition;
    return new ContainerRule(
      name !== null ? name.deepClone() : null,
      containerCondition !== null ? containerConditionDeepClone(containerCondition) : null,
      this.rules.deepClone(),
    );
  }
}

class OfContainerCondition {
  static asFeature(containerCondition: ContainerCondition): QueryFeature<ContainerSizeFeatureId> | null {
    "use inline";
    return containerConditionAsFeature(containerCondition);
  }

  static featureToCss(f: QueryFeature<ContainerSizeFeatureId>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return containerConditionFeatureToCss(f, dest);
  }

  static asNot(containerCondition: ContainerCondition): ContainerCondition | null {
    "use inline";
    return containerConditionAsNot(containerCondition);
  }

  static needsParens(containerCondition: ContainerCondition, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
    "use inline";
    return containerConditionNeedsParens(containerCondition, parentOperator, targets);
  }

  static asOperation(containerCondition: ContainerCondition): [Operator, Lasting<ContainerCondition[]>] | null {
    "use inline";
    return containerConditionAsOperation(containerCondition);
  }

  static extraToCss(containerCondition: ContainerCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return containerConditionExtraToCss(containerCondition, dest);
  }

  static createNegationIn(condition: ContainerCondition, alloc: true | null): ContainerCondition {
    "use inline";
    return createNegationIn<ContainerCondition>(condition, alloc, containerConditionCreateNegation);
  }

  static createOperationIn(operator: Operator, conditions: Pinned<Vec<ContainerCondition>>): ContainerCondition {
    "use inline";
    return createOperationIn<ContainerCondition>(operator, conditions, containerConditionCreateOperation);
  }

  static parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ContainerCondition {
    "use inline";
    return parseStyleQueryWithOptions<ContainerCondition>(input, options, containerConditionParseStyleQuery);
  }

  static GENERAL_ENCLOSED(): ((a: Bytes) => ContainerCondition) | null {
    "use inline";
    return containerConditionGENERALENCLOSED();
  }

  static parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ContainerCondition {
    "use inline";
    return parseFeatureWithOptions(input, options);
  }

  static toCss(containerCondition: ContainerCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return containerConditionToCss(containerCondition, dest);
  }
}

class OfStyleQuery {
  static asFeature(styleQuery: StyleQuery): PropertyTableProperty | null {
    "use inline";
    return styleQueryAsFeature(styleQuery);
  }

  static featureToCss(f: PropertyTableProperty, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return styleQueryFeatureToCss(f, dest);
  }

  static asNot(styleQuery: StyleQuery): StyleQuery | null {
    "use inline";
    return styleQueryAsNot(styleQuery);
  }

  static needsParens(styleQuery: StyleQuery, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
    "use inline";
    return styleQueryNeedsParens(styleQuery, parentOperator, targets);
  }

  static asOperation(styleQuery: StyleQuery): [Operator, Lasting<StyleQuery[]>] | null {
    "use inline";
    return styleQueryAsOperation(styleQuery);
  }

  static extraToCss(self: StyleQuery, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return extraToCss(self, dest);
  }

  static createNegationIn(condition: StyleQuery, alloc: true | null): StyleQuery {
    "use inline";
    return createNegationIn<StyleQuery>(condition, alloc, styleQueryCreateNegation);
  }

  static createOperationIn(operator: Operator, conditions: Pinned<Vec<StyleQuery>>): StyleQuery {
    "use inline";
    return createOperationIn<StyleQuery>(operator, conditions, styleQueryCreateOperation);
  }

  static parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): StyleQuery {
    "use inline";
    return parseStyleQueryWithOptions<StyleQuery>(input, options, styleQueryParseStyleQuery);
  }

  static GENERAL_ENCLOSED(): ((a: Bytes) => StyleQuery) | null {
    "use inline";
    return styleQueryGENERALENCLOSED();
  }

  static parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): StyleQuery {
    "use inline";
    return parseFeatureWithOptions_StyleQuery(input, options);
  }

  static toCss(styleQuery: StyleQuery, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return styleQueryToCss(styleQuery, dest);
  }
}
