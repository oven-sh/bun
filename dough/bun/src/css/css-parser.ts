"use on demand";
"use among threads";
import { Buf, bytesOf32, fourBytes, listed, oneByte, stripPrefix, twoBytes, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  isAsciiDigit,
  isSame,
  isText,
  kept,
  lower,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, holdsFor, orNull, unreachable, wrappingAdd, wrappingSub } from "../../rust/core.ts";
import {
  formatted,
  isAsciiCode,
  numberAbs,
  numberIsFinite,
  numberIsInfinite,
  numberIsSignNegative,
  numberIsSignPositive,
  numberPowf,
  numberRound,
  numberSignum,
  shownFloat32,
  withExponent32,
} from "../../rust/formatting.ts";
import { isSameInAnyCase } from "../../rust/highway.ts";
import { fromU32, i32OfFloat } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Records, roomyRecords } from "../../rust/records.ts";
import { Vec, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, bitsOf32, ch, copyOver, int, latin1, letters, rawEquals, swap, u64, wrapU64 } from "dough";
import { type Index, indexDefault } from "../ast/base.ts";
import { internalBitFlagsDefault as eInternalBitFlagsDefault } from "../ast/e.ts";
import { ImportRecord, Tag, internalBitFlagsDefault as importRecordInternalBitFlagsDefault } from "../ast/import-record.ts";
import {
  type AstRef,
  type Data,
  ImportKind,
  type Loc,
  Location as AstLocation,
  type Log,
  REF_NONE,
  Range,
  RefTag,
  locDefault,
  newRef,
} from "../ast/index.ts";
import { ImportItemStatus } from "../ast/nodes.ts";
import { AstSymbol, AstSymbolMap, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, Kind } from "../ast/symbol.ts";
import { babyVecIntoBumpSlice_U8 } from "../bun-alloc/mimalloc-arena.ts";
import { sortedKeyIndex } from "../bun-core/comptime-string-map.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { bufPrintInfallible, hexByteLower, hexCharLower, hexDigitValue, hexPairValue, itoa, parseHexPrefix } from "../bun-core/fmt.ts";
import { eqlCaseInsensitiveAsciiCheckLength, utf8ByteSequenceLength } from "../bun-core/index.ts";
import { UNICODE_REPLACEMENT, eqlCaseInsensitiveAsciiiCheckLength } from "../bun-core/string/immutable.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import { type StackCheck, VecU8AsWrite, writeByte } from "../bun-core/util.ts";
import {
  ArrayHashMap,
  AutoContext,
  StringArrayHashMap,
  autoContextEql_AstRef,
  autoContextHash_AstRef,
  mapEntryOrDefault,
  mapEntryOrInsertWith,
} from "../collections/array-hash-map.ts";
import { arrayBitSetInitEmpty, arrayBitSetSet, arrayBitSetSetUnion_2564 } from "../collections/bit-set.ts";
import {
  smallListAppend,
  smallListAppendSlice,
  smallListAt,
  smallListDefault,
  smallListFromList,
  smallListIsEmpty,
  smallListLast,
  smallListLen,
  smallListPop,
  smallListSlice,
  smallListSwapRemove,
  smallListTruncate,
  smallListWithOne,
} from "../collections/index.ts";
import { vecAppendAssumeCapacity, vecEnsureUnusedCapacity, vecShrinkRetainingCapacity, vecSlice } from "../collections/vec-ext.ts";
import { ThrownPrintErr } from "../common/records.ts";
import { ownWriteAll } from "../common/traits.ts";
import { Feature } from "./compat.ts";
import { PropertyHandlerContext } from "./context.ts";
import { type Config, CssModule } from "./css-modules.ts";
import { DeclarationBlock, DeclarationHandler, parseDeclarationImpl } from "./declaration.ts";
import {
  type BasicParseErrorKind,
  BasicParseErrorKindTag,
  Err,
  ErrParserError,
  ErrorLocation,
  ErrorWithLocation,
  MinifyErrorKind,
  ParseError,
  type ParserError,
  ParserErrorKindTag,
  ParserErrorTag,
  PrinterErrorKind,
  ThrownErrMinifyErrorKind,
  ThrownErrParserError,
  ThrownParseErrorParserError,
  parserErrorIntoParserError,
  parserErrorKindFmt,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "./error.ts";
import { implementHash } from "./generics.ts";
import {
  Location as CssLocation,
  VENDOR_PREFIX_MOZ,
  VENDOR_PREFIX_MS,
  VENDOR_PREFIX_O,
  VENDOR_PREFIX_WEBKIT,
  type VendorPrefix,
  vendorPrefixStripFrom,
} from "./index.ts";
import { MediaList } from "./media-query.ts";
import { type ImportInfo, Printer, type PrinterOptions } from "./printer.ts";
import type { Composes } from "./properties/css-modules.ts";
import {
  type EnvironmentVariable,
  TokenList,
  type UAEnvironmentVariable,
  customPropertyNameAsStr,
  uaEnvironmentVariableFromAsciiCaseInsensitive,
} from "./properties/custom.ts";
import {
  PropertyIdKind,
  type PropertyIdTag,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdFromString,
  propertyIdTag,
  propertyPropertyId,
} from "./properties/property-table.ts";
import { ThrownMinifyErr } from "./records.ts";
import {
  type ContainerCondition,
  type ContainerName,
  ContainerRule,
  type ContainerSizeFeatureId,
  FromFrom,
  containerConditionParse,
  containerNameParse,
} from "./rules/container.ts";
import { CounterStyleRule } from "./rules/counter-style.ts";
import { CustomMediaRule } from "./rules/custom-media.ts";
import { FontFaceDeclarationParser, type FontFaceProperty, FontFaceRule } from "./rules/font-face.ts";
import { FontPaletteValuesRule } from "./rules/font-palette-values.ts";
import { ImportConditions, ImportRule, Layer } from "./rules/import.ts";
import {
  type CssRule,
  CssRuleKind,
  CssRuleList,
  MediaRule,
  MinifyContext,
  MozDocumentRule,
  ScopeRule,
  StartingStyleRule,
} from "./rules/index.ts";
import {
  type Keyframe,
  type KeyframeSelector,
  KeyframesListParser,
  type KeyframesName,
  KeyframesNameKind,
  KeyframesRule,
  keyframesNameParse,
} from "./rules/keyframes.ts";
import { LayerBlockRule, LayerName, LayerStatementRule } from "./rules/layer.ts";
import { NamespaceRule } from "./rules/namespace.ts";
import { NestedDeclarationsRule, NestingRule } from "./rules/nesting.ts";
import { type PageMarginBox, PageRule, PageRuleParser, PageSelector } from "./rules/page.ts";
import { PropertyRule } from "./rules/property.ts";
import { StyleRule } from "./rules/style.ts";
import { type SupportsCondition, SupportsRule, supportsConditionParse, supportsConditionParseDeclaration } from "./rules/supports.ts";
import { UnknownAtRule } from "./rules/unknown.ts";
import { ViewportRule } from "./rules/viewport.ts";
import {
  type GenericSelector,
  GenericSelectorList,
  NestingRequirement,
  ParseErrorRecovery,
  SelectorParser,
  genericComponentAsClass,
} from "./selectors/parser.ts";
import { Targets } from "./targets.ts";
import { RGBA } from "./values/color.ts";
import { customIdentParse, dashedIdentParse, identOrRefAsRef } from "./values/ident.ts";
import { FixedBufferStream } from "../io/write.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { Path } from "../paths/index.ts";
import { OfU32 } from "../sema/atom.ts";
import type { Wyhash } from "../wyhash/index.ts";

/** `;` semicolon */
export const DELIMITERS_SEMICOLON: Delimiters = 2;

/** `!` exclamation point */
export const DELIMITERS_BANG: Delimiters = 4;

/** `,` comma */
export const DELIMITERS_COMMA: Delimiters = 8;

/** `{` opening curly bracket */
export const DELIMITERS_CURLY_BRACKET: Delimiters = 1;

const DELIMITERS_CLOSE_CURLY_BRACKET: Delimiters = 16;

const DELIMITERS_CLOSE_SQUARE_BRACKET: Delimiters = 32;

const DELIMITERS_CLOSE_PARENTHESIS: Delimiters = 64;

const DELIMITERS_TABLE: Bytes = ((): Bytes => {
  const table = zeros(256);
  table[59] = DELIMITERS_SEMICOLON;
  table[33] = DELIMITERS_BANG;
  table[44] = DELIMITERS_COMMA;
  table[123] = DELIMITERS_CURLY_BRACKET;
  table[125] = DELIMITERS_CLOSE_CURLY_BRACKET;
  table[93] = DELIMITERS_CLOSE_SQUARE_BRACKET;
  table[41] = DELIMITERS_CLOSE_PARENTHESIS;
  return kept(table);
})();

const DELIMITERS_TABLE_AT_HAND: Inline<Bytes, 256> = DELIMITERS_TABLE.slice();

const BYTES_239_191_189: Bytes = listed([239, 191, 189]);

export type CssRefTag = u8;

/**
 * A set of characters, to be used with the `Parser::parse_until*`
 * methods. The union of two sets can be obtained with `|`.
 */
export type Delimiters = u8;

/** Parser feature flags to enable. */
export type ParserFlags = u8;

type ParserOpts = u8;

export function cssParser_1InternalBitFlagsDefault(): u8 {
  return 0;
}

function pathInit(text: Bytes): Path {
  return Path.init(text);
}

const NAMEDCOLORS_MAX_LEN: usize = 20;

const NAMEDCOLORS_MIN_LEN: usize = 3;

const SORTED_BUCKETS_NAMED_COLORS: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [6, 2],
  [58, 15],
  [118, 27],
  [190, 39],
  [0x104, 49],
  [348, 60],
  [618, 90],
  [778, 106],
  [899, 117],
  [983, 124],
  [1126, 135],
  [1224, 142],
  [1269, 145],
  [1285, 146],
  [1302, 147],
  [1302, 147],
  [1302, 147],
  [1322, 148],
];

const SORTED_KEYS_NAMED_COLORS: Bytes = bytesOf(
  "redtanaquabluecyangoldgraygreylimenavyperupinkplumsnowtealazurebeigeblackbrowncoralgreenivorykhakilinenolivewheatwhitebisqueindigomaroonorangeorchidpurplesalmonsiennasilvertomatovioletyellowcrimsondarkreddimgraydimgreyfuchsiahotpinkmagentaoldlaceskybluethistlecornsilkdarkbluedarkcyandarkgraydarkgreydeeppinkhoneydewlavendermoccasinseagreenseashellaliceblueburlywoodcadetbluechocolatedarkgreendarkkhakifirebrickgainsborogoldenrodindianredlawngreenlightbluelightcyanlightgraylightgreylightpinklimegreenmintcreammistyroseolivedraborangeredpalegreenpeachpuffrosybrownroyalblueslateblueslategrayslategreysteelblueturquoiseaquamarinebluevioletchartreusedarkorangedarkorchiddarksalmondarkvioletdodgerblueghostwhitelightcorallightgreenmediumbluepapayawhippowderbluesandybrownwhitesmokedarkmagentadeepskybluefloralwhiteforestgreengreenyellowlightsalmonlightyellownavajowhitesaddlebrownspringgreenyellowgreenantiquewhitedarkseagreenlemonchiffonlightskybluemediumorchidmediumpurplemidnightbluedarkgoldenroddarkslatebluedarkslategraydarkslategreydarkturquoiselavenderblushlightseagreenpalegoldenrodpaleturquoisepalevioletredrebeccapurpleblanchedalmondcornflowerbluedarkolivegreenlightslategraylightslategreylightsteelbluemediumseagreenmediumslatebluemediumturquoisemediumvioletredmediumaquamarinemediumspringgreenlightgoldenrodyellow",
);

const SORTED_ORDER_NAMED_COLORS: Lasting<u16[]> = [
  120, 137, 2, 9, 20, 51, 53, 56, 82, 101, 114, 115, 116, 134, 138, 4, 5, 7, 11, 16, 54, 61, 62, 84, 103, 143, 144, 6, 60, 86, 105, 107,
  118, 124, 128, 129, 140, 142, 146, 19, 32, 42, 43, 48, 58, 85, 102, 130, 139, 18, 21, 22, 24, 26, 40, 57, 63, 99, 126, 127, 0, 12, 13, 15,
  25, 27, 45, 49, 52, 59, 65, 67, 69, 71, 73, 74, 83, 97, 98, 104, 106, 109, 113, 121, 122, 131, 132, 133, 136, 141, 3, 10, 14, 30, 31, 33,
  39, 44, 50, 68, 72, 88, 112, 117, 125, 145, 28, 41, 46, 47, 55, 75, 81, 100, 123, 135, 147, 1, 34, 66, 77, 89, 90, 96, 23, 35, 36, 37, 38,
  64, 76, 108, 110, 111, 119, 8, 17, 29, 78, 79, 80, 91, 92, 94, 95, 87, 93, 70,
];

const VALUES_NAMED_COLORS: Lasting<[u8, u8, u8][]> = [
  [240, 248, 255],
  [250, 235, 215],
  [0, 255, 255],
  [127, 255, 212],
  [240, 255, 255],
  [245, 245, 220],
  [255, 228, 196],
  [0, 0, 0],
  [255, 235, 205],
  [0, 0, 255],
  [138, 43, 226],
  [165, 42, 42],
  [222, 184, 135],
  [95, 158, 160],
  [127, 255, 0],
  [210, 105, 30],
  [255, 127, 80],
  [100, 149, 237],
  [255, 248, 220],
  [220, 20, 60],
  [0, 255, 255],
  [0, 0, 139],
  [0, 139, 139],
  [184, 134, 11],
  [169, 169, 169],
  [0, 100, 0],
  [169, 169, 169],
  [189, 183, 107],
  [139, 0, 139],
  [85, 107, 47],
  [255, 140, 0],
  [153, 50, 204],
  [139, 0, 0],
  [233, 150, 122],
  [143, 188, 143],
  [72, 61, 139],
  [47, 79, 79],
  [47, 79, 79],
  [0, 206, 209],
  [148, 0, 211],
  [255, 20, 147],
  [0, 191, 255],
  [105, 105, 105],
  [105, 105, 105],
  [30, 144, 255],
  [178, 34, 34],
  [255, 250, 240],
  [34, 139, 34],
  [255, 0, 255],
  [220, 220, 220],
  [248, 248, 255],
  [255, 215, 0],
  [218, 165, 32],
  [128, 128, 128],
  [0, 128, 0],
  [173, 255, 47],
  [128, 128, 128],
  [240, 255, 240],
  [255, 105, 180],
  [205, 92, 92],
  [75, 0, 130],
  [255, 255, 240],
  [240, 230, 140],
  [230, 230, 250],
  [255, 240, 245],
  [124, 252, 0],
  [255, 250, 205],
  [173, 216, 230],
  [240, 128, 128],
  [224, 255, 255],
  [250, 250, 210],
  [211, 211, 211],
  [144, 238, 144],
  [211, 211, 211],
  [255, 182, 193],
  [255, 160, 122],
  [32, 178, 170],
  [135, 206, 250],
  [119, 136, 153],
  [119, 136, 153],
  [176, 196, 222],
  [255, 255, 224],
  [0, 255, 0],
  [50, 205, 50],
  [250, 240, 230],
  [255, 0, 255],
  [128, 0, 0],
  [102, 205, 170],
  [0, 0, 205],
  [186, 85, 211],
  [147, 112, 219],
  [60, 179, 113],
  [123, 104, 238],
  [0, 250, 154],
  [72, 209, 204],
  [199, 21, 133],
  [25, 25, 112],
  [245, 255, 250],
  [255, 228, 225],
  [255, 228, 181],
  [255, 222, 173],
  [0, 0, 128],
  [253, 245, 230],
  [128, 128, 0],
  [107, 142, 35],
  [255, 165, 0],
  [255, 69, 0],
  [218, 112, 214],
  [238, 232, 170],
  [152, 251, 152],
  [175, 238, 238],
  [219, 112, 147],
  [255, 239, 213],
  [255, 218, 185],
  [205, 133, 63],
  [255, 192, 203],
  [221, 160, 221],
  [176, 224, 230],
  [128, 0, 128],
  [102, 51, 153],
  [255, 0, 0],
  [188, 143, 143],
  [65, 105, 225],
  [139, 69, 19],
  [250, 128, 114],
  [244, 164, 96],
  [46, 139, 87],
  [255, 245, 238],
  [160, 82, 45],
  [192, 192, 192],
  [135, 206, 235],
  [106, 90, 205],
  [112, 128, 144],
  [112, 128, 144],
  [255, 250, 250],
  [0, 255, 127],
  [70, 130, 180],
  [210, 180, 140],
  [0, 128, 128],
  [216, 191, 216],
  [255, 99, 71],
  [64, 224, 208],
  [238, 130, 238],
  [245, 222, 179],
  [255, 255, 255],
  [245, 245, 245],
  [255, 255, 0],
  [154, 205, 50],
];

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function namedcolorsGetAsciiCaseInsensitive(key: Bytes): [u8, u8, u8] | null {
  if (key.length < NAMEDCOLORS_MIN_LEN || key.length > NAMEDCOLORS_MAX_LEN) return null;
  const buf = zeros(20);
  const buf2 = cut(buf, 0, key.length);
  const count = Math.min(buf2.length, key.length);
  for (let i = 0; i < count; i++) {
    const src = key[i];
    buf2[i] = lower(src);
  }
  const at = namedcolorsKeyIndex(buf2);
  return at < 148 ? VALUES_NAMED_COLORS[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function namedcolorsKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_NAMED_COLORS, SORTED_BUCKETS_NAMED_COLORS, SORTED_ORDER_NAMED_COLORS);
}

export function vendorPrefixToCss(self: VendorPrefix, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self === VENDOR_PREFIX_WEBKIT) return dest.writeStrString("-webkit-");
  if (self === VENDOR_PREFIX_MOZ) return dest.writeStrString("-moz-");
  if (self === VENDOR_PREFIX_MS) return dest.writeStrString("-ms-");
  if (self === VENDOR_PREFIX_O) return dest.writeStrString("-o-");
  return true;
}

function asStr(this_: ContainerSizeFeatureId): string {
  return FromFrom(this_);
}

function enumPropertyUtilParse<T_>(input: Pinned<Parser>, fromAsciiCaseInsensitive: (ident: Bytes) => T_ | null): T_ {
  const location = input.currentSourceLocation();
  const inputIdent = input.expectIdent();
  const asciiCaseInsensitive = fromAsciiCaseInsensitive(inputIdent);
  if (asciiCaseInsensitive !== null) return asciiCaseInsensitive;
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: inputIdent }));
}

export function enumPropertyUtilToCss(this_: ContainerSizeFeatureId, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.writeStr(bytesNear(asStr(this_)));
}

export function EnumPropertyParse<Self>(input: Pinned<Parser>, fromAsciiCaseInsensitive: (ident: Bytes) => Self | null): Self {
  return enumPropertyUtilParse<Self>(input, fromAsciiCaseInsensitive);
}

export function EnumPropertyToCss<Self>(self: Self, dest: Pinned<Printer>, from2: (v: Self) => string): true | ThrownPrintErr {
  const s = from2(self);
  return dest.writeStr(bytesNear(s));
}

export function toCss2<Self>(self: Self, dest: Pinned<Printer>, from2: (v: Self) => string): true | ThrownPrintErr {
  "use inline";
  const s = from2(self);
  return dest.writeStr(bytesNear(s));
}

/**
 * Skips to the end of the current block. Returns `true` if the matching
 * closing token was found, `false` if the end of input was reached first
 * (the block is unclosed).
 */
function consumeUntilEndOfBlock(blockType: BlockType, tokenizer: Pinned<Tokenizer>): boolean {
  const stack = pinned(smallListWithOne(blockType));
  for (let tok = tokenizer.next(); tok !== null; tok = tokenizer.next()) {
    const b = blockTypeClosing(tok);
    if (b !== null) {
      if (smallListLast<BlockType, Vec<BlockType>>(stack)! === b) {
        smallListPop(stack);
        if (smallListIsEmpty(stack)) return true;
      }
    }
    const bt = blockTypeOpening(tok);
    if (bt !== null) smallListAppend(stack, bt);
  }
  return false;
}

/** Line/column within a single source. Column is 1-based, line is 0-based. */
export class SourceLocation implements Value {
  constructor(
    readonly line: u32,
    readonly column: u32,
  ) {}

  toLoggerLocation(file: Bytes): AstLocation {
    "use inline";
    return new AstLocation(
      kept(file),
      /* namespace */ letters("file"),
      /* lineText */ null,
      /* length */ 0,
      /* offset */ 0,
      this.line,
      this.column,
    );
  }

  /** Create a new ParseError at this location for an unexpected token */
  newUnexpectedTokenError(token: Token): ParseError {
    "use inline";
    return new ParseError({ kind: ParserErrorKindTag.basic, value: { kind: BasicParseErrorKindTag.unexpected_token, value: token } }, this);
  }

  newCustomError<U>(err: U, intoParserError: (self: U) => ParserError): ParseError {
    "use inline";
    return new ParseError({ kind: ParserErrorKindTag.custom, value: intoParserError(err) }, this);
  }
}

