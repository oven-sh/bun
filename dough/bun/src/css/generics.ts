"use on demand";
"use among threads";
import { bytesOf32, oneByte } from "../../rust/buf.ts";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { boxed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { type ListLike, Vec, pinned } from "../../rust/vec.ts";
import { bitsOf32, int } from "dough";
import {
  smallListAppend,
  smallListFromList,
  smallListInitCapacity,
  smallListInitCapacity_Animation1,
  smallListInitCapacity_Background1,
  smallListInitCapacity_BoxShadow1,
  smallListInitCapacity_Mask1,
  smallListLen,
  smallListSlice as collectionsSmallListSlice,
} from "../collections/index.ts";
import { vecDeepCloneWith, vecSliceConst } from "../collections/vec-ext.ts";
import { ThrownPrintErr } from "../common/records.ts";
import { ownDeepClone, ownDeepCloneDeepClone, ownEql3, ownToCssPrinter } from "../common/traits.ts";
import { type Parser, type ParserOptions, fromList } from "./css-parser.ts";
import { type VendorPrefix, vendorPrefixAsBits } from "./index.ts";
import type { Printer } from "./printer.ts";
import {
  type AlignContent,
  type AlignItems,
  type AlignSelf,
  type GapValue,
  type JustifyContent,
  type JustifyItems,
  type JustifySelf,
  cloneGapValue,
  equalsAlignContent,
  equalsAlignItems,
  equalsAlignSelf,
  equalsGapValue,
  equalsJustifyContent,
  equalsJustifyItems,
  equalsJustifySelf,
  justifyContentParse,
  justifyContentToCss as alignJustifyContentToCss,
  justifyItemsParse,
  justifyItemsToCss as alignJustifyItemsToCss,
  justifySelfParse,
  justifySelfToCss as alignJustifySelfToCss,
} from "./properties/align.ts";
import {
  Animation,
  type AnimationDirection,
  type AnimationFillMode,
  type AnimationIterationCount,
  type AnimationName,
  type AnimationPlayState,
  type AnimationTimeline,
  animationNameDeepClone,
  animationNameEql,
  animationNameParse as animationAnimationNameParse,
  animationNameToCss as animationAnimationNameToCss,
  equalsAnimationIterationCount,
  equalsAnimationTimeline,
} from "./properties/animation.ts";
import {
  Background,
  type BackgroundAttachment,
  type BackgroundClip,
  type BackgroundOrigin,
  type BackgroundPosition,
  type BackgroundRepeat,
  type BackgroundSize,
  backgroundAttachmentParseParse,
  backgroundAttachmentToCssToCss,
  backgroundClipParseParse,
  backgroundClipToCssToCss,
  backgroundOriginParseParse,
  backgroundOriginToCssToCss,
  backgroundPositionParseParse,
  backgroundRepeatParseParse,
  backgroundSizeDeepClone as backgroundBackgroundSizeDeepClone,
  backgroundSizeEql,
  backgroundSizeParse as backgroundBackgroundSizeParse,
  backgroundSizeToCss as backgroundBackgroundSizeToCss,
} from "./properties/background.ts";
import {
  type BorderSideWidth,
  type LineStyle,
  borderSideWidthDeepClone as borderBorderSideWidthDeepClone,
  borderSideWidthEql,
  borderSideWidthIsCompatible as borderBorderSideWidthIsCompatible,
  lineStyleIsCompatible as borderLineStyleIsCompatible,
  lineStyleToCssToCss,
} from "./properties/border.ts";
import {
  type BorderImageSideWidth,
  borderImageSideWidthParse as borderImageBorderImageSideWidthParse,
  borderImageSideWidthToCss as borderImageBorderImageSideWidthToCss,
} from "./properties/border-image.ts";
import { BoxShadow } from "./properties/box-shadow.ts";
import { Composes } from "./properties/css-modules.ts";
import {
  type TokenList,
  type TokenOrValue,
  type UAEnvironmentVariable,
  tokenOrValueHash,
  uaEnvironmentVariableEql as customUaEnvironmentVariableEql,
} from "./properties/custom.ts";
import { type Display, type Visibility, displayParse, displayToCss as displayDisplayToCss, equalsDisplay } from "./properties/display.ts";
import type {
  BoxAlign,
  BoxDirection,
  BoxLines,
  BoxOrient,
  BoxPack,
  FlexDirection,
  FlexItemAlign,
  FlexLinePack,
  FlexPack,
  FlexWrap,
} from "./properties/flex.ts";
import {
  type FontFamily,
  type FontSize,
  type FontStretch,
  type FontStyle,
  type FontVariantCaps,
  type FontWeight,
  type LineHeight,
  cloneFontSize,
  cloneLineHeight,
  equalsFontFamily,
  equalsFontSize,
  equalsFontStretch,
  equalsFontStyle,
  equalsFontWeight,
  equalsLineHeight,
  fontFamilyIsCompatible as fontFontFamilyIsCompatible,
  fontFamilyParse as fontFontFamilyParse,
  fontFamilyToCss as fontFontFamilyToCss,
  fontSizeIsCompatible as fontFontSizeIsCompatible,
  fontStretchIsCompatible as fontFontStretchIsCompatible,
  fontStretchParse as fontFontStretchParse,
  fontStretchToCss as fontFontStretchToCss,
  fontStyleIsCompatible as propertiesFontFontStyleIsCompatible,
  fontStyleParse,
  fontStyleToCss as propertiesFontFontStyleToCss,
  fontVariantCapsIsCompatible as fontFontVariantCapsIsCompatible,
  fontWeightIsCompatible as fontFontWeightIsCompatible,
  fontWeightParse as fontFontWeightParse,
  fontWeightToCss as fontFontWeightToCss,
  lineHeightIsCompatible as fontLineHeightIsCompatible,
  lineHeightParse,
  lineHeightToCss as fontLineHeightToCss,
} from "./properties/font.ts";
import {
  type GeometryBox,
  Mask,
  type MaskBorderMode,
  type MaskClip,
  type MaskComposite,
  type MaskMode,
  type MaskType,
  type WebKitMaskComposite,
  type WebKitMaskSourceType,
  equalsMaskClip,
  geometryBoxParseParse,
  geometryBoxToCssToCss,
  maskClipParseParse,
  maskClipToCssToCss,
  maskCompositeParseParse,
  maskCompositeToCssToCss,
  maskModeParseParse,
  maskModeToCssToCss,
  webKitMaskCompositeParse,
  webKitMaskCompositeToCss,
  webKitMaskSourceTypeParse,
  webKitMaskSourceTypeToCss,
} from "./properties/masking.ts";
import { type OutlineStyle, equalsOutlineStyle } from "./properties/outline.ts";
import type { OverflowKeyword, TextOverflow } from "./properties/overflow.ts";
import {
  type Position,
  equalsPosition,
  positionParse as positionPositionParse,
  positionToCss as positionPositionToCss,
} from "./properties/position.ts";
import {
  type PropertyId,
  propertyIdEq,
  propertyIdParse as propertyTablePropertyIdParse,
  propertyIdToCss as propertyTablePropertyIdToCss,
} from "./properties/property-table.ts";
import {
  type BoxSizing,
  type MaxSize,
  type Size,
  boxSizingParse,
  boxSizingToCss as sizeBoxSizingToCss,
  maxSizeDeepClone as sizeMaxSizeDeepClone,
  maxSizeEql as sizeMaxSizeEql,
  maxSizeParse,
  maxSizeToCss as sizeMaxSizeToCss,
  sizeDeepClone as sizeSizeDeepClone,
  sizeEql as sizeSizeEql,
  sizeParse,
  sizeToCss as sizeSizeToCss,
} from "./properties/size.ts";
import { type Direction, type TextShadow, textShadowParse } from "./properties/text.ts";
import {
  type BackfaceVisibility,
  type Rotate,
  type Scale,
  type TransformBox,
  type TransformStyle,
  type Translate,
  rotateParse,
  rotateToCss as transformRotateToCss,
  scaleParse,
  scaleToCss as transformScaleToCss,
  translateDeepClone as transformTranslateDeepClone,
  translateParse,
  translateToCss as transformTranslateToCss,
} from "./properties/transform.ts";
import { type Transition, transitionParse } from "./properties/transition.ts";
import { type ColorScheme, colorSchemeParse, colorSchemeToCss as uiColorSchemeToCss } from "./properties/ui.ts";
import {
  type GenericSelector,
  type WebKitScrollbarPseudoElement,
  webKitScrollbarPseudoElementEql as parserWebKitScrollbarPseudoElementEql,
} from "./selectors/parser.ts";
import type { Browsers } from "./targets.ts";
import { type AlphaValue, alphaValueParse, alphaValueToCss as alphaAlphaValueToCss } from "./values/alpha.ts";
import type { Angle } from "./values/angle.ts";
import type { RoundingStrategy } from "./values/calc.ts";
import {
  type CssColor,
  cssColorDeepClone as colorCssColorDeepClone,
  cssColorEql,
  cssColorHash as colorCssColorHash,
  cssColorIsCompatible as colorCssColorIsCompatible,
  cssColorParse as colorCssColorParse,
} from "./values/color.ts";
import {
  type EasingFunction,
  easingFunctionParse as easingEasingFunctionParse,
  easingFunctionToCss as easingEasingFunctionToCss,
  equalsEasingFunction,
} from "./values/easing.ts";
import { type Gradient, gradientDeepClone } from "./values/gradient.ts";
import {
  type NoneOrCustomIdentList,
  customIdentHash as identCustomIdentHash,
  dashedIdentHash as identDashedIdentHash,
  identHash as identIdentHash,
  noneOrCustomIdentListParse,
  noneOrCustomIdentListToCss as identNoneOrCustomIdentListToCss,
} from "./values/ident.ts";
import {
  type Image,
  imageDeepClone as imageImageDeepClone,
  imageEql as imageImageEql,
  imageIsCompatible as imageImageIsCompatible,
  imageParse as imageImageParse,
  imageToCss as imageImageToCss,
} from "./values/image.ts";
import {
  type Length,
  type LengthOrNumber,
  type LengthPercentageOrAuto,
  type LengthValue,
  cloneLengthPercentageOrAuto,
  equalsLengthPercentageOrAuto,
  lengthIsCompatible as lengthLengthIsCompatible,
  lengthOrNumberIsCompatible as lengthLengthOrNumberIsCompatible,
  lengthParse as lengthLengthParse,
  lengthValueToCssToCss,
} from "./values/length.ts";
import {
  cssIntegerFnsParse,
  cssIntegerFnsToCss,
  cssNumberFnsParse,
  cssNumberFnsSign,
  cssNumberFnsToCss,
  cssNumberFnsTryFromAngle,
} from "./values/number.ts";
import {
  type DimensionPercentage,
  type NumberOrPercentage,
  OfDimensionPercentageLengthValue,
  dimensionPercentageParse as percentageDimensionPercentageParse,
  dimensionPercentageToCss as percentageDimensionPercentageToCss,
  numberOrPercentageParse as valuesPercentageNumberOrPercentageParse,
  numberOrPercentageToCss as valuesPercentageNumberOrPercentageToCss,
} from "./values/percentage.ts";
import {
  type HorizontalPositionKeyword,
  type PositionComponent,
  type VerticalPositionKeyword,
  clonePositionComponent,
  equalsPositionComponent,
  horizontalPositionKeywordParseParse,
  horizontalPositionKeywordToCssToCss,
  positionComponentParse,
  positionComponentToCss,
  verticalPositionKeywordParseParse,
  verticalPositionKeywordToCssToCss,
} from "./values/position.ts";
import { type Time, timeDeepClone, timeEql, timeParse as timeTimeParse, timeToCss as timeTimeToCss } from "./values/time.ts";
import type { Wyhash } from "../wyhash/index.ts";

function cssHash<T extends CssHash>(self: T, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (typeof self === "number") return i32Hash(self, hasher);
  if (self instanceof Uint8Array) return u8sHash(self, hasher);
  return tokenOrValueHash(self, hasher);
}

type CssHash = i32 | Bytes | TokenOrValue;

export function optionDeepClone_TokenList(self: Pinned<TokenList> | null): Pinned<TokenList> | null {
  "use inline";
  return self !== null ? self.deepClone() : null;
}

export function vecDeepClone<T_>(self: Pinned<Vec<T_>>, deepClone: (fontFamily: T_) => T_): Vec<T_> {
  "use inline";
  // `Vec.deep_clone_with` takes a per-element closure so the arena
  // lifetime carried by *this* trait's `deepClone` threads through.
  return vecDeepCloneWith(self, e => deepClone(e));
}

export function smallListDeepClone_Animation1(self: Pinned<Records<Animation>>): Records<Animation> {
  "use inline";
  const ret = pinned(smallListInitCapacity_Animation1(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Records<Animation>, Animation>(self)) {
    smallListAppend(ret, pinned(item.deepCloneDeepClone()));
  }
  return ret.moved();
}

export function smallListDeepClone2<T_>(self: Pinned<Vec<T_>>, deepClone: (animationName: T_) => T_): Vec<T_> {
  const ret = pinned(smallListInitCapacity<T_>(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Vec<T_>, T_>(self)) smallListAppend(ret, deepClone(item));
  return ret.moved();
}

export function smallListDeepClone_Background1(self: Pinned<Records<Background>>): Records<Background> {
  "use inline";
  const ret = pinned(smallListInitCapacity_Background1(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Records<Background>, Background>(self)) {
    smallListAppend(ret, pinned(item.deepCloneDeepClone()));
  }
  return ret.moved();
}

export function smallListDeepClone<T_>(self: Pinned<Vec<T_>>, deepClone: (backgroundAttachment: T_) => T_): Vec<T_> {
  "use inline";
  const ret = pinned(smallListInitCapacity<T_>(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Vec<T_>, T_>(self)) smallListAppend(ret, deepClone(item));
  return ret.moved();
}

export function smallListDeepClone_BoxShadow1(self: Pinned<Records<BoxShadow>>): Records<BoxShadow> {
  "use inline";
  const ret = pinned(smallListInitCapacity_BoxShadow1(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Records<BoxShadow>, BoxShadow>(self)) {
    smallListAppend(ret, pinned(item.deepCloneDeepClone()));
  }
  return ret.moved();
}

export function smallListDeepClone_Mask1(self: Pinned<Records<Mask>>): Records<Mask> {
  const ret = pinned(smallListInitCapacity_Mask1(smallListLen(self)));
  for (const item of collectionsSmallListSlice<Records<Mask>, Mask>(self)) smallListAppend(ret, pinned(item.deepClone()));
  return ret.moved();
}

export function f32DeepClone(self: f32): f32 {
  return self;
}

export function i32DeepClone(self: i32): i32 {
  return self;
}

export function boxDeepClone(self: Gc<Ref<Gradient>>): Gc<Ref<Gradient>> {
  return boxed<Gradient>(gradientDeepClone(self.value));
}

export function optionEql<T_>(self: T_ | null, other: T_ | null, eql: (borderSideWidth: T_, other: T_) => boolean): boolean {
  "use inline";
  if (self === null && other === null) return true;
  if (self !== null && other !== null) return eql(self, other);
  return false;
}

export function genericsEqlCssEql_U8s(self: Bytes, other: Bytes): boolean {
  return u8sEql(self, other);
}

function fnsEql_Animation<U extends V, V>(self: Lasting<U[]>, other: Lasting<U[]>, eql: (animation: V, other: V) => boolean): boolean {
  if (self.length !== other.length) return false;
  const count = Math.min(self.length, other.length);
  for (let i = 0; i < count; i++) {
    const a = self[i];
    const b = other[i];
    if (!eql(a, b)) return false;
  }
  return true;
}

export function lengthParse(input: Pinned<Parser>): Length {
  return lengthLengthParse(input);
}

export function cssColorParse(input: Pinned<Parser>): CssColor {
  return colorCssColorParse(input);
}

export function vecEql<T_>(self: Pinned<Vec<T_>>, other: Pinned<Vec<T_>>, eql: (fontFamily: T_, other: T_) => boolean): boolean {
  "use inline";
  return fnsEql_Animation<T_, T_>(vecSliceConst<Vec<T_>, T_>(self), vecSliceConst<Vec<T_>, T_>(other), eql);
}

export function cssColorParseWithOptions(input: Pinned<Parser>, o: Pinned<ParserOptions>): CssColor {
  return colorCssColorParse(input);
}

export function smallListEql<U extends ListLike<V>, V extends W, W>(
  self: Pinned<U>,
  other: Pinned<U>,
  eql: (animation: W, other: W) => boolean,
): boolean {
  "use inline";
  return fnsEql_Animation<V, W>(collectionsSmallListSlice(self), collectionsSmallListSlice(other), eql);
}

export function f32Eql(self: f32, other: f32): boolean {
  return self === other;
}

export function i32Eql(self: i32, other: i32): boolean {
  return self === other;
}

export function u8sEql(self: Bytes, other: Bytes): boolean {
  return isSame(self, other);
}

export function boxEql(self: Pinned<GenericSelector>, other: Pinned<GenericSelector>): boolean {
  return self.eql(other);
}

export function vendorPrefixEql(self: VendorPrefix, other: VendorPrefix): boolean {
  return self === other;
}

export function imageEql(self: Image, other: Image): boolean {
  return imageImageEql(self, other);
}

export function maxSizeEql(self: MaxSize, other: MaxSize): boolean {
  return sizeMaxSizeEql(self, other);
}

export function sizeEql(self: Size, other: Size): boolean {
  return sizeSizeEql(self, other);
}

export function cssColorHash(self: CssColor, hasher: Pinned<Wyhash>): void {
  colorCssColorHash(self, hasher);
}

export function customIdentHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  identCustomIdentHash(self, hasher);
}

export function dashedIdentHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  identDashedIdentHash(self, hasher);
}

export function identHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  identIdentHash(self, hasher);
}

export function backgroundSizeDeepClone(self: BackgroundSize): BackgroundSize {
  return backgroundBackgroundSizeDeepClone(self);
}

export function borderSideWidthDeepClone(self: BorderSideWidth): BorderSideWidth {
  return borderBorderSideWidthDeepClone(self);
}

export function cssColorDeepClone(self: CssColor): CssColor {
  return colorCssColorDeepClone(self);
}

export function customIdentDeepClone(self: Bytes): Bytes {
  return self;
}

export function imageDeepClone(self: Image): Image {
  return imageImageDeepClone(self);
}

export function maxSizeDeepClone(self: MaxSize): MaxSize {
  return sizeMaxSizeDeepClone(self);
}

export function sizeDeepClone(self: Size): Size {
  return sizeSizeDeepClone(self);
}

export function translateDeepClone(self: Translate): Translate {
  return transformTranslateDeepClone(self);
}

export function backgroundAttachmentDeepClone(self: BackgroundAttachment): BackgroundAttachment {
  return self;
}

export function backgroundClipDeepClone(self: BackgroundClip): BackgroundClip {
  return self;
}

export function backgroundOriginDeepClone(self: BackgroundOrigin): BackgroundOrigin {
  return self;
}

export function easingFunctionDeepClone(self: EasingFunction): EasingFunction {
  return self;
}

export function fontFamilyDeepClone(self: FontFamily): FontFamily {
  return self;
}

export function fontSizeDeepClone(self: FontSize): FontSize {
  return cloneFontSize(self);
}

export function gapValueDeepClone(self: GapValue): GapValue {
  return cloneGapValue(self);
}

export function geometryBoxDeepClone(self: GeometryBox): GeometryBox {
  return self;
}

export function lengthPercentageOrAutoDeepClone(self: LengthPercentageOrAuto): LengthPercentageOrAuto {
  return cloneLengthPercentageOrAuto(self);
}

export function lineHeightDeepClone(self: LineHeight): LineHeight {
  return cloneLineHeight(self);
}

export function lineStyleDeepClone(self: LineStyle): LineStyle {
  return self;
}

export function maskClipDeepClone(self: MaskClip): MaskClip {
  return self;
}

export function maskCompositeDeepClone(self: MaskComposite): MaskComposite {
  return self;
}

export function maskModeDeepClone(self: MaskMode): MaskMode {
  return self;
}

export function positionDeepClone(self: Position): Position {
  return self;
}

export function propertyIdDeepClone(self: PropertyId): PropertyId {
  return self;
}

function webKitMaskCompositeDeepClone(self: WebKitMaskComposite): WebKitMaskComposite {
  return self;
}

function webKitMaskSourceTypeDeepClone(self: WebKitMaskSourceType): WebKitMaskSourceType {
  return self;
}

export function uaEnvironmentVariableEql(self: UAEnvironmentVariable, other: UAEnvironmentVariable): boolean {
  return customUaEnvironmentVariableEql(self, other);
}

export function webKitScrollbarPseudoElementEql(self: WebKitScrollbarPseudoElement, other: WebKitScrollbarPseudoElement): boolean {
  return parserWebKitScrollbarPseudoElementEql(self, other);
}

export function alignContentEql(self: AlignContent, other: AlignContent): boolean {
  return equalsAlignContent(self, other);
}

export function alignItemsEql(self: AlignItems, other: AlignItems): boolean {
  return equalsAlignItems(self, other);
}

export function alignSelfEql(self: AlignSelf, other: AlignSelf): boolean {
  return equalsAlignSelf(self, other);
}

export function animationDirectionEql(self: AnimationDirection, other: AnimationDirection): boolean {
  return self === other;
}

export function animationFillModeEql(self: AnimationFillMode, other: AnimationFillMode): boolean {
  return self === other;
}

export function animationIterationCountEql(self: AnimationIterationCount, other: AnimationIterationCount): boolean {
  return equalsAnimationIterationCount(self, other);
}

export function animationPlayStateEql(self: AnimationPlayState, other: AnimationPlayState): boolean {
  return self === other;
}

export function animationTimelineEql(self: AnimationTimeline, other: AnimationTimeline): boolean {
  return equalsAnimationTimeline(self, other);
}

export function backfaceVisibilityEql(self: BackfaceVisibility, other: BackfaceVisibility): boolean {
  return self === other;
}

function backgroundAttachmentEql(self: BackgroundAttachment, other: BackgroundAttachment): boolean {
  return self === other;
}

export function backgroundClipEql(self: BackgroundClip, other: BackgroundClip): boolean {
  return self === other;
}

function backgroundOriginEql(self: BackgroundOrigin, other: BackgroundOrigin): boolean {
  return self === other;
}

export function boxAlignEql(self: BoxAlign, other: BoxAlign): boolean {
  return self === other;
}

export function boxDirectionEql(self: BoxDirection, other: BoxDirection): boolean {
  return self === other;
}

export function boxLinesEql(self: BoxLines, other: BoxLines): boolean {
  return self === other;
}

export function boxOrientEql(self: BoxOrient, other: BoxOrient): boolean {
  return self === other;
}

export function boxPackEql(self: BoxPack, other: BoxPack): boolean {
  return self === other;
}

export function boxSizingEql(self: BoxSizing, other: BoxSizing): boolean {
  return self === other;
}

export function directionEql(self: Direction, other: Direction): boolean {
  return self === other;
}

export function displayEql(self: Display, other: Display): boolean {
  return equalsDisplay(self, other);
}

export function visibilityEql(self: Visibility, other: Visibility): boolean {
  return self === other;
}

export function easingFunctionEql(self: EasingFunction, other: EasingFunction): boolean {
  return equalsEasingFunction(self, other);
}

export function flexDirectionEql(self: FlexDirection, other: FlexDirection): boolean {
  return self === other;
}

export function flexItemAlignEql(self: FlexItemAlign, other: FlexItemAlign): boolean {
  return self === other;
}

export function flexLinePackEql(self: FlexLinePack, other: FlexLinePack): boolean {
  return self === other;
}

export function flexPackEql(self: FlexPack, other: FlexPack): boolean {
  return self === other;
}

export function flexWrapEql(self: FlexWrap, other: FlexWrap): boolean {
  return self === other;
}

export function fontFamilyEql(self: FontFamily, other: FontFamily): boolean {
  return equalsFontFamily(self, other);
}

export function fontStyleEql(self: FontStyle, other: FontStyle): boolean {
  return equalsFontStyle(self, other);
}

export function fontSizeEql(self: FontSize, other: FontSize): boolean {
  return equalsFontSize(self, other);
}

export function fontStretchEql(self: FontStretch, other: FontStretch): boolean {
  return equalsFontStretch(self, other);
}

export function fontVariantCapsEql(self: FontVariantCaps, other: FontVariantCaps): boolean {
  return self === other;
}

export function fontWeightEql(self: FontWeight, other: FontWeight): boolean {
  return equalsFontWeight(self, other);
}

export function gapValueEql(self: GapValue, other: GapValue): boolean {
  return equalsGapValue(self, other);
}

export function geometryBoxEql(self: GeometryBox, other: GeometryBox): boolean {
  return self === other;
}

export function justifyContentEql(self: JustifyContent, other: JustifyContent): boolean {
  return equalsJustifyContent(self, other);
}

export function justifyItemsEql(self: JustifyItems, other: JustifyItems): boolean {
  return equalsJustifyItems(self, other);
}

export function justifySelfEql(self: JustifySelf, other: JustifySelf): boolean {
  return equalsJustifySelf(self, other);
}

export function lengthPercentageOrAutoEql(self: LengthPercentageOrAuto, other: LengthPercentageOrAuto): boolean {
  return equalsLengthPercentageOrAuto(self, other);
}

export function lineHeightEql(self: LineHeight, other: LineHeight): boolean {
  return equalsLineHeight(self, other);
}

export function lineStyleEql(self: LineStyle, other: LineStyle): boolean {
  return self === other;
}

export function maskBorderModeEql(self: MaskBorderMode, other: MaskBorderMode): boolean {
  return self === other;
}

export function maskClipEql(self: MaskClip, other: MaskClip): boolean {
  return equalsMaskClip(self, other);
}

export function maskCompositeEql(self: MaskComposite, other: MaskComposite): boolean {
  return self === other;
}

export function maskModeEql(self: MaskMode, other: MaskMode): boolean {
  return self === other;
}

export function maskTypeEql(self: MaskType, other: MaskType): boolean {
  return self === other;
}

export function outlineStyleEql(self: OutlineStyle, other: OutlineStyle): boolean {
  return equalsOutlineStyle(self, other);
}

export function overflowKeywordEql(self: OverflowKeyword, other: OverflowKeyword): boolean {
  return self === other;
}

export function positionEql(self: Position, other: Position): boolean {
  return equalsPosition(self, other);
}

export function propertyIdEql(self: PropertyId, other: PropertyId): boolean {
  "use inline";
  return propertyIdEq(self, other);
}

export function textOverflowEql(self: TextOverflow, other: TextOverflow): boolean {
  return self === other;
}

export function transformBoxEql(self: TransformBox, other: TransformBox): boolean {
  return self === other;
}

export function transformStyleEql(self: TransformStyle, other: TransformStyle): boolean {
  return self === other;
}

function webKitMaskCompositeEql(self: WebKitMaskComposite, other: WebKitMaskComposite): boolean {
  return self === other;
}

function webKitMaskSourceTypeEql(self: WebKitMaskSourceType, other: WebKitMaskSourceType): boolean {
  return self === other;
}

export function cssColorIsCompatible(self: CssColor, browsers: Browsers): boolean {
  return colorCssColorIsCompatible(self, browsers);
}

function imageIsCompatible(self: Image, browsers: Browsers): boolean {
  return imageImageIsCompatible(self, browsers);
}

export function lengthIsCompatible(self: Length, browsers: Browsers): boolean {
  return lengthLengthIsCompatible(self, browsers);
}

export function lengthOrNumberIsCompatible(self: LengthOrNumber, browsers: Browsers): boolean {
  "use inline";
  return lengthLengthOrNumberIsCompatible(self, browsers);
}

function positionComponentEql<S>(self: PositionComponent<S>, other: PositionComponent<S>): boolean {
  return equalsPositionComponent<S>(self, other);
}

function positionComponentDeepClone<S>(self: PositionComponent<S>): PositionComponent<S> {
  return clonePositionComponent<S>(self);
}

export function borderSideWidthIsCompatible(self: BorderSideWidth, browsers: Browsers): boolean {
  "use inline";
  return borderBorderSideWidthIsCompatible(self, browsers);
}

export function lineStyleIsCompatible(self: LineStyle, browsers: Browsers): boolean {
  return borderLineStyleIsCompatible(self, browsers);
}

export function fontWeightIsCompatible(self: FontWeight, browsers: Browsers): boolean {
  "use inline";
  return fontFontWeightIsCompatible(self, browsers);
}

export function fontSizeIsCompatible(self: FontSize, browsers: Browsers): boolean {
  return fontFontSizeIsCompatible(self, browsers);
}

export function fontStretchIsCompatible(self: FontStretch, browsers: Browsers): boolean {
  return fontFontStretchIsCompatible(self, browsers);
}

export function fontStyleIsCompatible(self: FontStyle, browsers: Browsers): boolean {
  "use inline";
  return propertiesFontFontStyleIsCompatible(self, browsers);
}

export function fontVariantCapsIsCompatible(self: FontVariantCaps, browsers: Browsers): boolean {
  return fontFontVariantCapsIsCompatible(self, browsers);
}

export function lineHeightIsCompatible(self: LineHeight, browsers: Browsers): boolean {
  "use inline";
  return fontLineHeightIsCompatible(self, browsers);
}

function fontFamilyIsCompatible(self: FontFamily, browsers: Browsers): boolean {
  return fontFontFamilyIsCompatible(self, browsers);
}

export function implementHash<T_ extends { hashWyhash(hasher: Pinned<Wyhash>): void }>(this_: T_, hasher: Pinned<Wyhash>): void {
  "use inline";
  this_.hashWyhash(hasher);
}

function hashBabyList<V extends CssHash>(this_: Pinned<Vec<V>>, hasher: Pinned<Wyhash>): void {
  "use inline";
  for (const item of vecSliceConst<Vec<V>, V>(this_)) cssHash(item, hasher);
}

export function optionHash(self: Pinned<TokenList> | null, hasher: Pinned<Wyhash>): void {
  "use inline";
  // Some → hash inner, None → no-op. Do NOT emit "null"/"some"
  // prefixes here.
  if (self !== null) self.hash(hasher);
}

export function genericsHash_U8s(self: Bytes, hasher: Pinned<Wyhash>): void {
  u8sHash(self, hasher);
}

export function vecHash<T_ extends CssHash>(self: Pinned<Vec<T_>>, hasher: Pinned<Wyhash>): void {
  "use inline";
  hashBabyList(self, hasher);
}

export function f32Hash(self: f32, hasher: Pinned<Wyhash>): void {
  "use inline";
  hasher.update(bytesOf32(bitsOf32(self)));
}

function i32Hash(self: i32, hasher: Pinned<Wyhash>): void {
  "use inline";
  hasher.update(bytesOf32(self >>> 0));
}

function u8sHash(self: Bytes, hasher: Pinned<Wyhash>): void {
  hasher.update(self);
}

export function boxHash(self: Pinned<GenericSelector>, hasher: Pinned<Wyhash>): void {
  "use inline";
  self.hash(hasher);
}

export function vendorPrefixHash(self: VendorPrefix, hasher: Pinned<Wyhash>): void {
  "use inline";
  hasher.update(oneByte(vendorPrefixAsBits(self)));
}

function smallListSlice<U extends ListLike<V>, V>(self: Pinned<U>): Lasting<V[]> {
  return collectionsSmallListSlice<U, V>(self);
}

export function slice<L extends ListLike<U>, U>(val: L): Lasting<U[]> {
  return smallListSlice<Inline<L>, U>(val);
}

export function boxIsCompatible<T_>(
  self: Gc<Ref<T_>>,
  browsers: Browsers,
  isCompatible: (dimensionPercentage: T_, b: Browsers) => boolean,
): boolean {
  return isCompatible(self.value, browsers);
}

function IsCompatibleIsCompatible(self: Lasting<FontFamily[]>, browsers: Browsers): boolean {
  "use inline";
  for (const item of self) if (!fontFamilyIsCompatible(item, browsers)) return false;
  return true;
}

export function vecIsCompatible(self: Pinned<Vec<FontFamily>>, browsers: Browsers): boolean {
  "use inline";
  return IsCompatibleIsCompatible(self.all(), browsers);
}

export function smallListIsCompatible_BoxShadow1(self: Pinned<Records<BoxShadow>>, browsers: Browsers): boolean {
  for (const item of smallListSlice<Records<BoxShadow>, BoxShadow>(self)) if (!item.isCompatibleBrowsers(browsers)) return false;
  return true;
}

export function smallListIsCompatible<T_>(
  self: Pinned<Vec<T_>>,
  browsers: Browsers,
  isCompatible: (image: T_, browsers: Browsers) => boolean,
): boolean {
  "use inline";
  for (const item of smallListSlice<Vec<T_>, T_>(self)) if (!isCompatible(item, browsers)) return false;
  return true;
}

export function genericsParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Composes {
  return Composes.parseWithOptions(input, options);
}

function vecParse(input: Pinned<Parser>): Vec<FontFamily> {
  return input.parseCommaSeparated(fontFamilyParse);
}

export function vecParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<FontFamily> {
  return vecParse(input);
}

function smallListParse2<
  T_ extends { moved(): T_; become(other: T_): void },
  TClass extends { parseParser(input: Pinned<Parser>): Inline<T_> },
>(input: Pinned<Parser>, classOfT: TClass): Records<Inline<T_>> {
  "use inline";
  const x = pinned(
    input.parseCommaSeparated_2((a): T_ => {
      return classOfT.parseParser(a);
    }),
  );
  return smallListFromList<Records<Inline<T_>>>(x);
}

function smallListParse<T_>(input: Pinned<Parser>, parse: (input: Pinned<Parser>) => T_): Vec<T_> {
  "use inline";
  return smallListFromList<Vec<T_>>(pinned(input.parseCommaSeparated(parse)));
}

function smallListParseWithOptions<U>(input: Pinned<Parser>, options: Pinned<ParserOptions>, parse: (input: Pinned<Parser>) => U): U {
  "use inline";
  return parse(input);
}

export function f32Parse(input: Pinned<Parser>): f32 {
  return cssNumberFnsParse(input);
}

function i32Parse(input: Pinned<Parser>): i32 {
  return cssIntegerFnsParse(input);
}

export function genericsToCss<T_>(
  this_: T_,
  dest: Pinned<Printer>,
  toCss: (alignContent: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  "use inline";
  return toCss(this_, dest);
}

export function genericsToCss_BorderSideWidth<T_>(
  self: T_,
  dest: Pinned<Printer>,
  toCss: (borderSideWidth: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  "use inline";
  return toCss(self, dest);
}

export function boxToCss<T_>(
  self: Gc<Ref<T_>>,
  dest: Pinned<Printer>,
  toCss: (dimensionPercentage: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  "use inline";
  return toCss(self.value, dest);
}

export function vecToCss(self: Pinned<Vec<FontFamily>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fromList(self.all(), dest, fontFamilyToCss);
}

function smallListToCss<U extends ListLike<V>, V extends W, W>(
  self: Pinned<U>,
  dest: Pinned<Printer>,
  toCss: (animation: W, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  "use inline";
  return fromList<V, W>(collectionsSmallListSlice(self), dest, toCss);
}

export function f32ToCss(self: f32, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return cssNumberFnsToCss(self, dest);
}

export function i32ToCss(self: i32, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return cssIntegerFnsToCss(self, dest);
}

function animationNameParse(input: Pinned<Parser>): AnimationName {
  return animationAnimationNameParse(input);
}

function backgroundSizeParse(input: Pinned<Parser>): BackgroundSize {
  return backgroundBackgroundSizeParse(input);
}

export function borderImageSideWidthParse(input: Pinned<Parser>): BorderImageSideWidth {
  return borderImageBorderImageSideWidthParse(input);
}

export function dimensionPercentageParse(input: Pinned<Parser>): DimensionPercentage<LengthValue> {
  return percentageDimensionPercentageParse(input);
}

function propertiesGenericRegistrationsPositionComponentParse(input: Pinned<Parser>): PositionComponent<HorizontalPositionKeyword> {
  return positionComponentParse<HorizontalPositionKeyword>(input, horizontalPositionKeywordParseParse);
}

function cssPropertiesGenericRegistrationsPositionComponentParse(input: Pinned<Parser>): PositionComponent<VerticalPositionKeyword> {
  return positionComponentParse<VerticalPositionKeyword>(input, verticalPositionKeywordParseParse);
}

function easingFunctionParse(input: Pinned<Parser>): EasingFunction {
  return easingEasingFunctionParse(input);
}

function fontFamilyParse(input: Pinned<Parser>): FontFamily {
  return fontFontFamilyParse(input);
}

export function fontStretchParse(input: Pinned<Parser>): FontStretch {
  return fontFontStretchParse(input);
}

export function fontWeightParse(input: Pinned<Parser>): FontWeight {
  return fontFontWeightParse(input);
}

function imageParse(input: Pinned<Parser>): Image {
  return imageImageParse(input);
}

export function numberOrPercentageParse(input: Pinned<Parser>): NumberOrPercentage {
  return valuesPercentageNumberOrPercentageParse(input);
}

function positionParse(input: Pinned<Parser>): Position {
  return positionPositionParse(input);
}

function propertyIdParse(input: Pinned<Parser>): PropertyId {
  "use inline";
  return propertyTablePropertyIdParse(input);
}

export function timeParse(input: Pinned<Parser>): Time {
  return timeTimeParse(input);
}

export function alphaValueParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): AlphaValue {
  "use inline";
  return alphaValueParse(input);
}

export function boxSizingParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BoxSizing {
  return boxSizingParse(input);
}

export function colorSchemeParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ColorScheme {
  return colorSchemeParse(input);
}

export function displayParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Display {
  return displayParse(input);
}

export function fontStyleParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): FontStyle {
  return fontStyleParse(input);
}

export function fontStretchParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): FontStretch {
  return fontFontStretchParse(input);
}

export function fontWeightParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): FontWeight {
  return fontFontWeightParse(input);
}

export function imageParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Image {
  return imageImageParse(input);
}

export function justifyContentParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): JustifyContent {
  return justifyContentParse(input);
}

export function justifyItemsParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): JustifyItems {
  return justifyItemsParse(input);
}

export function justifySelfParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): JustifySelf {
  return justifySelfParse(input);
}

