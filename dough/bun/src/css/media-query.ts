"use on demand";
"use among threads";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isTextInAnyCase } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { numberCopysign, numberIsSignPositive } from "../../rust/formatting.ts";
import { boxed } from "../../rust/pointers.ts";
import { Vec, isSameList, pinned, roomy } from "../../rust/vec.ts";
import { ch, int, letters, storeLatin1 } from "dough";
import { newArenaPtr } from "../bun-alloc/stack-fallback.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../bun-core/index.ts";
import { startsWithCaseInsensitiveAscii } from "../bun-core/string/immutable.ts";
import { ThrownPrintErr } from "../common/records.ts";
import { Feature } from "./compat.ts";
import {
  CssTokenKind,
  DELIMITERS_COMMA,
  EnumPropertyParse,
  type Parser,
  ParserOptions,
  type Token,
  float32,
  integer,
  toCss2,
} from "./css-parser.ts";
import {
  BasicParseErrorKindTag,
  ParserErrorKindTag,
  ParserErrorTag,
  ThrownParseErrorParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "./error.ts";
import type { Printer } from "./printer.ts";
import { EnvironmentVariable } from "./properties/custom.ts";
import {
  type ContainerCondition,
  type ContainerSizeFeatureId,
  type StyleQuery,
  containerConditionParseFeature,
  containerSizeFeatureIdFromStr,
  containerSizeFeatureIdToCss,
  containerSizeFeatureIdValueType,
  styleQueryParseFeature,
} from "./rules/container.ts";
import type { Targets } from "./targets.ts";
import { dashedIdentToCss, identParse, identToCss, newDashedIdent } from "./values/ident.ts";
import { type Length, cloneLength, equalsLength, lengthAdd, lengthParse, lengthPx, lengthToCss } from "./values/length.ts";
import { cssIntegerFnsParse, cssNumberFnsParse } from "./values/number.ts";
import { type Ratio, ratioParse, ratioParseRequired } from "./values/ratio.ts";
import { type Resolution, equalsResolution, resolutionAddF32, resolutionParse, resolutionToCss } from "./values/resolution.ts";

/** `not` / `and` / `or` boolean combiner. */
export const enum Operator {
  And,
  Or,
}

/** `only` / `not` media-query qualifier. */
const enum Qualifier {
  Only,
  Not,
}

const VALUE_TYPE_TABLE: Inline<Lasting<MediaFeatureType[]>, 39> = [
  0, 0, 5, 6, 6, 6, 2, 2, 6, 4, 6, 3, 6, 6, 2, 2, 2, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 0, 0, 5, 1, 1,
];

function cloneMediaFeatureValue(mediaFeatureValue: MediaFeatureValue): MediaFeatureValue {
  switch (mediaFeatureValue.kind) {
    case MediaFeatureValueKind.Length:
      return { kind: MediaFeatureValueKind.Length, value: cloneLength(mediaFeatureValue.value) };
    case MediaFeatureValueKind.Number:
      return { kind: MediaFeatureValueKind.Number, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Integer:
      return { kind: MediaFeatureValueKind.Integer, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Boolean:
      return { kind: MediaFeatureValueKind.Boolean, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Resolution:
      return { kind: MediaFeatureValueKind.Resolution, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Ratio:
      return { kind: MediaFeatureValueKind.Ratio, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Ident:
      return { kind: MediaFeatureValueKind.Ident, value: mediaFeatureValue.value };
    case MediaFeatureValueKind.Env:
      return { kind: MediaFeatureValueKind.Env, value: pinned(mediaFeatureValue.value.clone()) };
  }
}

function equalsMediaCondition(mediaCondition: MediaCondition, mediaCondition2: MediaCondition): boolean {
  switch (mediaCondition.kind) {
    case MediaConditionKind.Feature:
      return (
        mediaCondition2.kind === MediaConditionKind.Feature &&
        equalsQueryFeatureMediaFeatureId(mediaCondition.value.value, mediaCondition2.value.value)
      );
    case MediaConditionKind.Not:
      return (
        mediaCondition2.kind === MediaConditionKind.Not && equalsMediaCondition(mediaCondition.value.value, mediaCondition2.value.value)
      );
    case MediaConditionKind.Operation:
      return (
        mediaCondition2.kind === MediaConditionKind.Operation &&
        mediaCondition.operator === mediaCondition2.operator &&
        isSameList(mediaCondition.conditions.all(), mediaCondition2.conditions.all(), (x, y) => equalsMediaCondition(x, y))
      );
    case MediaConditionKind.Unknown:
      return mediaCondition2.kind === MediaConditionKind.Unknown && isSame(mediaCondition.value, mediaCondition2.value);
  }
}

function equalsMediaFeatureNameMediaFeatureId(
  mediaFeatureName: MediaFeatureName<MediaFeatureId>,
  mediaFeatureName2: MediaFeatureName<MediaFeatureId>,
): boolean {
  switch (mediaFeatureName.kind) {
    case MediaFeatureNameKind.Standard:
      return mediaFeatureName2.kind === MediaFeatureNameKind.Standard && mediaFeatureName.value === mediaFeatureName2.value;
    case MediaFeatureNameKind.Custom:
      return mediaFeatureName2.kind === MediaFeatureNameKind.Custom && isSame(mediaFeatureName.value, mediaFeatureName2.value);
    case MediaFeatureNameKind.Unknown:
      return mediaFeatureName2.kind === MediaFeatureNameKind.Unknown && isSame(mediaFeatureName.value, mediaFeatureName2.value);
  }
}

function equalsMediaType(mediaType: MediaType, mediaType2: MediaType): boolean {
  switch (mediaType.kind) {
    case MediaTypeKind.All:
      return mediaType2.kind === MediaTypeKind.All;
    case MediaTypeKind.Print:
      return mediaType2.kind === MediaTypeKind.Print;
    case MediaTypeKind.Screen:
      return mediaType2.kind === MediaTypeKind.Screen;
    case MediaTypeKind.Custom:
      return mediaType2.kind === MediaTypeKind.Custom && isSame(mediaType.value, mediaType2.value);
  }
}

function equalsQueryFeatureMediaFeatureId(
  queryFeature: QueryFeature<MediaFeatureId>,
  queryFeature2: QueryFeature<MediaFeatureId>,
): boolean {
  switch (queryFeature.kind) {
    case QueryFeatureKind.Plain:
      return (
        queryFeature2.kind === QueryFeatureKind.Plain &&
        equalsMediaFeatureNameMediaFeatureId(queryFeature.name, queryFeature2.name) &&
        mediaFeatureValueEq(queryFeature.value, queryFeature2.value)
      );
    case QueryFeatureKind.Boolean:
      return queryFeature2.kind === QueryFeatureKind.Boolean && equalsMediaFeatureNameMediaFeatureId(queryFeature.name, queryFeature2.name);
    case QueryFeatureKind.Range:
      return (
        queryFeature2.kind === QueryFeatureKind.Range &&
        equalsMediaFeatureNameMediaFeatureId(queryFeature.name, queryFeature2.name) &&
        queryFeature.operator === queryFeature2.operator &&
        mediaFeatureValueEq(queryFeature.value, queryFeature2.value)
      );
    case QueryFeatureKind.Interval:
      return (
        queryFeature2.kind === QueryFeatureKind.Interval &&
        equalsMediaFeatureNameMediaFeatureId(queryFeature.name, queryFeature2.name) &&
        mediaFeatureValueEq(queryFeature.start, queryFeature2.start) &&
        queryFeature.startOperator === queryFeature2.startOperator &&
        mediaFeatureValueEq(queryFeature.end, queryFeature2.end) &&
        queryFeature.endOperator === queryFeature2.endOperator
      );
  }
}

function mediaConditionGENERALENCLOSED(): ((a: Bytes) => MediaCondition) | null {
  return MEDIA_CONDITION_GENERAL_ENCLOSED;
}

type QueryConditionFlags = u8;

/**
 * `parse_feature` with `ParserOptions` threaded — needed for the
 * `env()` arm of `MediaFeatureValue.parse_unknown`. Default impl
 * drops `options` so out-of-tree implementors (e.g.
 * `rules::container::{ContainerCondition,StyleQuery}`) keep compiling
 * until they opt in.
 */
export function parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ContainerCondition {
  return containerConditionParseFeature(input);
}

/**
 * `parse_feature` with `ParserOptions` threaded — needed for the
 * `env()` arm of `MediaFeatureValue.parse_unknown`. Default impl
 * drops `options` so out-of-tree implementors (e.g.
 * `rules::container::{ContainerCondition,StyleQuery}`) keep compiling
 * until they opt in.
 */
export function parseFeatureWithOptions_StyleQuery(input: Pinned<Parser>, options: Pinned<ParserOptions>): StyleQuery {
  return styleQueryParseFeature(input);
}

export function createNegationIn<Self>(condition: Self, alloc: true | null, createNegation: (condition: Gc<Ref<Self>>) => Self): Self {
  return createNegation(boxed(condition));
}

export function createOperationIn<Self>(
  operator: Operator,
  conditions: Pinned<Vec<Self>>,
  createOperation: (operator: Operator, conditions: Pinned<Vec<Self>>) => Self,
): Self {
  "use inline";
  const v = pinned(roomy<Self>(conditions.length));
  v.add(conditions.all());
  return createOperation(operator, v);
}

/** See `parseFeatureWithOptions` — same default-forward rationale. */
export function parseStyleQueryWithOptions<Self>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  parseStyleQuery: (input: Pinned<Parser>) => Self,
): Self {
  return parseStyleQuery(input);
}

/** Makes a `<general-enclosed>` condition from its source text. `null`: no such variant. */
export const GENERAL_ENCLOSED_StyleQuery: ((a: Bytes) => StyleQuery) | null = null;

/**
 * Serialize a variant that isn't `Feature`/`Not`/`Operation`
 * (e.g. `ContainerCondition.Style`). Implementors with no extra
 * variants leave the default.
 */
export function extraToCss(self: StyleQuery, dest: Pinned<Printer>): true | ThrownPrintErr {
  unreachable();
}

/**
 * Provided: shared `ToCss` body for the `Feature`/`Not`/`Operation`
 * lattice (+ `extraToCss` fallback). Mirrors the three hand-rolled
 * `match`es this replaced.
 */
export function conditionToCss<
  Self,
  OfSelf extends {
    asFeature(containerCondition: Self): U | null;
    featureToCss(f: U, dest: Pinned<Printer>): true | ThrownPrintErr;
    asNot(containerCondition: Self): Self | null;
    needsParens(containerCondition: Self, parentOperator: Operator | null, targets: Pinned<Targets>): boolean;
    toCss(containerCondition: Self, dest: Pinned<Printer>): true | ThrownPrintErr;
    asOperation(containerCondition: Self): [Operator, Lasting<Self[]>] | null;
    extraToCss(containerCondition: Self, dest: Pinned<Printer>): true | ThrownPrintErr;
  },
  U,
>(self: Self, dest: Pinned<Printer>, ofSelf: OfSelf): true | ThrownPrintErr {
  const f = ofSelf.asFeature(self);
  if (f !== null) return ofSelf.featureToCss(f, dest);
  const c = ofSelf.asNot(self);
  if (c !== null) {
    const result = dest.writeStrString("not ");
    if (result instanceof ThrownPrintErr) return result;
    const needs = ofSelf.needsParens(c, null, dest.targets);
    return toCssWithParensIfNeeded(c, dest, needs, ofSelf.toCss);
  }
  const operation = ofSelf.asOperation(self);
  if (operation !== null) {
    const [op, conds] = operation;
    return operationToCss(op, conds, dest, ofSelf.toCss, ofSelf.needsParens);
  }
  return ofSelf.extraToCss(self, dest);
}

/** A [media query list](https://drafts.csswg.org/mediaqueries/#mq-list). */
export class MediaList implements Value {
  constructor(
    /** The list of media queries. */
    readonly mediaQueries: Inline<Pinned<Vec<MediaQuery>>>,
  ) {}

  moved(): MediaList {
    return new MediaList(this.mediaQueries.moved());
  }

  become(this: Pinned<MediaList>, other: MediaList): void {
    this.mediaQueries.become(other.mediaQueries);
  }

  equals(this: Pinned<MediaList>, mediaList: Pinned<MediaList>): boolean {
    return isSameList<MediaQuery>(this.mediaQueries.all(), mediaList.mediaQueries.all(), (x, y) => x.equals(y));
  }

  /** Returns whether the media query list always matches. */
  alwaysMatches(this: Pinned<MediaList>): boolean {
    // If the media list is empty, it always matches.
    return this.mediaQueries.length === 0 || this.mediaQueries.all().every(x => x.alwaysMatches());
  }

  /** Returns whether the media query list never matches. */
  neverMatches(this: Pinned<MediaList>): boolean {
    return this.mediaQueries.length !== 0 && this.mediaQueries.all().every(x => x.neverMatches());
  }

  toCss(this: Pinned<MediaList>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.mediaQueries.length === 0) return dest.writeStrString("all");
    return dest.writeCommaSeparated<Pinned<Vec<MediaQuery>>, MediaQuery, MediaQuery>(this.mediaQueries, (d, q) => {
      const css = q.toCss(d);
      if (css instanceof ThrownPrintErr) return css;
      return true;
    });
  }

  /** Element-wise clone of `mediaQueries`. */
  deepClone(this: Pinned<MediaList>): MediaList {
    const mediaQueries = pinned(roomy<MediaQuery>(this.mediaQueries.length));
    for (const mediaQuery of this.mediaQueries.all()) mediaQueries.push(mediaQuery.deepClone());
    return new MediaList(mediaQueries.moved());
  }

  /** Structural eq. */
  eql(this: Pinned<MediaList>, other: Pinned<MediaList>): boolean {
    return this.equals(other);
  }

  /** Parse a media query list from CSS. */
  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaList {
    const mediaQueries = pinned(new Vec<MediaQuery>());
    for (;;) {
      // Only a blank query ends the list: `@media {}`, `@media screen, {}`.
      const mq = input.parseUntilBefore<MediaQuery | null>(DELIMITERS_COMMA, i => {
        if (i.isExhausted()) return null;
        return MediaQuery.parse(i, options);
      });
      if (mq === null) break;
      mediaQueries.push(mq);
      const result = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        const tok = result;
        if (tok.kind !== CssTokenKind.Comma) unreachable();
      } else {
        break;
      }
    }
    return new MediaList(mediaQueries.moved());
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords4GetAsciiCaseInsensitive(key: Bytes): Operator | null {
  if (isTextInAnyCase(key, "and")) return Operator.And;
  if (isTextInAnyCase(key, "or")) return Operator.Or;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords5GetAsciiCaseInsensitive(key: Bytes): Qualifier | null {
  if (isTextInAnyCase(key, "only")) return Qualifier.Only;
  if (isTextInAnyCase(key, "not")) return Qualifier.Not;
  return null;
}

/** A [media query](https://drafts.csswg.org/mediaqueries/#media). */
export class MediaQuery implements Value {
  constructor(
    /** The qualifier (`not` / `only`). */
    readonly qualifier: Qualifier | null,
    /** The media type (`screen`, `print`, `all`, ...). */
    readonly mediaType: MediaType,
    /** The media condition. */
    readonly condition: MediaCondition | null,
  ) {}

  equals(mediaQuery: MediaQuery): boolean {
    return (
      this.qualifier === mediaQuery.qualifier &&
      equalsMediaType(this.mediaType, mediaQuery.mediaType) &&
      (this.condition === null || mediaQuery.condition === null
        ? this.condition === null && mediaQuery.condition === null
        : equalsMediaCondition(this.condition, mediaQuery.condition))
    );
  }

  /** Returns whether the media query is guaranteed to always match. */
  alwaysMatches(): boolean {
    "use inline";
    return this.qualifier === null && this.mediaType.kind === MediaTypeKind.All && this.condition === null;
  }

  /** Returns whether the media query is guaranteed to never match. */
  neverMatches(): boolean {
    "use inline";
    const qualifier = this.qualifier;
    return qualifier !== null && qualifier === Qualifier.Not && this.mediaType.kind === MediaTypeKind.All && this.condition === null;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const qual = this.qualifier;
    if (qual !== null) {
      const result = qualifierToCss(qual, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    const mediaType = this.mediaType;
    switch (mediaType.kind) {
      case MediaTypeKind.All:
        // We need to print "all" if there's a qualifier, or there's
        // just an empty list of expressions.
        //
        // Otherwise, we'd serialize media queries like "(min-width:
        // 40px)" in "all (min-width: 40px)", which is unexpected.
        if (this.qualifier !== null || this.condition === null) {
          const result = dest.writeStrString("all");
          if (result instanceof ThrownPrintErr) return result;
        }
        break;
      case MediaTypeKind.Print: {
        const result = dest.writeStrString("print");
        if (result instanceof ThrownPrintErr) return result;
        break;
      }
      case MediaTypeKind.Screen: {
        const result = dest.writeStrString("screen");
        if (result instanceof ThrownPrintErr) return result;
        break;
      }
      case MediaTypeKind.Custom: {
        const desc = mediaType.value;
        const result = dest.serializeIdentifier(desc);
        if (result instanceof ThrownPrintErr) return result;
        break;
      }
    }
    const condition = this.condition;
    if (condition === null) return true;
    const mediaType2 = this.mediaType;
    let needsParens: boolean;
    if (mediaType2.kind !== MediaTypeKind.All || this.qualifier !== null) {
      const result = dest.writeStrString(" and ");
      if (result instanceof ThrownPrintErr) return result;
      const mediaCondition = condition;
      if (mediaCondition.kind === MediaConditionKind.Operation && mediaCondition.operator !== Operator.And) needsParens = true;
      else needsParens = false;
    } else {
      needsParens = false;
    }
    return toCssWithParensIfNeeded(condition, dest, needsParens, mediaConditionToCss);
  }

  /** Field-wise. */
  deepClone(): MediaQuery {
    "use inline";
    const mediaCondition = this.condition;
    return new MediaQuery(this.qualifier, this.mediaType, mediaCondition !== null ? mediaConditionDeepClone(mediaCondition) : null);
  }

  static parse(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaQuery {
    let result: [Qualifier | null, MediaType | null];
    try {
      result = input.tryParse<[Qualifier | null, MediaType | null]>(i => {
        let qualifier: Qualifier | null;
        try {
          qualifier = i.tryParse<Qualifier>(qualifierParse);
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          qualifier = null;
        }
        const mediaType = mediaTypeParse(i);
        return [qualifier, mediaType];
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      result = [null, null];
    }
    const [qualifier, explicitMediaType] = result;
    let condition: MediaCondition | null;
    if (explicitMediaType === null) {
      condition = mediaConditionParseWithFlags(input, QUERY_CONDITION_FLAGS_ALLOW_OR, options);
    } else {
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid(i => {
          i.expectIdentMatching(letters("and"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) condition = mediaConditionParseWithFlags(input, 0, options);
      else condition = null;
    }
    const mediaType = explicitMediaType ?? { kind: MediaTypeKind.All };
    return new MediaQuery(qualifier, mediaType, condition);
  }
}

function operatorFromAsciiCaseInsensitive(ident: Bytes): Operator | null {
  return keywords4GetAsciiCaseInsensitive(ident);
}

function operatorParse(input: Pinned<Parser>): Operator {
  return EnumPropertyParse<Operator>(input, operatorFromAsciiCaseInsensitive);
}

function operatorToCss(self: Operator, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromOperator);
}

function strFromOperator(v: Operator): string {
  "use inline";
  if (v === Operator.And) return "and";
  return "or";
}

function qualifierFromAsciiCaseInsensitive(ident: Bytes): Qualifier | null {
  return keywords5GetAsciiCaseInsensitive(ident);
}

function qualifierParse(input: Pinned<Parser>): Qualifier {
  return EnumPropertyParse<Qualifier>(input, qualifierFromAsciiCaseInsensitive);
}

function qualifierToCss(self: Qualifier, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromQualifier);
}

function strFromQualifier(v: Qualifier): string {
  "use inline";
  if (v === Qualifier.Only) return "only";
  return "not";
}

/** A [media type](https://drafts.csswg.org/mediaqueries/#media-types). */
export const enum MediaTypeKind {
  /** `all` (default). */
  All,
  /** `print`. */
  Print,
  /** `screen`. */
  Screen,
  /** An unknown / deprecated / custom media type. */
  Custom,
}
export type MediaType =
  | { readonly kind: MediaTypeKind.All }
  | { readonly kind: MediaTypeKind.Print }
  | { readonly kind: MediaTypeKind.Screen }
  | { readonly kind: MediaTypeKind.Custom; readonly value: Bytes };

function queryConditionFlagsAllowOr(self: QueryConditionFlags): boolean {
  return (self & QUERY_CONDITION_FLAGS_ALLOW_OR) !== 0;
}

function queryConditionFlagsAllowStyle(self: QueryConditionFlags): boolean {
  return (self & QUERY_CONDITION_FLAGS_ALLOW_STYLE) !== 0;
}

/** Represents a media condition. Implements `QueryCondition`. */
export const enum MediaConditionKind {
  Feature,
  Not,
  Operation,
  /** `<general-enclosed>`, as its source text. */
  Unknown,
}
export type MediaCondition =
  | { readonly kind: MediaConditionKind.Feature; readonly value: Gc<Ref<QueryFeature<MediaFeatureId>>> }
  | { readonly kind: MediaConditionKind.Not; readonly value: Gc<Ref<MediaCondition>> }
  | { readonly kind: MediaConditionKind.Operation; readonly operator: Operator; readonly conditions: Pinned<Vec<MediaCondition>> }
  | { readonly kind: MediaConditionKind.Unknown; readonly value: Bytes };

/** A media feature name (either a known `MediaFeatureId` or a custom/unknown ident). */
export const enum MediaFeatureNameKind {
  /** A standard known feature. */
  Standard,
  /** A `--custom` feature (custom-media). */
  Custom,
  /** An unrecognized feature name. */
  Unknown,
}
export type MediaFeatureName<FeatureId> =
  | { readonly kind: MediaFeatureNameKind.Standard; readonly value: FeatureId }
  | { readonly kind: MediaFeatureNameKind.Custom; readonly value: Bytes }
  | { readonly kind: MediaFeatureNameKind.Unknown; readonly value: Bytes };

/** A `(name: value)` / `(name)` / `(name > value)` / `(a < name < b)` query feature. */
export const enum QueryFeatureKind {
  /** A plain media feature, e.g. `(min-width: 240px)`. */
  Plain,
  /** A boolean feature, e.g. `(hover)`. */
  Boolean,
  /** A range, e.g. `(width > 240px)`. */
  Range,
  /** An interval, e.g. `(120px < width < 240px)`. */
  Interval,
}
export type QueryFeature<FeatureId> =
  | { readonly kind: QueryFeatureKind.Plain; readonly name: MediaFeatureName<FeatureId>; readonly value: MediaFeatureValue }
  | { readonly kind: QueryFeatureKind.Boolean; readonly name: MediaFeatureName<FeatureId> }
  | {
      readonly kind: QueryFeatureKind.Range;
      readonly name: MediaFeatureName<FeatureId>;
      readonly operator: MediaFeatureComparison;
      readonly value: MediaFeatureValue;
    }
  | {
      readonly kind: QueryFeatureKind.Interval;
      readonly name: MediaFeatureName<FeatureId>;
      readonly start: MediaFeatureValue;
      readonly startOperator: MediaFeatureComparison;
      readonly end: MediaFeatureValue;
      readonly endOperator: MediaFeatureComparison;
    };

/** Comparison operator in a range media feature. */
const enum MediaFeatureComparison {
  Equal = 1,
  GreaterThan,
  GreaterThanEqual = 4,
  LessThan = 8,
  LessThanEqual = 16,
}

/** [media feature value](https://drafts.csswg.org/mediaqueries/#typedef-mf-value). */
export const enum MediaFeatureValueKind {
  /** A length value. */
  Length,
  /** A number value. */
  Number,
  /** An integer value. */
  Integer,
  /** A boolean value. */
  Boolean,
  /** A resolution. */
  Resolution,
  /** A ratio. */
  Ratio,
  /** An identifier. */
  Ident,
  /** An environment variable reference. */
  Env,
}
export type MediaFeatureValue =
  | { readonly kind: MediaFeatureValueKind.Length; readonly value: Length }
  | { readonly kind: MediaFeatureValueKind.Number; readonly value: f32 }
  | { readonly kind: MediaFeatureValueKind.Integer; readonly value: i32 }
  | { readonly kind: MediaFeatureValueKind.Boolean; readonly value: boolean }
  | { readonly kind: MediaFeatureValueKind.Resolution; readonly value: Resolution }
  | { readonly kind: MediaFeatureValueKind.Ratio; readonly value: Ratio }
  | { readonly kind: MediaFeatureValueKind.Ident; readonly value: Bytes }
  | { readonly kind: MediaFeatureValueKind.Env; readonly value: Pinned<EnvironmentVariable> };

function mediaFeatureValueEq(self: MediaFeatureValue, other: MediaFeatureValue): boolean {
  switch (self.kind) {
    case MediaFeatureValueKind.Length:
      return other.kind === MediaFeatureValueKind.Length && equalsLength(self.value, other.value);
    case MediaFeatureValueKind.Number:
      return other.kind === MediaFeatureValueKind.Number && self.value === other.value;
    case MediaFeatureValueKind.Integer:
      return other.kind === MediaFeatureValueKind.Integer && self.value === other.value;
    case MediaFeatureValueKind.Boolean:
      return other.kind === MediaFeatureValueKind.Boolean && self.value === other.value;
    case MediaFeatureValueKind.Resolution:
      return other.kind === MediaFeatureValueKind.Resolution && equalsResolution(self.value, other.value);
    case MediaFeatureValueKind.Ratio:
      return other.kind === MediaFeatureValueKind.Ratio && self.value.equals(other.value);
    case MediaFeatureValueKind.Ident:
      return other.kind === MediaFeatureValueKind.Ident && isSame(self.value, other.value);
    case MediaFeatureValueKind.Env:
      if (other.kind === MediaFeatureValueKind.Env) {
        // `CssEql` derive on `EnvironmentVariable`
        // (name + indices + fallback structural equality).
        return self.value.eql(other.value);
      }
      break;
  }
  return false;
}

/** The type of a media feature. */
export const enum MediaFeatureType {
  /** A length value. */
  Length,
  /** A number value. */
  Number,
  /** An integer value. */
  Integer,
  /** A boolean value. */
  Boolean,
  /** A resolution. */
  Resolution,
  /** A ratio. */
  Ratio,
  /** An identifier. */
  Ident,
  /** Unknown — accept any. */
  Unknown,
}

function mediaFeatureTypeAllowsRanges(self: MediaFeatureType): boolean {
  "use inline";
  switch (self) {
    case MediaFeatureType.Length:
    case MediaFeatureType.Number:
    case MediaFeatureType.Integer:
    case MediaFeatureType.Resolution:
    case MediaFeatureType.Ratio:
    case MediaFeatureType.Unknown:
      return true;
    default:
      return false;
  }
}

/**
 * Serialize with a `min-`/`max-` prefix. Default writes the prefix then
 * delegates to `toCss`; specializations (e.g. `-webkit-device-pixel-ratio`)
 * override to interleave the prefix mid-name.
 */
export function toCssWithPrefix(self: ContainerSizeFeatureId, prefix: string, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.writeStrString(prefix);
  if (result instanceof ThrownPrintErr) return result;
  return containerSizeFeatureIdToCss(self, dest);
}

function strFromMediaFeatureId(mediaFeatureId: MediaFeatureId): string {
  switch (mediaFeatureId) {
    case MediaFeatureId.Width:
      return "width";
    case MediaFeatureId.Height:
      return "height";
    case MediaFeatureId.AspectRatio:
      return "aspect-ratio";
    case MediaFeatureId.Orientation:
      return "orientation";
    case MediaFeatureId.OverflowBlock:
      return "overflow-block";
    case MediaFeatureId.OverflowInline:
      return "overflow-inline";
    case MediaFeatureId.HorizontalViewportSegments:
      return "horizontal-viewport-segments";
    case MediaFeatureId.VerticalViewportSegments:
      return "vertical-viewport-segments";
    case MediaFeatureId.DisplayMode:
      return "display-mode";
    case MediaFeatureId.Resolution:
      return "resolution";
    case MediaFeatureId.Scan:
      return "scan";
    case MediaFeatureId.Grid:
      return "grid";
    case MediaFeatureId.Update:
      return "update";
    case MediaFeatureId.EnvironmentBlending:
      return "environment-blending";
    case MediaFeatureId.Color:
      return "color";
    case MediaFeatureId.ColorIndex:
      return "color-index";
    case MediaFeatureId.Monochrome:
      return "monochrome";
    case MediaFeatureId.ColorGamut:
      return "color-gamut";
    case MediaFeatureId.DynamicRange:
      return "dynamic-range";
    case MediaFeatureId.InvertedColors:
      return "inverted-colors";
    case MediaFeatureId.Pointer:
      return "pointer";
    case MediaFeatureId.Hover:
      return "hover";
    case MediaFeatureId.AnyPointer:
      return "any-pointer";
    case MediaFeatureId.AnyHover:
      return "any-hover";
    case MediaFeatureId.NavControls:
      return "nav-controls";
    case MediaFeatureId.VideoColorGamut:
      return "video-color-gamut";
    case MediaFeatureId.VideoDynamicRange:
      return "video-dynamic-range";
    case MediaFeatureId.Scripting:
      return "scripting";
    case MediaFeatureId.PrefersReducedMotion:
      return "prefers-reduced-motion";
    case MediaFeatureId.PrefersReducedTransparency:
      return "prefers-reduced-transparency";
    case MediaFeatureId.PrefersContrast:
      return "prefers-contrast";
    case MediaFeatureId.ForcedColors:
      return "forced-colors";
    case MediaFeatureId.PrefersColorScheme:
      return "prefers-color-scheme";
    case MediaFeatureId.PrefersReducedData:
      return "prefers-reduced-data";
    case MediaFeatureId.DeviceWidth:
      return "device-width";
    case MediaFeatureId.DeviceHeight:
      return "device-height";
    case MediaFeatureId.DeviceAspectRatio:
      return "device-aspect-ratio";
    case MediaFeatureId.WebkitDevicePixelRatio:
      return "-webkit-device-pixel-ratio";
    default:
      return "-moz-device-pixel-ratio";
  }
}

export const enum MediaFeatureId {
  /** The [width](https://w3c.github.io/csswg-drafts/mediaqueries-5/#width) media feature. */
  Width,
  /** The [height](https://w3c.github.io/csswg-drafts/mediaqueries-5/#height) media feature. */
  Height,
  /** The [aspect-ratio](https://w3c.github.io/csswg-drafts/mediaqueries-5/#aspect-ratio) media feature. */
  AspectRatio,
  /** The [orientation](https://w3c.github.io/csswg-drafts/mediaqueries-5/#orientation) media feature. */
  Orientation,
  /** The [overflow-block](https://w3c.github.io/csswg-drafts/mediaqueries-5/#overflow-block) media feature. */
  OverflowBlock,
  /** The [overflow-inline](https://w3c.github.io/csswg-drafts/mediaqueries-5/#overflow-inline) media feature. */
  OverflowInline,
  /** The [horizontal-viewport-segments](https://w3c.github.io/csswg-drafts/mediaqueries-5/#horizontal-viewport-segments) media feature. */
  HorizontalViewportSegments,
  /** The [vertical-viewport-segments](https://w3c.github.io/csswg-drafts/mediaqueries-5/#vertical-viewport-segments) media feature. */
  VerticalViewportSegments,
  /** The [display-mode](https://w3c.github.io/csswg-drafts/mediaqueries-5/#display-mode) media feature. */
  DisplayMode,
  /** The [resolution](https://w3c.github.io/csswg-drafts/mediaqueries-5/#resolution) media feature. */
  Resolution,
  /** The [scan](https://w3c.github.io/csswg-drafts/mediaqueries-5/#scan) media feature. */
  Scan,
  /** The [grid](https://w3c.github.io/csswg-drafts/mediaqueries-5/#grid) media feature. */
  Grid,
  /** The [update](https://w3c.github.io/csswg-drafts/mediaqueries-5/#update) media feature. */
  Update,
  /** The [environment-blending](https://w3c.github.io/csswg-drafts/mediaqueries-5/#environment-blending) media feature. */
  EnvironmentBlending,
  /** The [color](https://w3c.github.io/csswg-drafts/mediaqueries-5/#color) media feature. */
  Color,
  /** The [color-index](https://w3c.github.io/csswg-drafts/mediaqueries-5/#color-index) media feature. */
  ColorIndex,
  /** The [monochrome](https://w3c.github.io/csswg-drafts/mediaqueries-5/#monochrome) media feature. */
  Monochrome,
  /** The [color-gamut](https://w3c.github.io/csswg-drafts/mediaqueries-5/#color-gamut) media feature. */
  ColorGamut,
  /** The [dynamic-range](https://w3c.github.io/csswg-drafts/mediaqueries-5/#dynamic-range) media feature. */
  DynamicRange,
  /** The [inverted-colors](https://w3c.github.io/csswg-drafts/mediaqueries-5/#inverted-colors) media feature. */
  InvertedColors,
  /** The [pointer](https://w3c.github.io/csswg-drafts/mediaqueries-5/#pointer) media feature. */
  Pointer,
  /** The [hover](https://w3c.github.io/csswg-drafts/mediaqueries-5/#hover) media feature. */
  Hover,
  /** The [any-pointer](https://w3c.github.io/csswg-drafts/mediaqueries-5/#any-pointer) media feature. */
  AnyPointer,
  /** The [any-hover](https://w3c.github.io/csswg-drafts/mediaqueries-5/#any-hover) media feature. */
  AnyHover,
  /** The [nav-controls](https://w3c.github.io/csswg-drafts/mediaqueries-5/#nav-controls) media feature. */
  NavControls,
  /** The [video-color-gamut](https://w3c.github.io/csswg-drafts/mediaqueries-5/#video-color-gamut) media feature. */
  VideoColorGamut,
  /** The [video-dynamic-range](https://w3c.github.io/csswg-drafts/mediaqueries-5/#video-dynamic-range) media feature. */
  VideoDynamicRange,
  /** The [scripting](https://w3c.github.io/csswg-drafts/mediaqueries-5/#scripting) media feature. */
  Scripting,
  /** The [prefers-reduced-motion](https://w3c.github.io/csswg-drafts/mediaqueries-5/#prefers-reduced-motion) media feature. */
  PrefersReducedMotion,
  /** The [prefers-reduced-transparency](https://w3c.github.io/csswg-drafts/mediaqueries-5/#prefers-reduced-transparency) media feature. */
  PrefersReducedTransparency,
  /** The [prefers-contrast](https://w3c.github.io/csswg-drafts/mediaqueries-5/#prefers-contrast) media feature. */
  PrefersContrast,
  /** The [forced-colors](https://w3c.github.io/csswg-drafts/mediaqueries-5/#forced-colors) media feature. */
  ForcedColors,
  /** The [prefers-color-scheme](https://w3c.github.io/csswg-drafts/mediaqueries-5/#prefers-color-scheme) media feature. */
  PrefersColorScheme,
  /** The [prefers-reduced-data](https://w3c.github.io/csswg-drafts/mediaqueries-5/#prefers-reduced-data) media feature. */
  PrefersReducedData,
  /** The [device-width](https://w3c.github.io/csswg-drafts/mediaqueries-5/#device-width) media feature. */
  DeviceWidth,
  /** The [device-height](https://w3c.github.io/csswg-drafts/mediaqueries-5/#device-height) media feature. */
  DeviceHeight,
  /** The [device-aspect-ratio](https://w3c.github.io/csswg-drafts/mediaqueries-5/#device-aspect-ratio) media feature. */
  DeviceAspectRatio,
  /** The non-standard -webkit-device-pixel-ratio media feature. */
  WebkitDevicePixelRatio,
  /** The non-standard -moz-device-pixel-ratio media feature. */
  MozDevicePixelRatio,
}

function mediaFeatureIdValueType(self: MediaFeatureId): MediaFeatureType {
  return VALUE_TYPE_TABLE[self];
}

/** Whether to allow top-level "or" boolean logic. */
export const QUERY_CONDITION_FLAGS_ALLOW_OR: QueryConditionFlags = 1 << 0;

/** Whether to allow style container queries. */
export const QUERY_CONDITION_FLAGS_ALLOW_STYLE: QueryConditionFlags = 1 << 1;

/** Whether the condition is in a `( .. )` block, where an unknown function is not one. */
const QUERY_CONDITION_FLAGS_IN_PARENS: QueryConditionFlags = 1 << 2;

function mediaFeatureIdFeatureIdTraitValueType(self: MediaFeatureId): MediaFeatureType {
  return mediaFeatureIdValueType(self);
}

function mediaFeatureIdToCss(self: MediaFeatureId, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  // Emits the lowercase tag name. `strum::IntoStaticStr` already
  // carries those strings.
  return dest.writeStrString(strFromMediaFeatureId(self));
}

function mediaFeatureIdToCssWithPrefix(self: MediaFeatureId, prefix: string, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self === MediaFeatureId.WebkitDevicePixelRatio) {
    // webkit places the min/max prefix between the vendor prefix
    // and the feature name.
    const result = dest.writeStrString("-webkit-");
    if (result instanceof ThrownPrintErr) return result;
    const writeStrString = dest.writeStrString(prefix);
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    return dest.writeStrString("device-pixel-ratio");
  }
  const result = dest.writeStrString(prefix);
  if (result instanceof ThrownPrintErr) return result;
  return mediaFeatureIdToCss(self, dest);
}

function mediaFeatureIdFromStr(s: Bytes): MediaFeatureId | null {
  // Case-insensitive ASCII tag-name table. No dependency on the gated
  // `values/` lattice.
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("width"))) return MediaFeatureId.Width;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("height"))) return MediaFeatureId.Height;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("aspect-ratio"))) return MediaFeatureId.AspectRatio;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("orientation"))) return MediaFeatureId.Orientation;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("overflow-block"))) return MediaFeatureId.OverflowBlock;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("overflow-inline"))) return MediaFeatureId.OverflowInline;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("horizontal-viewport-segments"))) return MediaFeatureId.HorizontalViewportSegments;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("vertical-viewport-segments"))) return MediaFeatureId.VerticalViewportSegments;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("display-mode"))) return MediaFeatureId.DisplayMode;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("resolution"))) return MediaFeatureId.Resolution;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("scan"))) return MediaFeatureId.Scan;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("grid"))) return MediaFeatureId.Grid;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("update"))) return MediaFeatureId.Update;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("environment-blending"))) return MediaFeatureId.EnvironmentBlending;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("color"))) return MediaFeatureId.Color;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("color-index"))) return MediaFeatureId.ColorIndex;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("monochrome"))) return MediaFeatureId.Monochrome;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("color-gamut"))) return MediaFeatureId.ColorGamut;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("dynamic-range"))) return MediaFeatureId.DynamicRange;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("inverted-colors"))) return MediaFeatureId.InvertedColors;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("pointer"))) return MediaFeatureId.Pointer;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("hover"))) return MediaFeatureId.Hover;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("any-pointer"))) return MediaFeatureId.AnyPointer;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("any-hover"))) return MediaFeatureId.AnyHover;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("nav-controls"))) return MediaFeatureId.NavControls;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("video-color-gamut"))) return MediaFeatureId.VideoColorGamut;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("video-dynamic-range"))) return MediaFeatureId.VideoDynamicRange;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("scripting"))) return MediaFeatureId.Scripting;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("prefers-reduced-motion"))) return MediaFeatureId.PrefersReducedMotion;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("prefers-reduced-transparency"))) return MediaFeatureId.PrefersReducedTransparency;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("prefers-contrast"))) return MediaFeatureId.PrefersContrast;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("forced-colors"))) return MediaFeatureId.ForcedColors;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("prefers-color-scheme"))) return MediaFeatureId.PrefersColorScheme;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("prefers-reduced-data"))) return MediaFeatureId.PrefersReducedData;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("device-width"))) return MediaFeatureId.DeviceWidth;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("device-height"))) return MediaFeatureId.DeviceHeight;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("device-aspect-ratio"))) return MediaFeatureId.DeviceAspectRatio;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("-webkit-device-pixel-ratio"))) return MediaFeatureId.WebkitDevicePixelRatio;
  if (eqlCaseInsensitiveAsciiCheckLength(s, letters("-moz-device-pixel-ratio"))) return MediaFeatureId.MozDevicePixelRatio;
  return null;
}