function parseAtRule<P, U>(start: ParserState, name: Bytes, input: Pinned<Parser>, parser: P): U {
  const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
  let result: true | ThrownParseErrorParserError;
  try {
    input.parseUntilBeforeAParserVoid(delimiters, input2 => {
      AtRuleParserParsePrelude(parser, name, input2);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownParseErrorParserError)) {
    const e = result.error;
    const v = caught(() => input.next(), ThrownParseErrorParserError);
    if (!(v instanceof ThrownParseErrorParserError)) {
      const tok = v;
      if (!(tok.kind === CssTokenKind.OpenCurly || tok.kind === CssTokenKind.Semicolon)) unreachable();
    }
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result2 instanceof ThrownParseErrorParserError) {
    const v = ruleWithoutBlock<P, true, U>(parser, true, start, input);
    if (v !== null) return v;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  const v = result2;
  const next = v;
  if (next.kind === CssTokenKind.Semicolon) {
    const v = ruleWithoutBlock<P, true, U>(parser, true, start, input);
    if (v !== null) return v;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  if (next.kind === CssTokenKind.OpenCurly)
    return parseNestedBlock<U>(input, input => AtRuleParserParseBlock<P, U>(parser, true, start, input));
  unreachable();
}

function parseAtRule_KeyframesListParser(
  start: ParserState,
  name: Bytes,
  input: Pinned<Parser>,
  parser: Pinned<KeyframesListParser>,
): Keyframe {
  const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
  let result: true | ThrownParseErrorParserError;
  try {
    input.parseUntilBeforeAParserVoid(delimiters, input2 => {
      AtRuleParserParsePrelude(parser, name, input2);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownParseErrorParserError)) {
    const e = result.error;
    const v = caught(() => input.next(), ThrownParseErrorParserError);
    if (!(v instanceof ThrownParseErrorParserError)) {
      const tok = v;
      if (!(tok.kind === CssTokenKind.OpenCurly || tok.kind === CssTokenKind.Semicolon)) unreachable();
    }
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = caught((): Token => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result2 instanceof ThrownParseErrorParserError) {
    const v = ruleWithoutBlock<Pinned<KeyframesListParser>, true, Pinned<Keyframe>>(parser, true, start, input);
    if (v !== null) return v.moved();
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  const v = result2;
  const next = v;
  if (next.kind === CssTokenKind.Semicolon) {
    const v = ruleWithoutBlock<Pinned<KeyframesListParser>, true, Pinned<Keyframe>>(parser, true, start, input);
    if (v !== null) return v.moved();
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  if (next.kind === CssTokenKind.OpenCurly)
    return parseNestedBlock2(input, (input: Pinned<Parser>): Pinned<Keyframe> =>
      AtRuleParserParseBlock<Pinned<KeyframesListParser>, Keyframe>(parser, true, start, input),
    );
  unreachable();
}

function parseAtRule2<
  P,
  PClass extends {
    atRuleParserParsePrelude(this_: P, name: Bytes, input: Pinned<Parser>): AtRulePrelude;
    ruleWithoutBlock(this_: P, prelude: AtRulePrelude, start: ParserState, input: Pinned<Parser>): true | null;
    atRuleParserParseBlock(this_: P, prelude: AtRulePrelude, start: ParserState, input: Pinned<Parser>): void;
  },
>(start: ParserState, name: Bytes, input: Pinned<Parser>, parser: P, classOfP: PClass): void {
  const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
  const vvv = caught(
    () => input.parseUntilBefore<AtRulePrelude>(delimiters, input => classOfP.atRuleParserParsePrelude(parser, name, input)),
    ThrownParseErrorParserError,
  );
  if (vvv instanceof ThrownParseErrorParserError) {
    const e = vvv.error;
    const v = caught(() => input.next(), ThrownParseErrorParserError);
    if (!(v instanceof ThrownParseErrorParserError)) {
      const tok = v;
      if (!(tok.kind === CssTokenKind.OpenCurly || tok.kind === CssTokenKind.Semicolon)) unreachable();
    }
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result2 instanceof ThrownParseErrorParserError) {
    const v = classOfP.ruleWithoutBlock(parser, vvv, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  const v = result2;
  const next = v;
  if (next.kind === CssTokenKind.Semicolon) {
    const v = classOfP.ruleWithoutBlock(parser, vvv, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  if (next.kind === CssTokenKind.OpenCurly) {
    parseNestedBlock_UnitFn(input, input2 => {
      classOfP.atRuleParserParseBlock(parser, vvv, start, input2);
    });
    return;
  }
  unreachable();
}

function parseAtRule_PageRuleParser(start: ParserState, name: Bytes, input: Pinned<Parser>, parser: Pinned<PageRuleParser>): void {
  const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
  const vvv = caught(
    () => input.parseUntilBefore<PageMarginBox>(delimiters, input => PageRuleParser.parsePrelude(parser, name, input)),
    ThrownParseErrorParserError,
  );
  if (vvv instanceof ThrownParseErrorParserError) {
    const e = vvv.error;
    const v = caught(() => input.next(), ThrownParseErrorParserError);
    if (!(v instanceof ThrownParseErrorParserError)) {
      const tok = v;
      if (!(tok.kind === CssTokenKind.OpenCurly || tok.kind === CssTokenKind.Semicolon)) unreachable();
    }
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result2 instanceof ThrownParseErrorParserError) {
    const v = ruleWithoutBlock<Pinned<PageRuleParser>, PageMarginBox, true>(parser, vvv, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  const v = result2;
  const next = v;
  if (next.kind === CssTokenKind.Semicolon) {
    const v = ruleWithoutBlock<Pinned<PageRuleParser>, PageMarginBox, true>(parser, vvv, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  if (next.kind === CssTokenKind.OpenCurly) {
    parseNestedBlock_UnitFn(input, input2 => {
      PageRuleParser.parseBlock(parser, vvv, start, input2);
    });
    return;
  }
  unreachable();
}

function parseAtRule3<P>(start: ParserState, name: Bytes, input: Pinned<Parser>, parser: P): void {
  const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
  let result: true | ThrownParseErrorParserError;
  try {
    input.parseUntilBeforeAParserVoid(delimiters, input2 => {
      AtRuleParserParsePrelude(parser, name, input2);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e;
  }
  if (!!(result instanceof ThrownParseErrorParserError)) {
    const e = result.error;
    const v = caught(() => input.next(), ThrownParseErrorParserError);
    if (!(v instanceof ThrownParseErrorParserError)) {
      const tok = v;
      if (!(tok.kind === CssTokenKind.OpenCurly || tok.kind === CssTokenKind.Semicolon)) unreachable();
    }
    throw new ThrownParseErrorParserError(e);
  }
  const result2 = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result2 instanceof ThrownParseErrorParserError) {
    const v = ruleWithoutBlock<P, true, true>(parser, true, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  const v = result2;
  const next = v;
  if (next.kind === CssTokenKind.Semicolon) {
    const v = ruleWithoutBlock<P, true, true>(parser, true, start, input);
    if (v !== null) return;
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Semicolon }));
  }
  if (next.kind === CssTokenKind.OpenCurly) {
    parseNestedBlock_UnitFn(input, input2 => {
      AtRuleParserParseBlock2(parser, true, start, input2);
    });
    return;
  }
  unreachable();
}

class Num implements Value {
  constructor(
    readonly hasSign: boolean,
    readonly value: f32,
    readonly intValue: i32 | null,
  ) {}

  eql(other: Num): boolean {
    "use inline";
    return this.hasSign === other.hasSign && this.value === other.value && this.intValue === other.intValue;
  }

  hashWyhash(hasher: Pinned<Wyhash>): void {
    "use inline";
    hasher.update(oneByte(bitOf(this.hasSign)));
    hasher.update(bytesOf32(bitsOf32(this.value)));
    const iv = this.intValue;
    if (iv !== null) hasher.update(bytesOf32(iv >>> 0));
  }

  hash(hasher: Pinned<Wyhash>): void {
    "use inline";
    implementHash(this, hasher);
  }
}

class Dimension implements Value {
  constructor(
    readonly num: Num,
    /** e.g. "px" */
    readonly unit: Bytes,
  ) {}

  eql(other: Dimension): boolean {
    "use inline";
    return this.num.eql(other.num) && isSame(this.unit, other.unit);
  }

  hashWyhash(hasher: Pinned<Wyhash>): void {
    "use inline";
    this.num.hash(hasher);
    hasher.update(this.unit);
  }

  hash(hasher: Pinned<Wyhash>): void {
    implementHash(this, hasher);
  }
}

/**
 * CSS lexer token. Data-only definition hoisted out of `css_parser.rs`; the
 * `to_css*`/`hash` impls stay in `css_parser.rs` since they depend on
 * `serializer::*` and `generics`.
 */
export const enum CssTokenKind {
  Ident,
  Function,
  AtKeyword,
  UnrestrictedHash,
  IdHash,
  QuotedString,
  BadString,
  UnquotedUrl,
  BadUrl,
  /** A `<delim-token>` — single codepoint. In practice always ASCII. */
  Delim,
  Number,
  Percentage,
  Dimension,
  Whitespace,
  /** `<!--` */
  Cdo,
  /** `-->` */
  Cdc,
  IncludeMatch,
  DashMatch,
  PrefixMatch,
  SuffixMatch,
  SubstringMatch,
  Colon,
  Semicolon,
  Comma,
  OpenSquare,
  CloseSquare,
  OpenParen,
  CloseParen,
  OpenCurly,
  CloseCurly,
  /** Not an actual token in the spec, but we keep it anyway */
  Comment,
}
export type Token =
  | { readonly kind: CssTokenKind.Ident; readonly value: Bytes }
  | { readonly kind: CssTokenKind.Function; readonly value: Bytes }
  | { readonly kind: CssTokenKind.AtKeyword; readonly value: Bytes }
  | { readonly kind: CssTokenKind.UnrestrictedHash; readonly value: Bytes }
  | { readonly kind: CssTokenKind.IdHash; readonly value: Bytes }
  | { readonly kind: CssTokenKind.QuotedString; readonly value: Bytes }
  | { readonly kind: CssTokenKind.BadString; readonly value: Bytes }
  | { readonly kind: CssTokenKind.UnquotedUrl; readonly value: Bytes }
  | { readonly kind: CssTokenKind.BadUrl; readonly value: Bytes }
  | { readonly kind: CssTokenKind.Delim; readonly value: u32 }
  | { readonly kind: CssTokenKind.Number; readonly value: Num }
  | { readonly kind: CssTokenKind.Percentage; readonly hasSign: boolean; readonly unitValue: f32; readonly intValue: i32 | null }
  | { readonly kind: CssTokenKind.Dimension; readonly value: Dimension }
  | { readonly kind: CssTokenKind.Whitespace; readonly value: Bytes }
  | { readonly kind: CssTokenKind.Cdo }
  | { readonly kind: CssTokenKind.Cdc }
  | { readonly kind: CssTokenKind.IncludeMatch }
  | { readonly kind: CssTokenKind.DashMatch }
  | { readonly kind: CssTokenKind.PrefixMatch }
  | { readonly kind: CssTokenKind.SuffixMatch }
  | { readonly kind: CssTokenKind.SubstringMatch }
  | { readonly kind: CssTokenKind.Colon }
  | { readonly kind: CssTokenKind.Semicolon }
  | { readonly kind: CssTokenKind.Comma }
  | { readonly kind: CssTokenKind.OpenSquare }
  | { readonly kind: CssTokenKind.CloseSquare }
  | { readonly kind: CssTokenKind.OpenParen }
  | { readonly kind: CssTokenKind.CloseParen }
  | { readonly kind: CssTokenKind.OpenCurly }
  | { readonly kind: CssTokenKind.CloseCurly }
  | { readonly kind: CssTokenKind.Comment; readonly value: Bytes };

function parseCustomAtRulePrelude(
  name: Bytes,
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
  atRuleParser: Pinned<BundlerAtRuleParser>,
): AtRulePrelude {
  const result = failureOf(() => BundlerAtRuleParser.parsePrelude(atRuleParser, name, input, options), ThrownParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: AtRulePreludeKind.Custom, value: true };
  // do nothing
  const kind = result.error.kind;
  spareParseErrorParserError(result);
  if (!(kind.kind === ParserErrorKindTag.basic && kind.value.kind === BasicParseErrorKindTag.at_rule_invalid)) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.at_rule_prelude_invalid }));
  }
  options.warn(input.newError({ kind: BasicParseErrorKindTag.at_rule_invalid, value: name }));
  input.skipWhitespace();
  const tokens = pinned(TokenList.parse(input, options, 0));
  return { kind: AtRulePreludeKind.Unknown, name, tokens };
}

function parseCustomAtRuleWithoutBlock(
  prelude: true,
  start: ParserState,
  options: Pinned<ParserOptions>,
  atRuleParser: Pinned<BundlerAtRuleParser>,
  isNested: boolean,
): CssRule | null {
  "use inline";
  const v = BundlerAtRuleParser.ruleWithoutBlock(atRuleParser, true, start, options, isNested);
  if (v !== null) return { kind: CssRuleKind.Custom };
  return null;
}

function parseQualifiedRule2<P, U>(start: ParserState, input: Pinned<Parser>, parser: P, delimiters: Delimiters): U {
  let preludeResult: true | ThrownParseErrorParserError;
  try {
    input.parseUntilBeforeAParserVoid(delimiters, i => {
      QualifiedRuleParserParsePrelude(parser, i);
    });
    preludeResult = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    preludeResult = e;
  }
  input.expectCurlyBracketBlock();
  if (preludeResult instanceof ThrownParseErrorParserError) throw preludeResult;
  return parseNestedBlock<U>(input, input => QualifiedRuleParserParseBlock2<P, U>(parser, true, start, input));
}

function parseQualifiedRule_KeyframesListParser(
  start: ParserState,
  input: Pinned<Parser>,
  parser: Pinned<KeyframesListParser>,
  delimiters: Delimiters,
): Keyframe {
  const preludeResult = caught(
    (): Pinned<Vec<KeyframeSelector>> =>
      input.parseUntilBefore_2(delimiters, (i: Pinned<Parser>): Pinned<Vec<KeyframeSelector>> =>
        KeyframesListParser.parsePrelude(parser, i),
      ),
    ThrownParseErrorParserError,
  );
  input.expectCurlyBracketBlock();
  if (preludeResult instanceof ThrownParseErrorParserError) throw preludeResult;
  return parseNestedBlock2(input, (input: Pinned<Parser>): Pinned<Keyframe> =>
    KeyframesListParser.parseBlock(parser, preludeResult, start, input),
  );
}

function parseQualifiedRule3<
  P,
  PClass extends {
    qualifiedRuleParserParsePrelude(this_: P, input: Pinned<Parser>): GenericSelectorList;
    qualifiedRuleParserParseBlock(this_: P, selectors: Pinned<GenericSelectorList>, start: ParserState, input: Pinned<Parser>): void;
  },
>(start: ParserState, input: Pinned<Parser>, parser: P, delimiters: Delimiters, classOfP: PClass): void {
  const preludeResult = caught(
    (): Pinned<GenericSelectorList> =>
      input.parseUntilBefore_2(delimiters, (i): Pinned<GenericSelectorList> => classOfP.qualifiedRuleParserParsePrelude(parser, i)),
    ThrownParseErrorParserError,
  );
  input.expectCurlyBracketBlock();
  if (preludeResult instanceof ThrownParseErrorParserError) throw preludeResult;
  parseNestedBlock_UnitFn(input, (input2: Pinned<Parser>): void => {
    classOfP.qualifiedRuleParserParseBlock(parser, preludeResult, start, input2);
  });
}

function parseQualifiedRule<P>(start: ParserState, input: Pinned<Parser>, parser: P, delimiters: Delimiters): void {
  let preludeResult: true | ThrownParseErrorParserError;
  try {
    input.parseUntilBeforeAParserVoid(delimiters, i => {
      QualifiedRuleParserParsePrelude(parser, i);
    });
    preludeResult = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    preludeResult = e;
  }
  input.expectCurlyBracketBlock();
  if (preludeResult instanceof ThrownParseErrorParserError) throw preludeResult;
  parseNestedBlock_UnitFn(input, input2 => {
    QualifiedRuleParserParseBlock(parser, true, start, input2);
  });
}

function parseUntilBefore<U extends V, V = U | ThrownParseErrorParserError>(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parseFn: (a: true, b: Pinned<Parser>) => U,
): U {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  let result: V;
  try {
    result = parser.parseEntirely<U, V>(true, parseFn);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e as V;
  }
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    const v = result as V;
    if (v instanceof ThrownParseErrorParserError) throw v;
    return v as U;
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null as BlockType | null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result as U;
}

function parseUntilBefore2<T_ extends { moved(): T_ }>(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parseFn: (a: true, b: Pinned<Parser>) => T_,
): Inline<T_> {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  const result = caught(() => pinned(parser.parseEntirely_2(true, parseFn)), ThrownParseErrorParserError);
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    const t_ = result as T_ | ThrownParseErrorParserError;
    if (t_ instanceof ThrownParseErrorParserError) throw t_;
    return t_.moved();
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null as BlockType | null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result.moved();
}

function parseUntilBefore4<T_, C>(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: C,
  parseFn: (a: C, b: Pinned<Parser>) => T_,
): T_ {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  const result = caught(() => parser.parseEntirely_4<T_, C>(closure, parseFn), ThrownParseErrorParserError);
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result;
}

function parseUntilBefore_KeyframeMutKeyframesListParserAndU8sFn(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: [Pinned<KeyframesListParser>, Bytes],
  parseFn: (a: [Pinned<KeyframesListParser>, Bytes], b: Pinned<Parser>) => Pinned<Keyframe>,
): Keyframe {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  const result = caught((): Pinned<Keyframe> => parser.parseEntirely_5(closure, parseFn), ThrownParseErrorParserError);
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    const pinned = result as Pinned<Keyframe> | ThrownParseErrorParserError;
    if (pinned instanceof ThrownParseErrorParserError) throw pinned;
    return pinned.moved();
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null as BlockType | null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result.moved();
}

function parseUntilBefore3<C>(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: C,
  parseFn: (a: C, b: Pinned<Parser>) => void,
): void {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  const result = failureOf(() => parser.parseEntirely_3<C>(closure, parseFn), ThrownParseErrorParserError);
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return;
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
}

function parseUntilBefore_UnitUnitFn(
  parser: Pinned<Parser>,
  delimiters_: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parseFn: (a: true, b: Pinned<Parser>) => void,
): void {
  const delimiters = parser.stopBefore | delimiters_;
  // `atStartOf` carries into the inner parse and is cleared below, not restored.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = delimiters;
  const result = failureOf(() => parser.parseEntirelyAbTrueParserVoid(true, parseFn), ThrownParseErrorParserError);
  if (errorBehavior === ParseUntilErrorBehavior.Stop && result instanceof ThrownParseErrorParserError) {
    parser.stopBefore = savedStopBefore;
    // Explicitly clear `atStartOf` so the caller doesn't observe a
    // stale block-start left behind by the failing inner parse.
    parser.atStartOf = null as BlockType | null;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return;
  }
  const blockType = parser.atStartOf;
  parser.atStartOf = null;
  if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
  parser.stopBefore = savedStopBefore;
  skipUntilDelimiter(parser, delimiters);
  if (result instanceof ThrownParseErrorParserError) throw result;
}

function skipUntilDelimiter(parser: Pinned<Parser>, delimiters: Delimiters): void {
  "use noinline";
  for (;;) {
    if ((delimiters & delimitersFromByte(parser.input.tokenizer.nextByte())) !== 0) return;
    const token = parser.input.tokenizer.next();
    if (token !== null) {
      const blockType = blockTypeOpening(token);
      if (blockType !== null) consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
    } else {
      return;
    }
  }
}

function parseUntilAfter2<T_, C>(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: C,
  parsefn: (a: C, b: Pinned<Parser>) => T_,
): T_ {
  const result = caught(() => parseUntilBefore4<T_, C>(parser, delimiters, errorBehavior, closure, parsefn), ThrownParseErrorParserError);
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result;
}

function parseUntilAfter3<T_>(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parsefn: (a: true, b: Pinned<Parser>) => T_,
): T_ {
  const result = caught(() => parseUntilBefore<T_>(parser, delimiters, errorBehavior, true, parsefn), ThrownParseErrorParserError);
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result;
}

function parseUntilAfter_KeyframeMutKeyframesListParserAndU8sFn(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: [Pinned<KeyframesListParser>, Bytes],
  parsefn: (a: [Pinned<KeyframesListParser>, Bytes], b: Pinned<Parser>) => Pinned<Keyframe>,
): Keyframe {
  const result = caught(
    (): Pinned<Keyframe> => parseUntilBefore_KeyframeMutKeyframesListParserAndU8sFn(parser, delimiters, errorBehavior, closure, parsefn),
    ThrownParseErrorParserError,
  );
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    const pinned = result as Pinned<Keyframe> | ThrownParseErrorParserError;
    if (pinned instanceof ThrownParseErrorParserError) throw pinned;
    return pinned.moved();
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result.moved();
}

function parseUntilAfter_KeyframeUnitFn(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parsefn: (a: true, b: Pinned<Parser>) => Pinned<Keyframe>,
): Keyframe {
  const result = caught(() => pinned(parseUntilBefore2(parser, delimiters, errorBehavior, true, parsefn)), ThrownParseErrorParserError);
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    const pinned2 = result as Pinned<Keyframe> | ThrownParseErrorParserError;
    if (pinned2 instanceof ThrownParseErrorParserError) throw pinned2;
    return pinned2.moved();
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result.moved();
}

function parseUntilAfter<C>(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: C,
  parsefn: (a: C, b: Pinned<Parser>) => void,
): void {
  const result = failureOf(() => parseUntilBefore3(parser, delimiters, errorBehavior, closure, parsefn), ThrownParseErrorParserError);
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    if (result instanceof ThrownParseErrorParserError) throw result;
    return;
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
}

function parseUntilAfter_UnitUnitFn(
  parser: Pinned<Parser>,
  delimiters: Delimiters,
  errorBehavior: ParseUntilErrorBehavior,
  closure: true,
  parsefn: (a: true, b: Pinned<Parser>) => void,
): void {
  const result = failureOf(
    () => parseUntilBefore_UnitUnitFn(parser, delimiters, errorBehavior, true, parsefn),
    ThrownParseErrorParserError,
  );
  const isErr = result instanceof ThrownParseErrorParserError;
  if (errorBehavior === ParseUntilErrorBehavior.Stop && isErr) {
    if (result instanceof ThrownParseErrorParserError) throw result;
    return;
  }
  const nextByte = parser.input.tokenizer.nextByte();
  if (nextByte !== null && (parser.stopBefore & delimitersFromByte(nextByte)) === 0) {
    // We know this byte is ASCII.
    parser.input.tokenizer.advance(1);
    if (nextByte === ch("{")) consumeUntilEndOfBlock(BlockType.CurlyBracket, parser.input.tokenizer);
  }
  if (result instanceof ThrownParseErrorParserError) throw result;
}

const MAX_NESTING_DEPTH: u32 = 0x200;

/**
 * Records that the block whose content starts at `startPosition` failed to
 * parse and turned out to be unclosed: the end of input was reached without
 * ever finding its closing token. See `ParserInput.unclosedBlockAtEof`.
 */
function recordUnclosedBlockAtEof(parser: Pinned<Parser>, startPosition: usize): void {
  "use cold";
  const eofState = parser.input.tokenizer.state();
  if (parser.input.unclosedBlockAtEof === null) parser.input.unclosedBlockAtEof = new UnclosedBlockAtEof(startPosition, eofState);
  if (startPosition < parser.input.unclosedBlockAtEof.startPosition) {
    parser.input.unclosedBlockAtEof = parser.input.unclosedBlockAtEof.withStartPosition(startPosition);
  }
}

function parseNestedBlock<T_>(parser: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => T_): T_ {
  // Everything that does not depend on `T` lives in the two out-of-line
  // halves so the ~135 instantiations of this fn stay small.
  const state = nestedBlockEnter(parser);
  const result = caught(
    (): T_ => parser.parseEntirely<T_>(true, (given: true, p: Pinned<Parser>): T_ => parsefn(p)),
    ThrownParseErrorParserError,
  );
  nestedBlockExit(parser, state, result instanceof ThrownParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result;
}

function parseNestedBlock2<T_ extends { moved(): T_ }>(parser: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => T_): Inline<T_> {
  // Everything that does not depend on `T` lives in the two out-of-line
  // halves so the ~135 instantiations of this fn stay small.
  const state = nestedBlockEnter(parser);
  const result = caught(
    (): T_ => parser.parseEntirely_2(true, (given: true, p: Pinned<Parser>): T_ => parsefn(p)),
    ThrownParseErrorParserError,
  );
  nestedBlockExit(parser, state, result instanceof ThrownParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) throw result;
  return result.moved();
}

function parseNestedBlock_UnitFn(parser: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => void): void {
  // Everything that does not depend on `T` lives in the two out-of-line
  // halves so the ~135 instantiations of this fn stay small.
  const state = nestedBlockEnter(parser);
  let result: true | ThrownParseErrorParserError;
  try {
    parser.parseEntirelyAbTrueParserVoid(true, (given, p) => {
      parsefn(p);
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result = e;
  }
  nestedBlockExit(parser, state, result instanceof ThrownParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) throw result;
}

class NestedBlockState implements Value {
  constructor(
    readonly blockType: BlockType,
    readonly savedStopBefore: Delimiters,
    readonly startPosition: usize,
  ) {}
}

function nestedBlockEnter(parser: Pinned<Parser>): NestedBlockState {
  "use noinline";
  const blockType = parser.atStartOf;
  parser.atStartOf = null as BlockType | null;
  if (blockType === null) unreachable();
  const startPosition = parser.input.tokenizer.position;
  // If a block at or before this position already failed to parse and was
  // found to be unclosed at the end of input, this block lies inside that
  // truncated suffix and extends to the end of input as well. Re-parsing it
  // can only fail again, so skip straight to the end of input. Without this,
  // backtracking callers (e.g. `Calc.parse` followed by `V.parse`, or the
  // token-list color fallbacks) re-parse the unclosed suffix once per
  // alternative per nesting level, which is exponential in the nesting depth.
  const unclosed = parser.input.unclosedBlockAtEof;
  if (unclosed !== null) {
    if (startPosition >= unclosed.startPosition) {
      parser.input.tokenizer.reset(unclosed.eofState);
      throw thrownParseErrorParserError(parser.newError({ kind: BasicParseErrorKindTag.end_of_input }));
    }
  }
  parser.input.nestingDepth = (parser.input.nestingDepth + 1) >>> 0;
  const outOfStack = !isSafeToRecurse(parser.input.stackCheck);
  parser.input.outOfStack ||= outOfStack;
  if (outOfStack || parser.input.nestingDepth > MAX_NESTING_DEPTH) {
    parser.input.nestingDepth = (parser.input.nestingDepth - 1) >>> 0;
    const err = pinned(parser.newCustomError({ kind: ParserErrorTag.maximum_nesting_depth }));
    const foundClose = consumeUntilEndOfBlock(blockType, parser.input.tokenizer);
    if (!foundClose) recordUnclosedBlockAtEof(parser, startPosition);
    throw new ThrownParseErrorParserError(err);
  }
  let closingDelimiter: Delimiters;
  switch (blockType) {
    case BlockType.CurlyBracket:
      closingDelimiter = DELIMITERS_CLOSE_CURLY_BRACKET;
      break;
    case BlockType.SquareBracket:
      closingDelimiter = DELIMITERS_CLOSE_SQUARE_BRACKET;
      break;
    default:
      closingDelimiter = DELIMITERS_CLOSE_PARENTHESIS;
      break;
  }
  // Swap stop_before/at_start_of in place, as in parse_until_before.
  const savedStopBefore = parser.stopBefore;
  parser.stopBefore = closingDelimiter;
  parser.atStartOf = null;
  return new NestedBlockState(blockType, savedStopBefore, startPosition);
}

export const CSS_REF_TAG_CLASS: CssRefTag = 1;

export const CSS_REF_TAG_ID: CssRefTag = 2;

/** Whether to enable the [custom media](https://drafts.csswg.org/mediaqueries-5/#custom-mq) draft syntax. */
const PARSER_FLAGS_CUSTOM_MEDIA: ParserFlags = 2;

/** Whether to enable the non-standard >>> and /deep/ selector combinators used by Vue and Angular. */
export const PARSER_FLAGS_DEEP_SELECTOR_COMBINATOR: ParserFlags = 4;

/** For `Bun.color`: clips a relative color or `color-mix()` that a style sheet keeps as written. */
export const PARSER_OPTS_CLIP_COLORS: ParserOpts = 8;

const PARSER_OPTS_CSS_MODULES: ParserOpts = 1;

/** Inside `:global(...)` of a CSS module. */
export const PARSER_OPTS_GLOBAL_SCOPE: ParserOpts = 4;

/** Lengths and percentages have the range `[0,∞]`: a math function below zero means zero, a literal is invalid. */
const PARSER_OPTS_NON_NEGATIVE: ParserOpts = 16;

/** Makes `TokenList.parse` keep `url()` as a raw token instead of creating an import record. */
const PARSER_OPTS_RAW_URL_TOKENS: ParserOpts = 2;

function nestedBlockExit(parser: Pinned<Parser>, state: NestedBlockState, isErr: boolean): void {
  "use noinline";
  const blockType2 = parser.atStartOf;
  parser.atStartOf = null;
  if (blockType2 !== null) consumeUntilEndOfBlock(blockType2, parser.input.tokenizer);
  parser.stopBefore = state.savedStopBefore;
  const foundClose = consumeUntilEndOfBlock(state.blockType, parser.input.tokenizer);
  if (isErr && !foundClose) recordUnclosedBlockAtEof(parser, state.startPosition);
  parser.input.nestingDepth = (parser.input.nestingDepth - 1) >>> 0;
}

/**
 * Parse the prelude of a qualified rule. For style rules, this is a
 * Selector list. The given `input` is a "delimited" parser that ends
 * where the prelude should end (before the next `{`).
 *
 * The default implementation rejects all qualified rules.
 */
function QualifiedRuleParserParsePrelude<Self>(this_: Self, input: Pinned<Parser>): void {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.qualified_rule_invalid }));
}

/**
 * Parse the content of a `{ /* ... * / }` block for the body of the
 * qualified rule.
 *
 * The default implementation rejects all qualified rules.
 */
function QualifiedRuleParserParseBlock2<Self, U>(this_: Self, prelude: true, start: ParserState, input: Pinned<Parser>): U {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.qualified_rule_invalid }));
}

/**
 * Parse the content of a `{ /* ... * / }` block for the body of the
 * qualified rule.
 *
 * The default implementation rejects all qualified rules.
 */
function QualifiedRuleParserParseBlock<Self>(this_: Self, prelude: true, start: ParserState, input: Pinned<Parser>): void {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.qualified_rule_invalid }));
}

function AtRuleParserParsePrelude<Self>(this_: Self, name: Bytes, input: Pinned<Parser>): void {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_invalid, value: name }));
}

function ruleWithoutBlock<Self, U, V>(this_: Self, prelude: U, start: ParserState, input: Pinned<Parser>): V | null {
  return null;
}

function AtRuleParserParseBlock<Self, U>(this_: Self, prelude: true, start: ParserState, input: Pinned<Parser>): U {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_body_invalid }));
}

function AtRuleParserParseBlock2<Self>(this_: Self, prelude: true, start: ParserState, input: Pinned<Parser>): void {
  throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_body_invalid }));
}

/**
 * The at-rule hooks for both `StyleSheet.parse` (`trackLayersAndImports`
 * off: every hook is a no-op) and `parseBundler`, so the rule parsers are
 * instantiated once.
 */
class BundlerAtRuleParser implements Value {
  constructor(
    readonly trackLayersAndImports: boolean,
    readonly layerNames: Inline<Pinned<Records<LayerName>>>,
    /** `layerNames` as it was at the first `@import`. `null` until then. */
    public layersPreImport: Pinned<Records<LayerName>> | null,
    /**
     * Having _named_ layers nested inside of an _anonymous_ layer has no
     * effect. See: https://drafts.csswg.org/css-cascade-5/#example-787042b6
     */
    public anonLayerCount: u32,
    readonly enclosingLayer: Inline<Pinned<LayerName>>,
  ) {}

  static parsePrelude(this_: Pinned<BundlerAtRuleParser>, name: Bytes, input: Pinned<Parser>, given: Pinned<ParserOptions>): void {
    throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_invalid, value: name }));
  }

  static ruleWithoutBlock(
    this_: Pinned<BundlerAtRuleParser>,
    prelude: true,
    given: ParserState,
    given2: Pinned<ParserOptions>,
    given3: boolean,
  ): true | null {
    return null;
  }

  static onImportRule(
    this_: Pinned<BundlerAtRuleParser>,
    input: Pinned<Parser>,
    importRule: Pinned<ImportRule>,
    startPosition: usize,
    endPosition: usize,
  ): true | null {
    if (!this_.trackLayersAndImports) return true;
    if (this_.layersPreImport === null) this_.layersPreImport = pinned(this_.layerNames.taken());
    const kind = importRule.conditions.supports !== null ? ImportKind.AtConditional : ImportKind.At;
    let importRecordIdx: u32 | null;
    try {
      importRecordIdx = input.addImportRecord(importRule.url, startPosition, endPosition, kind);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      importRecordIdx = null;
    }
    if (importRecordIdx === null) return null;
    importRule.importRecordIdx = importRecordIdx;
    return true;
  }

  static onLayerRule(this_: Pinned<BundlerAtRuleParser>, layers: Pinned<Records<LayerName>>): void {
    if (!this_.trackLayersAndImports || this_.anonLayerCount > 0) return;
    vecEnsureUnusedCapacity(this_.layerNames, smallListLen(layers));
    for (const layer of smallListSlice<Records<LayerName>, LayerName>(layers)) {
      if (smallListLen(this_.enclosingLayer.v) > 0) {
        const cloned = pinned(new LayerName(smallListDefault<Bytes>()));
        // `SmallList` has no public `reserve`, so two `appendSlice`
        // calls each grow once.
        smallListAppendSlice(cloned.v, smallListSlice<Vec<Bytes>, Bytes>(this_.enclosingLayer.v));
        smallListAppendSlice(cloned.v, smallListSlice<Vec<Bytes>, Bytes>(layer.v));
        vecAppendAssumeCapacity(this_.layerNames, cloned);
      } else {
        vecAppendAssumeCapacity(this_.layerNames, pinned(layer.deepClone()));
      }
    }
  }

  static enclosingLayerLength(this_: Pinned<BundlerAtRuleParser>): u32 {
    return smallListLen(this_.enclosingLayer.v);
  }

  static pushToEnclosingLayer(this_: Pinned<BundlerAtRuleParser>, name: Pinned<LayerName>): void {
    "use inline";
    if (!this_.trackLayersAndImports) return;
    smallListAppendSlice(this_.enclosingLayer.v, smallListSlice<Vec<Bytes>, Bytes>(name.v));
  }

  static takeLayerNames(this_: Pinned<BundlerAtRuleParser>): Records<LayerName> {
    "use inline";
    return this_.layerNames.taken().moved();
  }

  static takeLayersPreImport(this_: Pinned<BundlerAtRuleParser>): Records<LayerName> {
    "use inline";
    const old = this_.layersPreImport;
    this_.layersPreImport = null;
    return (old ?? pinned(new Records<LayerName>())).moved();
  }

  static resetEnclosingLayer(this_: Pinned<BundlerAtRuleParser>, len: u32): void {
    smallListTruncate(this_.enclosingLayer.v, len);
  }

  static bumpAnonLayerCount(this_: Pinned<BundlerAtRuleParser>, amount: i32): void {
    "use inline";
    if (!this_.trackLayersAndImports) return;
    if (amount > 0) {
      this_.anonLayerCount = (this_.anonLayerCount + amount) >>> 0;
      return;
    }
    this_.anonLayerCount = (this_.anonLayerCount - Math.abs(amount)) >>> 0;
  }
}

const enum AtRulePreludeKind {
  FontFace,
  FontFeatureValues,
  FontPaletteValues,
  CounterStyle,
  Import,
  Namespace,
  Charset,
  CustomMedia,
  Property,
  Media,
  Supports,
  Viewport,
  Keyframes,
  Page,
  MozDocument,
  Layer,
  Container,
  StartingStyle,
  Nest,
  Scope,
  Unknown,
  Custom,
}
type AtRulePrelude =
  | { readonly kind: AtRulePreludeKind.FontFace }
  | { readonly kind: AtRulePreludeKind.FontFeatureValues }
  | { readonly kind: AtRulePreludeKind.FontPaletteValues; readonly value: Bytes }
  | { readonly kind: AtRulePreludeKind.CounterStyle; readonly value: Bytes }
  | {
      readonly kind: AtRulePreludeKind.Import;
      readonly url: Bytes;
      readonly media: Pinned<MediaList>;
      readonly supports: SupportsCondition | null;
      readonly layer: Pinned<LayerName> | null | undefined;
    }
  | { readonly kind: AtRulePreludeKind.Namespace; readonly prefix: Bytes | null; readonly url: Bytes }
  | { readonly kind: AtRulePreludeKind.Charset }
  | { readonly kind: AtRulePreludeKind.CustomMedia; readonly name: Bytes; readonly media: Pinned<MediaList> }
  | { readonly kind: AtRulePreludeKind.Property; readonly name: Bytes }
  | { readonly kind: AtRulePreludeKind.Media; readonly value: Pinned<MediaList> }
  | { readonly kind: AtRulePreludeKind.Supports; readonly value: SupportsCondition }
  | { readonly kind: AtRulePreludeKind.Viewport; readonly value: VendorPrefix }
  | { readonly kind: AtRulePreludeKind.Keyframes; readonly name: KeyframesName; readonly prefix: VendorPrefix }
  | { readonly kind: AtRulePreludeKind.Page; readonly value: Pinned<Records<PageSelector>> }
  | { readonly kind: AtRulePreludeKind.MozDocument }
  | { readonly kind: AtRulePreludeKind.Layer; readonly value: Pinned<Records<LayerName>> }
  | { readonly kind: AtRulePreludeKind.Container; readonly name: ContainerName | null; readonly condition: ContainerCondition | null }
  | { readonly kind: AtRulePreludeKind.StartingStyle }
  | { readonly kind: AtRulePreludeKind.Nest; readonly value: Pinned<GenericSelectorList> }
  | {
      readonly kind: AtRulePreludeKind.Scope;
      readonly scopeStart: Pinned<GenericSelectorList> | null;
      readonly scopeEnd: Pinned<GenericSelectorList> | null;
    }
  | { readonly kind: AtRulePreludeKind.Unknown; readonly name: Bytes; readonly tokens: Pinned<TokenList> }
  | { readonly kind: AtRulePreludeKind.Custom; readonly value: true };

function atRulePreludeAllowedInStyleRule(self: AtRulePrelude): boolean {
  switch (self.kind) {
    case AtRulePreludeKind.Media:
    case AtRulePreludeKind.Supports:
    case AtRulePreludeKind.Container:
    case AtRulePreludeKind.MozDocument:
    case AtRulePreludeKind.Layer:
    case AtRulePreludeKind.StartingStyle:
    case AtRulePreludeKind.Scope:
    case AtRulePreludeKind.Nest:
    case AtRulePreludeKind.Unknown:
    case AtRulePreludeKind.Custom:
      return true;
    default:
      return false;
  }
}

const enum TopLevelState {
  Start = 1,
  Layers,
  Imports,
  Namespaces,
  Body,
}

class TopLevelRuleParser implements Value {
  constructor(
    public options: Pinned<ParserOptions>,
    public state: TopLevelState,
    readonly atRuleParser: Pinned<BundlerAtRuleParser>,
    readonly rules: Pinned<CssRuleList>,
    readonly composes: Pinned<ArrayHashMap<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>>,
    readonly localProperties: Pinned<ArrayHashMap<AstRef, Pinned<PropertyUsage>, AutoContext, Records<PropertyUsage>>>,
  ) {}