export function lineHeightParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): LineHeight {
  return lineHeightParse(input);
}

export function maxSizeParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MaxSize {
  return maxSizeParse(input);
}

export function noneOrCustomIdentListParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): NoneOrCustomIdentList {
  return noneOrCustomIdentListParse(input);
}

export function positionParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Position {
  return positionPositionParse(input);
}

export function rotateParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Rotate {
  return rotateParse(input);
}

export function scaleParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Scale {
  return scaleParse(input);
}

export function sizeParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Size {
  return sizeParse(input);
}

export function translateParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Translate {
  return translateParse(input);
}

export function alphaValueToCss(self: AlphaValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alphaAlphaValueToCss(self, dest);
}

function animationNameToCss(self: AnimationName, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return animationAnimationNameToCss(self, dest);
}

function backgroundSizeToCss(self: BackgroundSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return backgroundBackgroundSizeToCss(self, dest);
}

export function borderImageSideWidthToCss(self: BorderImageSideWidth, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return borderImageBorderImageSideWidthToCss(self, dest);
}

export function boxSizingToCss(self: BoxSizing, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return sizeBoxSizingToCss(self, dest);
}

export function colorSchemeToCss(self: ColorScheme, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return uiColorSchemeToCss(self, dest);
}

export function dimensionPercentageToCss(self: DimensionPercentage<LengthValue>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return percentageDimensionPercentageToCss(self, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
}

function propertiesGenericRegistrationsPositionComponentToCss(
  self: PositionComponent<HorizontalPositionKeyword>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return positionComponentToCss(self, dest, horizontalPositionKeywordToCssToCss);
}

function cssPropertiesGenericRegistrationsPositionComponentToCss(
  self: PositionComponent<VerticalPositionKeyword>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return positionComponentToCss(self, dest, verticalPositionKeywordToCssToCss);
}

export function displayToCss(self: Display, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return displayDisplayToCss(self, dest);
}

function easingFunctionToCss(self: EasingFunction, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return easingEasingFunctionToCss(self, dest);
}

export function fontFamilyToCss(self: FontFamily, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fontFontFamilyToCss(self, dest);
}

export function fontStyleToCss(self: FontStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return propertiesFontFontStyleToCss(self, dest);
}

export function fontStretchToCss(self: FontStretch, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fontFontStretchToCss(self, dest);
}

export function fontWeightToCss(self: FontWeight, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fontFontWeightToCss(self, dest);
}

export function imageToCss(self: Image, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return imageImageToCss(self, dest);
}

export function justifyContentToCss(self: JustifyContent, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignJustifyContentToCss(self, dest);
}

export function justifyItemsToCss(self: JustifyItems, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignJustifyItemsToCss(self, dest);
}

export function justifySelfToCss(self: JustifySelf, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignJustifySelfToCss(self, dest);
}

export function lineHeightToCss(self: LineHeight, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fontLineHeightToCss(self, dest);
}

export function maxSizeToCss(self: MaxSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return sizeMaxSizeToCss(self, dest);
}

export function noneOrCustomIdentListToCss(self: NoneOrCustomIdentList, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return identNoneOrCustomIdentListToCss(self, dest);
}

export function numberOrPercentageToCss(self: NumberOrPercentage, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return valuesPercentageNumberOrPercentageToCss(self, dest);
}

export function positionToCss(self: Position, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return positionPositionToCss(self, dest);
}

function propertyIdToCss(self: PropertyId, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return propertyTablePropertyIdToCss(self, dest);
}

export function rotateToCss(self: Rotate, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return transformRotateToCss(self, dest);
}

export function scaleToCss(self: Scale, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return transformScaleToCss(self, dest);
}

export function sizeToCss(self: Size, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return sizeSizeToCss(self, dest);
}

function timeToCss(self: Time, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return timeTimeToCss(self, dest);
}

export function translateToCss(self: Translate, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return transformTranslateToCss(self, dest);
}

export function f32ParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): f32 {
  return f32Parse(input);
}