/**
 * Wraps `v.toCss()` in parentheses when the
 * caller's grammar position requires it.
 */
function toCssWithParensIfNeeded<T>(
  v: T,
  dest: Pinned<Printer>,
  needsParens: boolean,
  toCss: (containerCondition: T, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  if (needsParens) {
    const result = dest.writeChar(ch("("));
    if (result instanceof ThrownPrintErr) return result;
  }
  const result = toCss(v, dest);
  if (result instanceof ThrownPrintErr) return result;
  if (needsParens) {
    const writeChar = dest.writeChar(ch(")"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
  }
  return true;
}

/** Serialize `a OP b OP c ...` with per-child parens. */
function operationToCss<C>(
  operator: Operator,
  conditions: Lasting<C[]>,
  dest: Pinned<Printer>,
  toCss: (containerCondition: C, dest: Pinned<Printer>) => true | ThrownPrintErr,
  needsParens: (containerCondition: C, parentOperator: Operator | null, targets: Pinned<Targets>) => boolean,
): true | ThrownPrintErr {
  const first = conditions[0];
  const result = toCssWithParensIfNeeded(first, dest, needsParens(first, operator, dest.targets), toCss);
  if (result instanceof ThrownPrintErr) return result;
  if (conditions.length === 1) return true;
  for (let i = 1; i < conditions.length; i++) {
    const condition = conditions[i];
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = operatorToCss(operator, dest);
    if (css instanceof ThrownPrintErr) return css;
    const destWriteChar = dest.writeChar(ch(" "));
    if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
    const cssWithParensIfNeeded = toCssWithParensIfNeeded(condition, dest, needsParens(condition, operator, dest.targets), toCss);
    if (cssWithParensIfNeeded instanceof ThrownPrintErr) return cssWithParensIfNeeded;
  }
  return true;
}

function mediaConditionToCss(self: MediaCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return conditionToCss<MediaCondition, typeof OfMediaCondition, QueryFeature<MediaFeatureId>>(self, dest, OfMediaCondition);
}

function mediaConditionAsFeature(self: MediaCondition): QueryFeature<MediaFeatureId> | null {
  "use inline";
  if (self.kind === MediaConditionKind.Feature) return self.value.value;
  return null;
}

function mediaConditionAsNot(self: MediaCondition): MediaCondition | null {
  "use inline";
  if (self.kind === MediaConditionKind.Not) return self.value.value;
  return null;
}

function mediaConditionAsOperation(self: MediaCondition): [Operator, Lasting<MediaCondition[]>] | null {
  "use inline";
  if (self.kind === MediaConditionKind.Operation) return [self.operator, self.conditions.all()];
  return null;
}

function mediaConditionFeatureToCss(f: QueryFeature<MediaFeatureId>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return queryFeatureToCss(f, dest, mediaFeatureIdToCss, mediaFeatureIdToCssWithPrefix);
}

const MEDIA_CONDITION_GENERAL_ENCLOSED: ((a: Bytes) => MediaCondition) | null = (a: Bytes): MediaCondition => {
  return { kind: MediaConditionKind.Unknown, value: a };
};

function mediaConditionExtraToCss(self: MediaCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  if (self.kind !== MediaConditionKind.Unknown) unreachable();
  const raw = self.value;
  return dest.writeBytes(raw);
}

function mediaConditionParseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaCondition {
  "use inline";
  const feature = queryFeatureParseWithOptions(input, options, mediaFeatureIdFromStr, mediaFeatureIdFeatureIdTraitValueType);
  return { kind: MediaConditionKind.Feature, value: boxed<QueryFeature<MediaFeatureId>>(feature) };
}

function mediaConditionCreateNegationIn(condition: MediaCondition, alloc: true | null): MediaCondition {
  return { kind: MediaConditionKind.Not, value: boxed<MediaCondition>(condition) };
}

function mediaConditionCreateOperationIn(operator: Operator, conditions: Pinned<Vec<MediaCondition>>): MediaCondition {
  return { kind: MediaConditionKind.Operation, operator, conditions };
}

function mediaConditionParseStyleQuery(input: Pinned<Parser>): MediaCondition {
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

function mediaConditionNeedsParens(self: MediaCondition, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
  switch (self.kind) {
    case MediaConditionKind.Not:
      return true;
    case MediaConditionKind.Operation:
      return parentOperator !== self.operator;
    case MediaConditionKind.Feature:
      return queryFeatureNeedsParens<MediaFeatureId>(self.value.value, parentOperator, targets);
    case MediaConditionKind.Unknown:
      return false;
  }
}

export function queryFeatureNeedsParens<FeatureId>(
  self: QueryFeature<FeatureId>,
  parentOperator: Operator | null,
  targets: Pinned<Targets>,
): boolean {
  "use inline";
  return (
    parentOperator !== Operator.And && self.kind === QueryFeatureKind.Interval && targets.shouldCompileSame(Feature.MediaIntervalSyntax)
  );
}

export function queryFeatureToCss<FeatureId>(
  queryFeature: QueryFeature<FeatureId>,
  dest: Pinned<Printer>,
  toCss: (containerSizeFeatureId: FeatureId, dest: Pinned<Printer>) => true | ThrownPrintErr,
  toCssWithPrefix: (self: FeatureId, prefix: string, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  const result = dest.writeChar(ch("("));
  if (result instanceof ThrownPrintErr) return result;
  switch (queryFeature.kind) {
    case QueryFeatureKind.Boolean: {
      const css = mediaFeatureNameToCss(queryFeature.name, dest, toCss);
      if (css instanceof ThrownPrintErr) return css;
      break;
    }
    case QueryFeatureKind.Plain: {
      const { name, value } = queryFeature;
      const css = mediaFeatureNameToCss(name, dest, toCss);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css2 = mediaFeatureValueToCss(value, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      // `-o-min-device-pixel-ratio: 2/1`: a feature we do not know may need both numbers.
      if (name.kind === MediaFeatureNameKind.Unknown && value.kind === MediaFeatureValueKind.Ratio) {
        const ratio = value.value;
        if (ratio.denominator === Math.fround(1)) {
          const delim = dest.delim(ch("/"), true);
          if (delim instanceof ThrownPrintErr) return delim;
          const writeChar = dest.writeChar(ch("1"));
          if (writeChar instanceof ThrownPrintErr) return writeChar;
        }
      }
      break;
    }
    case QueryFeatureKind.Range: {
      const { name, operator, value } = queryFeature;
      // If range syntax is unsupported, use min/max prefix if possible.
      if (dest.targets.shouldCompileSame(Feature.MediaRangeSyntax)) return writeMinMax(operator, name, value, dest, toCssWithPrefix, toCss);
      const css = mediaFeatureNameToCss(name, dest, toCss);
      if (css instanceof ThrownPrintErr) return css;
      const operatorCss = mediaFeatureComparisonToCss(operator, dest);
      if (operatorCss instanceof ThrownPrintErr) return operatorCss;
      const css2 = mediaFeatureValueToCss(value, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      break;
    }
    case QueryFeatureKind.Interval: {
      const { name, start, startOperator, end, endOperator } = queryFeature;
      if (dest.targets.shouldCompileSame(Feature.MediaIntervalSyntax)) {
        const minMax = writeMinMax(mediaFeatureComparisonOpposite(startOperator), name, start, dest, toCssWithPrefix, toCss);
        if (minMax instanceof ThrownPrintErr) return minMax;
        const writeStrString = dest.writeStrString(" and (");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        return writeMinMax(endOperator, name, end, dest, toCssWithPrefix, toCss);
      }
      const css = mediaFeatureValueToCss(start, dest);
      if (css instanceof ThrownPrintErr) return css;
      const startOperatorCss = mediaFeatureComparisonToCss(startOperator, dest);
      if (startOperatorCss instanceof ThrownPrintErr) return startOperatorCss;
      const nameCss = mediaFeatureNameToCss(name, dest, toCss);
      if (nameCss instanceof ThrownPrintErr) return nameCss;
      const endOperatorCss = mediaFeatureComparisonToCss(endOperator, dest);
      if (endOperatorCss instanceof ThrownPrintErr) return endOperatorCss;
      const endCss = mediaFeatureValueToCss(end, dest);
      if (endCss instanceof ThrownPrintErr) return endCss;
      break;
    }
  }
  return dest.writeChar(ch(")"));
}

function mediaFeatureNameValueType<FeatureId>(
  self: MediaFeatureName<FeatureId>,
  valueTypeFeatureId: (containerSizeFeatureId: FeatureId) => MediaFeatureType,
): MediaFeatureType {
  "use inline";
  if (self.kind === MediaFeatureNameKind.Standard) {
    const standard = self.value;
    return valueTypeFeatureId(standard);
  }
  return MediaFeatureType.Unknown;
}

function mediaFeatureNameToCss<FeatureId>(
  self: MediaFeatureName<FeatureId>,
  dest: Pinned<Printer>,
  toCss: (containerSizeFeatureId: FeatureId, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  switch (self.kind) {
    case MediaFeatureNameKind.Standard:
      return toCss(self.value, dest);
    case MediaFeatureNameKind.Custom:
      return dashedIdentToCss(self.value, dest);
    case MediaFeatureNameKind.Unknown:
      return identToCss(self.value, dest);
  }
}

function mediaFeatureNameToCssWithPrefix<FeatureId>(
  mediaFeatureName: MediaFeatureName<FeatureId>,
  prefix: string,
  dest: Pinned<Printer>,
  toCssWithPrefix: (self: FeatureId, prefix: string, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  switch (mediaFeatureName.kind) {
    case MediaFeatureNameKind.Standard:
      return toCssWithPrefix(mediaFeatureName.value, prefix, dest);
    case MediaFeatureNameKind.Custom: {
      const d = mediaFeatureName.value;
      const result = dest.writeStrString(prefix);
      if (result instanceof ThrownPrintErr) return result;
      return dashedIdentToCss(d, dest);
    }
    case MediaFeatureNameKind.Unknown: {
      const v = mediaFeatureName.value;
      const result = dest.writeStrString(prefix);
      if (result instanceof ThrownPrintErr) return result;
      return identToCss(v, dest);
    }
  }
}

/**
 * Parses a media feature name. Returns `(name, legacy_comparator)` —
 * `legacy_comparator` is `Some` when the ident carried a `min-`/`max-`
 * prefix (lowered to `>=`/`<=`).
 */
function mediaFeatureNameParse<FeatureId>(
  input: Pinned<Parser>,
  fromStr: (s: Bytes) => FeatureId | null,
): [MediaFeatureName<FeatureId>, MediaFeatureComparison | null] {
  const ident = input.expectIdent();
  const custom = newDashedIdent(ident);
  if (custom !== null) return [{ kind: MediaFeatureNameKind.Custom, value: custom }, null];
  let name = ident;
  // Webkit places its prefixes before "min" and "max". Remove it first, and
  // re-add after removing min/max.
  const isWebkit = startsWithCaseInsensitiveAscii(name, letters("-webkit-"));
  if (isWebkit) name = cut(name, 8);
  let comparator: MediaFeatureComparison | null;
  if (startsWithCaseInsensitiveAscii(name, letters("min-"))) {
    name = cut(name, 4);
    comparator = MediaFeatureComparison.GreaterThanEqual;
  } else if (startsWithCaseInsensitiveAscii(name, letters("max-"))) {
    name = cut(name, 4);
    comparator = MediaFeatureComparison.LessThanEqual;
  } else {
    comparator = null;
  }
  // `FeatureIdTrait::fromStr` does a case-insensitive table lookup
  // directly, so a stack buffer suffices for re-attaching the
  // `-webkit-` prefix.
  const webkitBuf = zeros(64);
  let finalName: Bytes;
  if (isWebkit) {
    const len = 8 + name.length;
    if (len <= 64) {
      storeLatin1(webkitBuf, 0, "-webkit-");
      webkitBuf.set(name, 8);
      finalName = cut(webkitBuf, 0, len);
    } else {
      // Overlong unknown ident — can't be a known FeatureId; fall
      // through to `Unknown` below.
      finalName = NOTHING;
    }
  } else {
    finalName = name;
  }
  if (finalName.length !== 0) {
    const standard = fromStr(finalName);
    if (standard !== null) return [{ kind: MediaFeatureNameKind.Standard, value: standard }, comparator];
  }
  return [{ kind: MediaFeatureNameKind.Unknown, value: ident }, null];
}

function mediaFeatureComparisonToCss(self: MediaFeatureComparison, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case MediaFeatureComparison.Equal:
      return dest.delim(ch("="), true);
    case MediaFeatureComparison.GreaterThan:
      return dest.delim(ch(">"), true);
    case MediaFeatureComparison.GreaterThanEqual: {
      const result = dest.whitespace();
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString(">=");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      return dest.whitespace();
    }
    case MediaFeatureComparison.LessThan:
      return dest.delim(ch("<"), true);
    default: {
      const result = dest.whitespace();
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString("<=");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      return dest.whitespace();
    }
  }
}

function mediaFeatureComparisonOpposite(self: MediaFeatureComparison): MediaFeatureComparison {
  "use inline";
  switch (self) {
    case MediaFeatureComparison.GreaterThan:
      return MediaFeatureComparison.LessThan;
    case MediaFeatureComparison.GreaterThanEqual:
      return MediaFeatureComparison.LessThanEqual;
    case MediaFeatureComparison.LessThan:
      return MediaFeatureComparison.GreaterThan;
    case MediaFeatureComparison.LessThanEqual:
      return MediaFeatureComparison.GreaterThanEqual;
    default:
      return MediaFeatureComparison.Equal;
  }
}

function mediaFeatureValueToCss(self: MediaFeatureValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case MediaFeatureValueKind.Length: {
      const len = self.value;
      return lengthToCss(len, dest);
    }
    case MediaFeatureValueKind.Number: {
      const num = self.value;
      return float32(num, dest);
    }
    case MediaFeatureValueKind.Integer: {
      const int_ = self.value;
      return integer(int_, dest);
    }
    case MediaFeatureValueKind.Boolean:
      if (self.value) return dest.writeChar(ch("1"));
      return dest.writeChar(ch("0"));
    case MediaFeatureValueKind.Resolution: {
      const res = self.value;
      return resolutionToCss(res, dest);
    }
    case MediaFeatureValueKind.Ratio: {
      const ratio = self.value;
      return ratio.toCss(dest);
    }
    case MediaFeatureValueKind.Ident:
      return identToCss(self.value, dest);
    case MediaFeatureValueKind.Env: {
      const env = self.value;
      return env.toCss(dest);
    }
  }
}

/**
 * Adjust by `other` for strict-inequality → min/max
 * boundary lowering. Consumes `self`.
 */
function mediaFeatureValueAddF32(self: MediaFeatureValue, other: f32): MediaFeatureValue {
  switch (self.kind) {
    case MediaFeatureValueKind.Length: {
      const len = self.value;
      // Blink gives a `min-`/`max-` length 1/64px of slack, so a smaller step does nothing.
      return {
        kind: MediaFeatureValueKind.Length,
        value: lengthAdd(len, lengthPx(Math.fround(numberCopysign(+Math.fround(0.02), +other)))),
      };
    }
    case MediaFeatureValueKind.Number: {
      const num = self.value;
      return { kind: MediaFeatureValueKind.Number, value: Math.fround(+num + +other) };
    }
    case MediaFeatureValueKind.Integer: {
      const num = self.value;
      return { kind: MediaFeatureValueKind.Integer, value: (num + (numberIsSignPositive(+other) ? 1 : -1)) | 0 };
    }
    case MediaFeatureValueKind.Boolean:
      return { kind: MediaFeatureValueKind.Boolean, value: self.value };
    case MediaFeatureValueKind.Resolution: {
      const res = self.value;
      return { kind: MediaFeatureValueKind.Resolution, value: resolutionAddF32(res, other) };
    }
    case MediaFeatureValueKind.Ratio: {
      const ratio = self.value;
      return { kind: MediaFeatureValueKind.Ratio, value: ratio.addF32(other) };
    }
    case MediaFeatureValueKind.Ident:
      return { kind: MediaFeatureValueKind.Ident, value: self.value };
    case MediaFeatureValueKind.Env: {
      const env = self.value;
      // env() values pass through unchanged — the calc-lattice add
      // (wrapping the env() reference in a calc() to apply the
      // strict-inequality boundary adjustment) is not implemented, so
      // range bounds on env() values lose the +/-0.001 nudge.
      return { kind: MediaFeatureValueKind.Env, value: env };
    }
  }
}

function mediaFeatureValueValueType(self: MediaFeatureValue): MediaFeatureType {
  return self.kind as int;
}

function mediaFeatureValueCheckType(self: MediaFeatureValue, expectedType: MediaFeatureType): boolean {
  "use inline";
  const vt = mediaFeatureValueValueType(self);
  if (expectedType === MediaFeatureType.Unknown || vt === MediaFeatureType.Unknown) return true;
  return expectedType === vt;
}

/**
 * Parses a single media query feature value, with an expected type.
 * If the type is unknown, pass `MediaFeatureType.Unknown` instead.
 */
function mediaFeatureValueParse(input: Pinned<Parser>, expectedType: MediaFeatureType, options: Pinned<ParserOptions>): MediaFeatureValue {
  const result = caught(
    () => input.tryParse<MediaFeatureValue>(i => mediaFeatureValueParseKnown(i, expectedType)),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return mediaFeatureValueParseUnknown(input, options);
}

function mediaFeatureValueParseKnown(input: Pinned<Parser>, expectedType: MediaFeatureType): MediaFeatureValue {
  switch (expectedType) {
    case MediaFeatureType.Boolean: {
      const value = cssIntegerFnsParse(input);
      if (value !== 0 && value !== 1) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
      return { kind: MediaFeatureValueKind.Boolean, value: value === 1 };
    }
    case MediaFeatureType.Number:
      return { kind: MediaFeatureValueKind.Number, value: cssNumberFnsParse(input) };
    case MediaFeatureType.Integer:
      return { kind: MediaFeatureValueKind.Integer, value: cssIntegerFnsParse(input) };
    case MediaFeatureType.Length:
      return { kind: MediaFeatureValueKind.Length, value: lengthParse(input) };
    case MediaFeatureType.Resolution:
      return { kind: MediaFeatureValueKind.Resolution, value: resolutionParse(input) };
    case MediaFeatureType.Ratio:
      return { kind: MediaFeatureValueKind.Ratio, value: ratioParse(input) };
    case MediaFeatureType.Ident:
      return { kind: MediaFeatureValueKind.Ident, value: identParse(input) };
    default:
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
}

function mediaFeatureValueParseUnknown(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaFeatureValue {
  // Ratios are ambiguous with numbers because the second param is optional (e.g. 2/1 == 2).
  // We require the / delimiter when parsing ratios so that 2/1 ends up as a ratio and 2 is
  // parsed as a number.
  const ratio = caught((): Ratio => input.tryParse<Ratio>(ratioParseRequired), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(ratio instanceof ThrownParseErrorParserError)) return { kind: MediaFeatureValueKind.Ratio, value: ratio };
  // Parse number next so that unitless values are not parsed as lengths.
  const num = caught((): f32 => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(num instanceof ThrownParseErrorParserError)) return { kind: MediaFeatureValueKind.Number, value: num };
  const result3 = caught((): Length => input.tryParse<Length>(lengthParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result3 instanceof ThrownParseErrorParserError)) return { kind: MediaFeatureValueKind.Length, value: result3 };
  const res = caught(
    (): Resolution => input.tryParse<Resolution>(resolutionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(res instanceof ThrownParseErrorParserError)) return { kind: MediaFeatureValueKind.Resolution, value: res };
  // The real `ParserOptions` are threaded down from
  // `QueryFeature.parse`; `depth = 0` since this is a fresh value.
  // Keep `url()` raw because the linker prints an `@import`'s media query with another file's
  // import records.
  const env = caught(
    (): Pinned<EnvironmentVariable> =>
      input.tryParse_2((i: Pinned<Parser>): Pinned<EnvironmentVariable> =>
        i.parseWithRawUrlTokens((i2: Pinned<Parser>): Pinned<EnvironmentVariable> => EnvironmentVariable.parse(i2, options, 0)),
      ),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(env instanceof ThrownParseErrorParserError)) return { kind: MediaFeatureValueKind.Env, value: env };
  const ident = identParse(input);
  return { kind: MediaFeatureValueKind.Ident, value: ident };
}

/**
 * Lower a range/interval comparator to legacy
 * `min-`/`max-` prefixed plain feature.
 */
function writeMinMax<FeatureId>(
  operator: MediaFeatureComparison,
  name: MediaFeatureName<FeatureId>,
  value: MediaFeatureValue,
  dest: Pinned<Printer>,
  toCssWithPrefix: (self: FeatureId, prefix: string, dest: Pinned<Printer>) => true | ThrownPrintErr,
  toCss: (containerSizeFeatureId: FeatureId, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  let prefix2: string | null;
  switch (operator) {
    case MediaFeatureComparison.GreaterThan:
    case MediaFeatureComparison.GreaterThanEqual:
      prefix2 = "min-";
      break;
    case MediaFeatureComparison.LessThan:
    case MediaFeatureComparison.LessThanEqual:
      prefix2 = "max-";
      break;
    default:
      prefix2 = null;
      break;
  }
  if (prefix2 !== null) {
    const result = mediaFeatureNameToCssWithPrefix(name, prefix2, dest, toCssWithPrefix);
    if (result instanceof ThrownPrintErr) return result;
  } else {
    const result = mediaFeatureNameToCss(name, dest, toCss);
    if (result instanceof ThrownPrintErr) return result;
  }
  const result = dest.delim(ch(":"), false);
  if (result instanceof ThrownPrintErr) return result;
  // `MediaFeatureValue: Clone`, so clone-by-value before adjusting.
  const adjusted =
    operator === MediaFeatureComparison.GreaterThan
      ? mediaFeatureValueAddF32(cloneMediaFeatureValue(value), Math.fround(0.001))
      : operator === MediaFeatureComparison.LessThan
        ? mediaFeatureValueAddF32(cloneMediaFeatureValue(value), Math.fround(-0.001))
        : null;
  if (adjusted !== null) {
    const css = mediaFeatureValueToCss(adjusted, dest);
    if (css instanceof ThrownPrintErr) return css;
  } else {
    const css = mediaFeatureValueToCss(value, dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  return dest.writeChar(ch(")"));
}

/** Variant-wise recursion. */
function mediaConditionDeepClone(self: MediaCondition): MediaCondition {
  switch (self.kind) {
    case MediaConditionKind.Feature:
      return {
        kind: MediaConditionKind.Feature,
        value: boxed<QueryFeature<MediaFeatureId>>(queryFeatureDeepClone<MediaFeatureId>(self.value.value)),
      };
    case MediaConditionKind.Not:
      return { kind: MediaConditionKind.Not, value: boxed<MediaCondition>(mediaConditionDeepClone(self.value.value)) };
    case MediaConditionKind.Operation: {
      const { operator, conditions } = self;
      const out = pinned(roomy<MediaCondition>(conditions.length));
      for (const condition of conditions.all()) out.push(mediaConditionDeepClone(condition));
      return { kind: MediaConditionKind.Operation, operator, conditions: out };
    }
    case MediaConditionKind.Unknown: {
      const raw = self.value;
      return { kind: MediaConditionKind.Unknown, value: raw };
    }
  }
}

/**
 * All payloads are `Copy` /
 * arena-slice idents; `derive(Clone)` is the faithful deep clone.
 */
function mediaFeatureNameDeepClone<FeatureId>(self: MediaFeatureName<FeatureId>): MediaFeatureName<FeatureId> {
  return self;
}

/**
 * Variant-wise; `name`/`operator` are
 * value-copied, `MediaFeatureValue` recurses.
 */
export function queryFeatureDeepClone<FeatureId>(self: QueryFeature<FeatureId>): QueryFeature<FeatureId> {
  switch (self.kind) {
    case QueryFeatureKind.Plain: {
      const { name, value } = self;
      return { kind: QueryFeatureKind.Plain, name: mediaFeatureNameDeepClone<FeatureId>(name), value: mediaFeatureValueDeepClone(value) };
    }
    case QueryFeatureKind.Boolean:
      return { kind: QueryFeatureKind.Boolean, name: mediaFeatureNameDeepClone<FeatureId>(self.name) };
    case QueryFeatureKind.Range: {
      const { name, operator, value } = self;
      return {
        kind: QueryFeatureKind.Range,
        name: mediaFeatureNameDeepClone<FeatureId>(name),
        operator,
        value: mediaFeatureValueDeepClone(value),
      };
    }
    case QueryFeatureKind.Interval: {
      const { name, start, startOperator, end, endOperator } = self;
      return {
        kind: QueryFeatureKind.Interval,
        name: mediaFeatureNameDeepClone<FeatureId>(name),
        start: mediaFeatureValueDeepClone(start),
        startOperator,
        end: mediaFeatureValueDeepClone(end),
        endOperator,
      };
    }
  }
}

/** Variant-wise. */
function mediaFeatureValueDeepClone(self: MediaFeatureValue): MediaFeatureValue {
  switch (self.kind) {
    case MediaFeatureValueKind.Length:
      return { kind: MediaFeatureValueKind.Length, value: cloneLength(self.value) };
    case MediaFeatureValueKind.Number:
      return { kind: MediaFeatureValueKind.Number, value: self.value };
    case MediaFeatureValueKind.Integer:
      return { kind: MediaFeatureValueKind.Integer, value: self.value };
    case MediaFeatureValueKind.Boolean:
      return { kind: MediaFeatureValueKind.Boolean, value: self.value };
    case MediaFeatureValueKind.Resolution:
      return { kind: MediaFeatureValueKind.Resolution, value: self.value };
    case MediaFeatureValueKind.Ratio:
      return { kind: MediaFeatureValueKind.Ratio, value: self.value };
    case MediaFeatureValueKind.Ident:
      return { kind: MediaFeatureValueKind.Ident, value: self.value };
    case MediaFeatureValueKind.Env:
      // `EnvironmentVariable` carries
      // `Vec<CSSInteger>` + `Option<TokenList>`; route through its
      // `#[derive(DeepClone)]` impl.
      return { kind: MediaFeatureValueKind.Env, value: pinned(self.value.deepClone()) };
  }
}

function mediaTypeParse(input: Pinned<Parser>): MediaType {
  "use inline";
  const name = input.expectIdent();
  return mediaTypeFromStr(name);
}

function mediaTypeFromStr(name: Bytes): MediaType {
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("all"))) return { kind: MediaTypeKind.All };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("print"))) return { kind: MediaTypeKind.Print };
  if (eqlCaseInsensitiveAsciiCheckLength(name, letters("screen"))) return { kind: MediaTypeKind.Screen };
  return { kind: MediaTypeKind.Custom, value: name };
}

function mediaConditionParseWithFlags(input: Pinned<Parser>, flags: QueryConditionFlags, options: Pinned<ParserOptions>): MediaCondition {
  return parseQueryConditionWithOptions<MediaCondition, typeof OfMediaCondition>(input, flags, options, OfMediaCondition);
}

/**
 * Parse a single query condition.
 *
 * Forwarder kept for callers that don't yet thread `ParserOptions`
 * (e.g. `rules::container`); routes through `ParserOptions.default(None)`.
 */
export function parseQueryCondition<
  C,
  OfC extends {
    createNegationIn(condition: C, alloc: true | null): C;
    createOperationIn(operator: Operator, conditions: Pinned<Vec<C>>): C;
    parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    GENERAL_ENCLOSED(): ((a: Bytes) => C) | null;
    parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
  },
>(input: Pinned<Parser>, flags: QueryConditionFlags, ofC: OfC): C {
  "use inline";
  return parseQueryConditionWithOptions<C, OfC>(input, flags, ParserOptions.default(null), ofC);
}

/**
 * Parse a single query condition with `ParserOptions` threaded so the
 * `env()` arm of `MediaFeatureValue.parse_unknown` is reachable.
 */
function parseQueryConditionWithOptions<
  C,
  OfC extends {
    createNegationIn(condition: C, alloc: true | null): C;
    createOperationIn(operator: Operator, conditions: Pinned<Vec<C>>): C;
    parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    GENERAL_ENCLOSED(): ((a: Bytes) => C) | null;
    parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
  },
>(input: Pinned<Parser>, flags: QueryConditionFlags, options: Pinned<ParserOptions>, ofC: OfC): C {
  const location = input.currentSourceLocation();
  const alloc = newArenaPtr();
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
    const innerCondition = parseParensOrFunction<C, OfC>(input, flags, options, ofC);
    return ofC.createNegationIn(innerCondition, alloc);
  }
  const firstCondition = parseParensOrFunction<C, OfC>(input, flags, options, ofC);
  const op = caught(() => input.tryParse<Operator>(operatorParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (op instanceof ThrownParseErrorParserError) return firstCondition;
  if (!queryConditionFlagsAllowOr(flags) && op === Operator.Or) {
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: letters("or") }));
  }
  const conditions = pinned(new Vec<C>());
  conditions.push(firstCondition);
  conditions.push(parseParensOrFunction<C, OfC>(input, flags, options, ofC));
  const delim = op === Operator.And ? letters("and") : letters("or");
  for (;;) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(delim);
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (result instanceof ThrownParseErrorParserError) return ofC.createOperationIn(op, conditions);
    conditions.push(parseParensOrFunction<C, OfC>(input, flags, options, ofC));
  }
}

/**
 * Parse a media condition in parentheses, or a function. A block that is neither a known
 * condition nor a known function is `<general-enclosed>` and is kept as written.
 */
function parseParensOrFunction<
  C,
  OfC extends {
    parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    GENERAL_ENCLOSED(): ((a: Bytes) => C) | null;
    parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    createNegationIn(condition: C, alloc: true | null): C;
    createOperationIn(operator: Operator, conditions: Pinned<Vec<C>>): C;
  },
>(input: Pinned<Parser>, flags: QueryConditionFlags, options: Pinned<ParserOptions>, ofC: OfC): C {
  const location = input.currentSourceLocation();
  input.skipWhitespace();
  const start = input.input.tokenizer.position;
  const t = input.next();
  let c: C | ThrownParseErrorParserError;
  switch (t.kind) {
    case CssTokenKind.OpenParen: {
      const result2 = caught(() => input.tryParse<C>(i => parseParenBlock<C, OfC>(i, flags, options, ofC)), ThrownParseErrorParserError);
      c = result2;
      break;
    }
    case CssTokenKind.Function: {
      const f = t.value;
      if (queryConditionFlagsAllowStyle(flags) && eqlCaseInsensitiveAsciiCheckLength(f, letters("style"))) {
        const result2 = caught(() => input.tryParse<C>(i => ofC.parseStyleQueryWithOptions(i, options)), ThrownParseErrorParserError);
        c = result2;
        break;
      }
      c = thrownParseErrorParserError(location.newUnexpectedTokenError(t));
      break;
    }
    default:
      throw thrownParseErrorParserError(location.newUnexpectedTokenError(t));
  }
  const mayKeep =
    (t as Token).kind === CssTokenKind.OpenParen || (flags & QUERY_CONDITION_FLAGS_IN_PARENS) !== QUERY_CONDITION_FLAGS_IN_PARENS;
  const generalEnclosed: ((a: Bytes) => C) | null = ofC.GENERAL_ENCLOSED();
  if (c instanceof ThrownParseErrorParserError && generalEnclosed !== null && mayKeep && isGeneralEnclosed(input))
    return generalEnclosed(input.sliceFrom(start));
  if (c instanceof ThrownParseErrorParserError) throw c;
  return c;
}

/** Reads the block `input` is at the start of. False if it holds an error token or is not closed. */
function isGeneralEnclosed(input: Pinned<Parser>): boolean {
  "use cold";
  let result: true | ThrownParseErrorParserError;
  try {
    input.parseNestedBlockAParserVoid(i => {
      i.expectNoErrorToken();
      if (i.input.tokenizer.isEof()) throw thrownParseErrorParserError(i.newError({ kind: BasicParseErrorKindTag.end_of_input }));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  return !(result instanceof ThrownParseErrorParserError);
}

function parseParenBlock<
  C,
  OfC extends {
    parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    createNegationIn(condition: C, alloc: true | null): C;
    createOperationIn(operator: Operator, conditions: Pinned<Vec<C>>): C;
    parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): C;
    GENERAL_ENCLOSED(): ((a: Bytes) => C) | null;
  },
>(input: Pinned<Parser>, flags: QueryConditionFlags, options: Pinned<ParserOptions>, ofC: OfC): C {
  return input.parseNestedBlock(i => {
    // `( <media-condition> )` allows `or` even after a media type: `screen and ((a) or (b))`.
    // `(calc(1px) < width)` is a range, and `(layer(x))` without its parentheses is an
    // `@import` layer.
    const flags2 = flags | QUERY_CONDITION_FLAGS_ALLOW_OR | QUERY_CONDITION_FLAGS_IN_PARENS;
    const inner = caught(
      () => i.tryParse<C>(i2 => parseQueryConditionWithOptions<C, OfC>(i2, flags2, options, ofC)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(inner instanceof ThrownParseErrorParserError)) return inner;
    return ofC.parseFeatureWithOptions(i, options);
  });
}

/**
 * Parse a media/container feature inside `(` `)`.
 *
 * Forwarder kept for callers that don't yet thread `ParserOptions`
 * (e.g. `rules::container::ContainerCondition.parse_feature`).
 */
export function queryFeatureParse(input: Pinned<Parser>): QueryFeature<ContainerSizeFeatureId> {
  return queryFeatureParseWithOptions<ContainerSizeFeatureId>(
    input,
    ParserOptions.default(null),
    containerSizeFeatureIdFromStr,
    containerSizeFeatureIdValueType,
  );
}

/**
 * `QueryFeature.parse` with `ParserOptions` threaded so the `env()`
 * arm of `MediaFeatureValue.parse_unknown` is reachable.
 */
function queryFeatureParseWithOptions<FeatureId>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  fromStr: (s: Bytes) => FeatureId | null,
  valueTypeFeatureId: (containerSizeFeatureId: FeatureId) => MediaFeatureType,
): QueryFeature<FeatureId> {
  const res = caught(
    () =>
      input.tryParse<QueryFeature<FeatureId>>((i): QueryFeature<FeatureId> =>
        queryFeatureParseNameFirst(i, options, fromStr, valueTypeFeatureId),
      ),
    ThrownParseErrorParserError,
  );
  if (!(res instanceof ThrownParseErrorParserError)) return res;
  const e = res.error;
  const kind = e.kind;
  if (kind.kind === ParserErrorKindTag.custom && kind.value.kind === ParserErrorTag.invalid_media_query)
    throw new ThrownParseErrorParserError(e);
  return queryFeatureParseValueFirst<FeatureId>(
    input,
    options,
    input => mediaFeatureNameParse<FeatureId>(input, fromStr),
    valueTypeFeatureId,
    fromStr,
  );
}

function queryFeatureParseNameFirst<FeatureId>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  fromStr: (s: Bytes) => FeatureId | null,
  valueTypeFeatureId: (containerSizeFeatureId: FeatureId) => MediaFeatureType,
): QueryFeature<FeatureId> {
  const [name, legacyOp] = mediaFeatureNameParse<FeatureId>(input, fromStr);
  const operator = caught(
    () => input.tryParse<MediaFeatureComparison | null>(i => consumeOperationOrColon(i, true)),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (operator instanceof ThrownParseErrorParserError) return { kind: QueryFeatureKind.Boolean, name };
  if (operator !== null && legacyOp !== null) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
  }
  const mediaFeatureValue = mediaFeatureValueParse(input, mediaFeatureNameValueType(name, valueTypeFeatureId), options);
  if (!mediaFeatureValueCheckType(mediaFeatureValue, mediaFeatureNameValueType(name, valueTypeFeatureId))) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
  }
  const op = operator ?? legacyOp;
  if (op !== null) {
    if (!mediaFeatureTypeAllowsRanges(mediaFeatureNameValueType(name, valueTypeFeatureId))) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
    }
    return { kind: QueryFeatureKind.Range, name, operator: op, value: mediaFeatureValue };
  }
  return { kind: QueryFeatureKind.Plain, name, value: mediaFeatureValue };
}

function queryFeatureParseValueFirst<FeatureId>(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  mediaFeatureNameParse_ContainerSizeFeatureId2: (input: Pinned<Parser>) => [MediaFeatureName<FeatureId>, MediaFeatureComparison | null],
  valueTypeFeatureId: (containerSizeFeatureId: FeatureId) => MediaFeatureType,
  fromStr: (s: Bytes) => FeatureId | null,
): QueryFeature<FeatureId> {
  // We need to find the feature name first so we know the type.
  const start = input.state();
  // Skip tokens (matching lightningcss) until the name is found;
  // advance one token per failed attempt so a non-ident token cannot
  // cause an infinite loop.
  let name: MediaFeatureName<FeatureId>;
  for (;;) {
    const result = caught(
      () => input.tryParse<[MediaFeatureName<FeatureId>, MediaFeatureComparison | null]>(mediaFeatureNameParse_ContainerSizeFeatureId2),
      ThrownParseErrorParserError,
    );
    if (!(result instanceof ThrownParseErrorParserError)) {
      const [name2, legacyOp] = result;
      if (legacyOp !== null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
      name = name2;
      break;
    }
    const result2 = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result2 instanceof ThrownParseErrorParserError) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
    }
  }
  input.reset(start);
  // Now we can parse the first value.
  const mediaFeatureValue = mediaFeatureValueParse(input, mediaFeatureNameValueType(name, valueTypeFeatureId), options);
  const operator = consumeOperationOrColon(input, false);
  // Skip over the feature name again.
  mediaFeatureNameParse<FeatureId>(input, fromStr);
  if (
    !mediaFeatureTypeAllowsRanges(mediaFeatureNameValueType(name, valueTypeFeatureId)) ||
    !mediaFeatureValueCheckType(mediaFeatureValue, mediaFeatureNameValueType(name, valueTypeFeatureId))
  ) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
  }
  const endOperator_ = caught(
    () => input.tryParse<MediaFeatureComparison | null>(i => consumeOperationOrColon(i, false)),
    ThrownParseErrorParserError,
  );
  if (!(endOperator_ instanceof ThrownParseErrorParserError)) {
    const startOperator = operator!;
    const endOperator = endOperator_!;
    // Start and end operators must be matching.
    // Discriminants are bitflags (1/2/4/8/16) — see the
    // comment on `MediaFeatureComparison`.
    const checkVal = startOperator | endOperator;
    if (!(
      checkVal === (GT | GT) ||
      checkVal === (GT | GTE) ||
      checkVal === (GTE | GTE) ||
      checkVal === (LT | LT) ||
      checkVal === (LT | LTE) ||
      checkVal === (LTE | LTE)
    )) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
    }
    const endValue = mediaFeatureValueParse(input, mediaFeatureNameValueType(name, valueTypeFeatureId), options);
    if (!mediaFeatureValueCheckType(endValue, mediaFeatureNameValueType(name, valueTypeFeatureId))) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_media_query }));
    }
    return { kind: QueryFeatureKind.Interval, name, start: mediaFeatureValue, startOperator, end: endValue, endOperator };
  }
  const finalOperator = mediaFeatureComparisonOpposite(operator!);
  return { kind: QueryFeatureKind.Range, name, operator: finalOperator, value: mediaFeatureValue };
}