  static new(
    options: Pinned<ParserOptions>,
    atRuleParser: Pinned<BundlerAtRuleParser>,
    rules: Pinned<CssRuleList>,
    composes: Pinned<ArrayHashMap<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>>,
    localProperties: Pinned<ArrayHashMap<AstRef, Pinned<PropertyUsage>, AutoContext, Records<PropertyUsage>>>,
  ): TopLevelRuleParser {
    "use inline";
    return new TopLevelRuleParser(options, TopLevelState.Start, atRuleParser, rules, composes, localProperties);
  }

  nested(this: Pinned<TopLevelRuleParser>): NestedRuleParser {
    "use inline";
    return new NestedRuleParser(
      this.options,
      this.atRuleParser,
      /* declarations */ new Vec<PropertyTableProperty>(),
      /* importantDeclarations */ new Vec<PropertyTableProperty>(),
      this.rules,
      /* isInStyleRule */ false,
      /* isInScopeRule */ false,
      /* allowDeclarations */ false,
      { kind: ComposesStateKind.DisallowEntirely },
      this.composes,
      this.localProperties,
    );
  }

  static atRuleParserParsePrelude(this_: Pinned<TopLevelRuleParser>, name: Bytes, input: Pinned<Parser>): AtRulePrelude {
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("import"))) {
      // Case-insensitive dispatch on at-rule name.
      if (this_.state > 3 + 0) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.unexpected_import_rule }));
      const urlStr = input.expectUrlOrString();
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid(p => {
          p.expectIdentMatching(letters("layer"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        result = e;
      }
      let layer: Pinned<LayerName> | null | undefined;
      if (!(result instanceof ThrownParseErrorParserError)) {
        layer = null;
      } else {
        let result: true | ThrownParseErrorParserError;
        try {
          input.tryParseAParserVoid((p): void => {
            p.expectFunctionMatching(letters("layer"));
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          layer = input.parseNestedBlock_2((a: Pinned<Parser>): Pinned<LayerName> => {
            return LayerName.parse(a);
          });
        } else {
          layer = undefined;
        }
      }
      let result2: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid((p: Pinned<Parser>): void => {
          p.expectFunctionMatching(letters("supports"));
        });
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result2 = e;
      }
      const supports = !(result2 instanceof ThrownParseErrorParserError)
        ? input.parseNestedBlock((p: Pinned<Parser>): SupportsCondition => {
            const result = caught(
              (): SupportsCondition => p.tryParse<SupportsCondition>(supportsConditionParse),
              ThrownParseErrorParserError,
            );
            if (result instanceof ThrownParseErrorParserError) return supportsConditionParseDeclaration(p);
            if (result instanceof ThrownParseErrorParserError) throw result;
            return result;
          })
        : null;
      // Another tool's syntax, such as Tailwind's `source()`: its plugin did not run.
      const state = input.state();
      const location = input.currentSourceLocation();
      const result3 = caught((): Token => input.next(), ThrownParseErrorParserError);
      if (!(result3 instanceof ThrownParseErrorParserError) && result3.kind === CssTokenKind.Function) {
        const token = result3 as Token;
        throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
      }
      input.reset(state);
      const media = pinned(parseMediaList(input, this_.options));
      return { kind: AtRulePreludeKind.Import, url: urlStr, media, supports, layer };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("namespace"))) {
      if (this_.state > 4 + 0) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.unexpected_namespace_rule }));
      let prefix: Bytes | null;
      try {
        prefix = input.tryParse<Bytes>((p: Pinned<Parser>): Bytes => p.expectIdent());
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        prefix = null;
      }
      const namespace = input.expectUrlOrString();
      return { kind: AtRulePreludeKind.Namespace, prefix, url: namespace };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("charset"))) {
      // @charset is removed by rust-cssparser if it's the first rule in
      // the stylesheet. Anything left is technically invalid, however,
      // users often concatenate CSS files together, so we are more
      // lenient and simply ignore @charset rules in the middle of a file.
      input.expectString();
      return { kind: AtRulePreludeKind.Charset };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("custom-media"))) {
      const customMediaName = dashedIdentParse(input);
      const media = pinned(parseMediaList(input, this_.options));
      return { kind: AtRulePreludeKind.CustomMedia, name: customMediaName, media };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("property"))) {
      const propertyName = dashedIdentParse(input);
      return { kind: AtRulePreludeKind.Property, name: propertyName };
    }
    const nestedRuleParser = pinned(this_.nested());
    return NestedRuleParser.atRuleParserParsePrelude(nestedRuleParser, name, input);
  }

  static atRuleParserParseBlock(
    this_: Pinned<TopLevelRuleParser>,
    prelude: AtRulePrelude,
    start: ParserState,
    input: Pinned<Parser>,
  ): void {
    this_.state = TopLevelState.Body;
    const nestedParser = pinned(this_.nested());
    NestedRuleParser.atRuleParserParseBlock(nestedParser, prelude, start, input);
  }

  static ruleWithoutBlock(
    this_: Pinned<TopLevelRuleParser>,
    prelude: AtRulePrelude,
    start: ParserState,
    input: Pinned<Parser>,
  ): true | null {
    const loc_ = start.sourceLocation();
    const loc = new CssLocation(this_.options.sourceIndex, loc_.line, loc_.column);
    switch (prelude.kind) {
      case AtRulePreludeKind.Import: {
        const { url, media, supports, layer } = prelude;
        this_.state = TopLevelState.Imports;
        const importRule = pinned(
          new ImportRule(url, new ImportConditions(layer !== undefined ? new Layer(layer) : null, supports, media.moved()), 0xffffffff),
        );
        if (BundlerAtRuleParser.onImportRule(this_.atRuleParser, input, importRule, start.position, start.position + 1) === null)
          return null;
        this_.rules.v.push({ kind: CssRuleKind.Import, value: importRule });
        return true;
      }
      case AtRulePreludeKind.Namespace: {
        const { prefix, url } = prelude;
        this_.state = TopLevelState.Namespaces;
        this_.rules.v.push({ kind: CssRuleKind.Namespace, value: new NamespaceRule(prefix !== null ? prefix : null, url) });
        return true;
      }
      case AtRulePreludeKind.CustomMedia: {
        const { name, media: query } = prelude;
        this_.state = TopLevelState.Body;
        this_.rules.v.push({ kind: CssRuleKind.CustomMedia, value: new CustomMediaRule(name, query.moved()) });
        return true;
      }
      case AtRulePreludeKind.Layer: {
        if (this_.state <= 2 + 0) this_.state = TopLevelState.Layers;
        else this_.state = TopLevelState.Body;
        const nestedParser = pinned(this_.nested());
        return NestedRuleParser.ruleWithoutBlock(nestedParser, prelude, start, input);
      }
      case AtRulePreludeKind.Charset:
        return true;
      case AtRulePreludeKind.Unknown: {
        const { name, tokens: prelude2 } = prelude;
        this_.rules.v.push({ kind: CssRuleKind.Unknown, value: new UnknownAtRule(name, prelude2.moved(), /* block */ null, loc) });
        return true;
      }
      case AtRulePreludeKind.Custom: {
        this_.state = TopLevelState.Body;
        const nestedParser = pinned(this_.nested());
        return NestedRuleParser.ruleWithoutBlock(nestedParser, prelude, start, input);
      }
      default:
        return null;
    }
  }

  static qualifiedRuleParserParsePrelude(this_: Pinned<TopLevelRuleParser>, input: Pinned<Parser>): GenericSelectorList {
    this_.state = TopLevelState.Body;
    const nestedParser = pinned(this_.nested());
    return NestedRuleParser.qualifiedRuleParserParsePrelude(nestedParser, input);
  }

  static qualifiedRuleParserParseBlock(
    this_: Pinned<TopLevelRuleParser>,
    prelude: Pinned<GenericSelectorList>,
    start: ParserState,
    input: Pinned<Parser>,
  ): void {
    const nestedParser = pinned(this_.nested());
    NestedRuleParser.qualifiedRuleParserParseBlock(nestedParser, prelude, start, input);
  }
}

/** Whether the declarations of one block may use `composes`. */
export const enum ComposesStateKind {
  /** The block belongs to a rule whose selector is the single class `class`. */
  Allow,
  DisallowNested,
  DisallowNotSingleClass,
  DisallowEntirely,
}
export type ComposesState =
  | { readonly kind: ComposesStateKind.Allow; readonly loc: SourceLocation; readonly class_: AstRef }
  | { readonly kind: ComposesStateKind.DisallowNested; readonly value: SourceLocation }
  | { readonly kind: ComposesStateKind.DisallowNotSingleClass; readonly value: SourceLocation }
  | { readonly kind: ComposesStateKind.DisallowEntirely };

/** The state of a block nested in a block with this state. */
function composesStateNested(self: ComposesState): ComposesState {
  "use inline";
  if (self.kind === ComposesStateKind.Allow) return { kind: ComposesStateKind.DisallowNested, value: self.loc };
  return self;
}

/** Unit `ComposesCtx` for callers that don't track `composes:`. */
export class NoComposesCtx implements Value {
  unused: u8 = 0;

  composesState(this: Pinned<NoComposesCtx>): ComposesState {
    return { kind: ComposesStateKind.DisallowEntirely };
  }
}

class NestedRuleParser implements Value {
  constructor(
    readonly options: Pinned<ParserOptions>,
    readonly atRuleParser: Pinned<BundlerAtRuleParser>,
    readonly declarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
    readonly importantDeclarations: Inline<Pinned<Vec<PropertyTableProperty>>>,
    readonly rules: Pinned<CssRuleList>,
    readonly isInStyleRule: boolean,
    /** In an `@scope` with no style rule in between. */
    public isInScopeRule: boolean,
    readonly allowDeclarations: boolean,
    readonly composesState: ComposesState,
    readonly composes: Pinned<ArrayHashMap<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>>,
    readonly localProperties: Pinned<ArrayHashMap<AstRef, Pinned<PropertyUsage>, AutoContext, Records<PropertyUsage>>>,
  ) {}

  static parseDeclarations(self: Pinned<NestedRuleParser>): boolean {
    return self.allowDeclarations;
  }

  getLoc(this: Pinned<NestedRuleParser>, start: ParserState): CssLocation {
    "use inline";
    const loc = start.sourceLocation();
    return new CssLocation(this.options.sourceIndex, loc.line, loc.column);
  }

  /** How a style rule selector or a `<scope-start>` written here relates to `&`. */
  nestingRequirement(this: Pinned<NestedRuleParser>): NestingRequirement {
    "use inline";
    if (this.isInScopeRule) return NestingRequirement.Scoped;
    if (this.isInStyleRule) return NestingRequirement.Implicit;
    return NestingRequirement.None;
  }

  parseNested(
    this: Pinned<NestedRuleParser>,
    input: Pinned<Parser>,
    isStyleRule: boolean,
    composesState: ComposesState,
  ): [Pinned<DeclarationBlock>, Pinned<CssRuleList>] {
    // TODO: think about memory management in error cases
    const rules = pinned(CssRuleList.default());
    const nestedParser = pinned(
      new NestedRuleParser(
        this.options,
        this.atRuleParser,
        /* declarations */ new Vec<PropertyTableProperty>(),
        /* importantDeclarations */ new Vec<PropertyTableProperty>(),
        rules,
        this.isInStyleRule || isStyleRule,
        this.isInScopeRule && !isStyleRule,
        this.allowDeclarations || this.isInStyleRule || this.isInScopeRule || isStyleRule,
        composesState,
        this.composes,
        this.localProperties,
      ),
    );
    // Spell out the impl with a fresh lifetime so `nestedParser` isn't
    // forced to borrow `rules` for `'a`.
    const parseDeclarations = nestedParser.allowDeclarations;
    // TODO: think about memory management
    const errors = pinned(new Records<ParseError>());
    const iter = pinned(RuleBodyParser.new(input, nestedParser));
    for (
      let result: true | ThrownParseErrorParserError | null = iter.nextNestedRuleParser();
      result !== null;
      result = iter.nextNestedRuleParser()
    ) {
      if (result instanceof ThrownParseErrorParserError) {
        const e = result.error;
        if (parseDeclarations) {
          iter.parser.declarations.length = 0;
          iter.parser.importantDeclarations.length = 0;
          errors.push(e);
        } else {
          if (iter.parser.options.errorRecovery) {
            iter.parser.options.warn(e);
            continue;
          }
          throw new ThrownParseErrorParserError(e);
        }
      }
    }
    if (parseDeclarations) {
      if (errors.length !== 0) {
        if (this.options.errorRecovery) {
          for (const error of errors.all()) this.options.warn(error);
        } else {
          throw thrownParseErrorParserError(errors.remove(0));
        }
      }
    }
    return [new DeclarationBlock(nestedParser.importantDeclarations.moved(), nestedParser.declarations.moved()), rules];
  }

  parseStyleBlock(this: Pinned<NestedRuleParser>, input: Pinned<Parser>): CssRuleList {
    const srcloc = input.currentSourceLocation();
    const loc = new CssLocation(this.options.sourceIndex, srcloc.line, srcloc.column);
    // Declarations can be immediately within @media and @supports blocks
    // that are nested within a parent style rule. These act the same way
    // as the declarations written after a nested rule: a nested declarations rule.
    const [declarations, rules]: [Pinned<DeclarationBlock>, Pinned<CssRuleList>] = this.parseNested(
      input,
      false,
      composesStateNested(this.composesState),
    );
    if (declarations.len() > 0) {
      rules.v.insert(0, { kind: CssRuleKind.NestedDeclarations, value: new NestedDeclarationsRule(declarations.moved(), loc) });
    }
    return rules.moved();
  }