export function i32ParseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): i32 {
  return i32Parse(input);
}

export function tryFromAngle(angle: Angle): f32 | null {
  return cssNumberFnsTryFromAngle(angle);
}

export function trySign(self: f32): f32 | null {
  "use inline";
  return cssNumberFnsSign(self);
}

export function tryMap(self: f32, mapFn: (a: f32) => f32): f32 | null {
  return mapFn(self);
}

export function tryOpTo(self: f32, rhs: f32, ctx: true, opFn: (a: true, b: f32, c: f32) => Angle): Angle | null {
  return opFn(true, self, rhs);
}

export function tryOp(self: f32, rhs: f32, ctx: RoundingStrategy, opFn: (a: RoundingStrategy, b: f32, c: f32) => f32): f32 | null {
  return opFn(ctx, self, rhs);
}

export function tryOp_UnitFn(self: f32, rhs: f32, ctx: true, opFn: (a: true, b: f32, c: f32) => f32): f32 | null {
  return opFn(true, self, rhs);
}

export function partialCmpF32(lhs: f32, rhs: f32): int | null {
  "use inline";
  const lte = lhs <= rhs;
  const rte = lhs >= rhs;
  if (!lte && !rte) return null;
  if (!lte && rte) return 1;
  if (lte && !rte) return -1;
  return 0;
}