const GT: u8 = 2;

const GTE: u8 = 4;

const LT: u8 = 8;

const LTE: u8 = 16;

/**
 * Consumes an operation or a colon, or returns an error.
 *
 * Returns `Ok(None)`
 * when a colon was consumed (and `allowColon`); `Ok(Some(op))` for `<`/`>`/`=`.
 */
function consumeOperationOrColon(input: Pinned<Parser>, allowColon: boolean): MediaFeatureComparison | null {
  const location = input.currentSourceLocation();
  const loc = input.currentSourceLocation();
  const nextToken = input.next();
  if (nextToken.kind === CssTokenKind.Colon && allowColon) return null;
  if (nextToken.kind !== CssTokenKind.Delim) throw thrownParseErrorParserError(loc.newUnexpectedTokenError(nextToken));
  const firstDelim = nextToken.value;
  if (firstDelim === 61) return MediaFeatureComparison.Equal;
  if (firstDelim === 62) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectDelim(ch("="));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) return MediaFeatureComparison.GreaterThanEqual;
    return MediaFeatureComparison.GreaterThan;
  }
  if (firstDelim === 60) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectDelim(ch("="));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) return MediaFeatureComparison.LessThanEqual;
    return MediaFeatureComparison.LessThan;
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Delim, value: firstDelim }));
}