  static atRuleParserParsePrelude(this_: Pinned<NestedRuleParser>, name: Bytes, input: Pinned<Parser>): AtRulePrelude {
    let result: AtRulePrelude;
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("media"))) {
      result = { kind: AtRulePreludeKind.Media, value: parseMediaList(input, this_.options) };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("supports"))) {
      result = { kind: AtRulePreludeKind.Supports, value: supportsConditionParse(input) };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-face"))) {
      result = { kind: AtRulePreludeKind.FontFace };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-palette-values"))) {
      result = { kind: AtRulePreludeKind.FontPaletteValues, value: dashedIdentParse(input) };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("counter-style"))) {
      result = { kind: AtRulePreludeKind.CounterStyle, value: customIdentParse(input) };
    } else if (
      eqlCaseInsensitiveAsciiCheckLength(name, letters("viewport")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-viewport"))
    ) {
      const prefix = vendorPrefixStripFrom(name)[0];
      result = { kind: AtRulePreludeKind.Viewport, value: prefix };
    } else if (
      eqlCaseInsensitiveAsciiCheckLength(name, letters("keyframes")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("-webkit-keyframes")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-keyframes")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("-o-keyframes")) ||
      eqlCaseInsensitiveAsciiCheckLength(name, letters("-ms-keyframes"))
    ) {
      const prefix = vendorPrefixStripFrom(name)[0];
      input.skipWhitespace();
      const position = input.input.tokenizer.position;
      const keyframesName = input.tryParse<KeyframesName>(keyframesNameParse);
      if (parserOptsCssModules(input.flags) && keyframesName.kind === KeyframesNameKind.Ident) {
        const ident = keyframesName.value;
        // The symbol exports the name. The printer hashes it as the linker does.
        input.addSymbolForName(ident, 0, position);
      }
      result = { kind: AtRulePreludeKind.Keyframes, name: keyframesName, prefix };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("page"))) {
      // EOF inside `PageSelector.parse`
      // (e.g. `@page foo` with nothing after) propagates here and is
      // swallowed by `tryParse`, yielding an empty list.
      let selectors: Pinned<Records<PageSelector>>;
      try {
        selectors = input.tryParse_2((input2: Pinned<Parser>): Pinned<Records<PageSelector>> =>
          input2.parseCommaSeparated_2((a: Pinned<Parser>): Pinned<PageSelector> => {
            return PageSelector.parse(a);
          }),
        );
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        selectors = new Records<PageSelector>();
      }
      result = { kind: AtRulePreludeKind.Page, value: selectors };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("-moz-document"))) {
      // Firefox only supports the url-prefix() function with no
      // arguments as a legacy CSS hack.
      input.expectFunctionMatching(letters("url-prefix"));
      input.parseNestedBlockAParserVoid((input2: Pinned<Parser>): void => {
        // Firefox also allows an empty string as an argument...
        let result: true | ThrownParseErrorParserError;
        try {
          input2.tryParseAParserVoid((input22: Pinned<Parser>): void => {
            const s = input22.expectString();
            if (s.length !== 0) throw thrownParseErrorParserError(input22.newCustomError({ kind: ParserErrorTag.invalid_value }));
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          result = e;
        }
        input2.expectExhausted();
      });
      result = { kind: AtRulePreludeKind.MozDocument };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("layer"))) {
      let layerNames: Pinned<Records<LayerName>> | ThrownParseErrorParserError;
      try {
        layerNames = input.parseCommaSeparated_2((a: Pinned<Parser>): Pinned<LayerName> => {
          return LayerName.parse(a);
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        layerNames = e;
      }
      let names: Pinned<Records<LayerName>>;
      if (!(layerNames instanceof ThrownParseErrorParserError)) {
        names = smallListFromList<Records<LayerName>>(layerNames);
      } else {
        const e = layerNames.error;
        const kind = e.kind;
        if (kind.kind === ParserErrorKindTag.basic && kind.value.kind === BasicParseErrorKindTag.end_of_input) {
          names = new Records<LayerName>(64);
        } else {
          throw new ThrownParseErrorParserError(e);
        }
      }
      result = { kind: AtRulePreludeKind.Layer, value: names };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("container"))) {
      let containerName: ContainerName | null;
      try {
        containerName = input.tryParse<ContainerName>(containerNameParse);
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        containerName = null;
      }
      // `@container sidebar {}`: the query is optional after a name.
      const condition = containerName !== null && input.isExhausted() ? null : containerConditionParse(input);
      result = { kind: AtRulePreludeKind.Container, name: containerName, condition };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("starting-style"))) {
      result = { kind: AtRulePreludeKind.StartingStyle };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("scope"))) {
      const selectorParser = pinned(new SelectorParser(true, this_.options));
      let result2: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid((p: Pinned<Parser>): void => {
          p.expectParenthesisBlock();
        });
        result2 = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        result2 = e;
      }
      const scopeStart: Pinned<GenericSelectorList> | null = !(result2 instanceof ThrownParseErrorParserError)
        ? input.parseNestedBlock_2((input: Pinned<Parser>): Pinned<GenericSelectorList> =>
            GenericSelectorList.parseRelative(selectorParser, input, ParseErrorRecovery.IgnoreInvalidSelector, this_.nestingRequirement()),
          )
        : null;
      let result4: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid((p: Pinned<Parser>): void => {
          p.expectIdentMatching(letters("to"));
        });
        result4 = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result4 = e;
      }
      let scopeEnd: Pinned<GenericSelectorList> | null;
      if (!(result4 instanceof ThrownParseErrorParserError)) {
        input.expectParenthesisBlock();
        scopeEnd = input.parseNestedBlock_2((input: Pinned<Parser>): Pinned<GenericSelectorList> =>
          GenericSelectorList.parseRelative(selectorParser, input, ParseErrorRecovery.IgnoreInvalidSelector, NestingRequirement.None),
        );
      } else {
        scopeEnd = null;
      }
      result = { kind: AtRulePreludeKind.Scope, scopeStart, scopeEnd };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("nest")) && this_.isInStyleRule) {
      this_.options.warn(input.newCustomError({ kind: ParserErrorTag.deprecated_nest_rule }));
      const selectorParser = pinned(new SelectorParser(true, this_.options));
      const selectors = pinned(
        GenericSelectorList.parse(selectorParser, input, ParseErrorRecovery.DiscardList, NestingRequirement.Contained),
      );
      result = { kind: AtRulePreludeKind.Nest, value: selectors };
    } else {
      result = parseCustomAtRulePrelude(name, input, this_.options, this_.atRuleParser);
    }
    if (this_.isInStyleRule && !atRulePreludeAllowedInStyleRule(result)) {
      throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_invalid, value: name }));
    }
    return result;
  }

  static atRuleParserParseBlock(this_: Pinned<NestedRuleParser>, prelude: AtRulePrelude, start: ParserState, input: Pinned<Parser>): void {
    const loc = this_.getLoc(start);
    switch (prelude.kind) {
      case AtRulePreludeKind.FontFace: {
        const declParser = pinned(new FontFaceDeclarationParser());
        const parser = pinned(RuleBodyParser.new(input, declParser));
        // todo_stuff.think_mem_mgmt
        const properties = pinned(new Vec<FontFaceProperty>());
        for (;;) {
          const result = parser.next<typeof FontFaceDeclarationParser, FontFaceProperty>(FontFaceDeclarationParser);
          if (result === null) break;
          if (!(result instanceof ThrownParseErrorParserError)) properties.push(result);
        }
        this_.rules.v.push({ kind: CssRuleKind.FontFace, value: new FontFaceRule(properties) });
        return;
      }
      case AtRulePreludeKind.FontPaletteValues: {
        const name = prelude.value;
        const rule = FontPaletteValuesRule.parse(name, input, loc);
        this_.rules.v.push({ kind: CssRuleKind.FontPaletteValues, value: rule });
        return;
      }
      case AtRulePreludeKind.CounterStyle: {
        const name = prelude.value;
        this_.rules.v.push({
          kind: CssRuleKind.CounterStyle,
          value: new CounterStyleRule(name, DeclarationBlock.parse(input, this_.options)),
        });
        return;
      }
      case AtRulePreludeKind.Media: {
        const query = prelude.value;
        const rules = pinned(this_.parseStyleBlock(input));
        this_.rules.v.push({ kind: CssRuleKind.Media, value: new MediaRule(query.moved(), rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Supports: {
        const condition = prelude.value;
        const rules = pinned(this_.parseStyleBlock(input));
        this_.rules.v.push({ kind: CssRuleKind.Supports, value: new SupportsRule(condition, rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Container: {
        const { name, condition } = prelude;
        const rules = pinned(this_.parseStyleBlock(input));
        this_.rules.v.push({ kind: CssRuleKind.Container, value: new ContainerRule(name, condition, rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Scope: {
        const { scopeStart, scopeEnd } = prelude;
        const wasInScopeRule = this_.isInScopeRule;
        this_.isInScopeRule = true;
        const rules = caught((): Pinned<CssRuleList> => this_.parseStyleBlock(input), ThrownParseErrorParserError);
        this_.isInScopeRule = wasInScopeRule;
        if (rules instanceof ThrownParseErrorParserError) throw rules;
        this_.rules.v.push({ kind: CssRuleKind.Scope, value: new ScopeRule(scopeStart, scopeEnd, rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Viewport: {
        const vendorPrefix = prelude.value;
        this_.rules.v.push({
          kind: CssRuleKind.Viewport,
          value: new ViewportRule(vendorPrefix, DeclarationBlock.parse(input, this_.options)),
        });
        return;
      }
      case AtRulePreludeKind.Keyframes: {
        const { name, prefix } = prelude;
        const parser = pinned(new KeyframesListParser());
        const iter = pinned(RuleBodyParser.new(input, parser));
        // todo_stuff.think_mem_mgmt
        const keyframes = pinned(new Records<Keyframe>());
        for (let result = iter.nextKeyframesListParser(); result !== null; result = iter.nextKeyframesListParser()) {
          if (!(result instanceof ThrownParseErrorParserError)) keyframes.push(result);
        }
        this_.rules.v.push({ kind: CssRuleKind.Keyframes, value: new KeyframesRule(name, keyframes.moved(), prefix) });
        return;
      }
      case AtRulePreludeKind.Page: {
        const selectors = prelude.value;
        const rule = PageRule.parse(selectors, input, loc, this_.options);
        this_.rules.v.push({ kind: CssRuleKind.Page, value: rule });
        return;
      }
      case AtRulePreludeKind.MozDocument: {
        const rules = pinned(this_.parseStyleBlock(input));
        this_.rules.v.push({ kind: CssRuleKind.MozDocument, value: new MozDocumentRule(rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Layer: {
        const layer = prelude.value;
        // Clone slot 0 for the rule's `name` (leaving the list
        // intact so the `onLayerRule` hook still observes the
        // 1-element list), fire `onLayerRule`, then
        // drain the original into `pushToEnclosingLayer`.
        let name: Pinned<LayerName> | null;
        if (smallListLen(layer) === 0) {
          name = null;
        } else if (smallListLen(layer) === 1) {
          // `LayerName` has no `Clone` impl yet; `deepClone` is the
          // arena-threaded shallow copy (segments are arena-borrowed
          // `&[u8]`).
          name = smallListAt<Pinned<LayerName>, Records<LayerName>>(layer, 0).deepClone();
        } else {
          throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.at_rule_body_invalid }));
        }
        BundlerAtRuleParser.onLayerRule(this_.atRuleParser, layer);
        const oldLen = BundlerAtRuleParser.enclosingLayerLength(this_.atRuleParser);
        if (name !== null) {
          // Drain the sole element by value — avoids a second clone.
          BundlerAtRuleParser.pushToEnclosingLayer(this_.atRuleParser, smallListSwapRemove(layer, 0));
        } else {
          BundlerAtRuleParser.bumpAnonLayerCount(this_.atRuleParser, 1);
        }
        const rules = pinned(this_.parseStyleBlock(input));
        if (name === null) BundlerAtRuleParser.bumpAnonLayerCount(this_.atRuleParser, -1);
        BundlerAtRuleParser.resetEnclosingLayer(this_.atRuleParser, oldLen);
        this_.rules.v.push({ kind: CssRuleKind.LayerBlock, value: new LayerBlockRule(name, rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Property: {
        const rule = pinned(PropertyRule.parse(prelude.name, input, loc));
        this_.rules.v.push({ kind: CssRuleKind.Property, value: rule });
        // These rules don't have blocks
        return;
      }
      case AtRulePreludeKind.Import:
      case AtRulePreludeKind.Namespace:
      case AtRulePreludeKind.CustomMedia:
      case AtRulePreludeKind.Charset:
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.OpenCurly }));
      case AtRulePreludeKind.StartingStyle: {
        const rules = pinned(this_.parseStyleBlock(input));
        this_.rules.v.push({ kind: CssRuleKind.StartingStyle, value: new StartingStyleRule(rules.moved()) });
        return;
      }
      case AtRulePreludeKind.Nest: {
        const selectors = prelude.value;
        const [declarations, rules]: [Pinned<DeclarationBlock>, Pinned<CssRuleList>] = this_.parseNested(
          input,
          true,
          composesStateNested(this_.composesState),
        );
        // The minifier leaves an `@nest` body as written, so it stays one block.
        const list = rules.v;
        let kept = 0;
        for (let i = 0; i < list.length; i++) {
          const item = list.room[i];
          if (item.kind !== CssRuleKind.NestedDeclarations) {
            swap(list.room, kept++, i);
          } else {
            const run = item.value;
            declarations.append(run.declarations);
          }
        }
        list.length = kept;
        this_.rules.v.push({
          kind: CssRuleKind.Nesting,
          value: new NestingRule(
            new StyleRule(selectors.moved(), /* vendorPrefix */ eInternalBitFlagsDefault(), declarations.moved(), rules.moved(), loc),
          ),
        });
        return;
      }
      case AtRulePreludeKind.FontFeatureValues:
        unreachable();
      case AtRulePreludeKind.Unknown: {
        const { name, tokens } = prelude;
        this_.rules.v.push({
          kind: CssRuleKind.Unknown,
          value: new UnknownAtRule(name, /* prelude */ tokens.moved(), /* block */ TokenList.parse(input, this_.options, 0), loc),
        });
        return;
      }
      case AtRulePreludeKind.Custom:
        this_.rules.v.push({ kind: CssRuleKind.Custom });
        return;
    }
    unreachable();
  }

  static ruleWithoutBlock(this_: Pinned<NestedRuleParser>, prelude: AtRulePrelude, start: ParserState, input: Pinned<Parser>): true | null {
    const loc = this_.getLoc(start);
    switch (prelude.kind) {
      case AtRulePreludeKind.Layer: {
        const layer = prelude.value;
        if (this_.isInStyleRule || smallListLen(layer) === 0) return null;
        BundlerAtRuleParser.onLayerRule(this_.atRuleParser, layer);
        this_.rules.v.push({ kind: CssRuleKind.LayerStatement, value: new LayerStatementRule(layer.moved()) });
        return true;
      }
      case AtRulePreludeKind.Unknown: {
        const { name, tokens } = prelude;
        this_.rules.v.push({
          kind: CssRuleKind.Unknown,
          value: new UnknownAtRule(name, /* prelude */ tokens.moved(), /* block */ null, loc),
        });
        return true;
      }
      case AtRulePreludeKind.Custom: {
        const rule = parseCustomAtRuleWithoutBlock(true, start, this_.options, this_.atRuleParser, this_.isInStyleRule);
        if (rule === null) return null;
        this_.rules.v.push(rule);
        return true;
      }
      default:
        return null;
    }
  }

  static qualifiedRuleParserParsePrelude(this_: Pinned<NestedRuleParser>, input: Pinned<Parser>): GenericSelectorList {
    const selectorParser = pinned(new SelectorParser(true, this_.options));
    if (this_.isInStyleRule || this_.isInScopeRule)
      return GenericSelectorList.parseRelative(selectorParser, input, ParseErrorRecovery.DiscardList, this_.nestingRequirement());
    return GenericSelectorList.parse(selectorParser, input, ParseErrorRecovery.DiscardList, NestingRequirement.None);
  }

  static qualifiedRuleParserParseBlock(
    this_: Pinned<NestedRuleParser>,
    selectors: Pinned<GenericSelectorList>,
    start: ParserState,
    input: Pinned<Parser>,
  ): void {
    const loc = this_.getLoc(start);
    const composesLoc = new SourceLocation(loc.line, loc.column);
    let composesState: ComposesState;
    if (!parserOptsCssModules(input.flags)) {
      composesState = { kind: ComposesStateKind.DisallowEntirely };
    } else if (this_.isInStyleRule) {
      composesState = { kind: ComposesStateKind.DisallowNested, value: composesLoc };
    } else {
      done3: {
        const genericSelectors = smallListSlice<Vec<Pinned<GenericSelector>>, Pinned<GenericSelector>>(selectors.v);
        if (genericSelectors.length === 1) {
          const selector = genericSelectors[0];
          if (selector.components.length === 1) {
            const component = selector.components.room[0];
            const identOrRef = genericComponentAsClass(component);
            const class_ = identOrRef !== null ? identOrRefAsRef(identOrRef) : null;
            if (class_ !== null) {
              composesState = { kind: ComposesStateKind.Allow, loc: composesLoc, class_ };
              break done3;
            }
          }
        }
        composesState = { kind: ComposesStateKind.DisallowNotSingleClass, value: composesLoc };
      }
    }
    const location = input.input.tokenizer.position;
    const [declarations, rules]: [Pinned<DeclarationBlock>, Pinned<CssRuleList>] = this_.parseNested(input, true, composesState);
    // Track which properties the class sets, to validate a `composes` of it later.
    if (composesState.kind === ComposesStateKind.Allow) {
      const class_ = composesState.class_;
      const len = input.input.tokenizer.position - location;
      const usage = arrayBitSetInitEmpty();
      const customProperties = pinned(new Vec<Bytes>());
      fillPropertyBitSet(usage, declarations, customProperties);
      // Declarations written after a nested rule are still this rule's own.
      for (const rule of rules.v.all()) {
        if (rule.kind === CssRuleKind.NestedDeclarations) {
          const nested = rule.value;
          fillPropertyBitSet(usage, nested.declarations, customProperties);
        }
      }
      mapEntryOrInsertWith<AstRef, Pinned<PropertyUsage>, Records<PropertyUsage>>(
        this_.localProperties.entry(class_, autoContextHash_AstRef, autoContextEql_AstRef),
        () => new PropertyUsage(arrayBitSetInitEmpty().slice(), new Vec<Bytes>(), new Range(location, len)),
      ).fill(usage, vecSlice<Vec<Bytes>, Bytes>(customProperties));
    }
    this_.rules.v.push({
      kind: CssRuleKind.Style,
      value: new StyleRule(selectors.moved(), /* vendorPrefix */ eInternalBitFlagsDefault(), declarations.moved(), rules.moved(), loc),
    });
  }

  static parseQualified(this_: Pinned<NestedRuleParser>): boolean {
    return true;
  }

  static parseValue(this_: Pinned<NestedRuleParser>, name: Bytes, input: Pinned<Parser>): void {
    // Note: split-borrow — see `NestedComposesCtx` above.
    const ctx = pinned(new NestedComposesCtx(this_.composesState, this_.composes));
    // CSS modules consume `composes`: it stays in the block of the rule, whatever comes before it.
    if (this_.rules.v.length === 0 || (parserOptsCssModules(input.flags) && propertyIdFromString(name).kind === PropertyIdKind.Composes)) {
      parseDeclarationImpl(name, input, this_.declarations, this_.importantDeclarations, this_.options, ctx);
      return;
    }
    const last = this_.rules.v.length - 1;
    const x = this_.rules.v.length > 0 ? this_.rules.v.room[last] : null;
    if (x !== null && x.kind === CssRuleKind.NestedDeclarations) {
      const last = x.value;
      parseDeclarationImpl(name, input, last.declarations.declarations, last.declarations.importantDeclarations, this_.options, ctx);
      return;
    }
    const loc = input.currentSourceLocation();
    const nested = pinned(
      new NestedDeclarationsRule(DeclarationBlock.newIn(), new CssLocation(this_.options.sourceIndex, loc.line, loc.column)),
    );
    // A declaration that fails is retried as a nested rule (`div:hover {`): `?` comes before the push.
    parseDeclarationImpl(name, input, nested.declarations.declarations, nested.declarations.importantDeclarations, this_.options, ctx);
    this_.rules.v.push({ kind: CssRuleKind.NestedDeclarations, value: nested });
  }
}

class StyleSheetParser implements Value {
  constructor(
    public input: Pinned<Parser>,
    readonly parser: Pinned<TopLevelRuleParser>,
    public anyRuleSoFar: boolean,
  ) {}

  static new(input: Pinned<Parser>, parser: Pinned<TopLevelRuleParser>): StyleSheetParser {
    return new StyleSheetParser(input, parser, false);
  }

  next(this: Pinned<StyleSheetParser>): true | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipCdcAndCdo();
      const start = this.input.state();
      const nextByte = this.input.nextByte();
      if (nextByte === null) return null;
      let atKeyword: Bytes | null;
      if (nextByte === ch("@")) {
        const vv = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError);
        if (vv instanceof ThrownParseErrorParserError) {
          this.input.reset(start);
          atKeyword = null;
        } else {
          const atKeyword2 = vv;
          if (atKeyword2.kind === CssTokenKind.AtKeyword) {
            atKeyword = atKeyword2.value;
          } else {
            this.input.reset(start);
            atKeyword = null;
          }
        }
      } else {
        atKeyword = null;
      }
      if (atKeyword !== null) {
        const name = atKeyword;
        const firstStylesheetRule = !this.anyRuleSoFar;
        this.anyRuleSoFar = true;
        if (firstStylesheetRule && isSameInAnyCase(name, letters("charset"), true)) {
          const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CLOSE_CURLY_BRACKET;
          failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        } else {
          return failureOf(() => parseAtRule2(start, name, this.input, this.parser, TopLevelRuleParser), ThrownParseErrorParserError);
        }
      } else {
        this.anyRuleSoFar = true;
        const result = failureOf(
          () => parseQualifiedRule3(start, this.input, this.parser, DELIMITERS_CURLY_BRACKET, TopLevelRuleParser),
          ThrownParseErrorParserError,
        );
        return result;
      }
    }
  }
}

export class NestedComposesCtx implements Value {
  constructor(
    readonly state: ComposesState,
    public composes: Pinned<ArrayHashMap<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>>,
  ) {}

  composesState(this: Pinned<NestedComposesCtx>): ComposesState {
    return this.state;
  }

  recordComposes(this: Pinned<NestedComposesCtx>, class_: AstRef, composes: Pinned<Composes>): void {
    "use inline";
    const entry = mapEntryOrDefault(this.composes.entry(class_, autoContextHash_AstRef, autoContextEql_AstRef));
    entry.composes.push(composes.deepClone());
  }
}

function parseMediaList(input: Pinned<Parser>, options: Pinned<ParserOptions>): MediaList {
  return MediaList.parse(input, options);
}

/** A result returned from `toCss`. */
export class ToCssResult implements Value {
  constructor(
    /** Serialized CSS code. */
    readonly code: Pinned<Buf>,
  ) {}
}

export class MinifyOptions implements Value {
  constructor(
    /** Targets to compile the CSS for. */
    readonly targets: Inline<Pinned<Targets>>,
    /**
     * A list of known unused symbols, including CSS class names, ids, and
     * `@keyframe` names. The declarations of these will be removed.
     */
    readonly unusedSymbols: Inline<Pinned<ArrayHashMap<Bytes, true>>>,
  ) {}

  static default(): MinifyOptions {
    "use inline";
    return new MinifyOptions(Targets.default(), ArrayHashMap.default2<Bytes, true, AutoContext, typeof AutoContext>(AutoContext));
  }
}

/** Additional data we don't want stored on the stylesheet */
export class StylesheetExtra implements Value {
  constructor(
    /** Used when css modules is enabled */
    readonly symbols: Pinned<Vec<Pinned<AstSymbol>>>,
    /** A value holds `revert-rule`, which rolls back the style rule that holds it. */
    readonly mayRevertRule: boolean,
  ) {}
}

class ParserExtra implements Value {
  constructor(
    readonly symbols: Inline<Pinned<Vec<Pinned<AstSymbol>>>>,
    readonly localScope: Inline<Pinned<StringArrayHashMap<Pinned<LocalEntry>>>>,
    readonly sourceIndex: Index,
  ) {}
}

/** Reference to a symbol in a stylesheet. */
export type CssRef = u32;

const CSS_REF_INNER_INDEX_BITS: u32 = 26;

const CSS_REF_INNER_INDEX_MASK: u32 = (1 << CSS_REF_INNER_INDEX_BITS) - 1;

function newCssRef(innerIndex: u32, tag: CssRefTag): CssRef {
  "use inline";
  return (innerIndex | (tag << CSS_REF_INNER_INDEX_BITS)) >>> 0;
}

export function cssRefInnerIndex(self: CssRef): u32 {
  return self & CSS_REF_INNER_INDEX_MASK;
}

function cssRefTag(self: CssRef): CssRefTag {
  return self >>> CSS_REF_INNER_INDEX_BITS;
}

function cssRefSetTag(self: CssRef, tag: CssRefTag): CssRef {
  "use inline";
  self = (cssRefInnerIndex(self) | (tag << CSS_REF_INNER_INDEX_BITS)) >>> 0;
  return self;
}

export function cssRefCanBeComposed(self: CssRef): boolean {
  "use inline";
  return (cssRefTag(self) & CSS_REF_TAG_CLASS) !== 0;
}

export function cssRefToRealRef(self: CssRef, sourceIndex: u32): AstRef {
  return newRef(cssRefInnerIndex(self), sourceIndex, RefTag.Symbol);
}

export class LocalEntry implements Value {
  constructor(
    public ref_: CssRef,
    public loc: Loc,
  ) {}

  become(this: Pinned<LocalEntry>, other: LocalEntry): void {
    this.ref_ = other.ref_;
    this.loc = other.loc;
  }

  static default(): Pinned<LocalEntry> {
    return LocalEntry.default2();
  }

  static default2(): LocalEntry {
    return new LocalEntry(0, locDefault());
  }
}

export class ComposesEntry implements Value {
  constructor(readonly composes: Inline<Pinned<Records<Composes>>>) {}

  moved(): ComposesEntry {
    return new ComposesEntry(this.composes.moved());
  }

  become(this: Pinned<ComposesEntry>, other: ComposesEntry): void {
    this.composes.become(other.composes);
  }

  static default(): ComposesEntry {
    return new ComposesEntry(new Records<Composes>());
  }
}

export class PropertyUsage implements Value {
  constructor(
    readonly bitset: Inline<Lasting<u64[]>, 4>,
    readonly customProperties: Inline<Pinned<Vec<Bytes>>>,
    public range: Range,
  ) {}

  moved(): PropertyUsage {
    return new PropertyUsage(this.bitset.slice(), this.customProperties.moved(), this.range);
  }

  become(this: Pinned<PropertyUsage>, other: PropertyUsage): void {
    copyOver(this.bitset, 0, other.bitset);
    this.customProperties.become(other.customProperties);
    this.range = other.range;
  }

  fill(this: Pinned<PropertyUsage>, used: Lasting<u64[]>, customProperties: Lasting<Bytes[]>): void {
    "use inline";
    arrayBitSetSetUnion_2564(this.bitset, used);
    this.customProperties.add(customProperties);
  }
}

function fillPropertyBitSet(bitset: Lasting<u64[]>, block: Pinned<DeclarationBlock>, customProperties: Pinned<Vec<Bytes>>): void {
  const all: Lasting<Pinned<Vec<PropertyTableProperty>>[]> = [block.declarations, block.importantDeclarations];
  for (const declarations of all) {
    for (const prop of declarations.all()) {
      let tag: PropertyIdTag;
      switch (prop.kind) {
        case PropertyTablePropertyKind.Custom:
          customProperties.push(customPropertyNameAsStr(prop.value.name));
          continue;
        case PropertyTablePropertyKind.Unparsed:
          tag = propertyIdTag(prop.value.propertyId);
          break;
        case PropertyTablePropertyKind.Composes:
          continue;
        default:
          tag = propertyIdTag(propertyPropertyId(prop));
      }
      const int_ = tag as u16;
      arrayBitSetSet(bitset, int_, 4);
    }
  }
}

export class StyleSheet implements Value {
  constructor(
    /** A list of top-level rules within the style sheet. */
    readonly rules: Inline<Pinned<CssRuleList>>,
    readonly sources: Inline<Pinned<Vec<Bytes>>>,
    readonly licenseComments: Inline<Pinned<Vec<Bytes>>>,
    /** `ParserOptions.cssModules` of the parse. */
    readonly cssModules: Config | null,
    /** `ParserOptions.flags` of the parse. */
    readonly flags: ParserFlags,
    readonly layerNames: Inline<Pinned<Records<LayerName>>>,
    /** The `@layer` statements ahead of the first `@import`. These names are not in `layerNames`. */
    readonly layersPreImport: Inline<Pinned<Records<LayerName>>>,
    /** Used when css modules is enabled. Maps `local name string` -> `Ref`. */
    readonly localScope: Inline<Pinned<StringArrayHashMap<Pinned<LocalEntry>>>>,
    /**
     * Used when css modules is enabled. Track which properties are used in
     * local scope.
     */
    readonly localProperties: Inline<Pinned<ArrayHashMap<AstRef, Pinned<PropertyUsage>, AutoContext, Records<PropertyUsage>>>>,
    /** Used when css modules is enabled. */
    readonly composes: Inline<Pinned<ArrayHashMap<AstRef, Pinned<ComposesEntry>, AutoContext, Records<ComposesEntry>>>>,
  ) {}

  static empty(): StyleSheet {
    "use inline";
    return new StyleSheet(
      /* rules */ CssRuleList.default(),
      /* sources */ new Vec<Bytes>(),
      /* licenseComments */ new Vec<Bytes>(),
      /* cssModules */ null,
      eInternalBitFlagsDefault(),
      new Records<LayerName>(),
      /* layersPreImport */ new Records<LayerName>(),
      /* localScope */ StringArrayHashMap.default2(),
      /* localProperties */ ArrayHashMap.default2_2(),
      /* composes */ ArrayHashMap.default2_2(),
    );
  }

  /**
   * Minify and transform the style sheet for the provided browser targets.
   *
   * Note: `arena` is the arena that owns this stylesheet's AST.
   * It is threaded into `MinifyContext` so
   * downstream `deepClone` calls allocate alongside the existing tree.
   */
  minify(this: Pinned<StyleSheet>, options: Pinned<MinifyOptions>, extra: StylesheetExtra): void {
    const ctx = pinned(PropertyHandlerContext.new(options.targets, options.unusedSymbols));
    const handler = DeclarationHandler.new();
    const importantHandler = DeclarationHandler.new();
    // @custom-media rules may be defined after they are referenced, but
    // may only be defined at the top level of a stylesheet. Do a pre-scan
    // here and create a lookup table by name.
    let customMedia: Pinned<ArrayHashMap<Bytes, Pinned<CustomMediaRule>, AutoContext, Records<CustomMediaRule>>> | null;
    if (
      (this.flags & PARSER_FLAGS_CUSTOM_MEDIA) === PARSER_FLAGS_CUSTOM_MEDIA &&
      options.targets.shouldCompileSame(Feature.CustomMediaQueries)
    ) {
      const customMedia2 = pinned(ArrayHashMap.default2_2<Bytes, Pinned<CustomMediaRule>>());
      for (const rule of this.rules.v.all()) {
        if (rule.kind === CssRuleKind.CustomMedia) {
          const cm = rule.value;
          const key = kept(cm.name);
          customMedia2.insertBytes(key, cm.deepClone());
        }
      }
      customMedia = customMedia2;
    } else {
      customMedia = null;
    }
    const minifyCtx = pinned(
      new MinifyContext(
        options.targets,
        handler,
        importantHandler,
        /* handlerContext */ ctx.moved(),
        options.unusedSymbols,
        customMedia,
        extra,
        this.cssModules !== null,
        /* err */ null,
        /* selectorExpansionMultiplier */ 1,
        /* selectorExpansionTotal */ 0,
      ),
    );
    if (failureOf(() => this.rules.minify(minifyCtx, false), ThrownMinifyErr) instanceof ThrownMinifyErr) {
      // Rule-level minify signals failure with the unit `MinifyErr`
      // and records the diagnostic out-of-band on the context.
      const old = minifyCtx.err;
      minifyCtx.err = null;
      const e = old !== null ? old : new ErrorWithLocation(MinifyErrorKind.unknown, CssLocation.default());
      const minifyError = new Err<MinifyErrorKind>(e.kind, new ErrorLocation(e.loc.line, e.loc.column));
      throw new ThrownErrMinifyErrorKind(minifyError);
    }
  }

  /** Prints what precedes the rules, and sets `printer` up for them. */
  headerToCss(this: Pinned<StyleSheet>, printer: Pinned<Printer>, projectRoot: Bytes | null): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")] if printer.source_map.is_some() { ... }
    for (const comment of this.licenseComments.all()) {
      const result = printer.writeStrString("/*");
      if (result instanceof ThrownPrintErr) return result;
      const writeComment = printer.writeComment(comment);
      if (writeComment instanceof ThrownPrintErr) return writeComment;
      const writeStrString = printer.writeStrString("*/");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const newline = printer.newline();
      if (newline instanceof ThrownPrintErr) return newline;
    }
    const config = this.cssModules;
    if (config !== null) printer.cssModule = CssModule.new(config, this.sources, projectRoot);
    return true;
  }

  toCss(
    this: Pinned<StyleSheet>,
    options: Pinned<PrinterOptions>,
    importInfo: ImportInfo | null,
    localNames: Pinned<ArrayHashMap<AstRef, Bytes>> | null,
    symbols: Pinned<AstSymbolMap>,
  ): ToCssResult {
    // TODO: this is not necessary
    // Make sure we always have capacity > 0: https://github.com/napi-rs/napi-rs/issues/1124.
    // PERF: this always heap-allocates — profile if hot.
    const dest = pinned(new Buf(1));
    const printer = pinned(Printer.new(new Buf(), new VecU8AsWrite(dest), options, importInfo, localNames, symbols));
    let e: ThrownPrintErr;
    let printed: true | ThrownPrintErr;
    tried: {
      const headerToCss = this.headerToCss(printer, options.projectRoot);
      if (headerToCss instanceof ThrownPrintErr) {
        e = headerToCss;
      } else {
        const css = this.rules.toCss(printer, null);
        if (css instanceof ThrownPrintErr) {
          e = css;
        } else {
          printed = css;
          break tried;
        }
      }
      printed = e;
    }
    printer.finish(printed);
    return new ToCssResult(dest);
  }

  static parse(
    code: Bytes,
    options: Pinned<ParserOptions>,
    importRecords: Pinned<Vec<Pinned<ImportRecord>>> | null,
    sourceIndex: Index,
  ): [Pinned<StyleSheet>, StylesheetExtra] {
    "use inline";
    // Returns the concrete `StyleSheet<DefaultAtRule>`. Callers that
    // need a custom at-rule call `parseWith` directly.
    const atRuleParser = pinned(
      new BundlerAtRuleParser(
        /* trackLayersAndImports */ false,
        new Records<LayerName>(),
        /* layersPreImport */ null,
        /* anonLayerCount */ 0,
        /* enclosingLayer */ LayerName.default(),
      ),
    );
    return StyleSheet.parseWith(code, options, atRuleParser, importRecords, sourceIndex);
  }

  /** Parse a style sheet from a string. */
  static parseWith(
    code: Bytes,
    options: Pinned<ParserOptions>,
    atRuleParser: Pinned<BundlerAtRuleParser>,
    importRecords: Pinned<Vec<Pinned<ImportRecord>>> | null,
    sourceIndex: Index,
  ): [Pinned<StyleSheet>, StylesheetExtra] {
    checkInputLen(code);
    const composes = pinned(ArrayHashMap.default2_2<AstRef, Pinned<ComposesEntry>>());
    const parserExtra = pinned(new ParserExtra(new Vec<Pinned<AstSymbol>>(), StringArrayHashMap.default2(), sourceIndex));
    const localProperties = pinned(ArrayHashMap.default2_2<AstRef, Pinned<PropertyUsage>>());
    const input = pinned(ParserInput.new(code));
    const parser = pinned(Parser.new(input, importRecords, options.cssModules !== null ? PARSER_OPTS_CSS_MODULES : 0, parserExtra));
    const licenseComments = pinned(new Vec<Bytes>());
    let state = parser.state();
    for (;;) {
      const result = caught(() => parser.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError);
      if (!!(result instanceof ThrownParseErrorParserError)) break;
      const token = result;
      if (token.kind !== CssTokenKind.Whitespace) {
        if (token.kind === CssTokenKind.Comment) {
          const comment = token.value;
          if (comment.length > 0 && comment[0] === ch("!")) licenseComments.push(comment);
        } else {
          break;
        }
      }
      state = parser.state();
    }
    parser.reset(state);
    const rules = pinned(CssRuleList.default());
    const ruleParser: Gc<Ref<Pinned<TopLevelRuleParser>>> = new Ref<Pinned<TopLevelRuleParser>>(
      TopLevelRuleParser.new(options, atRuleParser, rules, composes, localProperties),
    );
    const ruleListParser = pinned(StyleSheetParser.new(parser, ruleParser.value));
    for (let result: true | ThrownParseErrorParserError | null = ruleListParser.next(); result !== null; result = ruleListParser.next()) {
      if (result instanceof ThrownParseErrorParserError) {
        const e = result.error;
        const resultOptions = ruleListParser.parser.options;
        if (resultOptions.errorRecovery) {
          resultOptions.warn(e);
          continue;
        }
        throw new ThrownErrParserError(ErrParserError.fromParseError(e));
      }
    }
    if (parser.input.outOfStack) {
      throw new ThrownErrParserError(
        ErrParserError.fromParseError(pinned(parser.newCustomError({ kind: ParserErrorTag.maximum_nesting_depth }))),
      );
    }
    const sources = pinned(vecOf([kept(options.filename)]));
    // Dispatch through the `CustomAtRuleParser::takeLayerNames` hook
    // (default = empty; `BundlerAtRuleParser` overrides to move its list
    // out) so the accumulated layer ordering isn't silently dropped.
    const layerNames = pinned(BundlerAtRuleParser.takeLayerNames(atRuleParser));
    const layersPreImport = pinned(BundlerAtRuleParser.takeLayersPreImport(atRuleParser));
    const mayRevertRule = parser.input.mayRevertRule;
    return [
      new StyleSheet(
        rules.moved(),
        sources.moved(),
        licenseComments.moved(),
        options.cssModules,
        options.flags,
        layerNames.moved(),
        layersPreImport.moved(),
        parserExtra.localScope.moved(),
        localProperties.moved(),
        composes.moved(),
      ),
      new StylesheetExtra(parserExtra.symbols.moved(), mayRevertRule),
    ];
  }

  static parseBundler(
    code: Bytes,
    options: Pinned<ParserOptions>,
    importRecords: Pinned<Vec<Pinned<ImportRecord>>>,
    sourceIndex: Index,
  ): [Pinned<StyleSheet>, StylesheetExtra] {
    "use inline";
    const atRuleParser = pinned(
      new BundlerAtRuleParser(
        /* trackLayersAndImports */ true,
        new Records<LayerName>(),
        /* layersPreImport */ null,
        /* anonLayerCount */ 0,
        /* enclosingLayer */ LayerName.default(),
      ),
    );
    return StyleSheet.parseWith(code, options, atRuleParser, importRecords, sourceIndex);
  }
}

/** Positions are `i32`, and a column at the end of the input is `len + 1`. */
const MAX_INPUT_LEN: usize = 0x7fffffff - 1;

function checkInputLen(code: Bytes): void {
  "use inline";
  if (code.length > MAX_INPUT_LEN) throw new ThrownErrParserError(new ErrParserError({ kind: ParserErrorTag.input_too_large }, null));
}

export class StyleAttribute implements Value {
  constructor(readonly declarations: Inline<Pinned<DeclarationBlock>>) {}

  static parse(
    code: Bytes,
    options: Pinned<ParserOptions>,
    importRecords: Pinned<Vec<Pinned<ImportRecord>>>,
    sourceIndex: Index,
  ): StyleAttribute {
    checkInputLen(code);
    const parserExtra = pinned(new ParserExtra(new Vec<Pinned<AstSymbol>>(), StringArrayHashMap.default2(), sourceIndex));
    const input = pinned(ParserInput.new(code));
    const parser = pinned(Parser.new(input, importRecords, options.cssModules !== null ? PARSER_OPTS_CSS_MODULES : 0, parserExtra));
    const result = caught((): Pinned<DeclarationBlock> => DeclarationBlock.parse(parser, options), ThrownParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) throw new ThrownErrParserError(ErrParserError.fromParseError(result.error));
    return new StyleAttribute(result.moved());
  }

  toCss(this: Pinned<StyleAttribute>, options: Pinned<PrinterOptions>, importInfo: ImportInfo | null): ToCssResult | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // assert!(
    //   options.source_map.is_none(),
    //   "Source maps are not supported for style attributes"
    // );
    const symbols = pinned(AstSymbolMap.initList(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>()));
    const dest = pinned(new Buf());
    const printer = pinned(Printer.new(new Buf(), new VecU8AsWrite(dest), options, importInfo, null, symbols));
    const result = this.declarations.toCss(printer);
    if (result instanceof ThrownPrintErr) return result;
    return new ToCssResult(dest);
  }
}

export class RuleBodyParser<P> implements Value {
  constructor(
    public input: Pinned<Parser>,
    readonly parser: P,
  ) {}

  static new<P>(input: Pinned<Parser>, parser: P): RuleBodyParser<P> {
    return new RuleBodyParser<P>(input, parser);
  }

  /**
   * TODO: result is actually `Result<I, (ParseError, &str)>` but nowhere
   * in the source do I actually see it using the string part of the tuple.
   */
  next<
    PClass extends {
      parseDeclarations(this_: P): boolean;
      parseQualified(this_: P): boolean;
      parseValue(this_: P, name: Bytes, input: Pinned<Parser>): U;
    },
    U,
  >(this: Pinned<RuleBodyParser<P>>, classOfP: PClass): U | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipWhitespace();
      const start = this.input.state();
      const result = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return null;
      const vvv = result;
      switch (vvv.kind) {
        case CssTokenKind.CloseCurly:
        case CssTokenKind.Whitespace:
        case CssTokenKind.Semicolon:
        case CssTokenKind.Comment:
          continue;
        case CssTokenKind.AtKeyword: {
          const name = vvv.value;
          const result = caught(() => parseAtRule<P, U>(start, name, this.input, this.parser), ThrownParseErrorParserError);
          return result;
        }
        case CssTokenKind.Ident: {
          const name = vvv.value;
          if (classOfP.parseDeclarations(this.parser)) {
            const parseQualified = classOfP.parseQualified(this.parser);
            const errorBehavior = parseQualified ? ParseUntilErrorBehavior.Stop : ParseUntilErrorBehavior.Consume;
            let result: U | ThrownParseErrorParserError;
            try {
              result = parseUntilAfter2<U, [P, Bytes]>(
                this.input,
                DELIMITERS_SEMICOLON,
                errorBehavior,
                [this.parser, name],
                (given, input) => {
                  const [parser, givenName] = given;
                  input.expectColon();
                  return classOfP.parseValue(parser, givenName, input);
                },
              );
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              result = e;
            }
            if (result instanceof ThrownParseErrorParserError && parseQualified) {
              this.input.reset(start);
              const qual = caught(
                () => parseQualifiedRule2<P, U>(start, this.input, this.parser, DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET),
                ThrownParseErrorParserError,
              );
              if (!(qual instanceof ThrownParseErrorParserError)) return qual;
            }
            return result;
          }
          break;
        }
      }
      // `*zoom: 1`, an IE 7 hack. No selector starts with `*` and a name: browsers skip it.
      if (
        vvv.kind === CssTokenKind.Delim &&
        vvv.value === 42 &&
        classOfP.parseDeclarations(this.parser) &&
        this.input.input.tokenizer.isIdentStart()
      ) {
        const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
        failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        continue;
      }
      if (classOfP.parseQualified(this.parser)) {
        this.input.reset(start);
        const delimiters = classOfP.parseDeclarations(this.parser)
          ? DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET
          : DELIMITERS_CURLY_BRACKET;
        const result = caught(() => parseQualifiedRule2<P, U>(start, this.input, this.parser, delimiters), ThrownParseErrorParserError);
        return result;
      }
      let result2: U | ThrownParseErrorParserError;
      try {
        result2 = this.input.parseUntilAfter<U>(DELIMITERS_SEMICOLON, i => {
          throw thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(vvv));
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        result2 = e;
      }
      return result2;
    }
  }

  /**
   * TODO: result is actually `Result<I, (ParseError, &str)>` but nowhere
   * in the source do I actually see it using the string part of the tuple.
   */
  nextKeyframesListParser(
    this: Pinned<RuleBodyParser<Pinned<KeyframesListParser>>>,
  ): Pinned<Keyframe> | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipWhitespace();
      const start = this.input.state();
      const result = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return null;
      const vvv = result;
      switch (vvv.kind) {
        case CssTokenKind.CloseCurly:
        case CssTokenKind.Whitespace:
        case CssTokenKind.Semicolon:
        case CssTokenKind.Comment:
          continue;
        case CssTokenKind.AtKeyword: {
          const name = vvv.value;
          const result = caught(
            (): Pinned<Keyframe> => parseAtRule_KeyframesListParser(start, name, this.input, this.parser),
            ThrownParseErrorParserError,
          );
          return result;
        }
        case CssTokenKind.Ident: {
          const name = vvv.value;
          if (KeyframesListParser.parseDeclarations(this.parser)) {
            const parseQualified = KeyframesListParser.parseQualified(this.parser);
            const errorBehavior = parseQualified ? ParseUntilErrorBehavior.Stop : ParseUntilErrorBehavior.Consume;
            let result: Pinned<Keyframe> | ThrownParseErrorParserError;
            try {
              result = parseUntilAfter_KeyframeMutKeyframesListParserAndU8sFn(
                this.input,
                DELIMITERS_SEMICOLON,
                errorBehavior,
                [this.parser, name],
                (given, input) => {
                  const [parser, givenName] = given;
                  input.expectColon();
                  return KeyframesListParser.parseValue(parser, givenName, input);
                },
              );
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              result = e;
            }
            if (result instanceof ThrownParseErrorParserError && parseQualified) {
              this.input.reset(start);
              const qual = caught(
                (): Pinned<Keyframe> =>
                  parseQualifiedRule_KeyframesListParser(start, this.input, this.parser, DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET),
                ThrownParseErrorParserError,
              );
              if (!(qual instanceof ThrownParseErrorParserError)) return qual;
            }
            return result;
          }
          break;
        }
      }
      // `*zoom: 1`, an IE 7 hack. No selector starts with `*` and a name: browsers skip it.
      if (
        vvv.kind === CssTokenKind.Delim &&
        vvv.value === 42 &&
        KeyframesListParser.parseDeclarations(this.parser) &&
        this.input.input.tokenizer.isIdentStart()
      ) {
        const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
        failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        continue;
      }
      if (KeyframesListParser.parseQualified(this.parser)) {
        this.input.reset(start);
        const delimiters = KeyframesListParser.parseDeclarations(this.parser)
          ? DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET
          : DELIMITERS_CURLY_BRACKET;
        const result = caught(
          (): Pinned<Keyframe> => parseQualifiedRule_KeyframesListParser(start, this.input, this.parser, delimiters),
          ThrownParseErrorParserError,
        );
        return result;
      }
      let keyframe: Pinned<Keyframe> | ThrownParseErrorParserError;
      try {
        keyframe = this.input.parseUntilAfterKeyframe(DELIMITERS_SEMICOLON, (i: Pinned<Parser>): Pinned<Keyframe> => {
          throw thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(vvv));
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        keyframe = e;
      }
      return keyframe;
    }
  }

  /**
   * TODO: result is actually `Result<I, (ParseError, &str)>` but nowhere
   * in the source do I actually see it using the string part of the tuple.
   */
  nextNestedRuleParser(this: Pinned<RuleBodyParser<Pinned<NestedRuleParser>>>): true | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipWhitespace();
      const start = this.input.state();
      const result = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return null;
      const vvv = result;
      switch (vvv.kind) {
        case CssTokenKind.CloseCurly:
        case CssTokenKind.Whitespace:
        case CssTokenKind.Semicolon:
        case CssTokenKind.Comment:
          continue;
        case CssTokenKind.AtKeyword: {
          const name = vvv.value;
          const result = failureOf(() => parseAtRule2(start, name, this.input, this.parser, NestedRuleParser), ThrownParseErrorParserError);
          return result;
        }
        case CssTokenKind.Ident: {
          const name = vvv.value;
          if (NestedRuleParser.parseDeclarations(this.parser)) {
            const parseQualified = NestedRuleParser.parseQualified(this.parser);
            const errorBehavior = parseQualified ? ParseUntilErrorBehavior.Stop : ParseUntilErrorBehavior.Consume;
            let result: true | ThrownParseErrorParserError;
            try {
              parseUntilAfter<[Pinned<NestedRuleParser>, Bytes]>(
                this.input,
                DELIMITERS_SEMICOLON,
                errorBehavior,
                [this.parser, name],
                (given, input) => {
                  const [parser, givenName] = given;
                  input.expectColon();
                  NestedRuleParser.parseValue(parser, givenName, input);
                },
              );
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              result = e;
            }
            if (result instanceof ThrownParseErrorParserError && parseQualified) {
              this.input.reset(start);
              const result2 = failureOf(
                () =>
                  parseQualifiedRule3(start, this.input, this.parser, DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET, NestedRuleParser),
                ThrownParseErrorParserError,
              );
              if (!(result2 instanceof ThrownParseErrorParserError)) return true;
            }
            return result;
          }
          break;
        }
      }
      // `*zoom: 1`, an IE 7 hack. No selector starts with `*` and a name: browsers skip it.
      if (
        vvv.kind === CssTokenKind.Delim &&
        vvv.value === 42 &&
        NestedRuleParser.parseDeclarations(this.parser) &&
        this.input.input.tokenizer.isIdentStart()
      ) {
        const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
        failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        continue;
      }
      if (NestedRuleParser.parseQualified(this.parser)) {
        this.input.reset(start);
        const delimiters = NestedRuleParser.parseDeclarations(this.parser)
          ? DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET
          : DELIMITERS_CURLY_BRACKET;
        const result = failureOf(
          () => parseQualifiedRule3(start, this.input, this.parser, delimiters, NestedRuleParser),
          ThrownParseErrorParserError,
        );
        return result;
      }
      try {
        this.input.parseUntilAfterAParserVoid(DELIMITERS_SEMICOLON, i => {
          throw thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(vvv));
        });
        return true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        return e;
      }
    }
  }

  /**
   * TODO: result is actually `Result<I, (ParseError, &str)>` but nowhere
   * in the source do I actually see it using the string part of the tuple.
   */
  nextPageRuleParser(this: Pinned<RuleBodyParser<Pinned<PageRuleParser>>>): true | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipWhitespace();
      const start = this.input.state();
      const result = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return null;
      const vvv = result;
      switch (vvv.kind) {
        case CssTokenKind.CloseCurly:
        case CssTokenKind.Whitespace:
        case CssTokenKind.Semicolon:
        case CssTokenKind.Comment:
          continue;
        case CssTokenKind.AtKeyword: {
          const name = vvv.value;
          const result = failureOf(() => parseAtRule_PageRuleParser(start, name, this.input, this.parser), ThrownParseErrorParserError);
          return result;
        }
        case CssTokenKind.Ident: {
          const name = vvv.value;
          if (PageRuleParser.parseDeclarations(this.parser)) {
            const parseQualified = PageRuleParser.parseQualified(this.parser);
            const errorBehavior = parseQualified ? ParseUntilErrorBehavior.Stop : ParseUntilErrorBehavior.Consume;
            let result: true | ThrownParseErrorParserError;
            try {
              parseUntilAfter<[Pinned<PageRuleParser>, Bytes]>(
                this.input,
                DELIMITERS_SEMICOLON,
                errorBehavior,
                [this.parser, name],
                (given, input) => {
                  const [parser, givenName] = given;
                  input.expectColon();
                  PageRuleParser.parseValue(parser, givenName, input);
                },
              );
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              result = e;
            }
            if (result instanceof ThrownParseErrorParserError && parseQualified) {
              this.input.reset(start);
              const result2 = failureOf(
                () => parseQualifiedRule(start, this.input, this.parser, DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET),
                ThrownParseErrorParserError,
              );
              if (!(result2 instanceof ThrownParseErrorParserError)) return true;
            }
            return result;
          }
          break;
        }
      }
      // `*zoom: 1`, an IE 7 hack. No selector starts with `*` and a name: browsers skip it.
      if (
        vvv.kind === CssTokenKind.Delim &&
        vvv.value === 42 &&
        PageRuleParser.parseDeclarations(this.parser) &&
        this.input.input.tokenizer.isIdentStart()
      ) {
        const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
        failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        continue;
      }
      if (PageRuleParser.parseQualified(this.parser)) {
        this.input.reset(start);
        const delimiters = PageRuleParser.parseDeclarations(this.parser)
          ? DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET
          : DELIMITERS_CURLY_BRACKET;
        const result = failureOf(() => parseQualifiedRule(start, this.input, this.parser, delimiters), ThrownParseErrorParserError);
        return result;
      }
      try {
        this.input.parseUntilAfterAParserVoid(DELIMITERS_SEMICOLON, i => {
          throw thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(vvv));
        });
        return true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        return e;
      }
    }
  }

  /**
   * TODO: result is actually `Result<I, (ParseError, &str)>` but nowhere
   * in the source do I actually see it using the string part of the tuple.
   */
  next_2<
    PClass extends {
      parseDeclarations(this_: P): boolean;
      parseQualified(this_: P): boolean;
      parseValue(this_: P, name: Bytes, input: Pinned<Parser>): void;
    },
  >(this: Pinned<RuleBodyParser<P>>, classOfP: PClass): true | ThrownParseErrorParserError | null {
    for (;;) {
      this.input.skipWhitespace();
      const start = this.input.state();
      const result = caught(() => this.input.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return null;
      const vvv = result;
      switch (vvv.kind) {
        case CssTokenKind.CloseCurly:
        case CssTokenKind.Whitespace:
        case CssTokenKind.Semicolon:
        case CssTokenKind.Comment:
          continue;
        case CssTokenKind.AtKeyword: {
          const name = vvv.value;
          const result = failureOf(() => parseAtRule3(start, name, this.input, this.parser), ThrownParseErrorParserError);
          return result;
        }
        case CssTokenKind.Ident: {
          const name = vvv.value;
          if (classOfP.parseDeclarations(this.parser)) {
            const parseQualified = classOfP.parseQualified(this.parser);
            const errorBehavior = parseQualified ? ParseUntilErrorBehavior.Stop : ParseUntilErrorBehavior.Consume;
            let result: true | ThrownParseErrorParserError;
            try {
              parseUntilAfter<[P, Bytes]>(this.input, DELIMITERS_SEMICOLON, errorBehavior, [this.parser, name], (given, input) => {
                const [parser, givenName] = given;
                input.expectColon();
                classOfP.parseValue(parser, givenName, input);
              });
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              result = e;
            }
            if (result instanceof ThrownParseErrorParserError && parseQualified) {
              this.input.reset(start);
              const result2 = failureOf(
                () => parseQualifiedRule(start, this.input, this.parser, DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET),
                ThrownParseErrorParserError,
              );
              if (!(result2 instanceof ThrownParseErrorParserError)) return true;
            }
            return result;
          }
          break;
        }
      }
      // `*zoom: 1`, an IE 7 hack. No selector starts with `*` and a name: browsers skip it.
      if (
        vvv.kind === CssTokenKind.Delim &&
        vvv.value === 42 &&
        classOfP.parseDeclarations(this.parser) &&
        this.input.input.tokenizer.isIdentStart()
      ) {
        const delimiters = DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET;
        failureOf(() => this.input.parseUntilAfterAParserVoid(delimiters, parserParseEmpty), ThrownParseErrorParserError);
        continue;
      }
      if (classOfP.parseQualified(this.parser)) {
        this.input.reset(start);
        const delimiters = classOfP.parseDeclarations(this.parser)
          ? DELIMITERS_SEMICOLON | DELIMITERS_CURLY_BRACKET
          : DELIMITERS_CURLY_BRACKET;
        const result = failureOf(() => parseQualifiedRule(start, this.input, this.parser, delimiters), ThrownParseErrorParserError);
        return result;
      }
      try {
        this.input.parseUntilAfterAParserVoid(DELIMITERS_SEMICOLON, i => {
          throw thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(vvv));
        });
        return true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        return e;
      }
    }
  }
}

export class ParserOptions implements Value {
  constructor(
    /** Names the file in warnings and in CSS module hashes. */
    public filename: Bytes,
    /** Whether to enable [CSS modules](https://github.com/css-modules/css-modules). */
    public cssModules: Config | null,
    /**
     * The source index to assign to all parsed rules. Impacts the source map
     * when the style sheet is serialized.
     */
    readonly sourceIndex: u32,
    /** Whether to ignore invalid rules and declarations rather than erroring. */
    public errorRecovery: boolean,
    /**
     * A list that will be appended to when a warning occurs.
     *
     * Stored as a raw `NonNull<Log>` so `warn(&self)`
     * can soundly write through it. Deriving `&mut Log` from a `&self`-reachable
     * `&'a mut Log` (the previous representation) is UB under Stacked Borrows
     * — see PORTING.md §Forbidden patterns. Only `default` sets it, from a
     * `&'a mut Log`.
     */
    readonly logger: Log | null,
    /** Feature flags to enable. */
    public flags: ParserFlags,
  ) {}

  warn(this: Pinned<ParserOptions>, warning: Pinned<ParseError>): void {
    const lg = this.logger;
    if (lg !== null) {
      const { line: x, column: x2 } = warning.location;
      lg.addWarningFmtLineCol(
        this.filename,
        x,
        x2,
        formatted(f => parserErrorKindFmt(warning.kind, f)),
      );
    }
  }

  warnFmt(this: Pinned<ParserOptions>, args: string, line: u32, column: u32): void {
    "use inline";
    const lg = this.logger;
    if (lg !== null) lg.addWarningFmtLineCol(this.filename, line, column, args);
  }

  warnFmtWithNotes(this: Pinned<ParserOptions>, args: string, line: u32, column: u32, notes: Lasting<Data[]>): void {
    "use inline";
    const lg = this.logger;
    if (lg !== null) lg.addWarningFmtLineColWithNotes(this.filename, line, column, args, notes);
  }

  static default(log: Log | null): ParserOptions {
    "use inline";
    return new ParserOptions(
      /* filename */ NOTHING,
      /* cssModules */ null,
      /* sourceIndex */ 0,
      /* errorRecovery */ false,
      log,
      cssParser_1InternalBitFlagsDefault(),
    );
  }
}

const enum ParseUntilErrorBehavior {
  Consume,
  Stop,
}

export function parserOptsCssModules(self: ParserOpts): boolean {
  return (self & PARSER_OPTS_CSS_MODULES) !== 0;
}

/** Whether a class or an id parsed now is local to the CSS module. */
export function parserOptsLocalScope(self: ParserOpts): boolean {
  "use inline";
  return parserOptsCssModules(self) && (self & PARSER_OPTS_GLOBAL_SCOPE) !== PARSER_OPTS_GLOBAL_SCOPE;
}

export function parserOptsRawUrlTokens(self: ParserOpts): boolean {
  return (self & PARSER_OPTS_RAW_URL_TOKENS) !== 0;
}

export function parserOptsClipColors(self: ParserOpts): boolean {
  return (self & PARSER_OPTS_CLIP_COLORS) !== 0;
}

export function parserOptsNonNegative(self: ParserOpts): boolean {
  return (self & PARSER_OPTS_NON_NEGATIVE) !== 0;
}

export class Parser implements Value {
  constructor(
    public input: Pinned<ParserInput>,
    public atStartOf: BlockType | null,
    public stopBefore: Delimiters,
    public flags: ParserOpts,
    public importRecords: Pinned<Vec<Pinned<ImportRecord>>> | null,
    public extra: Pinned<ParserExtra> | null,
  ) {}

  addSymbolForName(this: Pinned<Parser>, name: Bytes, tag: CssRefTag, loc: Loc): AstRef {
    // don't call this if css modules is not enabled!
    // tag should only have one bit set, or none
    const extra = this.extra;
    if (extra === null) unreachable();
    // Split borrows so the miss arm can grow `symbols` while
    // `localScope` is borrowed by the entry.
    const { symbols, localScope, sourceIndex } = extra;
    // Borrowed probe so a repeated class/id name doesn't box a fresh key
    // per selector; `StringArrayHashMap.getOrPut` boxes on miss only.
    const gop = pinned(localScope.getOrPut(name, LocalEntry.default));
    const entry = gop.valuePtr;
    if (gop.foundExisting) {
      const prevTag = cssRefTag(entry.ref_);
      if ((prevTag & CSS_REF_TAG_CLASS) !== CSS_REF_TAG_CLASS && (tag & CSS_REF_TAG_CLASS) !== 0) {
        entry.loc = loc;
        entry.ref_ = cssRefSetTag(entry.ref_, prevTag | tag);
      }
    } else {
      const innerIndex = symbols.length;
      // `name` points into the parser source or arena, which outlive the symbol table.
      symbols.push(
        new AstSymbol(
          name,
          /* namespaceAlias */ null,
          /* link */ REF_NONE,
          /* useCountEstimate */ 0,
          INVALID_CHUNK_INDEX,
          INVALID_NESTED_SCOPE_SLOT,
          Kind.LocalCss,
          ImportItemStatus.None,
          /* flags */ 0,
        ),
      );
      entry.become(new LocalEntry(newCssRef(innerIndex, tag), loc));
    }
    return cssRefToRealRef(entry.ref_, sourceIndex);
  }

  /** `startPosition..endPosition` is the range that an error about the import underlines. */
  addImportRecord(this: Pinned<Parser>, url: Bytes, startPosition: usize, endPosition: usize, kind: ImportKind): u32 {
    const importRecords = this.importRecords;
    if (importRecords !== null) {
      const idx = importRecords.length;
      const len = endPosition - startPosition;
      importRecords.push(
        new ImportRecord(
          new Range(startPosition, len),
          pathInit(url),
          kind,
          Tag.None,
          /* loader */ null,
          /* sourceIndex */ indexDefault(),
          /* originalPath */ NOTHING,
          importRecordInternalBitFlagsDefault(),
        ),
      );
      return idx;
    }
    throw thrownParseErrorParserError(this.newUnexpectedTokenError({ kind: CssTokenKind.UnquotedUrl, value: url }));
  }

  /**
   * Create a new Parser.
   *
   * Pass in `importRecords` to track imports (`@import` rules, `url()`
   * tokens). If this is `null`, calling `Parser.addImportRecord` will
   * error.
   */
  static new(
    input: Pinned<ParserInput>,
    importRecords: Pinned<Vec<Pinned<ImportRecord>>> | null,
    flags: ParserOpts,
    extra: Pinned<ParserExtra> | null,
  ): Parser {
    return new Parser(input, /* atStartOf */ null, /* stopBefore */ DELIMITERS_NONE, flags, importRecords, extra);
  }

  newCustomError(this: Pinned<Parser>, err: ParserError): ParseError {
    return this.currentSourceLocation().newCustomError(err, parserErrorIntoParserError);
  }

  newError(this: Pinned<Parser>, kind: BasicParseErrorKind): ParseError {
    "use inline";
    return new ParseError({ kind: ParserErrorKindTag.basic, value: kind }, this.currentSourceLocation());
  }

  newUnexpectedTokenError(this: Pinned<Parser>, token: Token): ParseError {
    return this.newError({ kind: BasicParseErrorKindTag.unexpected_token, value: token });
  }

  currentSourceLocation(this: Pinned<Parser>): SourceLocation {
    "use inline";
    return this.input.tokenizer.currentSourceLocation();
  }

  /** Return a slice of the CSS input, from the given position to the current one. */
  sliceFrom(this: Pinned<Parser>, startPosition: usize): Bytes {
    return this.input.tokenizer.sliceFrom(startPosition);
  }

  /** Implementation of `Vec<T>::parse` */
  parseList<T_>(this: Pinned<Parser>, parseOne: (a: Pinned<Parser>) => T_): Vec<T_> {
    return this.parseCommaSeparated(parseOne);
  }

  /** Parse a list of comma-separated values, all with the same syntax. */
  parseCommaSeparated_2<T_ extends { moved(): T_; become(other: T_): void }>(
    this: Pinned<Parser>,
    parseOne: (a: Pinned<Parser>) => T_,
  ): Records<Inline<T_>> {
    "use inline";
    return this.parseCommaSeparatedInternal_2((given: true, p: Pinned<Parser>): T_ => parseOne(p), false);
  }

  /** Parse a list of comma-separated values, all with the same syntax. */
  parseCommaSeparated<T_>(this: Pinned<Parser>, parseOne: (a: Pinned<Parser>) => T_): Vec<T_> {
    "use inline";
    return this.parseCommaSeparatedInternal((given, p) => parseOne(p), false);
  }

  parseCommaSeparatedInternal_2<T_ extends { moved(): T_; become(other: T_): void }>(
    this: Pinned<Parser>,
    parseOne: (a: true, b: Pinned<Parser>) => T_,
    ignoreErrors: boolean,
  ): Records<Inline<T_>> {
    // Vec grows from 0 to 4 by default on first push().  So allocate with
    // capacity 1, so in the somewhat common case of only one item we don't
    // way overallocate.  Note that we always push at least one item if
    // parsing succeeds.
    const values = pinned(roomyRecords<Inline<T_>>(1));
    for (;;) {
      // Unnecessary for correctness, but may help try() rewind less.
      this.skipWhitespace();
      const result = caught(
        (): T_ => this.parseUntilBefore_2(DELIMITERS_COMMA, (p: Pinned<Parser>): T_ => parseOne(true, p)),
        ThrownParseErrorParserError,
      );
      if (!(result instanceof ThrownParseErrorParserError)) {
        values.push(result);
      } else {
        const e = result.error;
        if (!ignoreErrors) throw new ThrownParseErrorParserError(e);
      }
      const v = caught((): Token => this.next(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (v instanceof ThrownParseErrorParserError) return values.moved();
      const tok = v;
      if (tok.kind !== CssTokenKind.Comma) unreachable();
    }
  }

  parseCommaSeparatedInternal<T_>(this: Pinned<Parser>, parseOne: (a: true, b: Pinned<Parser>) => T_, ignoreErrors: boolean): Vec<T_> {
    // Vec grows from 0 to 4 by default on first push().  So allocate with
    // capacity 1, so in the somewhat common case of only one item we don't
    // way overallocate.  Note that we always push at least one item if
    // parsing succeeds.
    const values = pinned(roomy<T_>(1));
    for (;;) {
      // Unnecessary for correctness, but may help try() rewind less.
      this.skipWhitespace();
      const result = caught(() => this.parseUntilBefore<T_>(DELIMITERS_COMMA, p => parseOne(true, p)), ThrownParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        values.push(result);
      } else {
        const e = result.error;
        if (!ignoreErrors) throw new ThrownParseErrorParserError(e);
      }
      const v = caught(() => this.next(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (v instanceof ThrownParseErrorParserError) return values.moved();
      const tok = v;
      if (tok.kind !== CssTokenKind.Comma) unreachable();
    }
  }

  /**
   * Execute the given closure, passing it the parser. If the result is
   * `Err`, the internal state of the parser is restored to what it was
   * before the call.
   */
  tryParse<U extends V, V = U | ThrownParseErrorParserError>(this: Pinned<Parser>, func: (a: Pinned<Parser>) => U): U {
    const start = this.state();
    let result: V;
    try {
      result = func(this);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      result = e as V;
    }
    if (result instanceof ThrownParseErrorParserError) this.reset(start);
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result as U;
  }

  /**
   * Execute the given closure, passing it the parser. If the result is
   * `Err`, the internal state of the parser is restored to what it was
   * before the call.
   */
  tryParse_2<R extends { moved(): R }>(this: Pinned<Parser>, func: (a: Pinned<Parser>) => R): Inline<R> {
    const start = this.state();
    const result = caught(() => func(this), ThrownParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) this.reset(start);
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result.moved();
  }

  /**
   * Execute the given closure, passing it the parser. If the result is
   * `Err`, the internal state of the parser is restored to what it was
   * before the call.
   */
  tryParseAParserVoid(this: Pinned<Parser>, func: (a: Pinned<Parser>) => void): void {
    const start = this.state();
    const result = failureOf(() => func(this), ThrownParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) this.reset(start);
    if (result instanceof ThrownParseErrorParserError) throw result;
  }

  parseWithRawUrlTokens(this: Pinned<Parser>, func: (a: Pinned<Parser>) => Pinned<EnvironmentVariable>): EnvironmentVariable {
    const saved = this.flags;
    this.flags |= PARSER_OPTS_RAW_URL_TOKENS;
    const result = caught((): Pinned<EnvironmentVariable> => func(this), ThrownParseErrorParserError);
    this.flags = saved;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result.moved();
  }

  parseWithNonNegative_2<R>(this: Pinned<Parser>, nonNegative: boolean, func: (a: Pinned<Parser>) => R): R {
    const saved = this.flags;
    if (nonNegative) this.flags |= PARSER_OPTS_NON_NEGATIVE;
    else this.flags &= ~PARSER_OPTS_NON_NEGATIVE & 255;
    const result = caught(() => func(this), ThrownParseErrorParserError);
    this.flags = saved;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }

  parseWithNonNegative<R>(this: Pinned<Parser>, nonNegative: boolean, func: (a: Pinned<Parser>) => R): R {
    const saved = this.flags;
    if (nonNegative) this.flags |= PARSER_OPTS_NON_NEGATIVE;
    else this.flags &= ~PARSER_OPTS_NON_NEGATIVE & 255;
    const result = caught((): R => func(this), ThrownParseErrorParserError);
    this.flags = saved;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }

  /** Parses the argument of `:global(...)` or `:local(...)`. */
  parseWithGlobalScope(this: Pinned<Parser>, global: boolean, func: (a: Pinned<Parser>) => Pinned<GenericSelector>): GenericSelector {
    const saved = this.flags;
    if (global) this.flags |= PARSER_OPTS_GLOBAL_SCOPE;
    else this.flags &= ~PARSER_OPTS_GLOBAL_SCOPE & 255;
    const result = caught(() => func(this), ThrownParseErrorParserError);
    this.flags = saved;
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result.moved();
  }

  parseNestedBlock<T_>(this: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => T_): T_ {
    return parseNestedBlock<T_>(this, parsefn);
  }

  parseNestedBlock_2<T_ extends { moved(): T_ }>(this: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => T_): Inline<T_> {
    return parseNestedBlock2(this, parsefn);
  }

  parseNestedBlockAParserVoid(this: Pinned<Parser>, parsefn: (a: Pinned<Parser>) => void): void {
    parseNestedBlock_UnitFn(this, parsefn);
  }

  noteMathFnParseFailure(this: Pinned<Parser>): void {
    this.input.mathFnParseFailures = wrapU64(this.input.mathFnParseFailures + 1n);
  }

  noteTokenListParseFailure(this: Pinned<Parser>): void {
    this.input.tokenListParseFailures = wrapU64(this.input.tokenListParseFailures + 1n);
  }

  /** See `StylesheetExtra.mayRevertRule`. */
  noteMayRevertRule(this: Pinned<Parser>): void {
    this.input.mayRevertRule = true;
  }

  isExhausted(this: Pinned<Parser>): boolean {
    "use inline";
    return !(
      failureOf(() => this.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError) instanceof
      ThrownParseErrorParserError
    );
  }

  /**
   * Parse the input until exhaustion and check that it contains no "error"
   * token. See `Token.isParseError`.
   */
  expectNoErrorToken(this: Pinned<Parser>): void {
    for (;;) {
      const result = caught(() => this.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (result instanceof ThrownParseErrorParserError) return;
      const v = result;
      if (
        v.kind === CssTokenKind.Function ||
        v.kind === CssTokenKind.OpenParen ||
        v.kind === CssTokenKind.OpenSquare ||
        v.kind === CssTokenKind.OpenCurly
      ) {
        this.parseNestedBlockAParserVoid(i => {
          i.expectNoErrorToken();
        });
      } else if (tokenIsParseError(v)) {
        throw thrownParseErrorParserError(this.newUnexpectedTokenError(v));
      }
    }
  }

  expectPercentage(this: Pinned<Parser>): f32 {
    const startLocation = this.currentSourceLocation();
    const nonNegative = parserOptsNonNegative(this.flags);
    const tok = this.next();
    if (tok.kind === CssTokenKind.Percentage) {
      const unitValue = tok.unitValue;
      if (!(nonNegative && unitValue < Math.fround(0))) return unitValue;
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectComma(this: Pinned<Parser>): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Comma) return;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /**
   * Parse a `<number-token>` that does not have a fractional part, and
   * return the integer value.
   */
  expectInteger(this: Pinned<Parser>): i32 {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Number) {
      const iv = tok.value.intValue;
      if (iv !== null) return iv;
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /** Parse a `<number-token>` and return the float value. */
  expectNumber(this: Pinned<Parser>): f32 {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Number) return tok.value.value;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectDelim(this: Pinned<Parser>, delim: u8): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Delim) {
      if (tok.value === delim) return;
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectParenthesisBlock(this: Pinned<Parser>): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.OpenParen) return;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectColon(this: Pinned<Parser>): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Colon) return;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectString(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.QuotedString) return tok.value;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectIdent(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Ident) return tok.value;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /**
   * Parse either a `<ident-token>` or a `<string-token>`, and return the
   * unescaped value.
   */
  expectIdentOrString(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Ident) return tok.value;
    if (tok.kind === CssTokenKind.QuotedString) return tok.value;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectIdentMatching(this: Pinned<Parser>, name: Bytes): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Ident) {
      if (eqlCaseInsensitiveAsciiiCheckLength(name, tok.value)) return;
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectFunction(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Function) return tok.value;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectFunctionMatching(this: Pinned<Parser>, name: Bytes): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.Function) {
      const fnName = tok.value;
      if (eqlCaseInsensitiveAsciiiCheckLength(name, fnName)) return;
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  expectCurlyBracketBlock(this: Pinned<Parser>): void {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.OpenCurly) return;
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /** Parse a `<url-token>` and return the unescaped value. */
  expectUrl(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    if (tok.kind === CssTokenKind.UnquotedUrl) return tok.value;
    if (tok.kind === CssTokenKind.Function) {
      const name = tok.value;
      if (eqlCaseInsensitiveAsciiiCheckLength(letters("url"), name)) return this.parseNestedBlock(parser => parser.expectString());
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /**
   * Parse either a `<url-token>` or a `<string-token>`, and return the
   * unescaped value.
   */
  expectUrlOrString(this: Pinned<Parser>): Bytes {
    const startLocation = this.currentSourceLocation();
    const tok = this.next();
    switch (tok.kind) {
      case CssTokenKind.UnquotedUrl:
        return tok.value;
      case CssTokenKind.QuotedString:
        return tok.value;
      case CssTokenKind.Function: {
        const name = tok.value;
        if (eqlCaseInsensitiveAsciiiCheckLength(letters("url"), name)) return this.parseNestedBlock(parser => parser.expectString());
        break;
      }
    }
    throw thrownParseErrorParserError(startLocation.newUnexpectedTokenError(tok));
  }

  /**
   * The source text of the numeric token `next*` returned last, if an f32 may not hold it
   * (`1700000000.25`, `123456.78`) or it touches another number: `5.0.1` is `5.0` and `.1`,
   * whose values print as `5.1`.
   */
  rawNumberText(this: Pinned<Parser>): Bytes | null {
    const cached = this.input.cachedToken;
    if (cached === null) return null;
    const token = cached.token;
    if (!(token.kind === CssTokenKind.Number || token.kind === CssTokenKind.Percentage || token.kind === CssTokenKind.Dimension))
      return null;
    const text = this.sliceFrom(cached.startPosition);
    const before = cut(this.input.tokenizer.src, 0, cached.startPosition);
    const touchesANumber =
      this.nextByte() === ch(".") ||
      startsWithText(text, "+") ||
      (startsWithText(text, ".") && before.length > 0 && isAsciiDigit(before[before.length - 1]));
    const digits = stripPrefix(text, "-") ?? text;
    let count = 0;
    for (const digit of digits) {
      if (digit !== ch("0")) break;
      count++;
    }
    const digits2 = cut(digits, count);
    let count2 = 0;
    for (const item of digits2) {
      if (!isAsciiDigit(item)) break;
      count2++;
    }
    const isLong = count2 > 6 || (count2 === 6 && 6 < digits2.length && digits2[6] === ch("."));
    return isLong || touchesANumber ? text : null;
  }

  /** Like `parseUntilBefore`, but also consume the delimiter token. */
  parseUntilAfter<T_>(this: Pinned<Parser>, delimiters: Delimiters, parseFn: (a: Pinned<Parser>) => T_): T_ {
    "use inline";
    return parseUntilAfter3<T_>(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given, p) => parseFn(p));
  }

  /** Like `parseUntilBefore`, but also consume the delimiter token. */
  parseUntilAfterKeyframe(this: Pinned<Parser>, delimiters: Delimiters, parseFn: (a: Pinned<Parser>) => Pinned<Keyframe>): Keyframe {
    "use inline";
    return parseUntilAfter_KeyframeUnitFn(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given, p) => parseFn(p));
  }

  /** Like `parseUntilBefore`, but also consume the delimiter token. */
  parseUntilAfterAParserVoid(this: Pinned<Parser>, delimiters: Delimiters, parseFn: (a: Pinned<Parser>) => void): void {
    "use inline";
    parseUntilAfter_UnitUnitFn(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given, p) => {
      parseFn(p);
    });
  }

  parseUntilBefore_2<T_ extends { moved(): T_ }>(
    this: Pinned<Parser>,
    delimiters: Delimiters,
    parseFn: (a: Pinned<Parser>) => T_,
  ): Inline<T_> {
    "use inline";
    return parseUntilBefore2(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given: true, p: Pinned<Parser>): T_ => parseFn(p));
  }

  parseUntilBefore<T_ extends U, U = T_ | ThrownParseErrorParserError>(
    this: Pinned<Parser>,
    delimiters: Delimiters,
    parseFn: (a: Pinned<Parser>) => T_,
  ): T_ {
    "use inline";
    return parseUntilBefore<T_, U>(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given: true, p: Pinned<Parser>): T_ =>
      parseFn(p),
    );
  }

  parseUntilBeforeAParserVoid(this: Pinned<Parser>, delimiters: Delimiters, parseFn: (a: Pinned<Parser>) => void): void {
    "use inline";
    parseUntilBefore_UnitUnitFn(this, delimiters, ParseUntilErrorBehavior.Consume, true, (given, p) => {
      parseFn(p);
    });
  }

  parseEntirely<U extends V, V = U | ThrownParseErrorParserError>(
    this: Pinned<Parser>,
    closure: true,
    parsefn: (a: true, b: Pinned<Parser>) => U,
  ): U {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    let result: V;
    try {
      result = parsefn(true, this);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      result = e as V;
    }
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result as U;
  }

  parseEntirely_2<T_ extends { moved(): T_ }>(
    this: Pinned<Parser>,
    closure: true,
    parsefn: (a: true, b: Pinned<Parser>) => T_,
  ): Inline<T_> {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    const result = caught(() => parsefn(true, this), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result.moved();
  }

  parseEntirely_4<T_, C>(this: Pinned<Parser>, closure: C, parsefn: (a: C, b: Pinned<Parser>) => T_): T_ {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    const result = caught(() => parsefn(closure, this), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result;
  }

  parseEntirely_5(
    this: Pinned<Parser>,
    closure: [Pinned<KeyframesListParser>, Bytes],
    parsefn: (a: [Pinned<KeyframesListParser>, Bytes], b: Pinned<Parser>) => Pinned<Keyframe>,
  ): Keyframe {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    const result = caught(() => parsefn(closure, this), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
    return result.moved();
  }

  parseEntirely_3<C>(this: Pinned<Parser>, closure: C, parsefn: (a: C, b: Pinned<Parser>) => void): void {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    const result = failureOf(() => parsefn(closure, this), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
  }

  parseEntirelyAbTrueParserVoid(this: Pinned<Parser>, closure: true, parsefn: (a: true, b: Pinned<Parser>) => void): void {
    // Hand `result` back as-is rather than `?`-unwrapping and re-wrapping
    // it: `T` is often large and this fn has ~160 instantiations.
    const result = failureOf(() => parsefn(true, this), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) this.expectExhausted();
    if (result instanceof ThrownParseErrorParserError) throw result;
  }

  /**
   * Check whether the input is exhausted. That is, if `.next()` would
   * return a token. This ignores whitespace and comments.
   */
  expectExhausted(this: Pinned<Parser>): void {
    const start = this.state();
    const t = caught(() => this.next(), ThrownParseErrorParserError);
    let result2: true | ThrownParseErrorParserError;
    if (!(t instanceof ThrownParseErrorParserError)) {
      result2 = thrownParseErrorParserError(start.sourceLocation().newUnexpectedTokenError(t));
    } else {
      const kind = t.error.kind;
      spareParseErrorParserError(t);
      if (kind.kind === ParserErrorKindTag.basic && kind.value.kind === BasicParseErrorKindTag.end_of_input) result2 = true;
      else unreachable();
    }
    this.reset(start);
    if (result2 instanceof ThrownParseErrorParserError) throw result2;
  }

  skipCdcAndCdo(this: Pinned<Parser>): void {
    "use inline";
    const blockType = this.atStartOf;
    this.atStartOf = null;
    if (blockType !== null) consumeUntilEndOfBlock(blockType, this.input.tokenizer);
    this.input.tokenizer.skipCdcAndCdo();
  }

  skipWhitespace(this: Pinned<Parser>): void {
    "use inline";
    const blockType = this.atStartOf;
    this.atStartOf = null;
    if (blockType !== null) consumeUntilEndOfBlock(blockType, this.input.tokenizer);
    this.input.tokenizer.skipWhitespace();
  }

  next(this: Pinned<Parser>): Token {
    "use inline";
    this.skipWhitespace();
    return this.nextIncludingWhitespaceAndComments();
  }

  /** Same as `Parser.next`, but does not skip whitespace tokens. */
  nextIncludingWhitespace(this: Pinned<Parser>): Token {
    "use inline";
    for (;;) {
      const tok = this.nextIncludingWhitespaceAndComments();
      if (tok.kind !== CssTokenKind.Comment) break;
    }
    return this.input.cachedToken!.token;
  }

  nextByte(this: Pinned<Parser>): u8 | null {
    const byte = this.input.tokenizer.nextByte();
    if ((this.stopBefore & delimitersFromByte(byte)) !== 0) return null;
    return byte;
  }

  reset(this: Pinned<Parser>, state_: ParserState): void {
    this.input.tokenizer.reset(state_);
    this.atStartOf = state_.atStartOf;
    const importRecords = this.importRecords;
    if (importRecords !== null) {
      // Roll back any speculatively-added @import/url() records.
      vecShrinkRetainingCapacity(importRecords, state_.importRecordCount);
    }
  }

  state(this: Pinned<Parser>): ParserState {
    "use inline";
    const importRecords = this.importRecords;
    return new ParserState(
      this.input.tokenizer.position,
      this.input.tokenizer.currentLineStartPosition,
      this.input.tokenizer.currentLineNumber,
      /* importRecordCount */ importRecords !== null ? importRecords.length : 0,
      this.atStartOf,
    );
  }

  /** Same as `Parser.next`, but does not skip whitespace or comment tokens. */
  nextIncludingWhitespaceAndComments(this: Pinned<Parser>): Token {
    const blockType2 = this.atStartOf;
    this.atStartOf = null as BlockType | null;
    if (blockType2 !== null) consumeUntilEndOfBlock(blockType2, this.input.tokenizer);
    const byte = this.input.tokenizer.nextByte();
    if ((this.stopBefore & delimitersFromByte(byte)) !== 0) {
      throw thrownParseErrorParserError(this.newError({ kind: BasicParseErrorKindTag.end_of_input }));
    }
    const tokenStartPosition = this.input.tokenizer.position;
    const cachedToken = this.input.cachedToken;
    const usingCachedToken = cachedToken !== null && cachedToken.startPosition === tokenStartPosition;
    let token: Token;
    if (usingCachedToken) {
      const cachedToken = this.input.cachedToken!;
      this.input.tokenizer.reset(cachedToken.endState);
      token = this.input.cachedToken!.token;
    } else {
      const newToken = this.input.tokenizer.next();
      if (newToken === null) throw thrownParseErrorParserError(this.newError({ kind: BasicParseErrorKindTag.end_of_input }));
      const next = new CachedToken(newToken, tokenStartPosition, this.input.tokenizer.state());
      const old = this.input.cachedToken;
      if (old !== null) old.become(next);
      else this.input.cachedToken = next;
      token = this.input.cachedToken!.token;
    }
    const blockType = blockTypeOpening(token);
    if (blockType !== null) this.atStartOf = blockType as BlockType | null;
    return token;
  }

  /** Create a new unexpected token or EOF ParseError at the current location */
  newErrorForNextToken(this: Pinned<Parser>): ParseError {
    const t = caught(() => this.next(), ThrownParseErrorParserError);
    if (t instanceof ThrownParseErrorParserError) return t.error.moved();
    return this.newError({ kind: BasicParseErrorKindTag.unexpected_token, value: t });
  }
}

function parserParseEmpty(given: Pinned<Parser>): void {
  "use inline";
}

const DELIMITERS_NONE: Delimiters = 0;

function delimitersFromByte(byte: u8 | null): Delimiters {
  "use inline";
  if (byte !== null) return DELIMITERS_TABLE_AT_HAND[byte];
  return 0;
}

export class ParserInput implements Value {
  constructor(
    readonly tokenizer: Inline<Pinned<Tokenizer>>,
    public cachedToken: Pinned<CachedToken> | null,
    public nestingDepth: u32,
    readonly stackCheck: StackCheck,
    /** Sticky, so backtracking and error recovery can't hide a block that was skipped for lack of stack. */
    public outOfStack: boolean,
    /**
     * Set once a nested block fails to parse and the end of input is reached
     * without ever finding its closing token, i.e. the stylesheet is
     * truncated somewhere inside that block. Everything from
     * `startPosition` to the end of input is inside the unclosed block, so
     * re-parsing any block in that range can only fail the same way again.
     * `parseNestedBlock` uses this to fail such attempts immediately
     * instead of re-scanning (and re-recursing through) the truncated
     * suffix once per backtracking alternative per nesting level.
     */
    public unclosedBlockAtEof: UnclosedBlockAtEof | null,
    public mathFnParseFailures: u64,
    /**
     * Monotonic count of raw token-list parse failures
     * (`TokenList.parseInto`). A token-list parse is context-free: it
     * fails or succeeds the same way every time it runs over the same
     * tokens at the same block-nesting depth. Backtracking callers sample
     * this before an alternative that buffers token lists internally; if it
     * grew, re-parsing the same range through another token-list-based
     * alternative is guaranteed to fail again, so they propagate the error
     * instead of retrying (which is exponential in the nesting depth).
     */
    public tokenListParseFailures: u64,
    /** See `StylesheetExtra.mayRevertRule`. */
    public mayRevertRule: boolean,
  ) {}

  /** Create a `ParserInput` borrowing `code` and an arena for unescaped strings. */
  static new(code: Bytes): ParserInput {
    "use inline";
    return new ParserInput(
      Tokenizer.initWithArena(code),
      /* cachedToken */ null,
      /* nestingDepth */ 0,
      init(),
      /* outOfStack */ false,
      /* unclosedBlockAtEof */ null,
      /* mathFnParseFailures */ 0n,
      /* tokenListParseFailures */ 0n,
      /* mayRevertRule */ false,
    );
  }
}

/** See `ParserInput.unclosedBlockAtEof`. */
class UnclosedBlockAtEof implements Value {
  constructor(
    /** Position of the first token inside the earliest known unclosed block. */
    readonly startPosition: usize,
    /**
     * Tokenizer state at the end of input, captured when the unclosed block
     * was discovered.
     */
    readonly eofState: ParserState,
  ) {}

  withStartPosition(value: usize): UnclosedBlockAtEof {
    "use inline";
    return new UnclosedBlockAtEof(value, this.eofState);
  }
}

/**
 * A capture of the internal state of a `Parser` (including the position
 * within the input), obtained from the `Parser.position` method.
 */
export class ParserState implements Value {
  constructor(
    readonly position: usize,
    readonly currentLineStartPosition: usize,
    readonly currentLineNumber: u32,
    readonly importRecordCount: u32,
    readonly atStartOf: BlockType | null,
  ) {}

  sourceLocation(): SourceLocation {
    "use inline";
    // `currentLineStartPosition` is maintained with wrapping arithmetic
    // (see `consume4byteIntro`), so the inverse must wrap as well.
    const column = wrappingSub(this.position, this.currentLineStartPosition) + 1;
    return new SourceLocation(this.currentLineNumber, column);
  }
}

const enum BlockType {
  Parenthesis,
  SquareBracket,
  CurlyBracket,
}

function blockTypeOpening(token: Token): BlockType | null {
  "use inline";
  switch (token.kind) {
    case CssTokenKind.Function:
    case CssTokenKind.OpenParen:
      return BlockType.Parenthesis;
    case CssTokenKind.OpenSquare:
      return BlockType.SquareBracket;
    case CssTokenKind.OpenCurly:
      return BlockType.CurlyBracket;
    default:
      return null;
  }
}

function blockTypeClosing(token: Token): BlockType | null {
  "use inline";
  switch (token.kind) {
    case CssTokenKind.CloseParen:
      return BlockType.Parenthesis;
    case CssTokenKind.CloseSquare:
      return BlockType.SquareBracket;
    case CssTokenKind.CloseCurly:
      return BlockType.CurlyBracket;
    default:
      return null;
  }
}

/** Parse the *An+B* notation, as found in the `:nth-child()` selector. */
export function parseNth(input: Pinned<Parser>): [i32, i32] {
  const tok = input.next();
  switch (tok.kind) {
    case CssTokenKind.Number: {
      const b = tok.value.intValue;
      if (b !== null) return [0, b];
      break;
    }
    case CssTokenKind.Dimension: {
      const d = tok.value;
      const a = d.num.intValue;
      if (a !== null) {
        const unit = d.unit;
        if (eqlCaseInsensitiveAsciiiCheckLength(unit, letters("n"))) return parseB(input, a);
        if (eqlCaseInsensitiveAsciiiCheckLength(unit, letters("n-"))) return parseSignlessB(input, a, -1);
        const b = parseNDashDigits(unit);
        if (b !== null) return [a, b];
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: unit }));
      }
      break;
    }
    case CssTokenKind.Ident: {
      const value = tok.value;
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("even"))) return [2, 0];
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("odd"))) return [2, 1];
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("n"))) return parseB(input, 1);
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("-n"))) return parseB(input, -1);
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("n-"))) return parseSignlessB(input, 1, -1);
      if (eqlCaseInsensitiveAsciiiCheckLength(value, letters("-n-"))) return parseSignlessB(input, -1, -1);
      let slice: Bytes;
      let a: i32;
      if (value.length > 0 && value[0] === ch("-")) {
        slice = cut(value, 1);
        a = -1;
      } else {
        slice = value;
        a = 1;
      }
      const b = parseNDashDigits(slice);
      if (b !== null) return [a, b];
      throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value }));
    }
    case CssTokenKind.Delim:
      if (tok.value === 43) {
        const nextTok = input.nextIncludingWhitespace();
        if (nextTok.kind === CssTokenKind.Ident) {
          const str = nextTok.value;
          if (eqlCaseInsensitiveAsciiiCheckLength(str, letters("n"))) return parseB(input, 1);
          if (eqlCaseInsensitiveAsciiiCheckLength(str, letters("n-"))) return parseSignlessB(input, 1, -1);
          const b = parseNDashDigits(str);
          if (b !== null) return [1, b];
          throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: str }));
        }
        throw thrownParseErrorParserError(input.newUnexpectedTokenError(nextTok));
      }
      break;
  }
  throw thrownParseErrorParserError(input.newUnexpectedTokenError(tok));
}