export function partialCmp(self: f32, rhs: f32): int | null {
  "use inline";
  return partialCmpF32(self, rhs);
}

export function mulF32(self: f32, rhs: f32): f32 {
  return Math.fround(+self * +rhs);
}

export function genericsToCss_LineStyle2(self: LineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  return genericsToCss_BorderSideWidth<LineStyle>(self, dest, lineStyleToCssToCss);
}

export function smallListToCss_Image12(smallList: Pinned<Vec<Image>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<Image>, Image, Image>(smallList, dest, imageToCss);
}

export function smallListToCss_PositionComponentHorizontalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<
    Vec<PositionComponent<HorizontalPositionKeyword>>,
    PositionComponent<HorizontalPositionKeyword>,
    PositionComponent<HorizontalPositionKeyword>
  >(smallList, dest, propertiesGenericRegistrationsPositionComponentToCss);
}

export function smallListToCss_PositionComponentVerticalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<
    Vec<PositionComponent<VerticalPositionKeyword>>,
    PositionComponent<VerticalPositionKeyword>,
    PositionComponent<VerticalPositionKeyword>
  >(smallList, dest, cssPropertiesGenericRegistrationsPositionComponentToCss);
}

export function smallListToCss_BackgroundPosition12(
  smallList: Pinned<Vec<BackgroundPosition>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundPosition>, BackgroundPosition, BackgroundPosition>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_BackgroundSize12(smallList: Pinned<Vec<BackgroundSize>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundSize>, BackgroundSize, BackgroundSize>(smallList, dest, backgroundSizeToCss);
}

export function smallListToCss_BackgroundRepeat12(smallList: Pinned<Vec<BackgroundRepeat>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundRepeat>, BackgroundRepeat, BackgroundRepeat>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_BackgroundAttachment12(
  smallList: Pinned<Vec<BackgroundAttachment>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundAttachment>, BackgroundAttachment, BackgroundAttachment>(
    smallList,
    dest,
    backgroundAttachmentToCssToCss,
  );
}

export function smallListToCss_BackgroundClip12(smallList: Pinned<Vec<BackgroundClip>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundClip>, BackgroundClip, BackgroundClip>(smallList, dest, backgroundClipToCssToCss);
}

export function smallListToCss_BackgroundOrigin12(smallList: Pinned<Vec<BackgroundOrigin>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<BackgroundOrigin>, BackgroundOrigin, BackgroundOrigin>(smallList, dest, backgroundOriginToCssToCss);
}

export function smallListToCss_Background12(smallList: Pinned<Records<Background>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<Records<Background>, Background, Pinned<Background>>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_BoxShadow12(smallList: Pinned<Records<BoxShadow>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<Records<BoxShadow>, BoxShadow, Pinned<BoxShadow>>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_PropertyId12(smallList: Pinned<Vec<PropertyId>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<PropertyId>, PropertyId, PropertyId>(smallList, dest, propertyIdToCss);
}

export function smallListToCss_Time12(smallList: Pinned<Vec<Time>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<Time>, Time, Time>(smallList, dest, timeToCss);
}

export function smallListToCss_EasingFunction12(smallList: Pinned<Vec<EasingFunction>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<EasingFunction>, EasingFunction, EasingFunction>(smallList, dest, easingFunctionToCss);
}

export function smallListToCss_Transition12(smallList: Pinned<Vec<Transition>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<Transition>, Transition, Transition>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_Animation12(smallList: Pinned<Records<Animation>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<Records<Animation>, Animation, Pinned<Animation>>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_AnimationName12(smallList: Pinned<Vec<AnimationName>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<AnimationName>, AnimationName, AnimationName>(smallList, dest, animationNameToCss);
}

export function smallListToCss_TextShadow12(smallList: Pinned<Vec<TextShadow>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<TextShadow>, TextShadow, TextShadow>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_MaskMode12(smallList: Pinned<Vec<MaskMode>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<MaskMode>, MaskMode, MaskMode>(smallList, dest, maskModeToCssToCss);
}

export function smallListToCss_PropertiesPositionPosition12(
  smallList: Pinned<Vec<Position>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return smallListToCss<Vec<Position>, Position, Position>(smallList, dest, positionToCss);
}

export function smallListToCss_MaskClip12(smallList: Pinned<Vec<MaskClip>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<MaskClip>, MaskClip, MaskClip>(smallList, dest, maskClipToCssToCss);
}

export function smallListToCss_GeometryBox12(smallList: Pinned<Vec<GeometryBox>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<GeometryBox>, GeometryBox, GeometryBox>(smallList, dest, geometryBoxToCssToCss);
}

export function smallListToCss_MaskComposite12(smallList: Pinned<Vec<MaskComposite>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return smallListToCss<Vec<MaskComposite>, MaskComposite, MaskComposite>(smallList, dest, maskCompositeToCssToCss);
}

export function smallListToCss_Mask12(smallList: Pinned<Records<Mask>>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return smallListToCss<Records<Mask>, Mask, Pinned<Mask>>(smallList, dest, ownToCssPrinter);
}

export function smallListToCss_WebKitMaskComposite12(
  smallList: Pinned<Vec<WebKitMaskComposite>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return smallListToCss<Vec<WebKitMaskComposite>, WebKitMaskComposite, WebKitMaskComposite>(smallList, dest, webKitMaskCompositeToCss);
}

export function smallListToCss_WebKitMaskSourceType12(
  smallList: Pinned<Vec<WebKitMaskSourceType>>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return smallListToCss<Vec<WebKitMaskSourceType>, WebKitMaskSourceType, WebKitMaskSourceType>(smallList, dest, webKitMaskSourceTypeToCss);
}

export function smallListParseWithOptions_Image12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<Image> {
  return smallListParseWithOptions<Vec<Image>>(input, options, smallListParse_Image12);
}

export function smallListParseWithOptions_PositionComponentHorizontalPositionKeyword12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<PositionComponent<HorizontalPositionKeyword>> {
  return smallListParseWithOptions<Vec<PositionComponent<HorizontalPositionKeyword>>>(
    input,
    options,
    smallListParse_PositionComponentHorizontalPositionKeyword12,
  );
}

export function smallListParseWithOptions_PositionComponentVerticalPositionKeyword12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<PositionComponent<VerticalPositionKeyword>> {
  return smallListParseWithOptions<Vec<PositionComponent<VerticalPositionKeyword>>>(
    input,
    options,
    smallListParse_PositionComponentVerticalPositionKeyword12,
  );
}

export function smallListParseWithOptions_BackgroundPosition12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<BackgroundPosition> {
  return smallListParseWithOptions<Vec<BackgroundPosition>>(input, options, smallListParse_BackgroundPosition12);
}

export function smallListParseWithOptions_BackgroundSize12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<BackgroundSize> {
  return smallListParseWithOptions<Vec<BackgroundSize>>(input, options, smallListParse_BackgroundSize12);
}

export function smallListParseWithOptions_BackgroundRepeat12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<BackgroundRepeat> {
  return smallListParseWithOptions<Vec<BackgroundRepeat>>(input, options, smallListParse_BackgroundRepeat12);
}

export function smallListParseWithOptions_BackgroundAttachment12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<BackgroundAttachment> {
  return smallListParseWithOptions<Vec<BackgroundAttachment>>(input, options, smallListParse_BackgroundAttachment12);
}

export function smallListParseWithOptions_BackgroundClip12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<BackgroundClip> {
  return smallListParseWithOptions<Vec<BackgroundClip>>(input, options, smallListParse_BackgroundClip12);
}

export function smallListParseWithOptions_BackgroundOrigin12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<BackgroundOrigin> {
  return smallListParseWithOptions<Vec<BackgroundOrigin>>(input, options, smallListParse_BackgroundOrigin12);
}

export function smallListParseWithOptions_Background12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Records<Background> {
  return smallListParseWithOptions<Records<Background>>(input, options, smallListParse_Background12);
}

export function smallListParseWithOptions_BoxShadow12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Records<BoxShadow> {
  return smallListParseWithOptions<Records<BoxShadow>>(input, options, smallListParse_BoxShadow12);
}

export function smallListParseWithOptions_PropertyId12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<PropertyId> {
  return smallListParseWithOptions<Vec<PropertyId>>(input, options, smallListParse_PropertyId12);
}

export function smallListParseWithOptions_Time12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<Time> {
  return smallListParseWithOptions<Vec<Time>>(input, options, smallListParse_Time12);
}

export function smallListParseWithOptions_EasingFunction12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<EasingFunction> {
  return smallListParseWithOptions<Vec<EasingFunction>>(input, options, smallListParse_EasingFunction12);
}

export function smallListParseWithOptions_Transition12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<Transition> {
  return smallListParseWithOptions<Vec<Transition>>(input, options, smallListParse_Transition12);
}

export function smallListParseWithOptions_Animation12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Records<Animation> {
  return smallListParseWithOptions<Records<Animation>>(input, options, smallListParse_Animation12);
}

export function smallListParseWithOptions_AnimationName12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<AnimationName> {
  return smallListParseWithOptions<Vec<AnimationName>>(input, options, smallListParse_AnimationName12);
}

export function smallListParseWithOptions_TextShadow12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<TextShadow> {
  return smallListParseWithOptions<Vec<TextShadow>>(input, options, smallListParse_TextShadow12);
}

export function smallListParseWithOptions_MaskMode12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<MaskMode> {
  return smallListParseWithOptions<Vec<MaskMode>>(input, options, smallListParse_MaskMode12);
}

export function smallListParseWithOptions_PropertiesPositionPosition12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<Position> {
  return smallListParseWithOptions<Vec<Position>>(input, options, smallListParse_PropertiesPositionPosition12);
}

export function smallListParseWithOptions_MaskClip12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<MaskClip> {
  return smallListParseWithOptions<Vec<MaskClip>>(input, options, smallListParse_MaskClip12);
}

export function smallListParseWithOptions_GeometryBox12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<GeometryBox> {
  return smallListParseWithOptions<Vec<GeometryBox>>(input, options, smallListParse_GeometryBox12);
}

export function smallListParseWithOptions_MaskComposite12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Vec<MaskComposite> {
  return smallListParseWithOptions<Vec<MaskComposite>>(input, options, smallListParse_MaskComposite12);
}

export function smallListParseWithOptions_Mask12(input: Pinned<Parser>, options: Pinned<ParserOptions>): Records<Mask> {
  return smallListParseWithOptions<Records<Mask>>(input, options, smallListParse_Mask12);
}

export function smallListParseWithOptions_WebKitMaskComposite12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<WebKitMaskComposite> {
  return smallListParseWithOptions<Vec<WebKitMaskComposite>>(input, options, smallListParse_WebKitMaskComposite12);
}

export function smallListParseWithOptions_WebKitMaskSourceType12(
  input: Pinned<Parser>,
  options: Pinned<ParserOptions>,
): Vec<WebKitMaskSourceType> {
  return smallListParseWithOptions<Vec<WebKitMaskSourceType>>(input, options, smallListParse_WebKitMaskSourceType12);
}

export function smallListDeepClone_Image12(smallList: Pinned<Vec<Image>>): Vec<Image> {
  return smallListDeepClone<Image>(smallList, imageDeepClone);
}

export function smallListDeepClone_PositionComponentHorizontalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>,
): Vec<PositionComponent<HorizontalPositionKeyword>> {
  return smallListDeepClone<PositionComponent<HorizontalPositionKeyword>>(smallList, positionComponentDeepClone_HorizontalPositionKeyword2);
}

export function smallListDeepClone_PositionComponentVerticalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>,
): Vec<PositionComponent<VerticalPositionKeyword>> {
  return smallListDeepClone<PositionComponent<VerticalPositionKeyword>>(smallList, positionComponentDeepClone_VerticalPositionKeyword2);
}

export function smallListDeepClone_BackgroundPosition12(smallList: Pinned<Vec<BackgroundPosition>>): Vec<BackgroundPosition> {
  return smallListDeepClone<BackgroundPosition>(smallList, ownDeepCloneDeepClone);
}

export function smallListDeepClone_BackgroundSize12(smallList: Pinned<Vec<BackgroundSize>>): Vec<BackgroundSize> {
  return smallListDeepClone<BackgroundSize>(smallList, backgroundSizeDeepClone);
}

export function smallListDeepClone_BackgroundRepeat12(smallList: Pinned<Vec<BackgroundRepeat>>): Vec<BackgroundRepeat> {
  return smallListDeepClone<BackgroundRepeat>(smallList, ownDeepClone);
}

export function smallListDeepClone_BackgroundAttachment12(smallList: Pinned<Vec<BackgroundAttachment>>): Vec<BackgroundAttachment> {
  return smallListDeepClone<BackgroundAttachment>(smallList, backgroundAttachmentDeepClone);
}

export function smallListDeepClone_BackgroundClip12(smallList: Pinned<Vec<BackgroundClip>>): Vec<BackgroundClip> {
  return smallListDeepClone<BackgroundClip>(smallList, backgroundClipDeepClone);
}

export function smallListDeepClone_BackgroundOrigin12(smallList: Pinned<Vec<BackgroundOrigin>>): Vec<BackgroundOrigin> {
  return smallListDeepClone<BackgroundOrigin>(smallList, backgroundOriginDeepClone);
}

export function vecDeepClone_FontFamily2(self: Pinned<Vec<FontFamily>>): Vec<FontFamily> {
  return vecDeepClone<FontFamily>(self, fontFamilyDeepClone);
}

export function smallListDeepClone_PropertyId12(smallList: Pinned<Vec<PropertyId>>): Vec<PropertyId> {
  return smallListDeepClone<PropertyId>(smallList, propertyIdDeepClone);
}

export function smallListDeepClone_Time12(smallList: Pinned<Vec<Time>>): Vec<Time> {
  return smallListDeepClone2<Time>(smallList, timeDeepClone);
}

export function smallListDeepClone_EasingFunction12(smallList: Pinned<Vec<EasingFunction>>): Vec<EasingFunction> {
  return smallListDeepClone<EasingFunction>(smallList, easingFunctionDeepClone);
}

export function smallListDeepClone_Transition12(smallList: Pinned<Vec<Transition>>): Vec<Transition> {
  return smallListDeepClone<Transition>(smallList, ownDeepCloneDeepClone);
}

export function smallListDeepClone_AnimationName12(smallList: Pinned<Vec<AnimationName>>): Vec<AnimationName> {
  return smallListDeepClone2<AnimationName>(smallList, animationNameDeepClone);
}

export function smallListDeepClone_TextShadow12(smallList: Pinned<Vec<TextShadow>>): Vec<TextShadow> {
  return smallListDeepClone<TextShadow>(smallList, ownDeepCloneDeepClone);
}

export function smallListDeepClone_MaskMode12(smallList: Pinned<Vec<MaskMode>>): Vec<MaskMode> {
  return smallListDeepClone<MaskMode>(smallList, maskModeDeepClone);
}

export function smallListDeepClone_PropertiesPositionPosition12(smallList: Pinned<Vec<Position>>): Vec<Position> {
  return smallListDeepClone<Position>(smallList, positionDeepClone);
}

export function smallListDeepClone_MaskClip12(smallList: Pinned<Vec<MaskClip>>): Vec<MaskClip> {
  return smallListDeepClone<MaskClip>(smallList, maskClipDeepClone);
}

export function smallListDeepClone_GeometryBox12(smallList: Pinned<Vec<GeometryBox>>): Vec<GeometryBox> {
  return smallListDeepClone<GeometryBox>(smallList, geometryBoxDeepClone);
}

export function smallListDeepClone_MaskComposite12(smallList: Pinned<Vec<MaskComposite>>): Vec<MaskComposite> {
  return smallListDeepClone<MaskComposite>(smallList, maskCompositeDeepClone);
}

export function smallListDeepClone_WebKitMaskComposite12(smallList: Pinned<Vec<WebKitMaskComposite>>): Vec<WebKitMaskComposite> {
  return smallListDeepClone<WebKitMaskComposite>(smallList, webKitMaskCompositeDeepClone);
}

export function smallListDeepClone_WebKitMaskSourceType12(smallList: Pinned<Vec<WebKitMaskSourceType>>): Vec<WebKitMaskSourceType> {
  return smallListDeepClone<WebKitMaskSourceType>(smallList, webKitMaskSourceTypeDeepClone);
}

export function smallListEql_Image12(smallList: Pinned<Vec<Image>>, other: Pinned<Vec<Image>>): boolean {
  return smallListEql<Vec<Image>, Image, Image>(smallList, other, imageEql);
}

export function smallListEql_PositionComponentHorizontalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>,
  other: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>,
): boolean {
  "use inline";
  return smallListEql<
    Vec<PositionComponent<HorizontalPositionKeyword>>,
    PositionComponent<HorizontalPositionKeyword>,
    PositionComponent<HorizontalPositionKeyword>
  >(smallList, other, positionComponentEql_HorizontalPositionKeyword2);
}

export function smallListEql_PositionComponentVerticalPositionKeyword12(
  smallList: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>,
  other: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>,
): boolean {
  "use inline";
  return smallListEql<
    Vec<PositionComponent<VerticalPositionKeyword>>,
    PositionComponent<VerticalPositionKeyword>,
    PositionComponent<VerticalPositionKeyword>
  >(smallList, other, positionComponentEql_VerticalPositionKeyword2);
}

export function smallListEql_BackgroundPosition12(
  smallList: Pinned<Vec<BackgroundPosition>>,
  other: Pinned<Vec<BackgroundPosition>>,
): boolean {
  return smallListEql<Vec<BackgroundPosition>, BackgroundPosition, BackgroundPosition>(smallList, other, ownEql3);
}

export function smallListEql_BackgroundSize12(smallList: Pinned<Vec<BackgroundSize>>, other: Pinned<Vec<BackgroundSize>>): boolean {
  return smallListEql<Vec<BackgroundSize>, BackgroundSize, BackgroundSize>(smallList, other, backgroundSizeEql);
}

export function smallListEql_BackgroundRepeat12(smallList: Pinned<Vec<BackgroundRepeat>>, other: Pinned<Vec<BackgroundRepeat>>): boolean {
  return smallListEql<Vec<BackgroundRepeat>, BackgroundRepeat, BackgroundRepeat>(smallList, other, ownEql3);
}

export function smallListEql_BackgroundAttachment12(
  smallList: Pinned<Vec<BackgroundAttachment>>,
  other: Pinned<Vec<BackgroundAttachment>>,
): boolean {
  return smallListEql<Vec<BackgroundAttachment>, BackgroundAttachment, BackgroundAttachment>(smallList, other, backgroundAttachmentEql);
}

export function smallListEql_BackgroundClip12(smallList: Pinned<Vec<BackgroundClip>>, other: Pinned<Vec<BackgroundClip>>): boolean {
  return smallListEql<Vec<BackgroundClip>, BackgroundClip, BackgroundClip>(smallList, other, backgroundClipEql);
}

export function smallListEql_BackgroundOrigin12(smallList: Pinned<Vec<BackgroundOrigin>>, other: Pinned<Vec<BackgroundOrigin>>): boolean {
  return smallListEql<Vec<BackgroundOrigin>, BackgroundOrigin, BackgroundOrigin>(smallList, other, backgroundOriginEql);
}

export function smallListEql_Background12(smallList: Pinned<Records<Background>>, other: Pinned<Records<Background>>): boolean {
  "use inline";
  return smallListEql<Records<Background>, Background, Pinned<Background>>(smallList, other, ownEql3);
}

export function smallListEql_BoxShadow12(smallList: Pinned<Records<BoxShadow>>, other: Pinned<Records<BoxShadow>>): boolean {
  "use inline";
  return smallListEql<Records<BoxShadow>, BoxShadow, Pinned<BoxShadow>>(smallList, other, ownEql3);
}

export function vecEql_FontFamily2(self: Pinned<Vec<FontFamily>>, other: Pinned<Vec<FontFamily>>): boolean {
  return vecEql<FontFamily>(self, other, fontFamilyEql);
}

export function smallListEql_PropertyId12(smallList: Pinned<Vec<PropertyId>>, other: Pinned<Vec<PropertyId>>): boolean {
  return smallListEql<Vec<PropertyId>, PropertyId, PropertyId>(smallList, other, propertyIdEql);
}

export function smallListEql_Time12(smallList: Pinned<Vec<Time>>, other: Pinned<Vec<Time>>): boolean {
  return smallListEql<Vec<Time>, Time, Time>(smallList, other, timeEql);
}

export function smallListEql_EasingFunction12(smallList: Pinned<Vec<EasingFunction>>, other: Pinned<Vec<EasingFunction>>): boolean {
  return smallListEql<Vec<EasingFunction>, EasingFunction, EasingFunction>(smallList, other, easingFunctionEql);
}

export function smallListEql_Transition12(smallList: Pinned<Vec<Transition>>, other: Pinned<Vec<Transition>>): boolean {
  return smallListEql<Vec<Transition>, Transition, Transition>(smallList, other, ownEql3);
}

export function smallListEql_Animation12(smallList: Pinned<Records<Animation>>, other: Pinned<Records<Animation>>): boolean {
  "use inline";
  return smallListEql<Records<Animation>, Animation, Pinned<Animation>>(smallList, other, ownEql3);
}

export function smallListEql_AnimationName12(smallList: Pinned<Vec<AnimationName>>, other: Pinned<Vec<AnimationName>>): boolean {
  return smallListEql<Vec<AnimationName>, AnimationName, AnimationName>(smallList, other, animationNameEql);
}

export function smallListEql_TextShadow12(smallList: Pinned<Vec<TextShadow>>, other: Pinned<Vec<TextShadow>>): boolean {
  return smallListEql<Vec<TextShadow>, TextShadow, TextShadow>(smallList, other, ownEql3);
}

export function smallListEql_MaskMode12(smallList: Pinned<Vec<MaskMode>>, other: Pinned<Vec<MaskMode>>): boolean {
  return smallListEql<Vec<MaskMode>, MaskMode, MaskMode>(smallList, other, maskModeEql);
}

export function smallListEql_PropertiesPositionPosition12(smallList: Pinned<Vec<Position>>, other: Pinned<Vec<Position>>): boolean {
  return smallListEql<Vec<Position>, Position, Position>(smallList, other, positionEql);
}

export function smallListEql_MaskClip12(smallList: Pinned<Vec<MaskClip>>, other: Pinned<Vec<MaskClip>>): boolean {
  return smallListEql<Vec<MaskClip>, MaskClip, MaskClip>(smallList, other, maskClipEql);
}

export function smallListEql_GeometryBox12(smallList: Pinned<Vec<GeometryBox>>, other: Pinned<Vec<GeometryBox>>): boolean {
  return smallListEql<Vec<GeometryBox>, GeometryBox, GeometryBox>(smallList, other, geometryBoxEql);
}

export function smallListEql_MaskComposite12(smallList: Pinned<Vec<MaskComposite>>, other: Pinned<Vec<MaskComposite>>): boolean {
  return smallListEql<Vec<MaskComposite>, MaskComposite, MaskComposite>(smallList, other, maskCompositeEql);
}

export function smallListEql_Mask12(smallList: Pinned<Records<Mask>>, other: Pinned<Records<Mask>>): boolean {
  "use inline";
  return smallListEql<Records<Mask>, Mask, Pinned<Mask>>(smallList, other, ownEql3);
}

export function smallListEql_WebKitMaskComposite12(
  smallList: Pinned<Vec<WebKitMaskComposite>>,
  other: Pinned<Vec<WebKitMaskComposite>>,
): boolean {
  return smallListEql<Vec<WebKitMaskComposite>, WebKitMaskComposite, WebKitMaskComposite>(smallList, other, webKitMaskCompositeEql);
}

export function smallListEql_WebKitMaskSourceType12(
  smallList: Pinned<Vec<WebKitMaskSourceType>>,
  other: Pinned<Vec<WebKitMaskSourceType>>,
): boolean {
  return smallListEql<Vec<WebKitMaskSourceType>, WebKitMaskSourceType, WebKitMaskSourceType>(smallList, other, webKitMaskSourceTypeEql);
}

export function optionEql_BorderSideWidth2(self: BorderSideWidth | null, other: BorderSideWidth | null): boolean {
  return optionEql<BorderSideWidth>(self, other, borderSideWidthEql);
}

export function optionEql_LineStyle2(self: LineStyle | null, other: LineStyle | null): boolean {
  return optionEql<LineStyle>(self, other, lineStyleEql);
}

export function optionEql_CssColor2(self: CssColor | null, other: CssColor | null): boolean {
  return optionEql<CssColor>(self, other, cssColorEql);
}

export function smallListIsCompatible_Image12(smallList: Pinned<Vec<Image>>, browsers: Browsers): boolean {
  return smallListIsCompatible<Image>(smallList, browsers, imageIsCompatible);
}

export function positionComponentDeepClone_HorizontalPositionKeyword2(
  positionComponent: PositionComponent<HorizontalPositionKeyword>,
): PositionComponent<HorizontalPositionKeyword> {
  return positionComponentDeepClone<HorizontalPositionKeyword>(positionComponent);
}

export function positionComponentDeepClone_VerticalPositionKeyword2(
  positionComponent: PositionComponent<VerticalPositionKeyword>,
): PositionComponent<VerticalPositionKeyword> {
  return positionComponentDeepClone<VerticalPositionKeyword>(positionComponent);
}

function smallListParse_Image12(input: Pinned<Parser>): Vec<Image> {
  return smallListParse<Image>(input, imageParse);
}

function smallListParse_PositionComponentHorizontalPositionKeyword12(
  input: Pinned<Parser>,
): Vec<PositionComponent<HorizontalPositionKeyword>> {
  return smallListParse<PositionComponent<HorizontalPositionKeyword>>(input, propertiesGenericRegistrationsPositionComponentParse);
}

function smallListParse_PositionComponentVerticalPositionKeyword12(input: Pinned<Parser>): Vec<PositionComponent<VerticalPositionKeyword>> {
  return smallListParse<PositionComponent<VerticalPositionKeyword>>(input, cssPropertiesGenericRegistrationsPositionComponentParse);
}

function smallListParse_BackgroundPosition12(input: Pinned<Parser>): Vec<BackgroundPosition> {
  return smallListParse<BackgroundPosition>(input, backgroundPositionParseParse);
}

function smallListParse_BackgroundSize12(input: Pinned<Parser>): Vec<BackgroundSize> {
  return smallListParse<BackgroundSize>(input, backgroundSizeParse);
}

function smallListParse_BackgroundRepeat12(input: Pinned<Parser>): Vec<BackgroundRepeat> {
  return smallListParse<BackgroundRepeat>(input, backgroundRepeatParseParse);
}

function smallListParse_BackgroundAttachment12(input: Pinned<Parser>): Vec<BackgroundAttachment> {
  return smallListParse<BackgroundAttachment>(input, backgroundAttachmentParseParse);
}

function smallListParse_BackgroundClip12(input: Pinned<Parser>): Vec<BackgroundClip> {
  return smallListParse<BackgroundClip>(input, backgroundClipParseParse);
}

function smallListParse_BackgroundOrigin12(input: Pinned<Parser>): Vec<BackgroundOrigin> {
  return smallListParse<BackgroundOrigin>(input, backgroundOriginParseParse);
}

function smallListParse_Background12(input: Pinned<Parser>): Records<Background> {
  return smallListParse2<Pinned<Background>, typeof Background>(input, Background);
}

function smallListParse_BoxShadow12(input: Pinned<Parser>): Records<BoxShadow> {
  return smallListParse2<Pinned<BoxShadow>, typeof BoxShadow>(input, BoxShadow);
}

function smallListParse_PropertyId12(input: Pinned<Parser>): Vec<PropertyId> {
  return smallListParse<PropertyId>(input, propertyIdParse);
}

function smallListParse_Time12(input: Pinned<Parser>): Vec<Time> {
  return smallListParse<Time>(input, timeParse);
}

function smallListParse_EasingFunction12(input: Pinned<Parser>): Vec<EasingFunction> {
  return smallListParse<EasingFunction>(input, easingFunctionParse);
}

function smallListParse_Transition12(input: Pinned<Parser>): Vec<Transition> {
  return smallListParse<Transition>(input, transitionParse);
}

function smallListParse_Animation12(input: Pinned<Parser>): Records<Animation> {
  return smallListParse2<Pinned<Animation>, typeof Animation>(input, Animation);
}

function smallListParse_AnimationName12(input: Pinned<Parser>): Vec<AnimationName> {
  return smallListParse<AnimationName>(input, animationNameParse);
}

function smallListParse_TextShadow12(input: Pinned<Parser>): Vec<TextShadow> {
  return smallListParse<TextShadow>(input, textShadowParse);
}

function smallListParse_MaskMode12(input: Pinned<Parser>): Vec<MaskMode> {
  return smallListParse<MaskMode>(input, maskModeParseParse);
}

function smallListParse_PropertiesPositionPosition12(input: Pinned<Parser>): Vec<Position> {
  return smallListParse<Position>(input, positionParse);
}

function smallListParse_MaskClip12(input: Pinned<Parser>): Vec<MaskClip> {
  return smallListParse<MaskClip>(input, maskClipParseParse);
}

function smallListParse_GeometryBox12(input: Pinned<Parser>): Vec<GeometryBox> {
  return smallListParse<GeometryBox>(input, geometryBoxParseParse);
}

function smallListParse_MaskComposite12(input: Pinned<Parser>): Vec<MaskComposite> {
  return smallListParse<MaskComposite>(input, maskCompositeParseParse);
}

function smallListParse_Mask12(input: Pinned<Parser>): Records<Mask> {
  return smallListParse2<Pinned<Mask>, typeof Mask>(input, Mask);
}

function smallListParse_WebKitMaskComposite12(input: Pinned<Parser>): Vec<WebKitMaskComposite> {
  return smallListParse<WebKitMaskComposite>(input, webKitMaskCompositeParse);
}

function smallListParse_WebKitMaskSourceType12(input: Pinned<Parser>): Vec<WebKitMaskSourceType> {
  return smallListParse<WebKitMaskSourceType>(input, webKitMaskSourceTypeParse);
}

function positionComponentEql_HorizontalPositionKeyword2(
  positionComponent: PositionComponent<HorizontalPositionKeyword>,
  other: PositionComponent<HorizontalPositionKeyword>,
): boolean {
  return positionComponentEql<HorizontalPositionKeyword>(positionComponent, other);
}

function positionComponentEql_VerticalPositionKeyword2(
  positionComponent: PositionComponent<VerticalPositionKeyword>,
  other: PositionComponent<VerticalPositionKeyword>,
): boolean {
  return positionComponentEql<VerticalPositionKeyword>(positionComponent, other);
}