class OfMediaCondition {
  static asFeature(mediaCondition: MediaCondition): QueryFeature<MediaFeatureId> | null {
    "use inline";
    return mediaConditionAsFeature(mediaCondition);
  }

  static featureToCss(f: QueryFeature<MediaFeatureId>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return mediaConditionFeatureToCss(f, dest);
  }

  static asNot(mediaCondition: MediaCondition): MediaCondition | null {
    "use inline";
    return mediaConditionAsNot(mediaCondition);
  }

  static needsParens(mediaCondition: MediaCondition, parentOperator: Operator | null, targets: Pinned<Targets>): boolean {
    "use inline";
    return mediaConditionNeedsParens(mediaCondition, parentOperator, targets);
  }

  static asOperation(mediaCondition: MediaCondition): [Operator, Lasting<MediaCondition[]>] | null {
    "use inline";
    return mediaConditionAsOperation(mediaCondition);
  }

  static extraToCss(mediaCondition: MediaCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return mediaConditionExtraToCss(mediaCondition, dest);
  }

  static createNegationIn(condition: MediaCondition, alloc: true | null): MediaCondition {
    "use inline";
    return mediaConditionCreateNegationIn(condition, alloc);
  }

  static createOperationIn(operator: Operator, conditions: Pinned<Vec<MediaCondition>>): MediaCondition {
    "use inline";
    return mediaConditionCreateOperationIn(operator, conditions);
  }

  static parseStyleQueryWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaCondition {
    "use inline";
    return parseStyleQueryWithOptions<MediaCondition>(input, options, mediaConditionParseStyleQuery);
  }

  static GENERAL_ENCLOSED(): ((a: Bytes) => MediaCondition) | null {
    "use inline";
    return mediaConditionGENERALENCLOSED();
  }

  static parseFeatureWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaCondition {
    "use inline";
    return mediaConditionParseFeatureWithOptions(input, options);
  }

  static toCss(mediaCondition: MediaCondition, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return mediaConditionToCss(mediaCondition, dest);
  }
}