function parseB(input: Pinned<Parser>, a: i32): [i32, i32] {
  const start = input.state();
  const result = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) {
    input.reset(start);
    return [a, 0];
  }
  const tok = result;
  if (tok.kind === CssTokenKind.Delim) {
    const d = tok.value;
    if (d === 43) return parseSignlessB(input, a, 1);
    if (d === 45) return parseSignlessB(input, a, -1);
  }
  if (tok.kind === CssTokenKind.Number) {
    const n = tok.value;
    const intValue = n.intValue;
    if (n.hasSign && intValue !== null) return [a, intValue];
  }
  input.reset(start);
  return [a, 0];
}

function parseSignlessB(input: Pinned<Parser>, a: i32, bSign: i32): [i32, i32] {
  const tok = input.next();
  if (tok.kind === CssTokenKind.Number) {
    const n = tok.value;
    const b = n.intValue;
    if (!n.hasSign && b !== null) return [a, Math.imul(bSign, b) | 0];
  }
  throw thrownParseErrorParserError(input.newUnexpectedTokenError(tok));
}

function parseNDashDigits(str: Bytes): i32 | null {
  if (
    str.length >= 3 &&
    eqlCaseInsensitiveAsciiiCheckLength(cut(str, 0, 2), letters("n-")) &&
    allFrom(2, str.length, i => {
      const b = str[i];
      return b >= ch("0") && b <= ch("9");
    })
  ) {
    // Include the minus sign
    return parseNumberSaturate(cut(str, 1));
  }
  return null;
}

function parseNumberSaturate(string_: Bytes): i32 | null {
  const input = pinned(ParserInput.new(string_));
  const parser = pinned(Parser.new(input, null, cssParser_1InternalBitFlagsDefault(), null));
  const result = caught(() => parser.nextIncludingWhitespaceAndComments(), ThrownParseErrorParserError, spareParseErrorParserError);
  if (result instanceof ThrownParseErrorParserError) return null;
  const tok = result;
  let int_: i32;
  if (tok.kind === CssTokenKind.Number) {
    const i = tok.value.intValue;
    if (i !== null) int_ = i;
    else return null;
  } else {
    return null;
  }
  if (!parser.isExhausted()) return null;
  return int_;
}

class CachedToken implements Value {
  constructor(
    public token: Token,
    public startPosition: usize,
    public endState: ParserState,
  ) {}

  become(this: Pinned<CachedToken>, other: CachedToken): void {
    this.token = other.token;
    this.startPosition = other.startPosition;
    this.endState = other.endState;
  }
}

class Tokenizer implements Value {
  constructor(
    public src: Bytes,
    public position: usize,
    public currentLineStartPosition: usize,
    public currentLineNumber: u32,
  ) {}

  static initWithArena(src: Bytes): Tokenizer {
    return new Tokenizer(src, /* position */ 0, /* currentLineStartPosition */ 0, /* currentLineNumber */ 0);
  }

  state(this: Pinned<Tokenizer>): ParserState {
    "use inline";
    return new ParserState(
      this.position,
      this.currentLineStartPosition,
      this.currentLineNumber,
      /* importRecordCount */ 0,
      /* atStartOf */ null,
    );
  }

  skipWhitespace(this: Pinned<Tokenizer>): void {
    while (!this.isEof()) {
      // todo_stuff.match_byte
      switch (this.nextByteUnchecked()) {
        case ch(" "):
        case 9:
          this.advance(1);
          break;
        case 10:
        case 12:
        case 13:
          this.consumeNewline();
          break;
        case ch("/"):
          if (this.startsWith(letters("/*"))) this.consumeComment();
          else return;
          break;
        default:
          return;
      }
    }
  }

  currentSourceLocation(this: Pinned<Tokenizer>): SourceLocation {
    "use inline";
    // `currentLineStartPosition` is maintained with wrapping arithmetic
    // (see `consume4byteIntro`), so the inverse must wrap as well.
    const column = wrappingSub(this.position, this.currentLineStartPosition) + 1;
    return new SourceLocation(this.currentLineNumber, column);
  }

  isEof(this: Pinned<Tokenizer>): boolean {
    return this.position >= this.src.length;
  }

  /** Return error if it is eof. */
  next(this: Pinned<Tokenizer>): Token | null {
    return this.nextImpl();
  }

  nextImpl(this: Pinned<Tokenizer>): Token | null {
    if (this.isEof()) return null;
    // todo_stuff.match_byte
    const b = this.byteAt(0);
    switch (b) {
      case ch(" "):
      case 9:
        return this.consumeWhitespace(false);
      case 10:
      case FORM_FEED_BYTE:
      case 13:
        return this.consumeWhitespace(true);
      case ch('"'):
        return this.consumeString(false);
      case ch("#"): {
        this.advance(1);
        if (this.isIdentStart()) return { kind: CssTokenKind.IdHash, value: this.consumeName() };
        let isEof = !this.isEof();
        if (isEof) {
          switch (this.nextByteUnchecked()) {
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
            case 45:
              isEof = true;
              break;
            default:
              isEof = false;
          }
        }
        if (isEof) return { kind: CssTokenKind.UnrestrictedHash, value: this.consumeName() };
        return { kind: CssTokenKind.Delim, value: 35 };
      }
      case ch("$"):
        if (this.startsWith(letters("$="))) {
          this.advance(2);
          return { kind: CssTokenKind.SuffixMatch };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 36 };
      case ch("'"):
        return this.consumeString(true);
      case ch("("):
        this.advance(1);
        return { kind: CssTokenKind.OpenParen };
      case ch(")"):
        this.advance(1);
        return { kind: CssTokenKind.CloseParen };
      case ch("*"):
        if (this.startsWith(letters("*="))) {
          this.advance(2);
          return { kind: CssTokenKind.SubstringMatch };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 42 };
      case ch("+"):
        if (
          (this.hasAtLeast(1) && isAsciiDigit(this.byteAt(1))) ||
          (this.hasAtLeast(2) && this.byteAt(1) === ch(".") && isAsciiDigit(this.byteAt(2)))
        ) {
          return this.consumeNumeric();
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 43 };
      case ch(","):
        this.advance(1);
        return { kind: CssTokenKind.Comma };
      case ch("-"):
        if (
          (this.hasAtLeast(1) && isAsciiDigit(this.byteAt(1))) ||
          (this.hasAtLeast(2) && this.byteAt(1) === ch(".") && isAsciiDigit(this.byteAt(2)))
        ) {
          return this.consumeNumeric();
        }
        if (this.startsWith(letters("-->"))) {
          this.advance(3);
          return { kind: CssTokenKind.Cdc };
        }
        if (this.isIdentStart()) return this.consumeIdentLike();
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 45 };
      case ch("."):
        if (this.hasAtLeast(1) && isAsciiDigit(this.byteAt(1))) return this.consumeNumeric();
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 46 };
      case ch("/"):
        if (this.startsWith(letters("/*"))) return { kind: CssTokenKind.Comment, value: this.consumeComment() };
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 47 };
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
        return this.consumeNumeric();
      case ch(":"):
        this.advance(1);
        return { kind: CssTokenKind.Colon };
      case ch(";"):
        this.advance(1);
        return { kind: CssTokenKind.Semicolon };
      case ch("<"):
        if (this.startsWith(letters("<!--"))) {
          this.advance(4);
          return { kind: CssTokenKind.Cdo };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 60 };
      case ch("@"):
        this.advance(1);
        if (this.isIdentStart()) return { kind: CssTokenKind.AtKeyword, value: this.consumeName() };
        return { kind: CssTokenKind.Delim, value: 64 };
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("_"):
      case 0:
        return this.consumeIdentLike();
      case ch("["):
        this.advance(1);
        return { kind: CssTokenKind.OpenSquare };
      case ch("\\"):
        if (!this.hasNewlineAt(1)) return this.consumeIdentLike();
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 92 };
      case ch("]"):
        this.advance(1);
        return { kind: CssTokenKind.CloseSquare };
      case ch("^"):
        if (this.startsWith(letters("^="))) {
          this.advance(2);
          return { kind: CssTokenKind.PrefixMatch };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 94 };
      case ch("{"):
        this.advance(1);
        return { kind: CssTokenKind.OpenCurly };
      case ch("|"):
        if (this.startsWith(letters("|="))) {
          this.advance(2);
          return { kind: CssTokenKind.DashMatch };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 124 };
      case ch("}"):
        this.advance(1);
        return { kind: CssTokenKind.CloseCurly };
      case ch("~"):
        if (this.startsWith(letters("~="))) {
          this.advance(2);
          return { kind: CssTokenKind.IncludeMatch };
        }
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: 126 };
      default:
        if (!isAsciiCode(b)) return this.consumeIdentLike();
        this.advance(1);
        return { kind: CssTokenKind.Delim, value: b };
    }
  }

  reset(this: Pinned<Tokenizer>, state: ParserState): void {
    "use inline";
    this.position = state.position;
    this.currentLineStartPosition = state.currentLineStartPosition;
    this.currentLineNumber = state.currentLineNumber;
  }

  skipCdcAndCdo(this: Pinned<Tokenizer>): void {
    while (!this.isEof()) {
      // todo_stuff.match_byte
      switch (this.nextByteUnchecked()) {
        case ch(" "):
        case 9:
          this.advance(1);
          break;
        case 10:
        case 12:
        case 13:
          this.consumeNewline();
          break;
        case ch("/"):
          if (this.startsWith(letters("/*"))) this.consumeComment();
          else return;
          break;
        case ch("<"):
          if (this.startsWith(letters("<!--"))) this.advance(4);
          else return;
          break;
        case ch("-"):
          if (this.startsWith(letters("-->"))) this.advance(3);
          else return;
          break;
        default:
          return;
      }
    }
  }

  consumeNumeric(this: Pinned<Tokenizer>): Token {
    // Parse [+-]?\d*(\.\d+)?([eE][+-]?\d+)?
    // But this is always called so that there is at least one digit in \d*(\.\d+)?
    // Do all the math in f64 so that large numbers overflow to +/-inf
    // and i32::{MIN, MAX} are within range.
    let hasSign: boolean;
    const nextByteUnchecked = this.nextByteUnchecked();
    let sign: number;
    if (nextByteUnchecked === ch("-")) {
      hasSign = true;
      sign = -1;
    } else if (nextByteUnchecked === ch("+")) {
      hasSign = true;
      sign = 1;
    } else {
      hasSign = false;
      sign = 1;
    }
    if (hasSign) this.advance(1);
    let integralPart: number = 0;
    for (;;) {
      const digit = byteToDecimalDigit(this.nextByteUnchecked());
      if (digit === null) break;
      integralPart = integralPart * 10 + digit;
      this.advance(1);
      if (this.isEof()) break;
    }
    let isInteger: boolean = true;
    let fractionalPart: number = 0;
    if (this.hasAtLeast(1) && this.nextByteUnchecked() === ch(".") && isAsciiDigit(this.byteAt(1))) {
      isInteger = false;
      // Consume '.'
      this.advance(1);
      let factor: number = 0.1;
      for (;;) {
        const digit = byteToDecimalDigit(this.nextByteUnchecked());
        if (digit === null) break;
        fractionalPart += digit * factor;
        factor *= 0.1;
        this.advance(1);
        if (this.isEof()) break;
      }
    }
    let value: number = sign * (integralPart + fractionalPart);
    if (this.hasAtLeast(1)) {
      const nextByteUnchecked = this.nextByteUnchecked();
      if (nextByteUnchecked === 101 || nextByteUnchecked === 69) {
        if (
          isAsciiDigit(this.byteAt(1)) ||
          (this.hasAtLeast(2) && holdsFor(this.byteAt(1), byteAt => byteAt === 43 || byteAt === 45) && isAsciiDigit(this.byteAt(2)))
        ) {
          isInteger = false;
          this.advance(1);
          const nextByteUnchecked = this.nextByteUnchecked();
          let hasSign: boolean;
          let sign: number;
          if (nextByteUnchecked === ch("-")) {
            hasSign = true;
            sign = -1;
          } else if (nextByteUnchecked === ch("+")) {
            hasSign = true;
            sign = 1;
          } else {
            hasSign = false;
            sign = 1;
          }
          if (hasSign) this.advance(1);
          let exponent: number = 0;
          for (;;) {
            const digit = byteToDecimalDigit(this.nextByteUnchecked());
            if (digit === null) break;
            exponent = exponent * 10 + digit;
            this.advance(1);
            if (this.isEof()) break;
          }
          value *= numberPowf(+10, +(sign * exponent));
        }
      }
    }
    // Saturating cast.
    const intValue = isInteger ? i32OfFloat(value) : null;
    if (!this.isEof() && this.nextByteUnchecked() === ch("%")) {
      this.advance(1);
      return { kind: CssTokenKind.Percentage, hasSign, unitValue: Math.fround(value / 100), intValue };
    }
    if (this.isIdentStart()) {
      const unit = this.consumeName();
      return { kind: CssTokenKind.Dimension, value: new Dimension(new Num(hasSign, Math.fround(value), intValue), unit) };
    }
    return { kind: CssTokenKind.Number, value: new Num(hasSign, Math.fround(value), intValue) };
  }

  consumeWhitespace<NEWLINE extends Exact<boolean>>(this: Pinned<Tokenizer>, newline: NEWLINE): Token {
    const startPosition = this.position;
    if (newline) this.consumeNewline();
    else this.advance(1);
    outer: while (!this.isEof()) {
      // todo_stuff.match_byte
      switch (this.nextByteUnchecked()) {
        case ch(" "):
        case 9:
          this.advance(1);
          break;
        case 10:
        case FORM_FEED_BYTE:
        case 13:
          this.consumeNewline();
          break;
        default:
          break outer;
      }
    }
    return { kind: CssTokenKind.Whitespace, value: this.sliceFrom(startPosition) };
  }

  consumeString<SINGLE_QUOTE extends Exact<boolean>>(this: Pinned<Tokenizer>, singleQuote: SINGLE_QUOTE): Token {
    "use inline";
    const [str, bad] = this.consumeQuotedString(singleQuote);
    if (bad) return { kind: CssTokenKind.BadString, value: str };
    return { kind: CssTokenKind.QuotedString, value: str };
  }

  consumeIdentLike(this: Pinned<Tokenizer>): Token {
    const value = this.consumeName();
    if (!this.isEof() && this.nextByteUnchecked() === ch("(")) {
      this.advance(1);
      if (eqlCaseInsensitiveAsciiCheckLength(value, letters("url"))) {
        const tok = this.consumeUnquotedUrl();
        if (tok !== null) return tok;
      }
      return { kind: CssTokenKind.Function, value };
    }
    return { kind: CssTokenKind.Ident, value };
  }

  consumeName(this: Pinned<Tokenizer>): Bytes {
    const startPos = this.position;
    let valueBytes: CopyOnWriteStr;
    outer: for (;;) {
      if (this.isEof()) return this.sliceFrom(startPos);
      const nextByteUnchecked = this.nextByteUnchecked();
      switch (nextByteUnchecked) {
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
        case ch("g"):
        case ch("h"):
        case ch("i"):
        case ch("j"):
        case ch("k"):
        case ch("l"):
        case ch("m"):
        case ch("n"):
        case ch("o"):
        case ch("p"):
        case ch("q"):
        case ch("r"):
        case ch("s"):
        case ch("t"):
        case ch("u"):
        case ch("v"):
        case ch("w"):
        case ch("x"):
        case ch("y"):
        case ch("z"):
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
        case ch("G"):
        case ch("H"):
        case ch("I"):
        case ch("J"):
        case ch("K"):
        case ch("L"):
        case ch("M"):
        case ch("N"):
        case ch("O"):
        case ch("P"):
        case ch("Q"):
        case ch("R"):
        case ch("S"):
        case ch("T"):
        case ch("U"):
        case ch("V"):
        case ch("W"):
        case ch("X"):
        case ch("Y"):
        case ch("Z"):
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("_"):
        case ch("-"):
          this.advance(1);
          continue;
        case ch("\\"):
        case 0:
          valueBytes = { kind: CopyOnWriteStrKind.Borrowed, value: this.sliceFrom(startPos) } as CopyOnWriteStr;
          break outer;
      }
      if (nextByteUnchecked >= 128 && nextByteUnchecked <= 191) {
        this.consumeContinuationByte();
        continue;
      }
      if (nextByteUnchecked >= 192 && nextByteUnchecked <= 239) {
        this.advance(1);
        continue;
      }
      switch (nextByteUnchecked) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255:
          this.consume4byteIntro();
          continue;
      }
      return this.sliceFrom(startPos);
    }
    outer: while (!this.isEof()) {
      const b = this.nextByteUnchecked();
      switch (b) {
        case ch("a"):
        case ch("b"):
        case ch("c"):
        case ch("d"):
        case ch("e"):
        case ch("f"):
        case ch("g"):
        case ch("h"):
        case ch("i"):
        case ch("j"):
        case ch("k"):
        case ch("l"):
        case ch("m"):
        case ch("n"):
        case ch("o"):
        case ch("p"):
        case ch("q"):
        case ch("r"):
        case ch("s"):
        case ch("t"):
        case ch("u"):
        case ch("v"):
        case ch("w"):
        case ch("x"):
        case ch("y"):
        case ch("z"):
        case ch("A"):
        case ch("B"):
        case ch("C"):
        case ch("D"):
        case ch("E"):
        case ch("F"):
        case ch("G"):
        case ch("H"):
        case ch("I"):
        case ch("J"):
        case ch("K"):
        case ch("L"):
        case ch("M"):
        case ch("N"):
        case ch("O"):
        case ch("P"):
        case ch("Q"):
        case ch("R"):
        case ch("S"):
        case ch("T"):
        case ch("U"):
        case ch("V"):
        case ch("W"):
        case ch("X"):
        case ch("Y"):
        case ch("Z"):
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("_"):
        case ch("-"): {
          this.advance(1);
          const ref = new Ref<CopyOnWriteStr>(valueBytes);
          ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
          valueBytes = ref.value;
          continue;
        }
        case ch("\\"): {
          if (this.hasNewlineAt(1)) break outer;
          this.advance(1);
          const ref = new Ref<CopyOnWriteStr>(valueBytes);
          this.consumeEscapeAndWrite(ref);
          valueBytes = ref.value;
          continue;
        }
        case 0: {
          this.advance(1);
          const ref = new Ref<CopyOnWriteStr>(valueBytes);
          ref.value = copyOnWriteStrAppend(ref.value, REPLACEMENT_CHAR_UNICODE);
          valueBytes = ref.value;
          continue;
        }
      }
      if (b >= 128 && b <= 191) {
        this.consumeContinuationByte();
        const ref = new Ref<CopyOnWriteStr>(valueBytes);
        ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
        valueBytes = ref.value;
        continue;
      }
      if (b >= 192 && b <= 239) {
        this.advance(1);
        const ref = new Ref<CopyOnWriteStr>(valueBytes);
        ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
        valueBytes = ref.value;
        continue;
      }
      switch (b) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255: {
          this.consume4byteIntro();
          const ref = new Ref<CopyOnWriteStr>(valueBytes);
          ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
          valueBytes = ref.value;
          continue;
        }
      }
      break;
    }
    return copyOnWriteStrToSlice(valueBytes);
  }

  consumeQuotedString<SINGLE_QUOTE extends Exact<boolean>>(this: Pinned<Tokenizer>, singleQuote: SINGLE_QUOTE): [Bytes, boolean] {
    // Skip the initial quote
    this.advance(1);
    const startPos = this.position;
    let stringBytes: CopyOnWriteStr;
    outer: for (;;) {
      if (this.isEof()) return [this.sliceFrom(startPos), false];
      const nextByteUnchecked = this.nextByteUnchecked();
      switch (nextByteUnchecked) {
        case ch('"'):
          if (!singleQuote) {
            const value = this.sliceFrom(startPos);
            this.advance(1);
            return [value, false];
          }
          this.advance(1);
          continue;
        case ch("'"):
          if (singleQuote) {
            const value = this.sliceFrom(startPos);
            this.advance(1);
            return [value, false];
          }
          this.advance(1);
          continue;
        case ch("\\"):
        case 0:
          // The CSS spec says NULL bytes should be turned into replacement chars: 0xFFFD
          stringBytes = { kind: CopyOnWriteStrKind.Borrowed, value: this.sliceFrom(startPos) } as CopyOnWriteStr;
          break outer;
        case 10:
        case 13:
        case FORM_FEED_BYTE:
          return [this.sliceFrom(startPos), true];
      }
      if (nextByteUnchecked >= 128 && nextByteUnchecked <= 191) {
        this.consumeContinuationByte();
        continue;
      }
      switch (nextByteUnchecked) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255:
          this.consume4byteIntro();
          continue;
      }
      this.advance(1);
    }
    outer: while (!this.isEof()) {
      const b = this.nextByteUnchecked();
      // todo_stuff.match_byte
      matched: {
        switch (b) {
          case 10:
          case 13:
          case FORM_FEED_BYTE:
            return [copyOnWriteStrToSlice(stringBytes), true];
          case ch('"'):
            this.advance(1);
            if (!singleQuote) break outer;
            break matched;
          case ch("'"):
            this.advance(1);
            if (singleQuote) break outer;
            break matched;
          case ch("\\"):
            this.advance(1);
            if (!this.isEof()) {
              // todo_stuff.match_byte
              const nextByteUnchecked = this.nextByteUnchecked();
              if (nextByteUnchecked === 10 || nextByteUnchecked === FORM_FEED_BYTE || nextByteUnchecked === 13) {
                // Escaped newline
                this.consumeNewline();
              } else {
                const ref = new Ref<CopyOnWriteStr>(stringBytes);
                this.consumeEscapeAndWrite(ref);
                stringBytes = ref.value;
              }
            }
            // else: escaped EOF, do nothing.
            continue;
          case 0: {
            this.advance(1);
            const ref = new Ref<CopyOnWriteStr>(stringBytes);
            ref.value = copyOnWriteStrAppend(ref.value, REPLACEMENT_CHAR_UNICODE);
            stringBytes = ref.value;
            continue;
          }
        }
        if (b >= 128 && b <= 191) {
          this.consumeContinuationByte();
          break matched;
        }
        switch (b) {
          case 240:
          case 241:
          case 242:
          case 243:
          case 244:
          case 245:
          case 246:
          case 247:
          case 248:
          case 249:
          case 250:
          case 251:
          case 252:
          case 253:
          case 254:
          case 255:
            this.consume4byteIntro();
            break matched;
        }
        this.advance(1);
      }
      const ref = new Ref<CopyOnWriteStr>(stringBytes);
      ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
      stringBytes = ref.value;
    }
    return [copyOnWriteStrToSlice(stringBytes), false];
  }

  consumeUnquotedUrl(this: Pinned<Tokenizer>): Token | null {
    // This is only called after "url(", so the current position is a code point boundary.
    const startPosition = this.position;
    const fromStart = cut(this.src, this.position);
    let newlines: u32 = 0;
    let lastNewline: usize = 0;
    let foundPrintableChar: boolean = false;
    let offset: usize = 0;
    outer: for (;;) {
      if (offset >= fromStart.length) {
        this.position = this.src.length;
        offset++;
        break;
      }
      const b = fromStart[offset];
      // todo_stuff.match_byte
      switch (b) {
        case ch(" "):
        case 9:
          break;
        case 10:
        case FORM_FEED_BYTE:
          newlines = (newlines + 1) >>> 0;
          lastNewline = offset;
          break;
        case 13:
          if (offset + 1 < fromStart.length && fromStart[offset + 1] !== 10) {
            newlines = (newlines + 1) >>> 0;
            lastNewline = offset;
          }
          break;
        case ch('"'):
        case ch("'"):
          // Do not advance
          return null;
        case ch(")"):
          this.position += offset + 1;
          offset++;
          break outer;
        default:
          this.position += offset;
          foundPrintableChar = true;
          offset++;
          break outer;
      }
      offset++;
    }
    if (newlines > 0) {
      this.currentLineNumber = (this.currentLineNumber + newlines) >>> 0;
      this.currentLineStartPosition = startPosition + lastNewline + 1;
    }
    if (foundPrintableChar) return this.consumeUnquotedUrlInternal();
    return { kind: CssTokenKind.UnquotedUrl, value: NOTHING };
  }

  consumeUnquotedUrlInternal(this: Pinned<Tokenizer>): Token {
    const startPos = this.position;
    let stringBytes: CopyOnWriteStr;
    outer: for (;;) {
      if (this.isEof()) return { kind: CssTokenKind.UnquotedUrl, value: this.sliceFrom(startPos) };
      // todo_stuff.match_byte
      const nextByteUnchecked = this.nextByteUnchecked();
      switch (nextByteUnchecked) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
        case FORM_FEED_BYTE: {
          const value: CopyOnWriteStr = { kind: CopyOnWriteStrKind.Borrowed, value: this.sliceFrom(startPos) };
          return this.consumeUrlEnd(startPos, value);
        }
        case ch(")"): {
          const value = this.sliceFrom(startPos);
          this.advance(1);
          return { kind: CssTokenKind.UnquotedUrl, value };
        }
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
        case 11:
        case 14:
        case 15:
        case 16:
        case 17:
        case 18:
        case 19:
        case 20:
        case 21:
        case 22:
        case 23:
        case 24:
        case 25:
        case 26:
        case 27:
        case 28:
        case 29:
        case 30:
        case 31:
        case 127:
        case ch('"'):
        case ch("'"):
        case ch("("):
          // non-printable / not valid in this context
          this.advance(1);
          return this.consumeBadUrl(startPos);
        case ch("\\"):
        case 0:
          stringBytes = { kind: CopyOnWriteStrKind.Borrowed, value: this.sliceFrom(startPos) } as CopyOnWriteStr;
          break outer;
      }
      if (nextByteUnchecked >= 128 && nextByteUnchecked <= 191) {
        this.consumeContinuationByte();
        continue;
      }
      switch (nextByteUnchecked) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255:
          this.consume4byteIntro();
          continue;
      }
      // ASCII or other leading byte.
      this.advance(1);
    }
    outer: while (!this.isEof()) {
      const b = this.nextByteUnchecked();
      // todo_stuff.match_byte
      switch (b) {
        case ch(" "):
        case 9:
        case 10:
        case 13:
        case FORM_FEED_BYTE:
          return this.consumeUrlEnd(startPos, stringBytes);
        case ch(")"):
          this.advance(1);
          break outer;
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
        case 11:
        case 14:
        case 15:
        case 16:
        case 17:
        case 18:
        case 19:
        case 20:
        case 21:
        case 22:
        case 23:
        case 24:
        case 25:
        case 26:
        case 27:
        case 28:
        case 29:
        case 30:
        case 31:
        case 127:
        case ch('"'):
        case ch("'"):
        case ch("("):
          this.advance(1);
          return this.consumeBadUrl(startPos);
        case ch("\\"): {
          this.advance(1);
          if (this.hasNewlineAt(0)) return this.consumeBadUrl(startPos);
          const ref = new Ref<CopyOnWriteStr>(stringBytes);
          this.consumeEscapeAndWrite(ref);
          stringBytes = ref.value;
          continue;
        }
        case 0: {
          this.advance(1);
          const ref = new Ref<CopyOnWriteStr>(stringBytes);
          ref.value = copyOnWriteStrAppend(ref.value, REPLACEMENT_CHAR_UNICODE);
          stringBytes = ref.value;
          continue;
        }
      }
      if (b >= 128 && b <= 191) {
        this.consumeContinuationByte();
        const ref = new Ref<CopyOnWriteStr>(stringBytes);
        ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
        stringBytes = ref.value;
        continue;
      }
      switch (b) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255: {
          this.consume4byteIntro();
          const ref = new Ref<CopyOnWriteStr>(stringBytes);
          ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
          stringBytes = ref.value;
          continue;
        }
      }
      this.advance(1);
      const ref = new Ref<CopyOnWriteStr>(stringBytes);
      ref.value = copyOnWriteStrAppend(ref.value, oneByte(b));
      stringBytes = ref.value;
    }
    return { kind: CssTokenKind.UnquotedUrl, value: copyOnWriteStrToSlice(stringBytes) };
  }

  consumeUrlEnd(this: Pinned<Tokenizer>, startPos: usize, string_: CopyOnWriteStr): Token {
    outer: while (!this.isEof()) {
      // todo_stuff.match_byte
      const b = this.nextByteUnchecked();
      switch (b) {
        case ch(")"):
          this.advance(1);
          break outer;
        case ch(" "):
        case 9:
          this.advance(1);
          break;
        case 10:
        case FORM_FEED_BYTE:
        case 13:
          this.consumeNewline();
          break;
        default:
          this.consumeKnownByte(b);
          return this.consumeBadUrl(startPos);
      }
    }
    return { kind: CssTokenKind.UnquotedUrl, value: copyOnWriteStrToSlice(string_) };
  }

  consumeBadUrl(this: Pinned<Tokenizer>, startPos: usize): Token {
    // Consume up to the closing )
    while (!this.isEof()) {
      // todo_stuff.match_byte
      const b = this.nextByteUnchecked();
      switch (b) {
        case ch(")"): {
          const contents = this.sliceFrom(startPos);
          // Skip an escaped ')' or '\'
          this.advance(1);
          return { kind: CssTokenKind.BadUrl, value: contents };
        }
        case ch("\\"): {
          this.advance(1);
          const b = this.nextByte();
          if (b !== null) {
            if (b === ch(")") || b === ch("\\")) this.advance(1);
          }
          break;
        }
        case 10:
        case FORM_FEED_BYTE:
        case 13:
          this.consumeNewline();
          break;
        default:
          this.consumeKnownByte(b);
      }
    }
    return { kind: CssTokenKind.BadUrl, value: this.sliceFrom(startPos) };
  }

  consumeEscapeAndWrite(this: Pinned<Tokenizer>, bytes: Ref<CopyOnWriteStr>): void {
    const val = this.consumeEscape();
    const utf8bytes = zeros(4);
    const c = fromU32(val) ?? 65533;
    const length = storeWtf8(utf8bytes, c);
    const len = latin1(utf8bytes.subarray(0, length)).length;
    bytes.value = copyOnWriteStrAppend(bytes.value, cut(utf8bytes, 0, len));
  }

  consumeEscape(this: Pinned<Tokenizer>): u32 {
    // Unicode replacement character
    if (this.isEof()) return 65533;
    // todo_stuff.match_byte
    switch (this.nextByteUnchecked()) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"): {
        const c = this.consumeHexDigits()[0];
        if (!this.isEof()) {
          // todo_stuff.match_byte
          switch (this.nextByteUnchecked()) {
            case ch(" "):
            case 9:
              this.advance(1);
              break;
            case 10:
            case FORM_FEED_BYTE:
            case 13:
              this.consumeNewline();
              break;
          }
        }
        // valid Unicode scalar: not a surrogate, ≤ U+10FFFF
        if (c !== 0 && c <= 0x10ffff && !(c >= 55296 && c <= 57343)) return c;
        return REPLACEMENT_CHAR;
      }
      case 0:
        this.advance(1);
        return REPLACEMENT_CHAR;
      default:
        return this.consumeChar();
    }
  }

  consumeHexDigits(this: Pinned<Tokenizer>): [u32, u32] {
    const [value, n]: [u32, usize] = parseHexPrefix(cut(this.src, this.position), 6);
    this.advance(n);
    return [value, n >>> 0];
  }

  consumeChar(this: Pinned<Tokenizer>): u32 {
    const c = this.nextChar();
    const lenUtf82 = Math.min(lenUtf8(c), this.src.length - this.position);
    this.position += lenUtf82;
    // Note that due to the special case for the 4-byte sequence intro,
    // we must use wrapping add here.
    this.currentLineStartPosition = wrappingAdd(this.currentLineStartPosition, lenUtf82 - lenUtf16(c));
    return c;
  }

  consumeComment(this: Pinned<Tokenizer>): Bytes {
    this.advance(2);
    const startPosition = this.position;
    while (!this.isEof()) {
      const b = this.nextByteUnchecked();
      // todo_stuff.match_byte
      switch (b) {
        case ch("*"): {
          const endPosition = this.position;
          this.advance(1);
          if (this.nextByte() === ch("/")) {
            this.advance(1);
            return cut(this.src, startPosition, endPosition);
          }
          continue;
        }
        case 10:
        case FORM_FEED_BYTE:
        case 13:
          this.consumeNewline();
          continue;
      }
      if (b >= 128 && b <= 191) {
        this.consumeContinuationByte();
        continue;
      }
      switch (b) {
        case 240:
        case 241:
        case 242:
        case 243:
        case 244:
        case 245:
        case 246:
        case 247:
        case 248:
        case 249:
        case 250:
        case 251:
        case 252:
        case 253:
        case 254:
        case 255:
          this.consume4byteIntro();
          continue;
      }
      // ASCII or other leading byte
      this.advance(1);
    }
    return this.sliceFrom(startPosition);
  }

  consumeNewline(this: Pinned<Tokenizer>): void {
    const byte = this.nextByteUnchecked();
    this.position++;
    if (byte === 13 && this.nextByte() === 10) this.position++;
    this.currentLineStartPosition = this.position;
    this.currentLineNumber = (this.currentLineNumber + 1) >>> 0;
  }

  /** Advance over a single UTF-8 continuation byte (0x80..=0xBF). */
  consumeContinuationByte(this: Pinned<Tokenizer>): void {
    "use inline";
    // Continuation bytes contribute to column overcount.
    this.currentLineStartPosition = wrappingAdd(this.currentLineStartPosition, 1);
    this.position++;
  }

  /**
   * Advance over a single byte; the byte must be a UTF-8 sequence leader
   * for a 4-byte sequence (0xF0..=0xF7).
   */
  consume4byteIntro(this: Pinned<Tokenizer>): void {
    this.position++;
    // 4 UTF-8 bytes encode 2 UTF-16 units (undercount). Input here is
    // unvalidated bytes, so only apply the -1 when a continuation byte
    // follows; a stray 0xF0..0xFF must not underflow the column math.
    const nextByte = this.nextByte();
    if (nextByte !== null && (nextByte & 192) === 128) this.currentLineStartPosition = wrappingSub(this.currentLineStartPosition, 1);
  }

  isIdentStart(this: Pinned<Tokenizer>): boolean {
    // todo_stuff.match_byte
    if (!!this.isEof()) return false;
    const b = this.nextByteUnchecked();
    switch (b) {
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("_"):
      case 0:
        return true;
      case ch("-"): {
        if (!this.hasAtLeast(1)) return false;
        const b = this.byteAt(1);
        switch (b) {
          case ch("a"):
          case ch("b"):
          case ch("c"):
          case ch("d"):
          case ch("e"):
          case ch("f"):
          case ch("g"):
          case ch("h"):
          case ch("i"):
          case ch("j"):
          case ch("k"):
          case ch("l"):
          case ch("m"):
          case ch("n"):
          case ch("o"):
          case ch("p"):
          case ch("q"):
          case ch("r"):
          case ch("s"):
          case ch("t"):
          case ch("u"):
          case ch("v"):
          case ch("w"):
          case ch("x"):
          case ch("y"):
          case ch("z"):
          case ch("A"):
          case ch("B"):
          case ch("C"):
          case ch("D"):
          case ch("E"):
          case ch("F"):
          case ch("G"):
          case ch("H"):
          case ch("I"):
          case ch("J"):
          case ch("K"):
          case ch("L"):
          case ch("M"):
          case ch("N"):
          case ch("O"):
          case ch("P"):
          case ch("Q"):
          case ch("R"):
          case ch("S"):
          case ch("T"):
          case ch("U"):
          case ch("V"):
          case ch("W"):
          case ch("X"):
          case ch("Y"):
          case ch("Z"):
          case ch("-"):
          case ch("_"):
          case 0:
            return true;
          case ch("\\"):
            return !this.hasNewlineAt(1);
          default:
            return !isAsciiCode(b);
        }
      }
      case ch("\\"):
        return !this.hasNewlineAt(1);
      default:
        return !isAsciiCode(b);
    }
  }

  /** If true, the input has at least `n` bytes left *after* the current one. */
  hasAtLeast(this: Pinned<Tokenizer>, n: usize): boolean {
    return this.position + n < this.src.length;
  }

  hasNewlineAt(this: Pinned<Tokenizer>, offset: usize): boolean {
    "use inline";
    if (this.position + offset >= this.src.length) return false;
    const byteAt = this.byteAt(offset);
    return byteAt === 10 || byteAt === 13 || byteAt === FORM_FEED_BYTE;
  }

  startsWith(this: Pinned<Tokenizer>, needle: Bytes): boolean {
    return startsWith(cut(this.src, this.position), needle);
  }

  /** Advance over N bytes in the input. */
  advance(this: Pinned<Tokenizer>, n: usize): void {
    this.position += n;
  }

  /** Advance over any kind of byte, excluding newlines. */
  consumeKnownByte(this: Pinned<Tokenizer>, byte: u8): void {
    this.position++;
    if ((byte & 240) === 240) {
      // See `consume4byteIntro`: input is unvalidated bytes, so only
      // apply the UTF-16 undercount when a continuation byte follows.
      const nextByte = this.nextByte();
      if (nextByte !== null && (nextByte & 192) === 128) {
        this.currentLineStartPosition = wrappingSub(this.currentLineStartPosition, 1);
        return;
      }
      return;
    }
    if ((byte & 192) === 128) this.currentLineStartPosition = wrappingAdd(this.currentLineStartPosition, 1);
  }

  byteAt(this: Pinned<Tokenizer>, n: usize): u8 {
    return this.src[this.position + n];
  }

  nextByte(this: Pinned<Tokenizer>): u8 | null {
    "use inline";
    if (this.isEof()) return null;
    return this.src[this.position];
  }

  nextChar(this: Pinned<Tokenizer>): u32 {
    "use inline";
    const len = utf8ByteSequenceLength(this.src[this.position]);
    const p = zeros(4);
    const avail = Math.min(this.src.length - this.position, 4);
    p.set(cut(this.src, this.position, this.position + avail));
    return decodeWtf8RuneT<u32, typeof OfU32>(p, len, UNICODE_REPLACEMENT, OfU32);
  }

  nextByteUnchecked(this: Pinned<Tokenizer>): u8 {
    return this.src[this.position];
  }

  sliceFrom(this: Pinned<Tokenizer>, start: usize): Bytes {
    return cut(this.src, start, this.position);
  }
}

const FORM_FEED_BYTE: u8 = 12;

const REPLACEMENT_CHAR: u32 = 65533;

const REPLACEMENT_CHAR_UNICODE: Bytes = BYTES_239_191_189;

/**
 * UTF-8 encoding of U+FFFD REPLACEMENT CHARACTER, written by `serializer`
 * when escaping a NUL byte (css-syntax requires U+0000 → U+FFFD; upstream
 * rust-cssparser writes `"\u{FFFD}"`).
 */
const REPLACEMENT_CHAR_UTF8: Bytes = REPLACEMENT_CHAR_UNICODE;

const MAX_ONE_B: u32 = 128;

const MAX_TWO_B: u32 = 0x800;

const MAX_THREE_B: u32 = 0x10000;

function lenUtf8(code: u32): usize {
  "use inline";
  if (code < MAX_ONE_B) return 1;
  if (code < MAX_TWO_B) return 2;
  if (code < MAX_THREE_B) return 3;
  return 4;
}

function lenUtf16(ch_: u32): usize {
  "use inline";
  if ((ch_ & 0xffff) === ch_) return 1;
  return 2;
}

function byteToDecimalDigit(b: u8): u32 | null {
  "use inline";
  if (b >= ch("0") && b <= ch("9")) return (b - ch("0")) & 255;
  return null;
}

const enum TokenKind {
  Ident,
  Function,
  AtKeyword,
  UnrestrictedHash,
  IdHash,
  QuotedString,
  BadString,
  UnquotedUrl,
  BadUrl,
  Delim,
  Number,
  Percentage,
  Dimension,
  Whitespace,
  Cdo,
  Cdc,
  IncludeMatch,
  DashMatch,
  PrefixMatch,
  SuffixMatch,
  SubstringMatch,
  Colon,
  Semicolon,
  Comma,
  OpenSquare,
  CloseSquare,
  OpenParen,
  CloseParen,
  OpenCurly,
  CloseCurly,
  Comment,
}

/** Return whether this token represents a parse error. */
export function tokenIsParseError(self: Token): boolean {
  "use inline";
  switch (self.kind) {
    case CssTokenKind.BadUrl:
    case CssTokenKind.BadString:
    case CssTokenKind.CloseParen:
    case CssTokenKind.CloseSquare:
    case CssTokenKind.CloseCurly:
      return true;
    default:
      return false;
  }
}

export function tokenKind(self: Token): TokenKind {
  return self.kind as int;
}

export function tokenToCssGeneric<W extends { writeAll(src: Bytes): void }>(self: Token, writer: W): void {
  switch (self.kind) {
    case CssTokenKind.Ident:
      serializeIdentifier(self.value, writer, ownWriteAll);
      return;
    case CssTokenKind.AtKeyword: {
      const v = self.value;
      writer.writeAll(letters("@"));
      serializeIdentifier(v, writer, ownWriteAll);
      return;
    }
    case CssTokenKind.UnrestrictedHash: {
      const v = self.value;
      writer.writeAll(letters("#"));
      serializeName(v, writer, ownWriteAll);
      return;
    }
    case CssTokenKind.IdHash: {
      const v = self.value;
      writer.writeAll(letters("#"));
      serializeIdentifier(v, writer, ownWriteAll);
      return;
    }
    case CssTokenKind.QuotedString:
      serializeString(self.value, writer, ownWriteAll);
      return;
    case CssTokenKind.UnquotedUrl: {
      const x = self.value;
      writer.writeAll(letters("url("));
      serializeUnquotedUrl(x, writer, ownWriteAll);
      writer.writeAll(letters(")"));
      return;
    }
    case CssTokenKind.Delim:
      writeByte(writer, self.value & 255, ownWriteAll);
      return;
    case CssTokenKind.Number: {
      const n = self.value;
      writeNumeric(n.value, n.intValue, n.hasSign, writer);
      return;
    }
    case CssTokenKind.Percentage: {
      const { unitValue, intValue, hasSign } = self;
      let percent = Math.fround(+unitValue * +Math.fround(100));
      let intValue2: i32 | null = intValue;
      // `unitValue` is rounded: where all digits print, the product's fraction is noise.
      if (Math.fround(numberAbs(+percent)) >= Math.fround(100000)) {
        percent = Math.fround(numberRound(+percent));
        intValue2 = i32OfFloat(+percent);
      }
      writeNumeric(percent, intValue2, hasSign, writer);
      writer.writeAll(letters("%"));
      return;
    }
    case CssTokenKind.Dimension: {
      const d = self.value;
      writeNumeric(d.num.value, d.num.intValue, d.num.hasSign, writer);
      // Disambiguate with scientific notation.
      const unit = d.unit;
      if (
        (unit.length === 1 && unit[0] === ch("e")) ||
        (unit.length === 1 && unit[0] === ch("E")) ||
        startsWithText(unit, "e-") ||
        startsWithText(unit, "E-")
      ) {
        writer.writeAll(letters("\\65 "));
        serializeName(cut(unit, 1), writer, ownWriteAll);
        return;
      }
      serializeIdentifier(unit, writer, ownWriteAll);
      return;
    }
    case CssTokenKind.Whitespace: {
      const content = self.value;
      writer.writeAll(content);
      return;
    }
    case CssTokenKind.Comment: {
      const content = self.value;
      writer.writeAll(letters("/*"));
      writer.writeAll(content);
      writer.writeAll(letters("*/"));
      return;
    }
    case CssTokenKind.Colon:
      writer.writeAll(letters(":"));
      return;
    case CssTokenKind.Semicolon:
      writer.writeAll(letters(";"));
      return;
    case CssTokenKind.Comma:
      writer.writeAll(letters(","));
      return;
    case CssTokenKind.IncludeMatch:
      writer.writeAll(letters("~="));
      return;
    case CssTokenKind.DashMatch:
      writer.writeAll(letters("|="));
      return;
    case CssTokenKind.PrefixMatch:
      writer.writeAll(letters("^="));
      return;
    case CssTokenKind.SuffixMatch:
      writer.writeAll(letters("$="));
      return;
    case CssTokenKind.SubstringMatch:
      writer.writeAll(letters("*="));
      return;
    case CssTokenKind.Cdo:
      writer.writeAll(letters("<!--"));
      return;
    case CssTokenKind.Cdc:
      writer.writeAll(letters("-->"));
      return;
    case CssTokenKind.Function: {
      const name = self.value;
      serializeIdentifier(name, writer, ownWriteAll);
      writer.writeAll(letters("("));
      return;
    }
    case CssTokenKind.OpenParen:
      writer.writeAll(letters("("));
      return;
    case CssTokenKind.OpenSquare:
      writer.writeAll(letters("["));
      return;
    case CssTokenKind.OpenCurly:
      writer.writeAll(letters("{"));
      return;
    case CssTokenKind.BadUrl: {
      const contents = self.value;
      writer.writeAll(letters("url("));
      writer.writeAll(contents);
      writeByte(writer, ch(")"), ownWriteAll);
      return;
    }
    case CssTokenKind.BadString: {
      const value = self.value;
      writeByte(writer, ch('"'), ownWriteAll);
      const sw = pinned(CssStringWriter.new(writer));
      sw.writeStr(value, ownWriteAll);
      return;
    }
    case CssTokenKind.CloseParen:
      writer.writeAll(letters(")"));
      return;
    case CssTokenKind.CloseSquare:
      writer.writeAll(letters("]"));
      return;
    case CssTokenKind.CloseCurly:
      writer.writeAll(letters("}"));
      return;
  }
}

function tokenToCssGeneric_Printer(self: Token, writer: Pinned<Printer>): void {
  switch (self.kind) {
    case CssTokenKind.Ident:
      serializeIdentifier_Printer(self.value, writer);
      return;
    case CssTokenKind.AtKeyword: {
      const v = self.value;
      writer.writeAll(letters("@"));
      serializeIdentifier_Printer(v, writer);
      return;
    }
    case CssTokenKind.UnrestrictedHash: {
      const v = self.value;
      writer.writeAll(letters("#"));
      serializeName_Printer(v, writer);
      return;
    }
    case CssTokenKind.IdHash: {
      const v = self.value;
      writer.writeAll(letters("#"));
      serializeIdentifier_Printer(v, writer);
      return;
    }
    case CssTokenKind.QuotedString:
      serializeString_Printer(self.value, writer);
      return;
    case CssTokenKind.UnquotedUrl: {
      const x = self.value;
      writer.writeAll(letters("url("));
      serializeUnquotedUrl_Printer(x, writer);
      writer.writeAll(letters(")"));
      return;
    }
    case CssTokenKind.Delim:
      writer.writeByte(self.value & 255);
      return;
    case CssTokenKind.Number: {
      const n = self.value;
      writeNumeric(n.value, n.intValue, n.hasSign, writer);
      return;
    }
    case CssTokenKind.Percentage: {
      const { unitValue, intValue, hasSign } = self;
      let percent = Math.fround(+unitValue * +Math.fround(100));
      let intValue2: i32 | null = intValue;
      // `unitValue` is rounded: where all digits print, the product's fraction is noise.
      if (Math.fround(numberAbs(+percent)) >= Math.fround(100000)) {
        percent = Math.fround(numberRound(+percent));
        intValue2 = i32OfFloat(+percent);
      }
      writeNumeric(percent, intValue2, hasSign, writer);
      writer.writeAll(letters("%"));
      return;
    }
    case CssTokenKind.Dimension: {
      const d = self.value;
      writeNumeric(d.num.value, d.num.intValue, d.num.hasSign, writer);
      // Disambiguate with scientific notation.
      const unit = d.unit;
      if (
        (unit.length === 1 && unit[0] === ch("e")) ||
        (unit.length === 1 && unit[0] === ch("E")) ||
        startsWithText(unit, "e-") ||
        startsWithText(unit, "E-")
      ) {
        writer.writeAll(letters("\\65 "));
        serializeName_Printer(cut(unit, 1), writer);
        return;
      }
      serializeIdentifier_Printer(unit, writer);
      return;
    }
    case CssTokenKind.Whitespace: {
      const content = self.value;
      writer.writeAll(content);
      return;
    }
    case CssTokenKind.Comment: {
      const content = self.value;
      writer.writeAll(letters("/*"));
      writer.writeAll(content);
      writer.writeAll(letters("*/"));
      return;
    }
    case CssTokenKind.Colon:
      writer.writeAll(letters(":"));
      return;
    case CssTokenKind.Semicolon:
      writer.writeAll(letters(";"));
      return;
    case CssTokenKind.Comma:
      writer.writeAll(letters(","));
      return;
    case CssTokenKind.IncludeMatch:
      writer.writeAll(letters("~="));
      return;
    case CssTokenKind.DashMatch:
      writer.writeAll(letters("|="));
      return;
    case CssTokenKind.PrefixMatch:
      writer.writeAll(letters("^="));
      return;
    case CssTokenKind.SuffixMatch:
      writer.writeAll(letters("$="));
      return;
    case CssTokenKind.SubstringMatch:
      writer.writeAll(letters("*="));
      return;
    case CssTokenKind.Cdo:
      writer.writeAll(letters("<!--"));
      return;
    case CssTokenKind.Cdc:
      writer.writeAll(letters("-->"));
      return;
    case CssTokenKind.Function: {
      const name = self.value;
      serializeIdentifier_Printer(name, writer);
      writer.writeAll(letters("("));
      return;
    }
    case CssTokenKind.OpenParen:
      writer.writeAll(letters("("));
      return;
    case CssTokenKind.OpenSquare:
      writer.writeAll(letters("["));
      return;
    case CssTokenKind.OpenCurly:
      writer.writeAll(letters("{"));
      return;
    case CssTokenKind.BadUrl: {
      const contents = self.value;
      writer.writeAll(letters("url("));
      writer.writeAll(contents);
      writer.writeByte(ch(")"));
      return;
    }
    case CssTokenKind.BadString: {
      const value = self.value;
      writer.writeByte(ch('"'));
      const sw = pinned(CssStringWriter.new(writer));
      sw.writeStr(value, ownWriteAll);
      return;
    }
    case CssTokenKind.CloseParen:
      writer.writeAll(letters(")"));
      return;
    case CssTokenKind.CloseSquare:
      writer.writeAll(letters("]"));
      return;
    case CssTokenKind.CloseCurly:
      writer.writeAll(letters("}"));
      return;
  }
}

export function tokenToCss(self: Token, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case CssTokenKind.Whitespace: {
      const content = self.value;
      // Raw payloads can hold newlines, which only `writeBytes` counts.
      return dest.writeBytes(content);
    }
    case CssTokenKind.Comment: {
      const content = self.value;
      const result = dest.writeStrString("/*");
      if (result instanceof ThrownPrintErr) return result;
      const writeBytes = dest.writeBytes(content);
      if (writeBytes instanceof ThrownPrintErr) return writeBytes;
      return dest.writeStrString("*/");
    }
    case CssTokenKind.BadUrl: {
      const contents = self.value;
      const result = dest.writeStrString("url(");
      if (result instanceof ThrownPrintErr) return result;
      const writeBytes = dest.writeBytes(contents);
      if (writeBytes instanceof ThrownPrintErr) return writeBytes;
      return dest.writeChar(ch(")"));
    }
    default:
      try {
        tokenToCssGeneric_Printer(self, dest);
      } catch (e) {
        if (!(e instanceof ThrownErrorError)) throw e;
        return new ThrownPrintErr(true);
      }
      return true;
  }
}

const enum CopyOnWriteStrKind {
  Borrowed,
  Owned,
}
type CopyOnWriteStr =
  | { readonly kind: CopyOnWriteStrKind.Borrowed; readonly value: Bytes }
  | { readonly kind: CopyOnWriteStrKind.Owned; readonly value: Pinned<Buf> };

function copyOnWriteStrAppend(self: CopyOnWriteStr, slice: Bytes): CopyOnWriteStr {
  const x = self;
  if (x.kind === CopyOnWriteStrKind.Borrowed) {
    const b = x.value;
    const list = pinned(new Buf(b.length + slice.length));
    list.add(b);
    list.add(slice);
    self = { kind: CopyOnWriteStrKind.Owned, value: list } as CopyOnWriteStr;
    return self;
  }
  x.value.add(slice);
  return self;
}

function copyOnWriteStrToSlice(self: CopyOnWriteStr): Bytes {
  "use inline";
  if (self.kind === CopyOnWriteStrKind.Borrowed) return self.value;
  return babyVecIntoBumpSlice_U8(self.value);
}

/** The alpha channel of a fully opaque color. */
const OPAQUE: u8 = 255;

/** Either an angle or a number. */
export const enum AngleOrNumberKind {
  /** `<number>`. */
  Number,
  /** `<angle>` */
  Angle,
}
export type AngleOrNumber =
  { readonly kind: AngleOrNumberKind.Number; readonly value: f32 } | { readonly kind: AngleOrNumberKind.Angle; readonly degrees: f32 };

/**
 * Returns the named color with the given name.
 * <https://drafts.csswg.org/css-color-4/#typedef-named-color>
 */
export function parseNamedColor(ident: Bytes): [u8, u8, u8] | null {
  return namedcolorsGetAsciiCaseInsensitive(ident);
}

/** Parse a color hash, without the leading '#' character. */
export function parseHashColor(value: Bytes): RGBA | null {
  "use inline";
  return orNull(() => parseHashColorImpl(value), ThrownColorError);
}

function parseHashColorImpl(value: Bytes): RGBA {
  switch (value.length) {
    case 8: {
      const i = 0 as usize;
      const red = hexPairValue(value[i], value[i + 1]);
      if (red === null) throw new ThrownColorError(true);
      const i2 = 2 as usize;
      const green = hexPairValue(value[i2], value[i2 + 1]);
      if (green === null) throw new ThrownColorError(true);
      const i3 = 4 as usize;
      const blue = hexPairValue(value[i3], value[i3 + 1]);
      if (blue === null) throw new ThrownColorError(true);
      const i4 = 6 as usize;
      const alpha = hexPairValue(value[i4], value[i4 + 1]);
      if (alpha === null) throw new ThrownColorError(true);
      return new RGBA(red, green, blue, alpha);
    }
    case 6: {
      const i = 0 as usize;
      const red = hexPairValue(value[i], value[i + 1]);
      if (red === null) throw new ThrownColorError(true);
      const i2 = 2 as usize;
      const green = hexPairValue(value[i2], value[i2 + 1]);
      if (green === null) throw new ThrownColorError(true);
      const i3 = 4 as usize;
      const blue = hexPairValue(value[i3], value[i3 + 1]);
      if (blue === null) throw new ThrownColorError(true);
      return new RGBA(red, green, blue, /* alpha */ OPAQUE);
    }
    case 4:
      return new RGBA(
        /* red */ (fromHex(value[0]) * 17) & 255,
        /* green */ (fromHex(value[1]) * 17) & 255,
        /* blue */ (fromHex(value[2]) * 17) & 255,
        /* alpha */ (fromHex(value[3]) * 17) & 255,
      );
    case 3:
      return new RGBA(
        /* red */ (fromHex(value[0]) * 17) & 255,
        /* green */ (fromHex(value[1]) * 17) & 255,
        /* blue */ (fromHex(value[2]) * 17) & 255,
        /* alpha */ OPAQUE,
      );
    default:
      throw new ThrownColorError(true);
  }
}

function fromHex(c: u8): u8 {
  "use inline";
  const digitValue = hexDigitValue(c);
  if (digitValue === null) throw new ThrownColorError(true);
  return digitValue;
}

/**
 * <https://drafts.csswg.org/css-color/#hsl-color> except with h
 * pre-multiplied by 3, to avoid some rounding errors.
 */
export function hslToRgb(hue: f32, saturation: f32, lightness: f32): [f32, f32, f32] {
  const m =
    lightness <= Math.fround(0.5)
      ? Math.fround(+lightness * +Math.fround(+saturation + +Math.fround(1)))
      : Math.fround(+Math.fround(+lightness + +saturation) - +Math.fround(+lightness * +saturation));
  const m2 = Math.fround(+Math.fround(+lightness * +Math.fround(2)) - +m);
  const hueTimes = Math.fround(+hue * +Math.fround(3));
  const red = hueToRgb(m2, m, Math.fround(+hueTimes + +Math.fround(1)));
  const green = hueToRgb(m2, m, hueTimes);
  const blue = hueToRgb(m2, m, Math.fround(+hueTimes - +Math.fround(1)));
  return [red, green, blue];
}

function hueToRgb(m: f32, m2: f32, h: f32): f32 {
  if (h < Math.fround(0)) h = Math.fround(+h + +Math.fround(3));
  if (h > Math.fround(3)) h = Math.fround(+h - +Math.fround(3));
  if (Math.fround(+h * +Math.fround(2)) < Math.fround(1))
    return Math.fround(+m + +Math.fround(+Math.fround(+Math.fround(+m2 - +m) * +h) * +Math.fround(2)));
  if (Math.fround(+h * +Math.fround(2)) < Math.fround(3)) return m2;
  if (h < Math.fround(2))
    return Math.fround(+m + +Math.fround(+Math.fround(+Math.fround(+m2 - +m) * +Math.fround(+Math.fround(2) - +h)) * +Math.fround(2)));
  return m;
}

/** Write a CSS name, like a custom property name. */
function serializeName<W>(value: Bytes, writer: W, writeAll: (self: W, buf: Bytes) => void): void {
  let chunkStart: usize = 0;
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    let escaped: Bytes | null;
    switch (b) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("_"):
      case ch("-"):
        continue;
      case 0:
        // the unicode replacement character
        escaped = REPLACEMENT_CHAR_UTF8;
        break;
      default:
        if (!isAsciiCode(b)) continue;
        escaped = null;
    }
    writeAll(writer, cut(value, chunkStart, i));
    if (escaped !== null) writeAll(writer, escaped);
    else if ((b >= 1 && b <= 31) || b === 127) hexEscape(b, writer, writeAll);
    else charEscape(b, writer, writeAll);
    chunkStart = i + 1;
  }
  writeAll(writer, cut(value, chunkStart));
}

/** Write a CSS name, like a custom property name. */
export function serializeName_Printer(value: Bytes, writer: Pinned<Printer>): void {
  let chunkStart: usize = 0;
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    let escaped: Bytes | null;
    switch (b) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("_"):
      case ch("-"):
        continue;
      case 0:
        // the unicode replacement character
        escaped = REPLACEMENT_CHAR_UTF8;
        break;
      default:
        if (!isAsciiCode(b)) continue;
        escaped = null;
    }
    writer.writeAll(cut(value, chunkStart, i));
    if (escaped !== null) writer.writeAll(escaped);
    else if ((b >= 1 && b <= 31) || b === 127) hexEscape(b, writer, ownWriteAll);
    else charEscape_Printer(b, writer);
    chunkStart = i + 1;
  }
  writer.writeAll(cut(value, chunkStart));
}

/** Write a double-quoted CSS string token, escaping content as necessary. */
export function serializeString<W>(value: Bytes, writer: W, writeAll: (discardingWriter: W, buf: Bytes) => void): void {
  "use inline";
  writeAll(writer, letters('"'));
  const sw = pinned(CssStringWriter.new<W>(writer));
  sw.writeStr(value, writeAll);
  writeAll(writer, letters('"'));
}

/** Write a double-quoted CSS string token, escaping content as necessary. */
export function serializeString_Printer(value: Bytes, writer: Pinned<Printer>): void {
  writer.writeAll(letters('"'));
  const sw = pinned(CssStringWriter.new(writer));
  sw.writeStr(value, ownWriteAll);
  writer.writeAll(letters('"'));
}

export function serializeDimension(value: f32, unit: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  // saturating cast
  const intValue = fract(value) === Math.fround(0) ? i32OfFloat(+value) : null;
  const token: Token = {
    kind: CssTokenKind.Dimension,
    value: new Dimension(new Num(value < Math.fround(0), value, intValue), unit),
  };
  if (value !== Math.fround(0) && Math.fround(numberAbs(+value)) < Math.fround(1)) {
    // TODO: calculate the actual number of chars here
    const buf = zeros(64);
    const fbs = FixedBufferStream.new(buf);
    try {
      tokenToCssGeneric(token, fbs);
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return writeWithoutLeadingZero(fbs.getWritten(), dest);
  }
  try {
    tokenToCssGeneric_Printer(token, dest);
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
    return new ThrownPrintErr(true);
  }
  return true;
}

/** `0.5px` -> `.5px`, `-0.5px` -> `-.5px`; `-1e-7px` and `-1px` are written as is. */
export function writeWithoutLeadingZero(number: Bytes, dest: Pinned<Printer>): true | ThrownPrintErr {
  let rest: Bytes;
  if (number.length >= 3 && number[0] === ch("-") && number[1] === ch("0") && number[2] === ch(".")) {
    const result = dest.writeChar(ch("-"));
    if (result instanceof ThrownPrintErr) return result;
    rest = cut(number, 2);
  } else if (number.length >= 2 && number[0] === ch("0") && number[1] === ch(".")) {
    rest = cut(number, 1);
  } else {
    rest = number;
  }
  return dest.writeStr(rest);
}

/** Write a CSS identifier, escaping characters as necessary. */
export function serializeIdentifier<W>(value: Bytes, writer: W, writeAll: (self: W, buf: Bytes) => void): void {
  if (value.length === 0) return;
  if (startsWithText(value, "--")) {
    writeAll(writer, letters("--"));
    serializeName<W>(cut(value, 2), writer, writeAll);
    return;
  }
  if (isText(value, "-")) {
    writeAll(writer, letters("\\-"));
    return;
  }
  let slice = value;
  if (slice[0] === ch("-")) {
    writeAll(writer, letters("-"));
    slice = cut(slice, 1);
  }
  if (slice.length !== 0 && slice[0] >= ch("0") && slice[0] <= ch("9")) {
    hexEscape(slice[0], writer, writeAll);
    slice = cut(slice, 1);
  }
  serializeName<W>(slice, writer, writeAll);
}

/** Write a CSS identifier, escaping characters as necessary. */
export function serializeIdentifier_Printer(value: Bytes, writer: Pinned<Printer>): void {
  if (value.length === 0) return;
  if (startsWithText(value, "--")) {
    writer.writeAll(letters("--"));
    serializeName_Printer(cut(value, 2), writer);
    return;
  }
  if (isText(value, "-")) {
    writer.writeAll(letters("\\-"));
    return;
  }
  let slice = value;
  if (slice[0] === ch("-")) {
    writer.writeAll(letters("-"));
    slice = cut(slice, 1);
  }
  if (slice.length !== 0 && slice[0] >= ch("0") && slice[0] <= ch("9")) {
    hexEscape(slice[0], writer, ownWriteAll);
    slice = cut(slice, 1);
  }
  serializeName_Printer(slice, writer);
}

export function serializeUnquotedUrl<W>(value: Bytes, writer: W, writeAll: (fixedBufferStream: W, src: Bytes) => void): void {
  let chunkStart: usize = 0;
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    let hex: boolean;
    matched: {
      if (b <= ch(" ") || b === 127) {
        hex = true;
        break matched;
      }
      switch (b) {
        case ch("("):
        case ch(")"):
        case ch('"'):
        case ch("'"):
        case ch("\\"):
          hex = false;
          break matched;
      }
      continue;
    }
    writeAll(writer, cut(value, chunkStart, i));
    if (hex) hexEscape(b, writer, writeAll);
    else charEscape(b, writer, writeAll);
    chunkStart = i + 1;
  }
  writeAll(writer, cut(value, chunkStart));
}

function serializeUnquotedUrl_Printer(value: Bytes, writer: Pinned<Printer>): void {
  let chunkStart: usize = 0;
  for (let i = 0; i < value.length; i++) {
    const b = value[i];
    let hex: boolean;
    matched: {
      if (b <= ch(" ") || b === 127) {
        hex = true;
        break matched;
      }
      switch (b) {
        case ch("("):
        case ch(")"):
        case ch('"'):
        case ch("'"):
        case ch("\\"):
          hex = false;
          break matched;
      }
      continue;
    }
    writer.writeAll(cut(value, chunkStart, i));
    if (hex) hexEscape(b, writer, ownWriteAll);
    else charEscape_Printer(b, writer);
    chunkStart = i + 1;
  }
  writer.writeAll(cut(value, chunkStart));
}

function writeNumeric<W extends { writeAll(src: Bytes): void }>(value: f32, intValue: i32 | null, hasSign: boolean, writer: W): void {
  // `value >= 0` is true for negative 0.
  if (hasSign && !numberIsSignNegative(+value)) writer.writeAll(letters("+"));
  let notation: Notation;
  if (value === Math.fround(0) && numberIsSignNegative(+value)) {
    // Negative zero. Work around #20596.
    writer.writeAll(letters("-0"));
    notation = new Notation(false, false);
  } else {
    const buf = zeros(129);
    const [str, maybeNotation] = dtoaShort(buf, value, 6);
    writer.writeAll(str);
    if (maybeNotation !== null) notation = maybeNotation;
    else return;
  }
  if (intValue === null && fract(value) === Math.fround(0)) {
    if (!notation.decimalPoint && !notation.scientific) writer.writeAll(letters(".0"));
  }
}

function hexEscape<W>(asciiByte: u8, writer: W, writeAll: (self: W, buf: Bytes) => void): void {
  let bytes: Bytes;
  let slice: Bytes;
  if (asciiByte > 15) {
    const [hi, lo]: Bytes = hexByteLower(asciiByte);
    bytes = fourBytes(ch("\\"), hi, lo, ch(" "));
    slice = cut(bytes, 0, 4);
  } else {
    bytes = fourBytes(ch("\\"), hexCharLower(asciiByte), ch(" "), 0);
    slice = cut(bytes, 0, 3);
  }
  writeAll(writer, slice);
}

function charEscape<W>(asciiByte: u8, writer: W, writeAll: (self: W, buf: Bytes) => void): void {
  "use inline";
  const bytes = twoBytes(ch("\\"), asciiByte);
  writeAll(writer, bytes);
}

function charEscape_Printer(asciiByte: u8, writer: Pinned<Printer>): void {
  const bytes = twoBytes(ch("\\"), asciiByte);
  writer.writeAll(bytes);
}

class CssStringWriter<W> implements Value {
  constructor(public inner: W) {}

  /** Wrap a text writer to create a `CssStringWriter`. */
  static new<W>(inner: W): CssStringWriter<W> {
    return new CssStringWriter<W>(inner);
  }

  writeStr(this: Pinned<CssStringWriter<W>>, str: Bytes, writeAll: (discardingWriter: W, buf: Bytes) => void): void {
    let chunkStart: usize = 0;
    for (let i = 0; i < str.length; i++) {
      const b = str[i];
      let escaped: Bytes | null;
      matched: {
        switch (b) {
          case ch('"'):
            escaped = letters('\\"');
            break matched;
          case ch("\\"):
            escaped = letters("\\\\");
            break matched;
          case 0:
            // replacement character
            escaped = REPLACEMENT_CHAR_UTF8;
            break matched;
        }
        if ((b >= 1 && b <= 31) || b === 127) {
          escaped = null;
          break matched;
        }
        continue;
      }
      writeAll(this.inner, cut(str, chunkStart, i));
      if (escaped !== null) writeAll(this.inner, escaped);
      else hexEscape(b, this.inner, writeAll);
      chunkStart = i + 1;
    }
    writeAll(this.inner, cut(str, chunkStart));
  }
}

/** Parse a value from a string. */
export function parseString<T_>(input: Bytes, parseOne: (a: Pinned<Parser>) => T_): T_ {
  // I hope this is okay
  const importRecords = pinned(new Vec<Pinned<ImportRecord>>());
  const i = pinned(ParserInput.new(input));
  const parser = pinned(Parser.new(i, importRecords, eInternalBitFlagsDefault(), null));
  const result = parseOne(parser);
  parser.expectExhausted();
  return result;
}

export function fromList<U extends V, V>(
  this_: Lasting<U[]>,
  dest: Pinned<Printer>,
  toCss: (animation: V, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  const len = this_.length;
  for (let idx = 0; idx < this_.length; idx++) {
    const val = this_[idx];
    const result = toCss(val, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (idx < len - 1) {
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
    }
  }
  return true;
}

export function integer(this_: i32, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.writeBytes(itoa<i32>(this_));
}

export function float32(this_: f32, writer: Pinned<Printer>): true | ThrownPrintErr {
  const scratch = zeros(129);
  const str = dtoaShort(scratch, this_, 6)[0];
  return writer.writeBytes(str);
}

/** Parse `!important`. */
export function parseImportant(input: Pinned<Parser>): void {
  "use inline";
  input.expectDelim(ch("!"));
  input.expectIdentMatching(letters("important"));
}

/**
 * Note: the ±0.0 sign FLIP is
 * intentional (do NOT "fix" it). Distinct from `f32::signum` and from
 * `calc::stdMathSign` / `CSSNumberFns::sign`.
 */
export function signF32(x: f32): f32 {
  "use inline";
  if (x === Math.fround(0)) {
    if (numberIsSignNegative(+x)) return Math.fround(0);
    return Math.fround(-0);
  }
  return Math.fround(numberSignum(+x));
}

class Notation implements Value {
  constructor(
    readonly decimalPoint: boolean,
    readonly scientific: boolean,
  ) {}

  static integer(): Notation {
    return new Notation(false, false);
  }
}

/** Writes float with precision. Returns `null` notation if value was not finite. */
export function dtoaShort(buf: Bytes, value: f32, precision: u8): [Bytes, Notation | null] {
  // Only calc() yields non-finite values. CSS Values 4 #calc-ieee: a NaN
  // escaping a top-level calculation is censored to zero; infinities clamp to
  // the largest finite value (https://github.com/oven-sh/bun/issues/18064).
  const x = +value;
  if (!rawEquals(x, x)) {
    buf.set(S);
    return [cut(buf, 0, S.length), null];
  }
  if (numberIsInfinite(+value) && numberIsSignPositive(+value)) {
    buf.set(S_1);
    return [cut(buf, 0, S_1.length), null];
  }
  if (numberIsInfinite(+value) && numberIsSignNegative(+value)) {
    buf.set(S_2);
    return [cut(buf, 0, S_2.length), null];
  }
  const [str, notation] = dtoaShortImpl(buf, value, precision);
  return [str, notation];
}

const S: Bytes = bytesOf("0");

const S_1: Bytes = bytesOf("3.40282e38");

const S_2: Bytes = bytesOf("-3.40282e38");

function dtoaShortImpl(buf: Bytes, value: f32, precision: u8): [Bytes, Notation] {
  buf[0] = ch("0");
  // Format the f32, not `value as f64`: `restrictPrec` rounds its shortest round-trip digits.
  const magnitude = Math.fround(numberAbs(+value));
  if (magnitude !== Math.fround(0) && !(magnitude >= Math.fround(0.000001) && magnitude < Math.fround(1e21))) {
    const len = bufPrintInfallible(cut(buf, 1, 129), withExponent32(value)).length;
    return restrictPrec(cut(buf, 0, len + 1), precision);
  }
  const len = bufPrintInfallible(cut(buf, 1, 129), shownFloat32(value, null)).length;
  // Rounding only cuts a fraction short. One digit of it stays: the rest is f32 noise by then.
  const digits = cut(buf, 1, len + 1);
  const all = stripPrefix(digits, "-") ?? digits;
  let count = 0;
  for (const item of all) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  return restrictPrec(cut(buf, 0, len + 1), Math.max(precision, ((count & 255) + 1) & 255));
}

function restrictPrec(buf: Bytes, prec: u8): [Bytes, Notation] {
  const len = buf.length;
  // Put a leading zero to capture any carry. Caller must prepare an empty
  // byte for us.
  buf[0] = ch("0");
  // Remove the sign for now. We will put it back at the end.
  const x = buf[1];
  let sign: u8 | null;
  if (x === ch("+") || x === ch("-")) {
    const s = buf[1];
    buf[1] = ch("0");
    sign = s;
  } else {
    sign = null;
  }
  // Locate dot, exponent, and the first significant digit.
  let posDot: u8 | null = null;
  let posExp: u8 | null = null;
  let precStart: u8 | null = null;
  for (let i = 1; i < len; i++) {
    if (buf[i] === ch(".")) {
      posDot = i as u8 | null;
    } else {
      if (buf[i] === ch("e")) {
        posExp = i as u8 | null;
        // We don't change exponent part, so stop here.
        break;
      }
      if (precStart === null && buf[i] !== ch("0")) precStart = i as u8 | null;
    }
  }
  if (precStart === null) {
    // If there is no non-zero digit at all, it is just zero.
    return [cut(buf, 0, 1), Notation.integer()];
  }
  // Coefficient part ends at 'e' or the length.
  const coeffEnd = posExp ?? len;
  // Decimal dot is effectively at the end of coefficient part if no dot
  // presents before that.
  const hadPosDot = posDot !== null;
  const posDot2 = posDot ?? coeffEnd;
  // Find the end position of the number within the given precision.
  const end = (precStart + prec) & 255;
  const precEnd = posDot2 > precStart && posDot2 <= end ? (end + 1) & 255 : end;
  let newCoeffEnd: u8 = coeffEnd;
  if (precEnd < coeffEnd) {
    // Round to the given precision.
    const nextChar = buf[precEnd];
    newCoeffEnd = precEnd;
    if (nextChar >= ch("5")) {
      let i2: u8 = precEnd;
      while (i2 !== 0) {
        i2 = (i2 - 1) & 255;
        if (buf[i2] === ch(".")) continue;
        if (buf[i2] !== ch("9")) {
          buf[i2] = (buf[i2] + 1) & 255;
          newCoeffEnd = (i2 + 1) & 255;
          break;
        }
        buf[i2] = ch("0");
      }
    }
  }
  if (newCoeffEnd < posDot2) {
    // If the precision isn't enough to reach the dot, set all digits
    // in-between to zero and keep the number until the dot.
    for (let i2 = newCoeffEnd; i2 < posDot2; i2++) buf[i2] = ch("0");
    newCoeffEnd = posDot2;
  } else if (hadPosDot) {
    // Strip any trailing zeros.
    let i2: u8 = newCoeffEnd;
    while (i2 !== 0) {
      i2 = (i2 - 1) & 255;
      if (buf[i2] !== ch("0")) {
        if (buf[i2] === ch(".")) newCoeffEnd = i2;
        break;
      }
      newCoeffEnd = i2;
    }
  }
  // Move exponent part if necessary.
  let realEnd: u8;
  if (posExp !== null) {
    const expLen = (len - posExp) & 255;
    if (newCoeffEnd !== posExp) {
      for (let i2 = 0; i2 < expLen; i2++) buf[(newCoeffEnd + i2) & 255] = buf[(posExp + i2) & 255];
    }
    realEnd = (newCoeffEnd + expLen) & 255;
  } else {
    realEnd = newCoeffEnd;
  }
  // Add back the sign and strip the leading zero.
  let result: Bytes;
  if (sign !== null) {
    if (buf[1] === ch("0") && buf[2] !== ch(".")) {
      buf[1] = sign;
      result = cut(buf, 1, realEnd);
    } else {
      buf[0] = sign;
      result = cut(buf, 0, realEnd);
    }
  } else if (buf[0] === ch("0") && buf[1] !== ch(".")) {
    result = cut(buf, 1, realEnd);
  } else {
    result = cut(buf, 0, realEnd);
  }
  // Generate the notation info.
  const notation = new Notation(posDot2 < newCoeffEnd, posExp !== null);
  return [result, notation];
}

function fract(val: f32): f32 {
  "use inline";
  return Math.fround(+val - +Math.fround(Math.trunc(+val)));
}

export function f32LengthWith5Digits(nInput: f32): usize {
  let n = Math.fround(numberRound(+Math.fround(+nInput * +Math.fround(100000))));
  // Huge values (>= ~3.4e33) overflow to infinity when scaled, and infinity
  // never drops below 1.0 no matter how many times it is divided by 10, so
  // the loop below would spin forever. Treat non-finite values as longer
  // than any finite representation.
  if (!numberIsFinite(+n)) return USIZE_MAX;
  let count: usize = 0;
  let i: usize = 0;
  while (n >= Math.fround(1)) {
    const rem = Math.fround(+n % +Math.fround(10));
    if (i > 4 || rem !== Math.fround(0)) count++;
    n = Math.fround(+n / +Math.fround(10));
    i++;
  }
  return count;
}

class ThrownColorError {
  constructor(readonly error: true) {}
}

export function enumPropertyParse_UAEnvironmentVariable2(input: Pinned<Parser>): UAEnvironmentVariable {
  return EnumPropertyParse<UAEnvironmentVariable>(input, uaEnvironmentVariableFromAsciiCaseInsensitive);
}
